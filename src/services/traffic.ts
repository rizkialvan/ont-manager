import { config } from "../config.js";
import { query } from "../db/index.js";
import { samplePppoe } from "../integrations/mikrotik/adapter.js";
import { isMikrotikConfigured, resolveMikrotik } from "../integrations/mikrotik/config.js";

export interface TrafficPoint {
  recorded_at: string;
  rx_bps: number | null;
  tx_bps: number | null;
  rx_bytes: number | null;
  tx_bytes: number | null;
  interval_seconds: number | null;
  source: string;
}

/** Counter rollback, wrap or a reset ONT reboot → rate is unknown for that interval. */
export function computeRate(prev: number | null, curr: number | null, seconds: number | null): number | null {
  if (prev === null || curr === null || !seconds || seconds <= 0) return null;
  if (curr < prev) return null;
  return Math.round(((curr - prev) * 8) / seconds);
}

/** Rates need a sane interval; shorter gaps (e.g. right after a container restart) produce spikes. */
export const MIN_RATE_INTERVAL_SECONDS = 30;

export async function recordMikrotikSamples(): Promise<{ sessions: number; recorded: number; errors: string[] }> {
  const cfg = await resolveMikrotik();
  if (!cfg.enabled) return { sessions: 0, recorded: 0, errors: ["MikroTik belum dikonfigurasi"] };
  const errors: string[] = [];
  let sample;
  try {
    sample = await samplePppoe(cfg);
  } catch (err) {
    return { sessions: 0, recorded: 0, errors: [(err as Error).message] };
  }

  let recorded = 0;
  for (const session of sample.sessions) {
    const ont = await query<{ id: string }>(
      `SELECT d.id FROM ont_devices d
        WHERE d.wan_pppoe_username = $1
           OR EXISTS (SELECT 1 FROM ont_mappings m WHERE m.ont_id = d.id AND m.type = 'pppoe' AND lower(m.value) = lower($1))
        LIMIT 1`,
      [session.username],
    );
    const ontId = ont[0]?.id;
    if (!ontId) continue;

    const prev = await query<{ rx_bytes: string | null; tx_bytes: string | null; recorded_at: Date }>(
      `SELECT rx_bytes, tx_bytes, recorded_at FROM traffic_samples
        WHERE ont_id = $1 AND source = 'mikrotik' ORDER BY recorded_at DESC LIMIT 1`,
      [ontId],
    );
    const prevRow = prev[0];
    const prevAt = prevRow ? new Date(prevRow.recorded_at).getTime() : null;
    const intervalRaw = prevAt ? Math.max(1, Math.round((Date.now() - prevAt) / 1000)) : null;
    const interval = intervalRaw !== null && intervalRaw >= MIN_RATE_INTERVAL_SECONDS ? intervalRaw : null;
    // rx_bytes column = customer download, tx_bytes = customer upload.
    const downPrev = prevRow?.rx_bytes !== null && prevRow?.rx_bytes !== undefined ? Number(prevRow.rx_bytes) : null;
    const upPrev = prevRow?.tx_bytes !== null && prevRow?.tx_bytes !== undefined ? Number(prevRow.tx_bytes) : null;

    await query(
      `INSERT INTO traffic_samples (ont_id, source, scope, rx_bps, tx_bps, rx_bytes, tx_bytes, interval_seconds)
       VALUES ($1,'mikrotik',$2,$3,$4,$5,$6,$7)`,
      [
        ontId,
        `pppoe:${session.username}`,
        computeRate(downPrev, session.downBytes, interval),
        computeRate(upPrev, session.upBytes, interval),
        session.downBytes,
        session.upBytes,
        interval,
      ],
    );
    recorded += 1;
  }
  return { sessions: sample.sessions.length, recorded, errors };
}

export async function pruneTraffic(): Promise<void> {
  await query(`DELETE FROM traffic_samples WHERE recorded_at < now() - ($1 || ' hours')::interval`, [
    String(config.TRAFFIC_RETENTION_HOURS),
  ]);
}

export async function getTraffic(ontId: string, hours = 6) {
  const rows = await query<{ recorded_at: Date; rx_bps: string | null; tx_bps: string | null; rx_bytes: string | null; tx_bytes: string | null; interval_seconds: number | null; source: string; scope: string }>(
    `SELECT recorded_at, rx_bps, tx_bps, rx_bytes, tx_bytes, interval_seconds, source, scope
       FROM traffic_samples
      WHERE ont_id = $1 AND recorded_at > now() - ($2 || ' hours')::interval
      ORDER BY recorded_at ASC`,
    [ontId, String(hours)],
  );

  const points: TrafficPoint[] = rows.map((r) => ({
    recorded_at: new Date(r.recorded_at).toISOString(),
    rx_bps: r.rx_bps === null ? null : Number(r.rx_bps),
    tx_bps: r.tx_bps === null ? null : Number(r.tx_bps),
    rx_bytes: r.rx_bytes === null ? null : Number(r.rx_bytes),
    tx_bytes: r.tx_bytes === null ? null : Number(r.tx_bytes),
    interval_seconds: r.interval_seconds,
    source: r.source,
  }));

  const latest = points.length ? points[points.length - 1]! : null;
  const ont = await query<{ wan_pppoe_username: string | null }>(
    "SELECT wan_pppoe_username FROM ont_devices WHERE id = $1",
    [ontId],
  );
  const mapped = ont[0]?.wan_pppoe_username ?? null;

  let reason: string | null = null;
  if (!(await isMikrotikConfigured())) reason = "MikroTik belum dikonfigurasi — data bandwidth tidak tersedia";
  else if (!mapped) reason = "ONT belum memiliki mapping PPPoE — trafik tidak dapat diatribusikan";
  else if (points.length === 0) reason = "Belum ada sampel trafik untuk perangkat ini";

  return {
    ontId,
    available: reason === null,
    reason,
    source: "mikrotik.pppoe-interface",
    scope: mapped ? `pppoe:${mapped}` : null,
    definition:
      "Counter byte interface PPPoE dinamis pada MikroTik. Rate = (Δbyte × 8) / interval sampel. Nilai kosong berarti counter reset atau sampel belum tersedia.",
    points,
    latest,
    intervalSeconds: config.TRAFFIC_INTERVAL_SECONDS,
    retentionHours: config.TRAFFIC_RETENTION_HOURS,
  };
}
