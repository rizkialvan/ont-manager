import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, clientIp, denyScopedPlugin, requirePermission } from "./guards.js";
import { badRequest } from "../lib/errors.js";
import { integrationStatus, listSettings, setSetting } from "../services/settings.js";
import { listProfiles } from "../services/profiles.js";
import { createUser, listUserOnts, listUsers, updateUser } from "../services/users.js";
import { passwordPolicyError } from "../auth/password.js";
import { writeAudit } from "../services/audit.js";
import { refreshInventory, lastRefresh } from "../services/inventory.js";
import { config } from "../config.js";

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  denyScopedPlugin(app, "pengaturan");
  app.get("/api/settings/integrations", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.read");
    const q = req.query as { live?: string };
    return integrationStatus(q.live === "1");
  });

  app.get("/api/settings/app", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.read");
    return {
      app: {
        publicUrl: config.PUBLIC_URL,
        refreshIntervalSeconds: config.REFRESH_INTERVAL_SECONDS,
        trafficIntervalSeconds: config.TRAFFIC_INTERVAL_SECONDS,
        statusOnlineMaxAgeSeconds: config.STATUS_ONLINE_MAX_AGE_SECONDS,
        statusStaleMaxAgeSeconds: config.STATUS_STALE_MAX_AGE_SECONDS,
        allowOfflineWrite: config.ALLOW_OFFLINE_WRITE,
        wifiMinIntervalSeconds: config.WIFI_MIN_INTERVAL_SECONDS,
        rebootMinIntervalSeconds: config.REBOOT_MIN_INTERVAL_SECONDS,
      },
      settings: await listSettings(),
      lastRefresh: await lastRefresh(),
    };
  });

  app.post("/api/settings/app", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.write");
    const body = z.object({ key: z.string().min(1).max(80), value: z.unknown() }).safeParse(req.body);
    if (!body.success) throw badRequest("invalid_body", "Key/value tidak valid");
    const result = await setSetting(body.data.key, body.data.value);
    await writeAudit({
      actor: user, action: "settings.updated", targetType: "setting",
      targetId: body.data.key, after: body.data.value, ip: clientIp(req),
    });
    return result;
  });

  app.get("/api/settings/profiles", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.read");
    return { data: await listProfiles() };
  });

  app.get("/api/settings/users", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "users.manage");
    return { data: await listUsers() };
  });

  app.post("/api/settings/users", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "users.manage");
    const body = z
      .object({
        email: z.string().email().max(200),
        name: z.string().min(1).max(120),
        role: z.enum(["admin", "technician", "operator", "viewer"]),
        password: z.string().min(1).max(200),
        ontScope: z.enum(["all", "assigned"]).optional(),
        ontIds: z.array(z.string().uuid()).max(500).optional(),
      })
      .safeParse(req.body);
    if (!body.success) throw badRequest("invalid_body", "Data user tidak valid", body.error.flatten().fieldErrors);
    const policy = passwordPolicyError(body.data.password);
    if (policy) throw badRequest("weak_password", policy);
    const created = await createUser(body.data);
    await writeAudit({
      actor: user, action: "user.created", targetType: "user",
      targetId: String((created as { id: string }).id),
      after: {
        email: body.data.email, role: body.data.role, name: body.data.name,
        ontScope: body.data.ontScope ?? "all", ontCount: body.data.ontIds?.length ?? 0,
      },
      ip: clientIp(req),
    });
    return created;
  });

  app.patch("/api/settings/users/:id", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "users.manage");
    const { id } = req.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).max(120).optional(),
        role: z.enum(["admin", "technician", "operator", "viewer"]).optional(),
        enabled: z.boolean().optional(),
        password: z.string().min(1).max(200).optional(),
        ontScope: z.enum(["all", "assigned"]).optional(),
        ontIds: z.array(z.string().uuid()).max(500).optional(),
      })
      .safeParse(req.body);
    if (!body.success) throw badRequest("invalid_body", "Data user tidak valid");
    if (body.data.password) {
      const policy = passwordPolicyError(body.data.password);
      if (policy) throw badRequest("weak_password", policy);
    }
    const updated = await updateUser(id, body.data);
    await writeAudit({
      actor: user, action: "user.updated", targetType: "user", targetId: id,
      after: {
        ...body.data,
        password: body.data.password ? "[redacted]" : undefined,
        ontIds: body.data.ontIds ? `${body.data.ontIds.length} ONT` : undefined,
      },
      ip: clientIp(req),
    });
    return updated;
  });

  app.get("/api/settings/users/:id/onts", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "users.manage");
    const { id } = req.params as { id: string };
    return { data: await listUserOnts(id) };
  });

  app.post("/api/admin/refresh", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "settings.write");
    const summary = await refreshInventory();
    await writeAudit({
      actor: user, action: "inventory.refresh", targetType: "system",
      after: { devices: summary.devices, errors: summary.errors.length }, ip: clientIp(req),
    });
    return summary;
  });
}
