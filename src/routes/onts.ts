import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, assertOntAccess, clientIp, isScoped, requirePermission } from "./guards.js";
import { badRequest } from "../lib/errors.js";
import { query } from "../db/index.js";
import { getOnt, getWifiClients, getWifiState, listOnts } from "../services/onts.js";
import { refreshDeviceNow } from "../services/inventory.js";
import { getTraffic } from "../services/traffic.js";
import { getLiveTraffic } from "../services/realtime.js";
import { consume } from "../auth/rateLimit.js";
import { tooMany } from "../lib/errors.js";
import { createRebootTask, createWifiTask } from "../services/tasks.js";
import { assignCustomer, deleteMapping, upsertMapping } from "../services/customers.js";
import { writeAudit } from "../services/audit.js";

const listQuery = z.object({
  q: z.string().max(120).optional(),
  status: z.enum(["all", "online", "delayed", "offline", "unknown"]).optional(),
  vendor: z.string().max(80).optional(),
  model: z.string().max(80).optional(),
  customerId: z.string().uuid().optional(),
  area: z.string().max(80).optional(),
  unsupported: z.enum(["true", "false"]).optional(),
  sort: z.enum(["lastInform", "customer", "vendor", "model", "clients"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const slotParam = z.object({ slot: z.coerce.number().int().min(0).max(999) });

export async function ontRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Live traffic snapshot (short TTL cache so N viewers cost at most one router poll per TTL).
   * Polled by the UI every few seconds; not persisted.
   */
  app.get("/api/traffic/live", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "traffic.read");
    const limit = await consume({ bucket: "traffic.live", subject: user.id, max: 120, windowSeconds: 60 });
    if (!limit.allowed) throw tooMany(`Terlalu banyak permintaan live. Coba lagi dalam ${limit.retryAfterSeconds} detik.`);
    const snapshot = await getLiveTraffic();
    if (!isScoped(user)) return snapshot;
    // Scoped accounts never see aggregate traffic of ONTs that are not theirs.
    return { ...snapshot, rates: snapshot.rates.filter((r) => user.ontIds.includes(r.ontId)) };
  });

  app.get("/api/onts/:id/traffic/live", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "traffic.read");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const limit = await consume({ bucket: "traffic.live", subject: user.id, max: 120, windowSeconds: 60 });
    if (!limit.allowed) throw tooMany(`Terlalu banyak permintaan live. Coba lagi dalam ${limit.retryAfterSeconds} detik.`);
    const snapshot = await getLiveTraffic();
    const rate = snapshot.rates.find((r) => r.ontId === id) ?? null;
    return { ...snapshot, rates: rate ? [rate] : [], rate };
  });

  app.get("/api/onts", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "ont.read");
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) throw badRequest("invalid_query", "Parameter filter tidak valid", parsed.error.flatten().fieldErrors);
    const p = parsed.data;
    const result = await listOnts({
      q: p.q, status: p.status, vendor: p.vendor, model: p.model, customerId: p.customerId,
      area: p.area, unsupported: p.unsupported === undefined ? undefined : p.unsupported === "true",
      allowedOntIds: isScoped(user) ? user.ontIds : undefined,
      limit: p.limit, offset: p.offset, sort: p.sort,
    });
    return {
      data: result.rows.map((r) => ({
        id: r.id,
        acsDeviceId: r.acs_device_id,
        serial: r.serial_number,
        vendor: r.manufacturer,
        model: r.model,
        firmware: r.firmware_version,
        status: r.status,
        lastInformAt: r.last_inform_at,
        pppoe: r.wan_pppoe_username,
        wanIp: r.wan_ip,
        wifiClients: r.wifi_client_count,
        opticalRxDbm: r.optical_rx_dbm === null ? null : Number(r.optical_rx_dbm),
        customer: r.customer_id ? { id: r.customer_id, name: r.customer_name, code: r.customer_code, area: r.customer_area } : null,
        wifiSlots: r.wifi_slots,
      })),
      total: result.total,
      limit: p.limit,
      offset: p.offset,
    };
  });

  app.get("/api/onts/meta", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "ont.read");
    const scope = isScoped(user);
    const ids = user.ontIds;
    const [vendors, models, areas] = await Promise.all([
      query<{ v: string | null; c: string }>(
        `SELECT manufacturer AS v, count(*)::text AS c FROM ont_devices
          ${scope ? "WHERE id = ANY($1::uuid[])" : ""} GROUP BY 1 ORDER BY 1 NULLS LAST`,
        scope ? [ids] : [],
      ),
      query<{ v: string | null; c: string }>(
        `SELECT model AS v, count(*)::text AS c FROM ont_devices
          ${scope ? "WHERE id = ANY($1::uuid[])" : ""} GROUP BY 1 ORDER BY 1 NULLS LAST`,
        scope ? [ids] : [],
      ),
      query<{ v: string | null; c: string }>(
        `SELECT c.area AS v, count(*)::text AS c FROM customers c
          ${scope ? "WHERE c.id IN (SELECT customer_id FROM ont_devices WHERE id = ANY($1::uuid[]) AND customer_id IS NOT NULL)" : ""}
          GROUP BY 1 ORDER BY 1 NULLS LAST`,
        scope ? [ids] : [],
      ),
    ]);
    return {
      vendors: vendors.map((r) => ({ value: r.v, count: Number(r.c) })),
      models: models.map((r) => ({ value: r.v, count: Number(r.c) })),
      areas: areas.map((r) => ({ value: r.v, count: Number(r.c) })),
    };
  });

  app.get("/api/onts/:id", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "ont.read");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    return getOnt(id);
  });

  app.get("/api/onts/:id/clients", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "ont.read");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    return getWifiClients(id);
  });

  /**
   * On-demand freshness: asks the ONT to re-read its LAN tables now (GenieACS refreshObject with
   * connection request) instead of waiting for the next periodic inform. Read-only on the device.
   */
  app.post("/api/onts/:id/clients/refresh", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "wifi.read");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const limit = await consume({ bucket: "clients.refresh", subject: `${user.id}:${id}`, max: 6, windowSeconds: 60 });
    if (!limit.allowed) throw tooMany(`Terlalu sering meminta refresh. Coba lagi dalam ${limit.retryAfterSeconds} detik.`);
    const ont = await getOnt(id);
    const result = await refreshDeviceNow(ont.acs_device_id);
    await writeAudit({
      actor: user,
      action: "clients.refresh",
      targetType: "ont",
      targetId: id,
      targetLabel: ont.acs_device_id,
      after: { refreshed: result.refreshed, waitedMs: result.waitedMs, reason: result.reason },
      ip: clientIp(req),
      userAgent: req.headers["user-agent"] as string | undefined,
    });
    return { ...result, data: await getWifiClients(id) };
  });

  app.get("/api/onts/:id/traffic", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "traffic.read");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const q = req.query as { hours?: string };
    const hours = Math.min(168, Math.max(1, Number(q.hours ?? 6) || 6));
    return getTraffic(id, hours);
  });

  app.get("/api/onts/:id/wifi", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "wifi.read");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    return getWifiState(id);
  });

  app.put("/api/onts/:id/wifi/:slot", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "wifi.write");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const slotParsed = slotParam.safeParse(req.params);
    if (!slotParsed.success) throw badRequest("invalid_slot", "Slot tidak valid");
    const body = z
      .object({
        ssid: z.string().max(64).optional(),
        password: z.string().max(128).optional(),
        enabled: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!body.success) throw badRequest("invalid_body", "Data perubahan tidak valid", body.error.flatten().fieldErrors);
    if (Object.keys(body.data).length === 0) throw badRequest("empty_change", "Tidak ada perubahan yang dikirim");

    const task = await createWifiTask({
      ontId: id,
      slot: slotParsed.data.slot,
      change: body.data,
      user,
      ip: clientIp(req),
    });

    const ont = await getOnt(id);
    await writeAudit({
      actor: user,
      action: "wifi.update.requested",
      targetType: "ont",
      targetId: id,
      targetLabel: ont.acs_device_id,
      before: (task.result as { before?: unknown })?.before,
      after: { slot: slotParsed.data.slot, ...task.request },
      ip: clientIp(req),
      userAgent: req.headers["user-agent"] as string | undefined,
    });
    return { task };
  });

  app.post("/api/onts/:id/reboot", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "reboot");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const body = z
      .object({ confirmSerial: z.string().min(1).max(120), reason: z.string().max(200).optional() })
      .safeParse(req.body);
    if (!body.success) throw badRequest("invalid_body", "Konfirmasi serial wajib diisi");

    const task = await createRebootTask({
      ontId: id,
      confirmSerial: body.data.confirmSerial,
      reason: body.data.reason,
      user,
    });
    const ont = await getOnt(id);
    await writeAudit({
      actor: user,
      action: "reboot.requested",
      targetType: "ont",
      targetId: id,
      targetLabel: ont.acs_device_id,
      after: { reason: body.data.reason ?? null, serial: ont.serial_number },
      ip: clientIp(req),
      userAgent: req.headers["user-agent"] as string | undefined,
    });
    return { task };
  });

  app.get("/api/onts/:id/history", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "ont.read");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const [tasks, audits] = await Promise.all([
      query(
        `SELECT id, operation, slot, state, requested_by_email, request, result, verification,
                error_code, error_message, created_at, finished_at
           FROM operation_tasks WHERE ont_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [id],
      ),
      query(
        // Audit entries are network-wide; a scoped account only sees its own ONT's history.
        `SELECT id, actor_email, action, result, before, after, created_at
           FROM audit_logs WHERE target_id = $1 AND target_type = 'ont' ORDER BY created_at DESC LIMIT 50`,
        [id],
      ),
    ]);
    return { tasks, audit: audits };
  });

  app.post("/api/onts/:id/customer", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "customer.write");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const body = z.object({ customerId: z.string().uuid().nullable() }).safeParse(req.body);
    if (!body.success) throw badRequest("invalid_body", "customerId wajib berupa UUID atau null");
    const result = await assignCustomer(id, body.data.customerId);
    await writeAudit({
      actor: user, action: "ont.customer.assigned", targetType: "ont", targetId: id,
      after: { customerId: body.data.customerId }, ip: clientIp(req),
    });
    return result;
  });

  app.post("/api/onts/:id/mappings", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "customer.write");
    const { id } = req.params as { id: string };
    assertOntAccess(user, id);
    const body = z
      .object({
        type: z.enum(["pppoe", "ip", "queue", "interface"]),
        value: z.string().min(1).max(120),
        verified: z.boolean().default(false),
        notes: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!body.success) throw badRequest("invalid_body", "Mapping tidak valid");
    const mapping = await upsertMapping({ ontId: id, ...body.data });
    await writeAudit({
      actor: user, action: "ont.mapping.saved", targetType: "ont", targetId: id,
      after: body.data, ip: clientIp(req),
    });
    return mapping;
  });

  app.delete("/api/onts/:id/mappings/:mappingId", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "customer.write");
    const { id, mappingId } = req.params as { id: string; mappingId: string };
    assertOntAccess(user, id);
    await deleteMapping(id, mappingId);
    await writeAudit({
      actor: user, action: "ont.mapping.deleted", targetType: "ont", targetId: id,
      after: { mappingId }, ip: clientIp(req),
    });
    return { ok: true };
  });
}
