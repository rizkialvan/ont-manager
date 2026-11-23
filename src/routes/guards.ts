import type { FastifyInstance, FastifyRequest } from "fastify";
import { assertCsrf, readSession, requireUser, type SessionUser } from "../auth/session.js";
import { forbidden } from "../lib/errors.js";
import { can, type Permission } from "../auth/rbac.js";

export async function authenticate(req: FastifyRequest): Promise<SessionUser> {
  const user = await requireUser(req);
  assertCsrf(req, user);
  return user;
}

export function requirePermission(user: SessionUser, permission: Permission): void {
  if (!can(user.role, permission)) {
    throw forbidden(`Peran ${user.role} tidak memiliki izin ${permission}`);
  }
}

/** True when the account is limited to a fixed set of ONTs. */
export function isScoped(user: SessionUser): boolean {
  return user.ontScope === "assigned";
}

/**
 * Per-ONT authorization. Scoped accounts may only touch ONTs they are assigned to;
 * enforced on every read and write path, not just in the list query.
 */
export function assertOntAccess(user: SessionUser, ontId: string): void {
  if (!isScoped(user)) return;
  if (!user.ontIds.includes(ontId)) {
    throw forbidden("Akun ini hanya memiliki akses ke ONT yang ditugaskan kepadanya");
  }
}

/** For features that are network-wide by nature (dashboard, customer directory, settings). */
export function requireUnscoped(user: SessionUser, feature = "halaman ini"): void {
  if (isScoped(user)) {
    throw forbidden(`Akun dengan akses ONT terbatas tidak dapat membuka ${feature}`);
  }
}

/**
 * Plugin-wide guard for network-wide pages (dashboard, customers, settings, integrations).
 * Registered per route module, so routes inside that plugin refuse scoped sessions even if a
 * caller skips the UI and hits the API directly.
 */
export function denyScopedPlugin(app: FastifyInstance, feature: string): void {
  app.addHook("preHandler", async (req) => {
    const session = await readSession(req);
    if (session && isScoped(session)) {
      throw forbidden(`Akun dengan akses ONT terbatas tidak dapat membuka ${feature}`);
    }
  });
}

export function clientIp(req: FastifyRequest): string {
  const forwarded = req.headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (raw) return raw.split(",")[0]!.trim();
  return req.ip;
}
