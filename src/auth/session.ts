import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { query, one } from "../db/index.js";
import { newToken, sha256, safeEqual } from "../lib/ids.js";
import { unauthorized } from "../lib/errors.js";
import type { Role } from "./rbac.js";

export const SESSION_COOKIE = "ont_session";
export const CSRF_COOKIE = "ont_csrf";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
  sessionId: string;
  csrfToken: string;
  /** 'all' = semua ONT; 'assigned' = hanya ontIds. */
  ontScope: "all" | "assigned";
  ontIds: string[];
}

interface SessionRow {
  id: string;
  user_id: string;
  csrf_token: string;
  email: string;
  name: string;
  role: Role;
  enabled: boolean;
  must_change_password: boolean;
  ont_scope: "all" | "assigned";
  ont_ids: string[] | null;
  last_seen_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

export async function createSession(
  userId: string,
  meta: { ip?: string; userAgent?: string },
): Promise<{ token: string; csrfToken: string; expiresAt: Date }> {
  const token = newToken(32);
  const csrfToken = newToken(24);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3600_000);
  await query(
    `INSERT INTO sessions (user_id, token_hash, csrf_token, ip, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [userId, sha256(token), csrfToken, meta.ip ?? null, (meta.userAgent ?? "").slice(0, 300), expiresAt],
  );
  return { token, csrfToken, expiresAt };
}

export function setSessionCookies(reply: FastifyReply, token: string, csrfToken: string, expiresAt: Date): void {
  const secure = config.SESSION_COOKIE_SECURE;
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure,
    expires: expiresAt,
  });
  reply.setCookie(CSRF_COOKIE, csrfToken, {
    path: "/",
    httpOnly: false,
    sameSite: "lax",
    secure,
    expires: expiresAt,
  });
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
  reply.clearCookie(CSRF_COOKIE, { path: "/" });
}

export async function readSession(req: FastifyRequest): Promise<SessionUser | null> {
  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const row = await one<SessionRow>(
    `SELECT s.id, s.user_id, s.csrf_token, s.last_seen_at, s.expires_at, s.revoked_at,
            u.email, u.name, u.role, u.enabled, u.must_change_password, u.ont_scope,
            COALESCE((SELECT array_agg(a.ont_id::text) FROM user_ont_assignments a WHERE a.user_id = u.id), '{}') AS ont_ids
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1`,
    [sha256(raw)],
  );
  if (!row) return null;
  if (row.revoked_at || !row.enabled) return null;
  const now = Date.now();
  if (row.expires_at.getTime() < now) return null;
  if (now - row.last_seen_at.getTime() > config.SESSION_IDLE_MINUTES * 60_000) return null;
  // Touch at most once per minute to keep write load low.
  if (now - row.last_seen_at.getTime() > 60_000) {
    await query("UPDATE sessions SET last_seen_at = now() WHERE id = $1", [row.id]);
  }
  return {
    id: row.user_id,
    email: row.email,
    name: row.name,
    role: row.role,
    mustChangePassword: row.must_change_password,
    sessionId: row.id,
    csrfToken: row.csrf_token,
    ontScope: row.ont_scope ?? "all",
    ontIds: row.ont_ids ?? [],
  };
}

export async function requireUser(req: FastifyRequest): Promise<SessionUser> {
  const user = await readSession(req);
  if (!user) throw unauthorized();
  return user;
}

export function assertCsrf(req: FastifyRequest, user: SessionUser): void {
  const method = req.method.toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return;
  const header = req.headers["x-csrf-token"];
  const provided = Array.isArray(header) ? header[0] : header;
  if (!provided || !safeEqual(provided, user.csrfToken)) {
    const err = new Error("Token CSRF tidak valid. Muat ulang halaman.") as Error & { statusCode?: number; code?: string };
    err.statusCode = 403;
    err.code = "csrf_invalid";
    throw err;
  }
}

export async function revokeSession(sessionId: string): Promise<void> {
  await query("UPDATE sessions SET revoked_at = now() WHERE id = $1", [sessionId]);
}

export async function revokeAllSessions(userId: string): Promise<void> {
  await query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
}
