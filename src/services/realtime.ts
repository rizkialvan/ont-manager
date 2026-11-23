import { config } from "../config.js";
import { query } from "../db/index.js";
import { listInterfaces, pppoeInterfaceName } from "../integrations/mikrotik/adapter.js";
import { resolveMikrotik } from "../integrations/mikrotik/config.js";

/**
 * Live traffic for PPPoE customers.
 *
 * Why not just lower the 180 s sampler: writing a row per customer every few seconds
 * would explode the table (100 customers × 1/min = 144k rows/day) and the router would be
 * hammered. Instead the API keeps a short-lived snapshot in memory, reads the router at most
 * once per TTL, and derives rates from counter deltas between snapshots. History stays on the
 * slow sampler in the worker.
 */

export interface LiveRate {
  ontId: string;
  pppoe: string;
  rxBps: number | null;
  txBps: number | null;
  rxBytes: number | null;
  txBytes: number | null;
  interfaceName: string | null;
  updatedAt: string;
}

export interface LiveSnapshotResult {
  available: boolean;
  reason: string | null;
  source: "mikrotik";
  ttlSeconds: number;
  sampledAt: string | null;
  ageMs: number | null;
  rates: LiveRate[];
  totals: { rxBps: number; txBps: number; sessions: number };
}

interface Counter {
  rx: number | null;
  tx: number | null;
  at: number;
}

interface CacheState {
  at: number;
  sampledAt: string;
  rates: LiveRate[];
}

let cache: CacheState | null = null;
let previous = new Map<string, Counter>();
let inflight: Promise<CacheState> | null = null;

/** Pure helper: bytes delta → bits per second, null when the counter is missing or rolled back. */
export function rateFromDelta(
  prev: { rx: number | null; tx: number | null; at: number } | undefined,
  curr: { rx: number | null; tx: number | null; at: number },
): { rxBps: number | null; txBps: number | null } {
  if (!prev) return { rxBps: null, txBps: null };
  const seconds = (curr.at - prev.at) / 1000;
  if (seconds <= 0.2) return { rxBps: null, txBps: null };
  const calc = (a: number | null, b: number | null): number | null => {
    if (a === null || b === null) return null;
    if (b < a) return null; // counter reset / wrap
    return Math.round(((b - a) * 8) / seconds);
  };
  return { rxBps: calc(prev.rx, curr.rx), txBps: calc(prev.tx, curr.tx) };
}

async function mappedOnts(): Promise<Array<{ id: string; pppoe: string }>> {
  return query<{ id: string; pppoe: string }>(
    `SELECT id, wan_pppoe_username AS pppoe FROM ont_devices
      WHERE wan_pppoe_username IS NOT NULL AND wan_pppoe_username <> ''`,
  );
}

async function sampleOnce(): Promise<CacheState> {
  const cfg = await resolveMikrotik();
  if (!cfg.enabled) {
    return { at: Date.now(), sampledAt: new Date().toISOString(), rates: [] };
  }
  const [onts, interfaces] = await Promise.all([mappedOnts(), listInterfaces(cfg)]);
  const byName = new Map(interfaces.map((i) => [i.name, i]));
  const now = Date.now();
  const rates: LiveRate[] = [];

  for (const ont of onts) {
    const ifName = pppoeInterfaceName(cfg.pppoePrefix, ont.pppoe);
    const iface = byName.get(ifName);
    // Internal convention: rx = customer download (router tx-byte), tx = customer upload (router rx-byte).
    const curr = { rx: iface?.txByte ?? null, tx: iface?.rxByte ?? null, at: now };
    const prev = previous.get(ont.pppoe);
    // First sighting of a counter cannot produce a rate; keep it as baseline.
    const delta = rateFromDelta(prev, curr);
    previous.set(ont.pppoe, curr);
    rates.push({
      ontId: ont.id,
      pppoe: ont.pppoe,
      rxBps: delta.rxBps,
      txBps: delta.txBps,
      rxBytes: curr.rx,
      txBytes: curr.tx,
      interfaceName: iface ? ifName : null,
      updatedAt: new Date(now).toISOString(),
    });
  }

  // Drop counters for customers no longer present to keep the map bounded.
  const live = new Set(onts.map((o) => o.pppoe));
  for (const key of previous.keys()) if (!live.has(key)) previous.delete(key);

  return { at: now, sampledAt: new Date(now).toISOString(), rates };
}

export async function getLiveTraffic(opts: { force?: boolean } = {}): Promise<LiveSnapshotResult> {
  const cfg = await resolveMikrotik();
  if (!cfg.enabled) {
    return {
      available: false,
      reason: "MikroTik belum dikonfigurasi — trafik realtime tidak tersedia",
      source: "mikrotik",
      ttlSeconds: config.REALTIME_TTL_SECONDS,
      sampledAt: null,
      ageMs: null,
      rates: [],
      totals: { rxBps: 0, txBps: 0, sessions: 0 },
    };
  }

  const fresh = cache && Date.now() - cache.at < config.REALTIME_TTL_SECONDS * 1000;
  if (fresh && !opts.force) return toResult(cache!);

  try {
    if (!inflight) inflight = sampleOnce();
    const snapshot = await inflight;
    cache = snapshot;
    return toResult(snapshot);
  } catch (err) {
    const staleAge = cache ? Date.now() - cache.at : null;
    if (cache && staleAge !== null && staleAge < config.REALTIME_MAX_AGE_SECONDS * 1000) {
      // Serve slightly stale data rather than an error storm while the router reconnects.
      return { ...toResult(cache), reason: `Data sedikit tertunda: ${(err as Error).message}` };
    }
    return {
      available: false,
      reason: (err as Error).message,
      source: "mikrotik",
      ttlSeconds: config.REALTIME_TTL_SECONDS,
      sampledAt: cache?.sampledAt ?? null,
      ageMs: staleAge,
      rates: [],
      totals: { rxBps: 0, txBps: 0, sessions: 0 },
    };
  } finally {
    inflight = null;
  }
}

function toResult(state: CacheState): LiveSnapshotResult {
  const totals = state.rates.reduce(
    (acc, r) => ({ rxBps: acc.rxBps + (r.rxBps ?? 0), txBps: acc.txBps + (r.txBps ?? 0) }),
    { rxBps: 0, txBps: 0 },
  );
  return {
    available: true,
    reason: null,
    source: "mikrotik",
    ttlSeconds: config.REALTIME_TTL_SECONDS,
    sampledAt: state.sampledAt,
    ageMs: Date.now() - state.at,
    rates: state.rates,
    totals: { ...totals, sessions: state.rates.length },
  };
}

/** Test hook: forget cached counters. */
export function resetRealtimeCache(): void {
  cache = null;
  previous = new Map();
  inflight = null;
}
