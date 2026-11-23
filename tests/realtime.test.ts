import { describe, expect, it, beforeAll, afterAll } from "vitest";
import type { MockAcs } from "./mocks/genieacs";
import { startMockRouterOs, type MockRouterOs } from "./mocks/routeros";
import { rateFromDelta } from "../src/services/realtime";

const DB = Boolean(process.env.DATABASE_URL);
process.env.APP_ENCRYPTION_KEY = process.env.APP_ENCRYPTION_KEY ?? Buffer.alloc(32, 5).toString("base64");

describe("perhitungan rate realtime", () => {
  it("menghitung bps dari delta byte dan waktu", () => {
    const r = rateFromDelta(
      { rx: 1000, tx: 500, at: 1_000_000 },
      { rx: 1_251_000, tx: 500_500, at: 1_010_000 },
    );
    expect(r.rxBps).toBe(1_000_000);
    expect(r.txBps).toBe(400_000);
  });

  it("null saat belum ada sampel sebelumnya (baseline)", () => {
    expect(rateFromDelta(undefined, { rx: 10, tx: 10, at: Date.now() })).toEqual({ rxBps: null, txBps: null });
  });

  it("null saat counter reset / wrap", () => {
    const r = rateFromDelta({ rx: 5000, tx: 4000, at: 1_000 }, { rx: 10, tx: 5, at: 5_000 });
    expect(r.rxBps).toBeNull();
    expect(r.txBps).toBeNull();
  });

  it("null saat interval terlalu pendek untuk dihitung", () => {
    const r = rateFromDelta({ rx: 0, tx: 0, at: 1_000 }, { rx: 100, tx: 100, at: 1_050 });
    expect(r.rxBps).toBeNull();
  });

  it("null saat counter tidak tersedia pada salah satu sampel", () => {
    const r = rateFromDelta({ rx: null, tx: 100, at: 1_000 }, { rx: 100, tx: 200, at: 11_000 });
    expect(r.rxBps).toBeNull();
    expect(r.txBps).toBe(80);
  });
});

describe.skipIf(!DB)("trafik realtime (DB + RouterOS tiruan)", () => {
  let ros: MockRouterOs;
  let db: typeof import("../src/db/index");
  let realtime: typeof import("../src/services/realtime");
  let mtConfig: typeof import("../src/integrations/mikrotik/config");
  let migrate: typeof import("../src/db/migrate");
  let mockAcs: MockAcs;
  let ontId = "";

  beforeAll(async () => {
    ros = await startMockRouterOs();
    db = await import("../src/db/index");
    realtime = await import("../src/services/realtime");
    mtConfig = await import("../src/integrations/mikrotik/config");
    migrate = await import("../src/db/migrate");
    mockAcs = (globalThis as unknown as { __mockAcs: MockAcs }).__mockAcs;

    await migrate.migrate();
    await db.query("DELETE FROM integration_configs");
    // Fixtures must exist in this database (fresh test DB).
    const inventory = await import("../src/services/inventory");
    await inventory.refreshInventory();
    const ont = await db.one<{ id: string }>("SELECT id FROM ont_devices WHERE wan_pppoe_username = $1 LIMIT 1", ["DianKC2"]);
    ontId = ont!.id;

    // Point the integration at the mock router (route-level host validation is not involved here).
    await mtConfig.saveMikrotik({
      enabled: true,
      host: "127.0.0.1",
      port: ros.port,
      tls: false,
      username: "telemetry",
      password: "secret",
      pppoePrefix: "pppoe-",
      readPppoe: true,
      readInterfaces: true,
      updatedBy: "test@local",
    });

    ros.sessions.push({ name: "DianKC2", address: "10.20.0.7", uptime: "2h", "caller-id": "AA" });
    ros.interfaces.push({ name: "<pppoe-DianKC2>", "rx-byte": "1000000", "tx-byte": "200000", running: "true" });
  });

  afterAll(async () => {
    await ros.close();
    if (db) await db.pool.end().catch(() => undefined);
  });

  it("sampel pertama menjadi baseline (rate null) tetapi sesi terdeteksi", async () => {
    realtime.resetRealtimeCache();
    const first = await realtime.getLiveTraffic({ force: true });
    expect(first.available).toBe(true);
    const rate = first.rates.find((r) => r.ontId === ontId);
    expect(rate?.pppoe).toBe("DianKC2");
    expect(rate?.rxBps).toBeNull();
    expect(rate?.interfaceName).toBe("<pppoe-DianKC2>");
  });

  it("sampel berikutnya menghitung bps dari delta counter (download = router tx-byte)", async () => {
    await new Promise((r) => setTimeout(r, 1100));
    ros.interfaces[0]!["rx-byte"] = "2250000"; // upload pelanggan +1.25 MB dalam ~1.1 s
    ros.interfaces[0]!["tx-byte"] = "450000";  // download pelanggan +250 kB
    const second = await realtime.getLiveTraffic({ force: true });
    const rate = second.rates.find((r) => r.ontId === ontId)!;
    // download (rxBps) berasal dari tx-byte router: ~250 kB / 1.1 s
    expect(rate.rxBps).toBeGreaterThan(1_000_000);
    expect(rate.rxBps).toBeLessThan(3_000_000);
    // upload (txBps) berasal dari rx-byte router: ~1.25 MB / 1.1 s
    expect(rate.txBps).toBeGreaterThan(5_000_000);
    expect(rate.txBps).toBeLessThan(15_000_000);
    expect(second.totals.sessions).toBeGreaterThanOrEqual(1);
  });

  it("cache TTL mencegah polling router berulang", async () => {
    realtime.resetRealtimeCache();
    const before = ros.commands.filter((c) => c === "/interface/print").length;
    await realtime.getLiveTraffic();
    await realtime.getLiveTraffic();
    await realtime.getLiveTraffic();
    const after = ros.commands.filter((c) => c === "/interface/print").length;
    // Tiga permintaan beruntun → satu poll router.
    expect(after - before).toBe(1);
  });

  it("kegagalan router dilaporkan sebagai alasan, bukan data palsu", async () => {
    realtime.resetRealtimeCache();
    await mtConfig.saveMikrotik({
      enabled: true, host: "127.0.0.1", port: 1, tls: false, username: "telemetry",
      password: "secret", pppoePrefix: "pppoe-", readPppoe: true, readInterfaces: true, updatedBy: "test@local",
    });
    const res = await realtime.getLiveTraffic({ force: true });
    expect(res.available).toBe(false);
    expect(res.reason).toBeTruthy();
    expect(res.rates).toHaveLength(0);
    void mockAcs;
  });
});
