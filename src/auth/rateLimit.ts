import { query } from "../db/index.js";

export interface RateRule {
  bucket: string;
  subject: string;
  max: number;
  windowSeconds: number;
}

export interface RateResult {
  allowed: boolean;
  retryAfterSeconds: number;
  used: number;
}

/** Records an attempt and reports whether the rule is still satisfied (DB-backed, cross-process). */
export async function consume(rule: RateRule): Promise<RateResult> {
  await query("INSERT INTO rate_events (bucket, subject) VALUES ($1,$2)", [rule.bucket, rule.subject]);
  const rows = await query<{ count: string; oldest: Date | null }>(
    `SELECT count(*)::text AS count, min(created_at) AS oldest
       FROM rate_events
      WHERE bucket = $1 AND subject = $2 AND created_at > now() - ($3 || ' seconds')::interval`,
    [rule.bucket, rule.subject, String(rule.windowSeconds)],
  );
  const used = Number(rows[0]?.count ?? 0);
  const oldest = rows[0]?.oldest ? new Date(rows[0].oldest).getTime() : Date.now();
  const allowed = used <= rule.max;
  const retry = allowed ? 0 : Math.max(1, Math.ceil((oldest + rule.windowSeconds * 1000 - Date.now()) / 1000));
  return { allowed, retryAfterSeconds: retry, used };
}

export async function recent(rule: Pick<RateRule, "bucket" | "subject" | "windowSeconds">): Promise<number> {
  const rows = await query<{ count: string }>(
    `SELECT count(*)::text AS count FROM rate_events
      WHERE bucket = $1 AND subject = $2 AND created_at > now() - ($3 || ' seconds')::interval`,
    [rule.bucket, rule.subject, String(rule.windowSeconds)],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function pruneOldEvents(days = 7): Promise<void> {
  await query(`DELETE FROM rate_events WHERE created_at < now() - ($1 || ' days')::interval`, [String(days)]);
}
