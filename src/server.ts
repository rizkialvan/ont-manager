import { config } from "./config.js";
import { pool, dbHealthy } from "./db/index.js";
import { migrate } from "./db/migrate.js";
import { buildApp } from "./app.js";

async function waitForDb(attempts = 30): Promise<void> {
  for (let i = 1; i <= attempts; i += 1) {
    if (await dbHealthy()) return;
    console.log(JSON.stringify({ level: "warn", msg: `Menunggu database (${i}/${attempts})` }));
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Database tidak dapat dihubungi");
}

async function main(): Promise<void> {
  await waitForDb();
  await migrate();
  const app = await buildApp();

  const close = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
    await app.close();
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", () => void close("SIGTERM"));
  process.on("SIGINT", () => void close("SIGINT"));

  await app.listen({ port: config.PORT, host: "0.0.0.0" });
  app.log.info({ port: config.PORT }, "ONT Manager API siap");
}

main().catch((err) => {
  console.error(JSON.stringify({ level: "fatal", msg: (err as Error).message }));
  process.exit(1);
});
