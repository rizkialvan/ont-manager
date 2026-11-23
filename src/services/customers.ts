import { one, query } from "../db/index.js";
import { conflict, notFound } from "../lib/errors.js";

export async function listCustomers(search?: string) {
  const params: unknown[] = [];
  let where = "";
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    where = `WHERE lower(c.name) LIKE $1 OR lower(c.code) LIKE $1 OR lower(coalesce(c.area,'')) LIKE $1`;
  }
  return query(
    `SELECT c.*, count(d.id)::int AS ont_count
       FROM customers c LEFT JOIN ont_devices d ON d.customer_id = c.id
       ${where}
       GROUP BY c.id ORDER BY c.name ASC LIMIT 500`,
    params,
  );
}

export async function createCustomer(input: {
  code: string; name: string; address?: string; area?: string; phone?: string; notes?: string;
}) {
  const exists = await one<{ id: string }>("SELECT id FROM customers WHERE code = $1", [input.code]);
  if (exists) throw conflict("code_exists", `Kode pelanggan ${input.code} sudah dipakai`);
  const rows = await query(
    `INSERT INTO customers (code, name, address, area, phone, notes)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [input.code, input.name, input.address ?? null, input.area ?? null, input.phone ?? null, input.notes ?? null],
  );
  return rows[0]!;
}

export async function updateCustomer(id: string, input: Record<string, string | undefined>) {
  const current = await one("SELECT * FROM customers WHERE id = $1", [id]);
  if (!current) throw notFound("Pelanggan tidak ditemukan");
  const rows = await query(
    `UPDATE customers SET
       code = COALESCE($2, code), name = COALESCE($3, name), address = COALESCE($4, address),
       area = COALESCE($5, area), phone = COALESCE($6, phone), notes = COALESCE($7, notes), updated_at = now()
     WHERE id = $1 RETURNING *`,
    [id, input.code ?? null, input.name ?? null, input.address ?? null, input.area ?? null, input.phone ?? null, input.notes ?? null],
  );
  return rows[0]!;
}

export async function assignCustomer(ontId: string, customerId: string | null) {
  if (customerId) {
    const c = await one("SELECT id FROM customers WHERE id = $1", [customerId]);
    if (!c) throw notFound("Pelanggan tidak ditemukan");
  }
  const rows = await query(
    "UPDATE ont_devices SET customer_id = $2, updated_at = now() WHERE id = $1 RETURNING id, customer_id",
    [ontId, customerId],
  );
  if (rows.length === 0) throw notFound("ONT tidak ditemukan");
  return rows[0]!;
}

export async function upsertMapping(input: {
  ontId: string; type: string; value: string; verified: boolean; notes?: string;
}) {
  const rows = await query(
    `INSERT INTO ont_mappings (ont_id, type, value, verified, verified_at, source, notes)
     VALUES ($1,$2,$3,$4,CASE WHEN $4 THEN now() ELSE NULL END,'manual',$5)
     ON CONFLICT (ont_id, type, value) DO UPDATE
       SET verified = EXCLUDED.verified, verified_at = EXCLUDED.verified_at, notes = EXCLUDED.notes
     RETURNING *`,
    [input.ontId, input.type, input.value, input.verified, input.notes ?? null],
  );
  return rows[0]!;
}

export async function deleteMapping(ontId: string, mappingId: string) {
  const rows = await query("DELETE FROM ont_mappings WHERE id = $1 AND ont_id = $2 RETURNING id", [mappingId, ontId]);
  if (rows.length === 0) throw notFound("Mapping tidak ditemukan");
}
