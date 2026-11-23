import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { config } from "../config.js";
import { one, query } from "../db/index.js";
import { dummyVerify, hashPassword, passwordPolicyError, verifyPassword } from "../auth/password.js";
import {
  clearSessionCookies, createSession, readSession, requireUser, revokeSession, setSessionCookies,
} from "../auth/session.js";
import { consume } from "../auth/rateLimit.js";
import { writeAudit } from "../services/audit.js";
import { badRequest, tooMany, unauthorized } from "../lib/errors.js";
import { authenticate, clientIp } from "./guards.js";
import { landingPath } from "../domain/scope.js";

const loginSchema = z.object({
  email: z.string().min(3).max(200),
  password: z.string().min(1).max(200),
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/auth/login", async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw badRequest("invalid_body", "Email dan password wajib diisi");
    const email = parsed.data.email.trim().toLowerCase();
    const ip = clientIp(req);

    const limit = await consume({
      bucket: "login",
      subject: `${ip}`,
      max: config.LOGIN_MAX_ATTEMPTS,
      windowSeconds: config.LOGIN_WINDOW_MINUTES * 60,
    });
    if (!limit.allowed) {
      await writeAudit({
        actor: { id: null, email },
        action: "auth.login.blocked",
        result: "denied",
        ip,
        userAgent: req.headers["user-agent"] as string | undefined,
      });
      throw tooMany(`Terlalu banyak percobaan login. Coba lagi dalam ${limit.retryAfterSeconds} detik.`);
    }

    const user = await one<{ id: string; email: string; name: string; role: "admin" | "technician" | "operator" | "viewer"; password_hash: string; enabled: boolean; must_change_password: boolean; ont_scope: "all" | "assigned" }>(
      "SELECT id, email, name, role, password_hash, enabled, must_change_password, ont_scope FROM users WHERE email = $1",
      [email],
    );

    if (!user) {
      await dummyVerify(parsed.data.password);
      await recordAttempt(email, ip, false);
      await writeAudit({ actor: { id: null, email }, action: "auth.login.failed", result: "denied", ip });
      throw unauthorized("Email atau password salah");
    }
    if (!user.enabled) {
      await recordAttempt(email, ip, false);
      await writeAudit({ actor: { id: user.id, email }, action: "auth.login.disabled", result: "denied", ip });
      throw unauthorized("Akun dinonaktifkan");
    }
    const ok = await verifyPassword(parsed.data.password, user.password_hash);
    if (!ok) {
      await recordAttempt(email, ip, false);
      await writeAudit({ actor: { id: user.id, email }, action: "auth.login.failed", result: "denied", ip });
      throw unauthorized("Email atau password salah");
    }

    const session = await createSession(user.id, { ip, userAgent: req.headers["user-agent"] as string | undefined });
    setSessionCookies(reply, session.token, session.csrfToken, session.expiresAt);
    await query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]);
    await recordAttempt(email, ip, true);
    await writeAudit({
      actor: { id: user.id, email: user.email },
      action: "auth.login.success",
      targetType: "user",
      targetId: user.id,
      ip,
      userAgent: req.headers["user-agent"] as string | undefined,
    });
    return {
      user: {
        id: user.id, email: user.email, name: user.name, role: user.role,
        mustChangePassword: user.must_change_password,
        ...(await scopeOf(user.id, user.ont_scope ?? "all")),
      },
      csrfToken: session.csrfToken,
    };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const user = await authenticate(req);
    await revokeSession(user.sessionId);
    clearSessionCookies(reply);
    await writeAudit({ actor: user, action: "auth.logout", ip: clientIp(req) });
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => {
    const user = await readSession(req);
    if (!user) throw unauthorized();
    return {
      user: {
        id: user.id, email: user.email, name: user.name, role: user.role,
        mustChangePassword: user.mustChangePassword,
        ontScope: user.ontScope,
        ontIds: user.ontIds,
        landingPath: landingPath(user.ontScope, user.ontIds),
      },
      csrfToken: user.csrfToken,
    };
  });

  app.post("/api/auth/password", async (req) => {
    const user = await authenticate(req);
    const schema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) throw badRequest("invalid_body", "Password lama dan baru wajib diisi");
    const row = await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!row || !(await verifyPassword(parsed.data.currentPassword, row.password_hash))) {
      throw badRequest("wrong_password", "Password lama tidak sesuai");
    }
    const policy = passwordPolicyError(parsed.data.newPassword);
    if (policy) throw badRequest("weak_password", policy);
    const hash = await hashPassword(parsed.data.newPassword);
    await query("UPDATE users SET password_hash = $1, must_change_password = false, updated_at = now() WHERE id = $2", [hash, user.id]);
    await query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL", [user.id, user.sessionId]);
    await writeAudit({ actor: user, action: "auth.password.changed", targetType: "user", targetId: user.id, ip: clientIp(req) });
    return { ok: true };
  });
}

async function recordAttempt(email: string, ip: string, success: boolean): Promise<void> {
  await query("INSERT INTO login_attempts (email, ip, success) VALUES ($1,$2,$3)", [email, ip, success]);
}

/** Where the SPA should land after login: a scoped account goes straight to its own ONT. */
async function scopeOf(userId: string, scope: "all" | "assigned") {
  if (scope !== "assigned") return { ontScope: scope, ontIds: [] as string[], landingPath: "/" };
  const rows = await query<{ ont_id: string }>(
    "SELECT ont_id::text AS ont_id FROM user_ont_assignments WHERE user_id = $1 ORDER BY created_at",
    [userId],
  );
  const ontIds = rows.map((r) => r.ont_id);
  return { ontScope: scope, ontIds, landingPath: landingPath(scope, ontIds) };
}
