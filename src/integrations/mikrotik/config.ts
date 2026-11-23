import { config as envConfig } from "../../config.js";
import { one, query } from "../../db/index.js";
import { canDecrypt, decryptSecret, encryptSecret } from "../../lib/secrets.js";

export type ConfigSource = "db" | "env" | "none";

export interface MikrotikSettings {
  enabled: boolean;
  host: string;
  port: number;
  tls: boolean;
  user: string;
  password: string;
  pppoePrefix: string;
  readPppoe: boolean;
  readInterfaces: boolean;
  source: ConfigSource;
}

export interface IntegrationRow {
  key: string;
  label: string;
  enabled: boolean;
  host: string | null;
  port: number;
  tls: boolean;
  username: string | null;
  secret_ciphertext: string | null;
  secret_updated_at: Date | null;
  pppoe_prefix: string;
  read_pppoe: boolean;
  read_interfaces: boolean;
  last_test_ok: boolean | null;
  last_test_at: Date | null;
  last_test_error: string | null;
  last_test_latency_ms: number | null;
  last_sync_at: Date | null;
  last_sync_result: unknown;
  updated_by: string | null;
  updated_at: Date;
}

export async function getRow(key = "mikrotik"): Promise<IntegrationRow | null> {
  return one<IntegrationRow>("SELECT * FROM integration_configs WHERE key = $1", [key]);
}

/**
 * Effective configuration. A saved+enabled DB record wins over environment values,
 * so the UI is the source of truth once configured; env stays as bootstrap fallback.
 */
export async function resolveMikrotik(): Promise<MikrotikSettings> {
  const row = await getRow();
  if (row?.enabled && row.host && row.username && row.secret_ciphertext && canDecrypt(row.secret_ciphertext)) {
    return {
      enabled: true,
      host: row.host,
      port: row.port,
      tls: row.tls,
      user: row.username,
      password: decryptSecret(row.secret_ciphertext),
      pppoePrefix: row.pppoe_prefix || "pppoe-",
      readPppoe: row.read_pppoe,
      readInterfaces: row.read_interfaces,
      source: "db",
    };
  }
  if (envConfig.MIKROTIK_ENABLED && envConfig.MIKROTIK_HOST && envConfig.MIKROTIK_USER && envConfig.MIKROTIK_PASSWORD) {
    return {
      enabled: true,
      host: envConfig.MIKROTIK_HOST,
      port: envConfig.MIKROTIK_PORT,
      tls: envConfig.MIKROTIK_TLS,
      user: envConfig.MIKROTIK_USER,
      password: envConfig.MIKROTIK_PASSWORD,
      pppoePrefix: envConfig.MIKROTIK_PPPOE_PREFIX,
      readPppoe: true,
      readInterfaces: true,
      source: "env",
    };
  }
  return {
    enabled: false,
    host: row?.host ?? envConfig.MIKROTIK_HOST ?? "",
    port: row?.port ?? envConfig.MIKROTIK_PORT,
    tls: row?.tls ?? envConfig.MIKROTIK_TLS,
    user: row?.username ?? envConfig.MIKROTIK_USER ?? "",
    password: "",
    pppoePrefix: row?.pppoe_prefix ?? envConfig.MIKROTIK_PPPOE_PREFIX,
    readPppoe: row?.read_pppoe ?? true,
    readInterfaces: row?.read_interfaces ?? true,
    source: "none",
  };
}

export async function isMikrotikConfigured(): Promise<boolean> {
  const cfg = await resolveMikrotik();
  return cfg.enabled;
}

export interface SaveInput {
  enabled: boolean;
  host: string;
  port: number;
  tls: boolean;
  username: string;
  /** undefined = keep stored secret, "" = clear it */
  password?: string;
  pppoePrefix: string;
  readPppoe: boolean;
  readInterfaces: boolean;
  updatedBy: string;
}

export async function saveMikrotik(input: SaveInput): Promise<void> {
  const existing = await getRow();
  const secret =
    input.password === undefined
      ? existing?.secret_ciphertext ?? null
      : input.password === ""
        ? null
        : encryptSecret(input.password);
  const secretChanged = input.password !== undefined;

  await query(
    `INSERT INTO integration_configs
       (key, label, enabled, host, port, tls, username, secret_ciphertext, secret_updated_at, pppoe_prefix,
        read_pppoe, read_interfaces, updated_by, updated_at)
     VALUES ('mikrotik','MikroTik RouterOS', $1,$2,$3,$4,$5,$6,
             CASE WHEN $7 THEN now() ELSE NULL END, $8,$9,$10,$11, now())
     ON CONFLICT (key) DO UPDATE SET
       enabled = EXCLUDED.enabled, host = EXCLUDED.host, port = EXCLUDED.port, tls = EXCLUDED.tls,
       username = EXCLUDED.username,
       secret_ciphertext = EXCLUDED.secret_ciphertext,
       secret_updated_at = COALESCE(EXCLUDED.secret_updated_at, integration_configs.secret_updated_at),
       pppoe_prefix = EXCLUDED.pppoe_prefix, read_pppoe = EXCLUDED.read_pppoe,
       read_interfaces = EXCLUDED.read_interfaces, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [
      input.enabled, input.host, input.port, input.tls, input.username, secret,
      secretChanged, input.pppoePrefix, input.readPppoe, input.readInterfaces, input.updatedBy,
    ],
  );
}

export async function disableMikrotik(updatedBy: string): Promise<void> {
  await query(
    `INSERT INTO integration_configs (key, label, enabled, updated_by, updated_at)
     VALUES ('mikrotik','MikroTik RouterOS', false, $1, now())
     ON CONFLICT (key) DO UPDATE SET enabled = false, secret_ciphertext = null, secret_updated_at = now(),
       updated_by = $1, updated_at = now()`,
    [updatedBy],
  );
}

export async function recordTest(result: { ok: boolean; error?: string | null; latencyMs?: number | null }): Promise<void> {
  await query(
    `UPDATE integration_configs SET last_test_ok = $1, last_test_error = $2, last_test_latency_ms = $3, last_test_at = now()
      WHERE key = 'mikrotik'`,
    [result.ok, result.error ?? null, result.latencyMs ?? null],
  );
}

export async function recordSync(result: unknown): Promise<void> {
  await query(
    `UPDATE integration_configs SET last_sync_at = now(), last_sync_result = $1 WHERE key = 'mikrotik'`,
    [JSON.stringify(result)],
  );
}

/** Public view: never includes the secret or its ciphertext. */
export function publicRow(row: IntegrationRow | null) {
  if (!row) {
    return {
      key: "mikrotik", saved: false, enabled: false, host: null, port: 8728, tls: false,
      username: null, hasSecret: false, secretUpdatedAt: null, pppoePrefix: "pppoe-",
      readPppoe: true, readInterfaces: true, lastTestOk: null, lastTestAt: null, lastTestError: null,
      lastTestLatencyMs: null, lastSyncAt: null, lastSyncResult: null, updatedBy: null, updatedAt: null,
    };
  }
  return {
    key: row.key,
    saved: true,
    enabled: row.enabled,
    host: row.host,
    port: row.port,
    tls: row.tls,
    username: row.username,
    hasSecret: Boolean(row.secret_ciphertext),
    secretUpdatedAt: row.secret_updated_at,
    pppoePrefix: row.pppoe_prefix,
    readPppoe: row.read_pppoe,
    readInterfaces: row.read_interfaces,
    lastTestOk: row.last_test_ok,
    lastTestAt: row.last_test_at,
    lastTestError: row.last_test_error,
    lastTestLatencyMs: row.last_test_latency_ms,
    lastSyncAt: row.last_sync_at,
    lastSyncResult: row.last_sync_result,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}
