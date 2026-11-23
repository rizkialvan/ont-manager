import { config } from "./config.js";
import { pool, dbHealthy } from "./db/index.js";
import { migrate } from "./db/migrate.js";
import { refreshInventory } from "./services/inventory.js";
import { dispatchQueued, pollActiveTasks } from "./services/tasks.js";
import { pruneTraffic, recordMikrotikSamples } from "./services/traffic.js";
import { pruneOldEvents } from "./auth/rateLimit.js";
import { isMikrotikConfigured } from "./integrations/mikrotik/config.js";

const log = (level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) => {
  console.log(JSON.stringify({ level, msg, at: new Date().toISOString(), ...extra }));
};

async function waitForDb(attempts = 30): Promise<void> {
  for (let i = 1; i <= attempts; i += 1) {
    if (await dbHealthy()) return;
    log("warn", `Menunggu database (${i}/${attempts})`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Database tidak dapat dihubungi");
}

/** Runs a job on an interval, never overlapping itself. */
function every(name: string, seconds: number, job: () => Promise<void>): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    const started = Date.now();
    try {
      await job();
      log("info", `${name} selesai`, { ms: Date.now() - started });
    } catch (err) {
      log("error", `${name} gagal`, { error: (err as Error).message });
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 1000);
  setInterval(() => void tick(), Math.max(5, seconds) * 1000);
}

async function main(): Promise<void> {
  await waitForDb();
  await migrate();
  const mtOn = await isMikrotikConfigured();
  log("info", "Worker ONT Manager mulai", {
    refreshSeconds: config.REFRESH_INTERVAL_SECONDS,
    trafficSeconds: config.TRAFFIC_INTERVAL_SECONDS,
    mikrotik: mtOn ? "aktif" : "tidak dikonfigurasi",
  });

  // Fast loop: task pipeline.
  setInterval(async () => {
    try {
      await dispatchQueued();
      await pollActiveTasks();
    } catch (err) {
      log("error", "task pipeline gagal", { error: (err as Error).message });
    }
  }, 5000);

  every("inventory.refresh", config.REFRESH_INTERVAL_SECONDS, async () => {
    const summary = await refreshInventory();
    log("info", "inventory diperbarui", { devices: summary.devices, created: summary.created, updated: summary.updated, errors: summary.errors.length });
    if (summary.errors.length) log("warn", "sebagian perangkat gagal diproses", { sample: summary.errors.slice(0, 3) });
  });

  // Sampling runs always; when MikroTik is not configured it returns early, so enabling
  // the integration from the UI takes effect without restarting the worker.
  every("traffic.sample", config.TRAFFIC_INTERVAL_SECONDS, async () => {
    if (!(await isMikrotikConfigured())) return;
    const result = await recordMikrotikSamples();
    log("info", "sampel trafik", result);
  });

  every("maintenance.prune", 3600, async () => {
    await pruneTraffic();
    await pruneOldEvents(7);
    await pool.query("DELETE FROM login_attempts WHERE created_at < now() - interval '30 days'");
    await pool.query("DELETE FROM sessions WHERE expires_at < now() - interval '7 days'");
    // Clients absent for 7 days are dropped so the client list stays close to reality.
    await pool.query("DELETE FROM wifi_clients WHERE presence = 'absent' AND last_seen_at < now() - interval '7 days'");
  });

  const shutdown = async () => {
    log("info", "worker berhenti");
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}

main().catch((err) => {
  log("error", "worker fatal", { error: (err as Error).message });
  process.exit(1);
});
