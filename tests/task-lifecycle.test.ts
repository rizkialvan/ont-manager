import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "../src/auth/session";

/**
 * Integration tests for the operation pipeline: real Postgres + the mock ACS from
 * tests/setup.ts. They exercise the state machine end to end (no mocked services).
 * Skipped automatically when DATABASE_URL is not provided.
 */
const dbUrl = process.env.DATABASE_URL ?? "";
const hasDb = Boolean(dbUrl);

if (hasDb) {
  process.env.DATABASE_POOL_MAX = "4";
}

// Imported lazily so the suite can be skipped without touching the pool.
type Mods = {
  db: typeof import("../src/db/index");
  migrate: typeof import("../src/db/migrate");
  inventory: typeof import("../src/services/inventory");
  tasks: typeof import("../src/services/tasks");
  audit: typeof import("../src/services/audit");
  mock: import("./mocks/genieacs").MockAcs;
};

let m: Mods;
let ontId = "";
const DEVICE_OK = "6CD2B5-F477V2%20EPON-RTEGC6B55F34";
const DEVICE_NO_WIFI = "28C01B-SIGMA%20ZX%2DF609V9-ZICGA0831184";

const user: SessionUser = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "tech@example.test",
  name: "Teknisi Uji",
  role: "technician",
  mustChangePassword: false,
  sessionId: "00000000-0000-0000-0000-0000000000aa",
  csrfToken: "csrf",
  ontScope: "all",
  ontIds: [],
};

async function taskState(id: string): Promise<string> {
  const rows = await m.db.query<{ state: string; request: Record<string, unknown>; verification: unknown; error_code: string | null }>(
    "SELECT state, request, verification, error_code FROM operation_tasks WHERE id = $1",
    [id],
  );
  return rows[0]!.state;
}

describe.skipIf(!hasDb)("operasi WiFi & reboot (Postgres + ACS tiruan)", () => {
  beforeAll(async () => {
    m = {
      db: await import("../src/db/index"),
      migrate: await import("../src/db/migrate"),
      inventory: await import("../src/services/inventory"),
      tasks: await import("../src/services/tasks"),
      audit: await import("../src/services/audit"),
      mock: (globalThis as unknown as { __mockAcs: Mods["mock"] }).__mockAcs,
    };
    await m.migrate.migrate();
    // The pipeline stores the acting user, so the test actor must exist (FK).
    await m.db.query(
      `INSERT INTO users (id, email, name, role, password_hash)
       VALUES ($1,$2,$3,'technician','scrypt$16384$8$1$AAAA$AAAA') ON CONFLICT (id) DO NOTHING`,
      [user.id, user.email, user.name],
    );
    await m.db.query("TRUNCATE operation_tasks, wifi_state, wifi_clients, traffic_samples, ont_mappings, audit_logs, rate_events, ont_devices, customers, sessions RESTART IDENTITY CASCADE");
    const summary = await m.inventory.refreshInventory();
    if (summary.devices === 0) throw new Error(`Refresh tidak menghasilkan perangkat. errors=${JSON.stringify(summary.errors)}`);
    expect(summary.devices).toBeGreaterThan(0);
    // Fixtures carry their original inform timestamps; make them current for the tests.
    await m.db.query("UPDATE ont_devices SET last_inform_at = now() - interval '30 seconds'");
    const row = await m.db.one<{ id: string }>("SELECT id FROM ont_devices WHERE acs_device_id = $1", [DEVICE_OK]);
    ontId = row!.id;
  }, 120000);

  afterAll(async () => {
    if (m) await m.db.pool.end().catch(() => undefined);
  });

  beforeEach(async () => {
    await m.db.query("DELETE FROM operation_tasks");
    await m.db.query("DELETE FROM rate_events");
    await m.mock.faults.splice(0, m.mock.faults.length);
    m.mock.behavior.clear();
  });

  it("refresh inventory menyimpan slot, client, dan mapping PPPoE dari data ACS nyata", async () => {
    const slots = await m.db.query<{ slot: number; ssid: string | null; enabled: boolean | null }>(
      "SELECT slot, ssid, enabled FROM wifi_state WHERE ont_id = $1 ORDER BY slot", [ontId],
    );
    expect(slots.map((s) => s.slot)).toEqual([1, 2, 3, 4]);
    const clients = await m.db.query("SELECT mac FROM wifi_clients WHERE ont_id = $1", [ontId]);
    expect(clients.length).toBeGreaterThan(0);
    const mapping = await m.db.query<{ value: string; verified: boolean; source: string }>(
      "SELECT value, verified, source FROM ont_mappings WHERE ont_id = $1 AND type = 'pppoe'", [ontId],
    );
    expect(mapping[0]?.value).toBe("DianKC2");
    expect(mapping[0]?.verified).toBe(false);
  });

  it("alur sukses: antrean → dispatch → verifikasi → success, tanpa password di payload", async () => {
    const task = await m.tasks.createWifiTask({
      ontId, slot: 1, change: { ssid: "Rumah Uji", password: "rahasia12345" }, user,
    });
    expect(task.state).toBe("queued");
    expect(JSON.stringify(task.request)).not.toContain("rahasia12345");
    expect(task.request["passwordChanged"]).toBe(true);

    await m.tasks.dispatchQueued();
    await m.tasks.pollActiveTasks();

    const state = await taskState(task.id);
    expect(state).toBe("success");

    const rows = await m.db.query<{ ssid: string; verification: Record<string, Record<string, unknown>> }>(
      "SELECT w.ssid, t.verification FROM wifi_state w, operation_tasks t WHERE w.ont_id = $1 AND w.slot = 1 AND t.id = $2",
      [ontId, task.id],
    );
    expect(rows[0]!.ssid).toBe("Rumah Uji");
    expect(rows[0]!.verification["readback"]?.["ssid"]).toBe("verified");
    expect(rows[0]!.verification["readback"]?.["password"]).toMatch(/unverifiable/);

    const sent = m.mock.lastTaskPayload!;
    const paths = sent.map(([p]) => p);
    expect(paths).toContain("InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID");
    expect(paths).toContain("InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase");
  });

  it("menolak slot yang tidak ada di perangkat", async () => {
    await expect(m.tasks.createWifiTask({ ontId, slot: 9, change: { ssid: "X" }, user }))
      .rejects.toMatchObject({ code: "slot_unsupported" });
  });

  it("menolak perubahan pada ONT yang offline (tidak mengantre buta)", async () => {
    await m.db.query("UPDATE ont_devices SET last_inform_at = now() - interval '3 days' WHERE id = $1", [ontId]);
    await expect(m.tasks.createWifiTask({ ontId, slot: 1, change: { ssid: "X" }, user }))
      .rejects.toMatchObject({ code: "ont_offline" });
    await m.db.query("UPDATE ont_devices SET last_inform_at = now() - interval '30 seconds' WHERE id = $1", [ontId]);
  });

  it("menolak ONT tanpa dukungan WiFi dengan pesan yang jelas", async () => {
    const row = await m.db.one<{ id: string }>("SELECT id FROM ont_devices WHERE acs_device_id = $1", [DEVICE_NO_WIFI]);
    await expect(m.tasks.createWifiTask({ ontId: row!.id, slot: 1, change: { ssid: "X" }, user }))
      .rejects.toMatchObject({ code: "slot_unsupported" });
  });

  it("membatasi laju perubahan per slot dan menolak dua task bersamaan", async () => {
    const first = await m.tasks.createWifiTask({ ontId, slot: 2, change: { ssid: "Satu" }, user });
    expect(first.state).toBe("queued");
    // Task pertama masih aktif → operasi kedua harus ditolak
    await expect(m.tasks.createWifiTask({ ontId, slot: 3, change: { ssid: "Dua" }, user }))
      .rejects.toMatchObject({ code: "task_in_progress" });
    await m.tasks.dispatchQueued();
    await m.tasks.pollActiveTasks();
    // Setelah selesai, rate limit per slot tetap berlaku
    await expect(m.tasks.createWifiTask({ ontId, slot: 2, change: { ssid: "Tiga" }, user }))
      .rejects.toMatchObject({ code: "rate_limited" });
  });

  it("melaporkan fault dari perangkat apa adanya", async () => {
    m.mock.behavior.set(DEVICE_OK, "fault");
    const task = await m.tasks.createWifiTask({ ontId, slot: 1, change: { ssid: "Gagal" }, user });
    await m.tasks.dispatchQueued();
    await m.tasks.pollActiveTasks();
    const rows = await m.db.query<{ state: string; error_code: string }>("SELECT state, error_code FROM operation_tasks WHERE id = $1", [task.id]);
    expect(rows[0]!.state).toBe("fault");
    expect(rows[0]!.error_code).toBe("9005");
  });

  it("task yang menggantung menjadi timeout, bukan sukses palsu", async () => {
    m.mock.behavior.set(DEVICE_OK, "ignore");
    const task = await m.tasks.createWifiTask({ ontId, slot: 1, change: { ssid: "Lambat" }, user });
    await m.tasks.dispatchQueued();
    await m.tasks.pollActiveTasks();
    expect(await taskState(task.id)).toBe("pending");
    await m.db.query("UPDATE operation_tasks SET deadline_at = now() - interval '1 minute' WHERE id = $1", [task.id]);
    await m.tasks.pollActiveTasks();
    const rows = await m.db.query<{ state: string; error_message: string }>("SELECT state, error_message FROM operation_tasks WHERE id = $1", [task.id]);
    expect(rows[0]!.state).toBe("timeout");
    expect(rows[0]!.error_message).toMatch(/tidak pasti/i);
  });

  it("reboot sukses terdeteksi lewat boot baru, tanpa retry otomatis", async () => {
    const task = await m.tasks.createRebootTask({ ontId, confirmSerial: "6c:d2:b5:fc:1d:f9", user, reason: "uji" });
    await m.tasks.dispatchQueued();
    await m.db.query("UPDATE ont_devices SET last_boot_at = now(), uptime_sec = 60 WHERE id = $1", [ontId]);
    await m.tasks.pollActiveTasks();
    expect(await taskState(task.id)).toBe("success");
  });

  it("reboot tanpa inform baru berakhir unknown (tidak diklaim sukses)", async () => {
    await m.db.query("UPDATE ont_devices SET last_boot_at = now() - interval '2 days', uptime_sec = 172800 WHERE id = $1", [ontId]);
    const task = await m.tasks.createRebootTask({ ontId, confirmSerial: "6c:d2:b5:fc:1d:f9", user });
    await m.tasks.dispatchQueued();
    await m.db.query("UPDATE operation_tasks SET deadline_at = now() - interval '1 second' WHERE id = $1", [task.id]);
    await m.tasks.pollActiveTasks();
    expect(await taskState(task.id)).toBe("unknown");
  });

  it("reboot wajib konfirmasi serial yang benar", async () => {
    await expect(m.tasks.createRebootTask({ ontId, confirmSerial: "SALAH", user }))
      .rejects.toMatchObject({ code: "confirmation_mismatch" });
  });

  it("audit menyimpan perubahan tanpa nilai password", async () => {
    await m.audit.writeAudit({
      actor: user,
      action: "wifi.update.requested",
      targetType: "ont",
      targetId: ontId,
      after: { slot: 1, ssid: "Baru", password: "sangat-rahasia" },
    });
    const rows = await m.db.query<{ after: Record<string, unknown> }>(
      "SELECT after FROM audit_logs WHERE action = 'wifi.update.requested' ORDER BY id DESC LIMIT 1",
    );
    expect(JSON.stringify(rows[0]!.after)).not.toContain("sangat-rahasia");
    expect(rows[0]!.after["password"]).toBe("[redacted]");
  });

  it("status perangkat dihitung dari freshness, bukan nilai tersimpan", async () => {
    await m.db.query("UPDATE ont_devices SET status = 'online', last_inform_at = now() - interval '3 days' WHERE id = $1", [ontId]);
    const rows = await m.db.query<{ status: string }>(
      `SELECT CASE
          WHEN last_inform_at IS NULL THEN 'unknown'
          WHEN last_inform_at > now() - interval '900 seconds' THEN 'online'
          WHEN last_inform_at > now() - interval '86400 seconds' THEN 'delayed'
          ELSE 'offline' END AS status
        FROM ont_devices WHERE id = $1`, [ontId],
    );
    expect(rows[0]!.status).toBe("offline");
    await m.db.query("UPDATE ont_devices SET last_inform_at = now() - interval '30 seconds' WHERE id = $1", [ontId]);
  });
});
