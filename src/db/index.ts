import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { config } from "../config.js";

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: config.DATABASE_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  application_name: "ont-manager",
});

pool.on("error", (err) => {
  console.error(JSON.stringify({ level: "error", msg: "idle pool error", error: err.message }));
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pool.query<T>(text, params as never[]);
  return res.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Serialises work per ONT across api and worker processes. */
export async function withOntLock<T>(ontId: string, fn: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    const key = await client.query<{ k: string }>(
      "SELECT (('x' || substr(md5($1::text), 1, 16))::bit(64)::bigint)::text AS k",
      [ontId],
    );
    const k = key.rows[0]?.k ?? "0";
    await client.query("SELECT pg_advisory_lock($1::bigint)", [k]);
    try {
      return await fn();
    } finally {
      await client.query("SELECT pg_advisory_unlock($1::bigint)", [k]);
    }
  } finally {
    client.release();
  }
}

export async function dbHealthy(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
