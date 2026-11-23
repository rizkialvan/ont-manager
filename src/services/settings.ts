import { config } from "../config.js";
import { query } from "../db/index.js";
import { healthcheck as acsHealth } from "../integrations/genieacs/client.js";
import { probe as mtProbe } from "../integrations/mikrotik/adapter.js";
import { getRow, publicRow, resolveMikrotik } from "../integrations/mikrotik/config.js";
import { secretsAvailable } from "../lib/secrets.js";

export async function integrationStatus(live = false) {
  const acs = live ? await acsHealth() : null;
  const mtCfg = await resolveMikrotik();
  const mt = live ? await mtProbe(mtCfg) : null;
  const row = await getRow("mikrotik");
  return {
    genieacs: {
      configured: Boolean(config.GENIEACS_URL),
      url: config.GENIEACS_URL,
      auth: Boolean(config.GENIEACS_USER),
      connectionRequest: config.GENIEACS_CONNECTION_REQUEST,
      ...(acs ? { ok: acs.ok, version: acs.version, deviceCount: acs.deviceCount, error: acs.error ?? null } : {}),
    },
    mikrotik: {
      configured: mtCfg.enabled,
      source: mtCfg.source,
      host: mtCfg.host || null,
      port: mtCfg.port,
      tls: mtCfg.tls,
      user: mtCfg.user || null,
      config: publicRow(row),
      secretsAvailable: secretsAvailable(),
      ...(mt ? { ok: mt.ok, identity: mt.identity, version: mt.version, board: mt.board, error: mt.error ?? null, latencyMs: mt.latencyMs } : {}),
    },
    monitoring: {
      refreshIntervalSeconds: config.REFRESH_INTERVAL_SECONDS,
      trafficIntervalSeconds: config.TRAFFIC_INTERVAL_SECONDS,
      onlineMaxAgeSeconds: config.STATUS_ONLINE_MAX_AGE_SECONDS,
      staleMaxAgeSeconds: config.STATUS_STALE_MAX_AGE_SECONDS,
      allowOfflineWrite: config.ALLOW_OFFLINE_WRITE,
    },
  };
}

export async function listSettings() {
  return query("SELECT key, value, updated_at FROM app_settings ORDER BY key");
}

export async function setSetting(key: string, value: unknown) {
  const rows = await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1,$2,now())
     ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now() RETURNING key, value, updated_at`,
    [key, JSON.stringify(value)],
  );
  return rows[0]!;
}

export async function auditQuery(filters: {
  action?: string; actor?: string; targetId?: string; from?: string; to?: string; limit: number; offset: number;
}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.action) {
    params.push(`${filters.action}%`);
    where.push(`action LIKE $${params.length}`);
  }
  if (filters.actor) {
    params.push(`%${filters.actor.toLowerCase()}%`);
    where.push(`lower(actor_email) LIKE $${params.length}`);
  }
  if (filters.targetId) {
    params.push(filters.targetId);
    where.push(`target_id = $${params.length}`);
  }
  if (filters.from) {
    params.push(filters.from);
    where.push(`created_at >= $${params.length}::timestamptz`);
  }
  if (filters.to) {
    params.push(filters.to);
    where.push(`created_at <= $${params.length}::timestamptz`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  params.push(filters.limit, filters.offset);
  return query(
    `SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
}

export async function auditExport(limit = 5000) {
  return query(
    `SELECT created_at, actor_email, action, target_type, target_id, target_label, result, ip, before, after
       FROM audit_logs ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
}
