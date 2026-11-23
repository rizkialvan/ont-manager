import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, clientIp, denyScopedPlugin, requirePermission } from "./guards.js";
import { badRequest, tooMany } from "../lib/errors.js";
import { assertSecretsAvailable, secretsAvailable } from "../lib/secrets.js";
import { consume } from "../auth/rateLimit.js";
import { writeAudit } from "../services/audit.js";
import { recordMikrotikSamples } from "../services/traffic.js";
import {
  disableMikrotik, getRow, publicRow, recordSync, recordTest, resolveMikrotik, saveMikrotik,
  type MikrotikSettings,
} from "../integrations/mikrotik/config.js";
import { preview, probe } from "../integrations/mikrotik/adapter.js";
import { query } from "../db/index.js";

const PRIVATE_V4 = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})$/;

const hostSchema = z
  .string()
  .trim()
  .min(7)
  .max(64)
  .refine((v) => PRIVATE_V4.test(v), "Host harus IPv4 privat (10/8, 172.16/12, 192.168/16, 100.64/10)");

const saveSchema = z.object({
  enabled: z.boolean(),
  host: hostSchema,
  port: z.coerce.number().int().min(1).max(65535),
  tls: z.boolean(),
  username: z.string().trim().min(1).max(64),
  password: z.string().max(128).optional(),
  pppoePrefix: z.string().trim().max(20).default("pppoe-"),
  readPppoe: z.boolean().default(true),
  readInterfaces: z.boolean().default(true),
});

const testSchema = z.object({
  host: hostSchema.optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  tls: z.boolean().optional(),
  username: z.string().trim().min(1).max(64).optional(),
  password: z.string().max(128).optional(),
  pppoePrefix: z.string().trim().max(20).optional(),
});

export async function integrationRoutes(app: FastifyInstance): Promise<void> {
  denyScopedPlugin(app, "integrasi MikroTik");
  app.get("/api/integrations/mikrotik", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.read");
    const row = await getRow("mikrotik");
    const effective = await resolveMikrotik();
    return {
      config: publicRow(row),
      effective: {
        enabled: effective.enabled,
        source: effective.source,
        host: effective.host || null,
        port: effective.port,
        tls: effective.tls,
        user: effective.user || null,
        pppoePrefix: effective.pppoePrefix,
      },
      secretsAvailable: secretsAvailable(),
      library: "node-routeros-v2@1.6.12 (fork aktif dari node-routeros, MIT)",
      note:
        "Kredensial disimpan terenkripsi AES-256-GCM dan tidak pernah dikembalikan ke browser. " +
        "Aplikasi hanya menjalankan perintah read-only (allowlist) melalui API RouterOS.",
    };
  });

  app.put("/api/integrations/mikrotik", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.write");
    const parsed = saveSchema.safeParse(req.body);
    if (!parsed.success) {
      throw badRequest("invalid_body", "Konfigurasi tidak valid", parsed.error.flatten().fieldErrors);
    }
    if (parsed.data.password !== undefined && parsed.data.password !== "") assertSecretsAvailable();
    if (parsed.data.enabled) {
      const existing = await getRow("mikrotik");
      const hasSecret = Boolean(parsed.data.password) || Boolean(existing?.secret_ciphertext);
      if (!hasSecret) throw badRequest("password_required", "Password wajib diisi saat mengaktifkan integrasi");
    }

    await saveMikrotik({ ...parsed.data, updatedBy: user.email });
    const row = await getRow("mikrotik");
    await writeAudit({
      actor: user,
      action: "integration.mikrotik.saved",
      targetType: "integration",
      targetId: "mikrotik",
      before: existingAuditShape(row),
      after: {
        enabled: parsed.data.enabled,
        host: parsed.data.host,
        port: parsed.data.port,
        tls: parsed.data.tls,
        username: parsed.data.username,
        passwordChanged: parsed.data.password !== undefined && parsed.data.password !== "",
        pppoePrefix: parsed.data.pppoePrefix,
      },
      ip: clientIp(req),
      userAgent: req.headers["user-agent"] as string | undefined,
    });
    return { config: publicRow(row) };
  });

  app.delete("/api/integrations/mikrotik", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.write");
    await disableMikrotik(user.email);
    await writeAudit({
      actor: user, action: "integration.mikrotik.disabled", targetType: "integration",
      targetId: "mikrotik", after: { enabled: false, secretCleared: true }, ip: clientIp(req),
    });
    return { config: publicRow(await getRow("mikrotik")) };
  });

  app.post("/api/integrations/mikrotik/test", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.write");
    const limit = await consume({ bucket: "integration.test", subject: user.id, max: 6, windowSeconds: 300 });
    if (!limit.allowed) throw tooMany(`Terlalu sering menguji koneksi. Coba lagi dalam ${limit.retryAfterSeconds} detik.`);

    const parsed = testSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw badRequest("invalid_body", "Nilai uji tidak valid", parsed.error.flatten().fieldErrors);

    const stored = await resolveMikrotik();
    const existing = await getRow("mikrotik");
    const input = parsed.data;
    // Unsaved form values are tested directly; the stored password is reused when the field is empty.
    const cfg: MikrotikSettings = {
      enabled: true,
      host: input.host ?? stored.host,
      port: input.port ?? stored.port,
      tls: input.tls ?? stored.tls,
      user: input.username ?? stored.user,
      password: input.password && input.password !== "" ? input.password : stored.password,
      pppoePrefix: input.pppoePrefix ?? stored.pppoePrefix ?? "pppoe-",
      readPppoe: true,
      readInterfaces: true,
      source: input.host ? "db" : stored.source,
    };
    if (!cfg.host || !cfg.user || !cfg.password) {
      throw badRequest("incomplete_config", "Host, user, dan password harus tersedia untuk menguji koneksi");
    }

    const result = await preview(cfg, 20);
    const mapping = await mappingStatus(result.sessions.map((s) => s.username));
    await recordTest({ ok: result.probe.ok, error: result.probe.error ?? null, latencyMs: result.probe.latencyMs });
    if (existing) {
      await writeAudit({
        actor: user, action: "integration.mikrotik.tested", targetType: "integration", targetId: "mikrotik",
        result: result.probe.ok ? "ok" : "error",
        after: { ok: result.probe.ok, code: result.probe.code ?? null, identity: result.probe.identity, version: result.probe.version },
        ip: clientIp(req),
      });
    }
    const row = await getRow("mikrotik");
    return {
      probe: result.probe,
      sessions: result.sessions.map((s) => ({ ...s, ...mapping.get(s.username) })),
      sessionCount: result.sessions.length,
      mappedCount: [...mapping.values()].filter((m) => m.mapped).length,
      error: result.error ?? null,
      config: publicRow(row),
    };
  });

  app.post("/api/integrations/mikrotik/sync", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.write");
    const cfg = await resolveMikrotik();
    if (!cfg.enabled) throw badRequest("not_configured", "Integrasi MikroTik belum aktif");
    const result = await recordMikrotikSamples();
    await recordSync(result);
    await writeAudit({
      actor: user, action: "integration.mikrotik.sync", targetType: "integration", targetId: "mikrotik",
      after: result, ip: clientIp(req),
    });
    return result;
  });

  app.get("/api/integrations/mikrotik/sessions", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.read");
    const cfg = await resolveMikrotik();
    if (!cfg.enabled) return { enabled: false, sessions: [], mappedCount: 0, error: "Integrasi belum aktif" };
    const result = await preview(cfg, 50);
    const mapping = await mappingStatus(result.sessions.map((s) => s.username));
    return {
      enabled: true,
      probe: result.probe,
      sessions: result.sessions.map((s) => ({ ...s, ...mapping.get(s.username) })),
      mappedCount: [...mapping.values()].filter((m) => m.mapped).length,
      error: result.error ?? null,
    };
  });
}

function existingAuditShape(row: Awaited<ReturnType<typeof getRow>>) {
  if (!row) return null;
  return { enabled: row.enabled, host: row.host, port: row.port, tls: row.tls, username: row.username };
}

/** Reports which live PPPoE usernames are already mapped to an ONT. */
async function mappingStatus(usernames: string[]): Promise<Map<string, { mapped: boolean; ontId: string | null; customer: string | null }>> {
  const out = new Map<string, { mapped: boolean; ontId: string | null; customer: string | null }>();
  if (usernames.length === 0) return out;
  const rows = await query<{ username: string; ont_id: string; customer: string | null }>(
    `SELECT lower(d.wan_pppoe_username) AS username, d.id AS ont_id, c.name AS customer
       FROM ont_devices d LEFT JOIN customers c ON c.id = d.customer_id
      WHERE lower(d.wan_pppoe_username) = ANY($1::text[])
     UNION
     SELECT lower(m.value) AS username, d.id AS ont_id, c.name AS customer
       FROM ont_mappings m JOIN ont_devices d ON d.id = m.ont_id
       LEFT JOIN customers c ON c.id = d.customer_id
      WHERE m.type = 'pppoe' AND lower(m.value) = ANY($1::text[])`,
    [usernames.map((u) => u.toLowerCase())],
  );
  for (const r of rows) out.set(r.username, { mapped: true, ontId: r.ont_id, customer: r.customer });
  for (const u of usernames) if (!out.has(u.toLowerCase())) out.set(u.toLowerCase(), { mapped: false, ontId: null, customer: null });
  return out;
}
