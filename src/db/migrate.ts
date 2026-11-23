import { pool, query } from "./index.js";
import { SCHEMA_SQL } from "./schema.js";
import { INTEGRATION_SCHEMA } from "./schema-integrations.js";
import { PROFILES } from "./seed-profiles.js";
import { hashPassword, passwordPolicyError } from "../auth/password.js";
import { config } from "../config.js";

export async function migrate(): Promise<void> {
  await pool.query(SCHEMA_SQL);
  await pool.query(INTEGRATION_SCHEMA);
  for (const p of PROFILES) {
    await query(
      `INSERT INTO capability_profiles (key, label, vendor, product_class, tr_root, slot_hints, feature_hints, notes, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
       ON CONFLICT (key) DO UPDATE SET
         label = EXCLUDED.label, vendor = EXCLUDED.vendor, product_class = EXCLUDED.product_class,
         tr_root = EXCLUDED.tr_root, slot_hints = EXCLUDED.slot_hints, feature_hints = EXCLUDED.feature_hints,
         notes = EXCLUDED.notes, updated_at = now()`,
      [p.key, p.label, p.vendor, p.product_class, p.tr_root, JSON.stringify(p.slot_hints), JSON.stringify(p.feature_hints), p.notes],
    );
  }
  await bootstrapAdmin();
}

async function bootstrapAdmin(): Promise<void> {
  const count = await query<{ count: string }>("SELECT count(*)::text AS count FROM users");
  if (Number(count[0]?.count ?? 0) > 0) return;
  const email = config.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase();
  const password = config.BOOTSTRAP_ADMIN_PASSWORD;
  if (!password) {
    console.warn(JSON.stringify({
      level: "warn",
      msg: "Belum ada user dan BOOTSTRAP_ADMIN_PASSWORD tidak diisi — login tidak dapat dilakukan",
    }));
    return;
  }
  const policy = passwordPolicyError(password);
  if (policy) {
    console.warn(JSON.stringify({ level: "warn", msg: `BOOTSTRAP_ADMIN_PASSWORD lemah: ${policy}` }));
  }
  const hash = await hashPassword(password);
  await query(
    `INSERT INTO users (email, name, role, password_hash, must_change_password)
     VALUES ($1,$2,'admin',$3,true)`,
    [email, config.BOOTSTRAP_ADMIN_NAME, hash],
  );
  console.log(JSON.stringify({ level: "info", msg: `Admin awal dibuat: ${email}` }));
}

const isMain = process.argv[1]?.includes("migrate");
if (isMain) {
  migrate()
    .then(async () => {
      console.log(JSON.stringify({ level: "info", msg: "Migrasi selesai" }));
      await pool.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error(JSON.stringify({ level: "error", msg: "Migrasi gagal", error: (err as Error).message }));
      await pool.end().catch(() => undefined);
      process.exit(1);
    });
}
