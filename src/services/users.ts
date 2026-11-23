import { one, query, withTransaction } from "../db/index.js";
import { hashPassword } from "../auth/password.js";
import { conflict, notFound } from "../lib/errors.js";

export type OntScope = "all" | "assigned";

export interface UserOntRow {
  id: string;
  email: string;
  name: string;
  role: string;
  enabled: boolean;
  must_change_password: boolean;
  ont_scope: OntScope;
  created_at: Date;
  last_login_at: Date | null;
  ont_ids: string[] | null;
  ont_count: number;
}

const USER_WITH_SCOPE = `
  SELECT u.id, u.email, u.name, u.role, u.enabled, u.must_change_password, u.ont_scope,
         u.created_at, u.last_login_at,
         COALESCE((SELECT array_agg(a.ont_id::text) FROM user_ont_assignments a WHERE a.user_id = u.id), '{}') AS ont_ids,
         (SELECT count(*)::int FROM user_ont_assignments a WHERE a.user_id = u.id) AS ont_count
    FROM users u`;

/** Users plus their ONT scope; ont_ids pre-fills the admin assignment picker. */
export async function listUsers(): Promise<UserOntRow[]> {
  return query<UserOntRow>(`${USER_WITH_SCOPE} ORDER BY u.email`);
}

export async function getUser(id: string): Promise<UserOntRow> {
  const row = await one<UserOntRow>(`${USER_WITH_SCOPE} WHERE u.id = $1`, [id]);
  if (!row) throw notFound("User tidak ditemukan");
  return row;
}

/** ONT assignments, with the labels the admin UI needs. */
export async function listUserOnts(userId: string) {
  return query(
    `SELECT d.id, d.acs_device_id, d.serial_number, d.wan_pppoe_username, d.model, d.manufacturer,
            c.name AS customer_name
       FROM user_ont_assignments a
       JOIN ont_devices d ON d.id = a.ont_id
       LEFT JOIN customers c ON c.id = d.customer_id
      WHERE a.user_id = $1
      ORDER BY d.wan_pppoe_username NULLS LAST, d.acs_device_id`,
    [userId],
  );
}

/**
 * Replaces the assignment set. Only existing ONT ids are stored, so a stale id in the UI cannot
 * silently widen or break a scope.
 */
async function replaceAssignments(
  userId: string,
  ontIds: string[],
): Promise<void> {
  const unique = [...new Set(ontIds)];
  await withTransaction(async (client) => {
    await client.query("DELETE FROM user_ont_assignments WHERE user_id = $1", [userId]);
    if (unique.length === 0) return;
    await client.query(
      `INSERT INTO user_ont_assignments (user_id, ont_id)
       SELECT $1, id FROM ont_devices WHERE id = ANY($2::uuid[])`,
      [userId, unique],
    );
  });
}

export async function createUser(input: {
  email: string;
  name: string;
  role: string;
  password: string;
  ontScope?: OntScope;
  ontIds?: string[];
}): Promise<UserOntRow> {
  const email = input.email.trim().toLowerCase();
  const exists = await one("SELECT id FROM users WHERE email = $1", [email]);
  if (exists) throw conflict("email_exists", "Email sudah terdaftar");
  const hash = await hashPassword(input.password);
  const scope: OntScope = input.ontScope ?? "all";
  const created = await withTransaction(async (client) => {
    const rows = await client.query<{ id: string }>(
      `INSERT INTO users (email, name, role, password_hash, must_change_password, ont_scope)
       VALUES ($1,$2,$3,$4,true,$5) RETURNING id`,
      [email, input.name, input.role, hash, scope],
    );
    return rows.rows[0]!.id;
  });
  if (scope === "assigned") await replaceAssignments(created, input.ontIds ?? []);
  return getUser(created);
}

export async function updateUser(
  id: string,
  input: { name?: string; role?: string; enabled?: boolean; password?: string; ontScope?: OntScope; ontIds?: string[] },
): Promise<UserOntRow> {
  const target = await one<{ id: string; role: string; ont_scope: OntScope; ont_ids: string[] | null }>(
    `SELECT u.id, u.role, u.ont_scope,
            COALESCE((SELECT array_agg(a.ont_id::text) FROM user_ont_assignments a WHERE a.user_id = u.id), '{}') AS ont_ids
       FROM users u WHERE u.id = $1`,
    [id],
  );
  if (!target) throw notFound("User tidak ditemukan");
  if (input.role && target.role === "admin" && input.role !== "admin") {
    const admins = await one<{ count: string }>("SELECT count(*)::text AS count FROM users WHERE role = 'admin' AND enabled");
    if (Number(admins?.count ?? 0) <= 1) throw conflict("last_admin", "Tidak dapat menurunkan peran admin terakhir");
  }
  const hash = input.password ? await hashPassword(input.password) : null;
  await query(
    `UPDATE users SET
       name = COALESCE($2, name), role = COALESCE($3, role), enabled = COALESCE($4, enabled),
       password_hash = COALESCE($5, password_hash),
       must_change_password = CASE WHEN $5 IS NULL THEN must_change_password ELSE true END,
       ont_scope = COALESCE($6, ont_scope),
       updated_at = now()
     WHERE id = $1`,
    [id, input.name ?? null, input.role ?? null, input.enabled ?? null, hash, input.ontScope ?? null],
  );
  if (input.ontIds !== undefined) {
    const beforeIds = [...(target.ont_ids ?? [])].sort().join(",");
    const afterIds = [...new Set(input.ontIds)].sort().join(",");
    const scopeChanged = input.ontScope !== undefined && input.ontScope !== target.ont_scope;
    await replaceAssignments(id, input.ontIds);
    // A real scope change must take effect now, not on the next login; an unchanged save must not
    // log the user out just because the admin opened and closed the dialog.
    if (scopeChanged || beforeIds !== afterIds) {
      await query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [id]);
    }
  }
  return getUser(id);
}

export async function changeOwnPassword(userId: string, newPassword: string) {
  const hash = await hashPassword(newPassword);
  await query("UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now() WHERE id = $1", [userId, hash]);
  await query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
}