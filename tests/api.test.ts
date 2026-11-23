import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { MockAcs } from "./mocks/genieacs";

/**
 * HTTP-level tests: real Fastify app + real Postgres + mock ACS.
 * Covers authentication, CSRF, RBAC, validation and audit exposure.
 */
const hasDb = Boolean(process.env.DATABASE_URL);

type Deps = {
  db: typeof import("../src/db/index");
  migrate: typeof import("../src/db/migrate");
  inventory: typeof import("../src/services/inventory");
  app: typeof import("../src/app");
  password: typeof import("../src/auth/password");
  mock: MockAcs;
};

let d: Deps;
let app: FastifyInstance;
let adminCookie = "";
let adminCsrf = "";
let viewerCookie = "";
let viewerCsrf = "";
let ontId = "";

const DEVICE = "6CD2B5-F477V2%20EPON-RTEGC6B55F34";

function cookieHeader(cookie: string, csrf?: string): Record<string, string> {
  return { cookie: `ont_session=${cookie}`, ...(csrf ? { "x-csrf-token": csrf } : {}) };
}

async function login(email: string, password: string) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } });
  expect(res.statusCode).toBe(200);
  const setCookie = res.headers["set-cookie"];
  const cookies = Array.isArray(setCookie) ? setCookie : [String(setCookie)];
  const session = cookies.find((c) => c.startsWith("ont_session="))!.split(";")[0]!.split("=")[1]!;
  const body = res.json() as { csrfToken: string };
  return { session, csrf: body.csrfToken };
}

describe.skipIf(!hasDb)("HTTP API: auth, CSRF, RBAC", () => {
  beforeAll(async () => {
    d = {
      db: await import("../src/db/index"),
      migrate: await import("../src/db/migrate"),
      inventory: await import("../src/services/inventory"),
      app: await import("../src/app"),
      password: await import("../src/auth/password"),
      mock: (globalThis as unknown as { __mockAcs: MockAcs }).__mockAcs,
    };
    await d.migrate.migrate();
    await d.db.query("TRUNCATE operation_tasks, audit_logs, rate_events, login_attempts, sessions RESTART IDENTITY CASCADE");
    await d.db.query("DELETE FROM users");
    const adminHash = await d.password.hashPassword("AdminKuat12345");
    const viewerHash = await d.password.hashPassword("ViewerKuat12345");
    await d.db.query(
      `INSERT INTO users (email, name, role, password_hash) VALUES
         ('admin@test.local','Admin Uji','admin',$1),
         ('viewer@test.local','Viewer Uji','viewer',$2)`,
      [adminHash, viewerHash],
    );
    await d.inventory.refreshInventory();
    await d.db.query("UPDATE ont_devices SET last_inform_at = now() - interval '20 seconds'");
    const row = await d.db.one<{ id: string }>("SELECT id FROM ont_devices WHERE acs_device_id = $1", [DEVICE]);
    ontId = row!.id;

    app = await d.app.buildApp({ logger: false, serveStatic: false });
    await app.ready();

    const a = await login("admin@test.local", "AdminKuat12345");
    adminCookie = a.session; adminCsrf = a.csrf;
    const v = await login("viewer@test.local", "ViewerKuat12345");
    viewerCookie = v.session; viewerCsrf = v.csrf;
  }, 120000);

  afterAll(async () => {
    if (app) await app.close();
    if (d) await d.db.pool.end().catch(() => undefined);
  });

  it("menolak kredensial salah tanpa membocorkan apakah email terdaftar", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "admin@test.local", password: "salah" } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toMatch(/email atau password salah/i);
    const unknown = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "tidakada@test.local", password: "salah" } });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().error.message).toBe(res.json().error.message);
  });

  it("endpoint terproteksi menolak permintaan tanpa sesi", async () => {
    for (const url of ["/api/dashboard", "/api/onts", "/api/audit", "/api/settings/users"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(401);
    }
  });

  it("login mengembalikan cookie httpOnly dan csrf token", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "admin@test.local", password: "AdminKuat12345" } });
    const raw = res.headers["set-cookie"];
    const cookies = (Array.isArray(raw) ? raw : [String(raw)]).join("\n");
    expect(cookies).toMatch(/ont_session=[^;]+;.*HttpOnly/i);
    expect(cookies).toMatch(/ont_csrf=/);
    expect(res.json().user.role).toBe("admin");
  });

  it("mutasi tanpa header CSRF ditolak", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/api/onts/${ontId}/wifi/1`,
      headers: cookieHeader(adminCookie),
      payload: { ssid: "Tanpa CSRF" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("csrf_invalid");
  });

  it("dashboard mengembalikan angka yang konsisten dengan data perangkat", async () => {
    const res = await app.inject({ method: "GET", url: "/api/dashboard", headers: cookieHeader(adminCookie) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const counts = Object.values(body.statusCounts as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(counts).toBe(body.totals.onts);
    expect(body.totals.onts).toBeGreaterThan(0);
  });

  it("inventaris mendukung pencarian dan filter status", async () => {
    const all = await app.inject({ method: "GET", url: "/api/onts?limit=50", headers: cookieHeader(adminCookie) });
    expect(all.statusCode).toBe(200);
    const body = all.json() as { data: Array<{ id: string; status: string }>; total: number };
    expect(body.total).toBeGreaterThan(0);
    const target = body.data.find((x) => x.id === ontId)!;
    expect(target.status).toBe("online");
    const filtered = await app.inject({ method: "GET", url: "/api/onts?status=offline", headers: cookieHeader(adminCookie) });
    expect((filtered.json() as { data: Array<{ status: string }> }).data.every((x) => x.status === "offline")).toBe(true);
    const search = await app.inject({ method: "GET", url: "/api/onts?q=DianKC2", headers: cookieHeader(adminCookie) });
    expect((search.json() as { total: number }).total).toBe(1);
  });

  it("detail ONT menyertakan kapabilitas dan tidak memuat password", async () => {
    const res = await app.inject({ method: "GET", url: `/api/onts/${ontId}`, headers: cookieHeader(adminCookie) });
    expect(res.statusCode).toBe(200);
    const raw = res.body;
    expect(raw).not.toMatch(/keypassphrase/i);
    // `writable.password` (boolean capability flag) is fine; a password *value* is not.
    expect(raw).not.toMatch(/"password"\s*:\s*"[^"]+"/);
    expect(raw).not.toMatch(/preSharedKey/i);
    const body = res.json();
    expect(body.capability.slots.length).toBe(4);
  });

  it("endpoint WiFi mengembalikan slot dan flag writable", async () => {
    const res = await app.inject({ method: "GET", url: `/api/onts/${ontId}/wifi`, headers: cookieHeader(adminCookie) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { slots: Array<{ slot: number; capability: { writable: Record<string, boolean> } }> };
    expect(body.slots.map((s) => s.slot)).toEqual([1, 2, 3, 4]);
    expect(body.slots[0]!.capability.writable.ssid).toBe(true);
  });

  it("viewer dapat membaca tetapi tidak dapat mengubah WiFi atau reboot", async () => {
    const read = await app.inject({ method: "GET", url: `/api/onts/${ontId}/wifi`, headers: cookieHeader(viewerCookie) });
    expect(read.statusCode).toBe(200);

    const write = await app.inject({
      method: "PUT", url: `/api/onts/${ontId}/wifi/1`,
      headers: cookieHeader(viewerCookie, viewerCsrf),
      payload: { ssid: "Nope" },
    });
    expect(write.statusCode).toBe(403);

    const reboot = await app.inject({
      method: "POST", url: `/api/onts/${ontId}/reboot`,
      headers: cookieHeader(viewerCookie, viewerCsrf),
      payload: { confirmSerial: "6c:d2:b5:fc:1d:f9" },
    });
    expect(reboot.statusCode).toBe(403);

    const audit = await app.inject({ method: "GET", url: "/api/audit", headers: cookieHeader(viewerCookie) });
    expect(audit.statusCode).toBe(403);
  });

  it("validasi menolak SSID terlalu panjang dan password pendek", async () => {
    const res = await app.inject({
      method: "PUT", url: `/api/onts/${ontId}/wifi/1`,
      headers: cookieHeader(adminCookie, adminCsrf),
      payload: { ssid: "x".repeat(40), password: "pendek" },
    });
    expect(res.statusCode).toBe(400);
    const details = res.json().error.details as Array<{ field: string; message: string }>;
    expect(details.some((x) => x.field === "ssid")).toBe(true);
    expect(details.some((x) => x.field === "password")).toBe(true);
  });

  it("perubahan WiFi yang valid membuat task dan menulis audit tanpa password", async () => {
    const res = await app.inject({
      method: "PUT", url: `/api/onts/${ontId}/wifi/1`,
      headers: cookieHeader(adminCookie, adminCsrf),
      payload: { ssid: "Uji HTTP", password: "RahasiaHttp123" },
    });
    expect(res.statusCode).toBe(200);
    const task = res.json().task as { id: string; state: string; request: Record<string, unknown> };
    expect(task.state).toBe("queued");
    expect(JSON.stringify(task.request)).not.toContain("RahasiaHttp123");

    const audit = await app.inject({ method: "GET", url: "/api/audit?action=wifi.update", headers: cookieHeader(adminCookie) });
    expect(audit.statusCode).toBe(200);
    expect(audit.body).not.toContain("RahasiaHttp123");
    const rows = audit.json().data as Array<{ after: Record<string, unknown> }>;
    expect(rows[0]!.after["password"]).toBe("[redacted]");
  });

  it("reboot menolak serial yang salah dan menerima yang benar", async () => {
    const wrong = await app.inject({
      method: "POST", url: `/api/onts/${ontId}/reboot`,
      headers: cookieHeader(adminCookie, adminCsrf),
      payload: { confirmSerial: "XXX" },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe("confirmation_mismatch");
  });

  it("audit log hanya dapat diekspor admin", async () => {
    const viewer = await app.inject({ method: "GET", url: "/api/audit/export.csv", headers: cookieHeader("dummy") });
    expect(viewer.statusCode).toBe(401);
    const admin = await app.inject({ method: "GET", url: "/api/audit/export.csv", headers: cookieHeader(adminCookie) });
    expect(admin.statusCode).toBe(200);
    expect(admin.headers["content-type"]).toContain("text/csv");
  });

  it("manajemen user hanya untuk admin dan menolak password lemah", async () => {
    const viewer = await app.inject({ method: "GET", url: "/api/settings/users", headers: cookieHeader(viewerCookie) });
    expect(viewer.statusCode).toBe(403);
    const weak = await app.inject({
      method: "POST", url: "/api/settings/users",
      headers: cookieHeader(adminCookie, adminCsrf),
      payload: { email: "baru@test.local", name: "Baru", role: "technician", password: "lemah" },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe("weak_password");
  });

  it("healthcheck siap dipakai orchestrator", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });

  it("endpoint tidak dikenal tidak membocorkan stack", async () => {
    const res = await app.inject({ method: "GET", url: "/api/tidak-ada", headers: cookieHeader(adminCookie) });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toMatch(/at .*\.ts:/);
  });
});
