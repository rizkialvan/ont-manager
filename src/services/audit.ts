import type { PoolClient } from "pg";
import { pool } from "../db/index.js";
import { redact } from "../lib/redact.js";
import type { SessionUser } from "../auth/session.js";

export interface AuditInput {
  actor: Pick<SessionUser, "id" | "email"> | { id: null; email: string };
  action: string;
  targetType?: string;
  targetId?: string;
  targetLabel?: string;
  before?: unknown;
  after?: unknown;
  result?: "ok" | "denied" | "error";
  ip?: string;
  userAgent?: string;
}

export async function writeAudit(input: AuditInput, client?: PoolClient): Promise<void> {
  const exec = client ? client.query.bind(client) : pool.query.bind(pool);
  const sql = `INSERT INTO audit_logs
      (actor_id, actor_email, action, target_type, target_id, target_label, before, after, result, ip, user_agent)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`;
  const params = [
    input.actor.id,
    input.actor.email,
    input.action,
    input.targetType ?? null,
    input.targetId ?? null,
    input.targetLabel ?? null,
    input.before === undefined ? null : JSON.stringify(redact(input.before)),
    input.after === undefined ? null : JSON.stringify(redact(input.after)),
    input.result ?? "ok",
    input.ip ?? null,
    (input.userAgent ?? "").slice(0, 300) || null,
  ];
  await exec(sql, params);
}
