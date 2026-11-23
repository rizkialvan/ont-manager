import net from "node:net";
import { RouterOSAPI } from "node-routeros-v2";
import type { MikrotikSettings } from "./config.js";

/**
 * RouterOS adapter.
 *
 * Transport: node-routeros-v2 (MIT) — maintained continuation of the most used
 * RouterOS API library for Node (`node-routeros`, ~8k weekly downloads), compatible
 * with RouterOS v6.43+ including v7 (plain login) and api-ssl.
 *
 * Safety: this layer refuses any command outside a read-only allowlist, so a bug in
 * a caller cannot turn telemetry into a configuration write.
 */

const READ_ONLY_COMMANDS = new Set([
  "/system/resource/print",
  "/system/identity/print",
  "/system/clock/print",
  "/interface/print",
  "/ppp/active/print",
  "/ppp/secret/print",
  "/queue/simple/print",
  "/ip/address/print",
]);

export type RouterOsRow = Record<string, string>;

/** Exposed for tests and for callers that want to assert intent before connecting. */
export function isReadOnlyCommand(command: string): boolean {
  return READ_ONLY_COMMANDS.has(command);
}

export class RouterOsError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface ProbeResult {
  ok: boolean;
  code?: string;
  error?: string;
  identity: string | null;
  version: string | null;
  board: string | null;
  uptime: string | null;
  latencyMs: number | null;
}

export interface PppoeSession {
  username: string;
  address: string | null;
  uptime: string | null;
  callerId: string | null;
  interfaceName: string | null;
  /** Bytes sent TO the customer (RouterOS `tx-byte`). This is the customer's download. */
  downBytes: number | null;
  /** Bytes received FROM the customer (RouterOS `rx-byte`). This is the customer's upload. */
  upBytes: number | null;
  running: boolean;
}

interface Connection {
  write: (command: string, args?: string[]) => Promise<RouterOsRow[]>;
  close: () => void;
}

function describeError(err: unknown): { code: string; message: string } {
  const e = err as Error & { errno?: string; code?: string };
  const raw = e?.message ?? String(err);
  const errno = e?.errno ?? e?.code ?? "";
  if (/ECONNREFUSED/.test(errno) || /ECONNREFUSED/.test(raw)) {
    return { code: "econnrefused", message: "Koneksi ditolak — port API mungkin tertutup atau /ip service api tidak aktif." };
  }
  if (/ETIMEDOUT|timeout/i.test(errno) || /timeout/i.test(raw)) {
    return { code: "timeout", message: "Timeout — router tidak merespons (ACL/firewall atau host salah)." };
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(errno)) {
    return { code: "dns", message: "Host tidak ditemukan." };
  }
  if (/ECONNRESET/i.test(errno) || /ECONNRESET/i.test(raw)) {
    return { code: "econnreset", message: "Koneksi diputus router — cek protokol/port (api 8728 vs api-ssl 8729)." };
  }
  if (/cannot log in|invalid user|username or password is invalid|not logged in|login refused/i.test(raw)) {
    return { code: "auth_failed", message: "Login ditolak — periksa user/password dan policy (api, read, test)." };
  }
  if (/too many|blocked/i.test(raw)) {
    return { code: "blocked", message: "Router memblokir percobaan login (hacking attempt protection). Tunggu beberapa menit." };
  }
  if (/certificate|self.signed|altname|SSL/i.test(raw)) {
    return { code: "tls", message: "Kegagalan TLS — sertifikat router tidak dipercaya; nonaktifkan TLS jika memakai port 8728." };
  }
  return { code: "error", message: raw.slice(0, 300) };
}

function codeFromErrno(err: NodeJS.ErrnoException): { code: string; message: string } {
  switch (err.code) {
    case "ECONNREFUSED":
      return { code: "econnrefused", message: "Koneksi ditolak — port API tertutup atau /ip service api tidak aktif." };
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return { code: "unreachable", message: "Host tidak dapat dijangkau dari jaringan aplikasi." };
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return { code: "dns", message: "Host tidak ditemukan." };
    case "ETIMEDOUT":
      return { code: "timeout", message: "Timeout menyambung ke router (ACL/firewall?)." };
    default:
      return { code: "network", message: err.message || `Kesalahan jaringan (${err.code ?? "unknown"})` };
  }
}

/**
 * Opens and immediately closes a TCP connection so connection problems are reported
 * with an accurate reason instead of the library's opaque "error".
 */
function preflightTcp(host: string, port: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (err?: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) {
        const d = codeFromErrno(err);
        reject(new RouterOsError(d.code, d.message));
      } else {
        resolve();
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish());
    socket.once("timeout", () => finish(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }) as NodeJS.ErrnoException));
    socket.once("error", (err) => finish(err));
  });
}

async function open(cfg: MikrotikSettings, timeoutMs: number): Promise<Connection> {
  await preflightTcp(cfg.host, cfg.port, Math.min(timeoutMs, 5000));
  const api = new RouterOSAPI({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    timeout: timeoutMs,
    tls: cfg.tls ? { rejectUnauthorized: false } : undefined,
  });

  const timer = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new RouterOsError("timeout", "Timeout saat menyambung ke RouterOS")), timeoutMs + 2000);
  });
  try {
    await Promise.race([api.connect(), timer]);
  } catch (err) {
    try { api.close(); } catch { /* ignore */ }
    const d = describeError(err);
    throw new RouterOsError(d.code, d.message);
  }

  const conn: Connection = {
    write: async (command, args = []) => {
      if (!READ_ONLY_COMMANDS.has(command)) {
        throw new RouterOsError("command_not_allowed", `Perintah ${command} tidak termasuk allowlist read-only`);
      }
      const rows = (await api.write(command, args)) as unknown[];
      return rows.filter((r): r is RouterOsRow => typeof r === "object" && r !== null) as RouterOsRow[];
    },
    close: () => {
      try { api.close(); } catch { /* ignore */ }
    },
  };
  return conn;
}

function toInt(v: string | undefined): number | null {
  if (v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function pppoeInterfaceName(prefix: string, username: string): string {
  return `<${prefix}${username}>`;
}

/** Connectivity + identity check. Never throws; always reports a reason. */
export async function probe(cfg: MikrotikSettings, timeoutMs = 8000): Promise<ProbeResult> {
  if (!cfg.enabled || !cfg.host || !cfg.user) {
    return {
      ok: false, code: "not_configured", error: "MikroTik belum dikonfigurasi",
      identity: null, version: null, board: null, uptime: null, latencyMs: null,
    };
  }
  const started = Date.now();
  let conn: Connection | null = null;
  try {
    conn = await open(cfg, timeoutMs);
    const [identity, resource] = await Promise.all([
      conn.write("/system/identity/print"),
      conn.write("/system/resource/print"),
    ]);
    return {
      ok: true,
      identity: identity[0]?.["name"] ?? null,
      version: resource[0]?.["version"] ?? null,
      board: resource[0]?.["board-name"] ?? null,
      uptime: resource[0]?.["uptime"] ?? null,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    const e = err as RouterOsError;
    const d = e instanceof RouterOsError ? { code: e.code, message: e.message } : describeError(err);
    return {
      ok: false, code: d.code, error: d.message,
      identity: null, version: null, board: null, uptime: null, latencyMs: Date.now() - started,
    };
  } finally {
    conn?.close();
  }
}

export interface InterfaceCounters {
  name: string;
  rxByte: number | null;
  txByte: number | null;
  running: boolean;
}

export async function listInterfaces(cfg: MikrotikSettings, conn?: Connection): Promise<InterfaceCounters[]> {
  const own = conn ?? (await open(cfg, 8000));
  try {
    const rows = await own.write("/interface/print", ["=.proplist=name,type,running,rx-byte,tx-byte"]);
    return rows
      .filter((r) => typeof r["name"] === "string")
      .map((r) => ({
        name: r["name"]!,
        rxByte: toInt(r["rx-byte"]),
        txByte: toInt(r["tx-byte"]),
        running: r["running"] === "true",
      }));
  } finally {
    if (!conn) own.close();
  }
}

export interface SampleResult {
  sessions: PppoeSession[];
  sampledAt: string;
  source: "mikrotik";
}

/**
 * Active PPPoE sessions joined with the dynamic interface byte counters.
 * The dynamic interface for a session is named `<pppoe-USERNAME>` on RouterOS.
 */
export async function samplePppoe(cfg: MikrotikSettings, timeoutMs = 8000): Promise<SampleResult> {
  const conn = await open(cfg, timeoutMs);
  try {
    const [active, interfaces] = await Promise.all([
      conn.write("/ppp/active/print"),
      listInterfaces(cfg, conn),
    ]);
    const byName = new Map(interfaces.map((i) => [i.name, i]));
    const sessions: PppoeSession[] = active
      .filter((r) => typeof r["name"] === "string")
      .map((r) => {
        const username = r["name"]!;
        const ifName = pppoeInterfaceName(cfg.pppoePrefix, username);
        const iface = byName.get(ifName) ?? null;
        return {
          username,
          address: r["address"] ?? null,
          uptime: r["uptime"] ?? null,
          callerId: r["caller-id"] ?? null,
          interfaceName: iface ? ifName : null,
          // RouterOS counts from the router's point of view:
          //   tx-byte = bytes transmitted to the client  → customer download
          //   rx-byte = bytes received from the client   → customer upload
          downBytes: iface?.txByte ?? null,
          upBytes: iface?.rxByte ?? null,
          running: iface?.running ?? true,
        };
      });
    return { sessions, sampledAt: new Date().toISOString(), source: "mikrotik" };
  } finally {
    conn.close();
  }
}

/** Test + preview used by the integration page: identity plus a bounded session list. */
export async function preview(cfg: MikrotikSettings, limit = 25): Promise<{
  probe: ProbeResult;
  sessions: PppoeSession[];
  interfaces: number;
  error?: string;
}> {
  const probeResult = await probe(cfg);
  if (!probeResult.ok) return { probe: probeResult, sessions: [], interfaces: 0 };
  try {
    const sample = await samplePppoe(cfg);
    return {
      probe: probeResult,
      sessions: sample.sessions.slice(0, limit),
      interfaces: sample.sessions.length,
    };
  } catch (err) {
    const e = err as RouterOsError;
    return { probe: probeResult, sessions: [], interfaces: 0, error: e.message };
  }
}
