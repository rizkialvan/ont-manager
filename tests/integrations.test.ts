import { describe, expect, it, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { MockAcs } from "./mocks/genieacs";

const DB = Boolean(process.env.DATABASE_URL);

// Encryption key must exist before any secret helper is called.
process.env.APP_ENCRYPTION_KEY = process.env.APP_ENCRYPTION_KEY ?? Buffer.alloc(32, 7).toString("base64");

type Deps = {
  db: typeof import("../src/db/index");
  migrate: typeof import("../src/db/migrate");
  app: typeof import("../src/app");
  password: typeof import("../src/auth/password");
  secrets: typeof import("../src/lib/secrets");
  config: typeof import("../src/integrations/mikrotik/config");
  mock: MockAcs;
};

describe("enkripsi kredensial integrasi", () => {
  it("round-trip AES-256-GCM dan ciphertext berbeda tiap enkripsi", async () => {
    const { encryptSecret, decryptSecret, secretsAvailable } = await import("../src/lib/secrets");
    expect(secretsAvailable()).toBe(true);
    const a = encryptSecret("RahasiaRouter123");
    const b = encryptSecret("RahasiaRouter123");
    expect(a).not.toBe(b);
    expect(a.startsWith("v1:")).toBe(true);
    expect(decryptSecret(a)).toBe("RahasiaRouter123");
    expect(decryptSecret(b)).toBe("RahasiaRouter123");
  });

  it("menolak ciphertext yang dimodifikasi (auth tag)", async () => {
    const { encryptSecret, decryptSecret } = await import("../src/lib/secrets");
    const payload = encryptSecret("rahasia");
    const parts = payload.split(":");
    const tampered = [parts[0], parts[1], parts[2], Buffer.from("evil").toString("base64")].join(":");
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("kunci salah tidak dapat mendekripsi", async () => {
    const { encryptSecret } = await import("../src/lib/secrets");
    const payload = encryptSecret("rahasia");
    const saved = process.env.APP_ENCRYPTION_KEY;
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
    const { decryptSecret } = await import("../src/lib/secrets");
    expect(() => decryptSecret(payload)).toThrow();
    process.env.APP_ENCRYPTION_KEY = saved;
  });

  it("kunci tidak valid ditolak, bukan dipakai diam-diam", async () => {
    const { secretsAvailable } = await import("../src/lib/secrets");
    const saved = process.env.APP_ENCRYPTION_KEY;
    process.env.APP_ENCRYPTION_KEY = "terlalu-pendek";
    expect(secretsAvailable()).toBe(false);
    process.env.APP_ENCRYPTION_KEY = saved;
    expect(secretsAvailable()).toBe(true);
  });
});

describe.skipIf(!DB)("halaman integrasi MikroTik (API + DB)", () => {
  let d: Deps;
  let app: FastifyInstance;
  let admin: { cookie: string; csrf: string };
  let viewer: { cookie: string; csrf: string };

  const hdr = (a: { cookie: string; csrf: string }, csrf = true) => ({
    cookie: `ont_session=${a.cookie}`,
    ...(csrf ? { "x-csrf-token": a.csrf } : {}),
  });

  async function login(email: string, password: string) {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } });
    expect(res.statusCode).toBe(200);
    const raw = res.headers["set-cookie"];
    const cookies = Array.isArray(raw) ? raw : [String(raw)];
    const cookie = cookies.find((c) => c.startsWith("ont_session="))!.split(";")[0]!.split("=")[1]!;
    return { cookie, csrf: (res.json() as { csrfToken: string }).csrfToken };
  }

  beforeAll(async () => {
    d = {
      db: await import("../src/db/index"),
      migrate: await import("../src/db/migrate"),
      app: await import("../src/app"),
      password: await import("../src/auth/password"),
      secrets: await import("../src/lib/secrets"),
      config: await import("../src/integrations/mikrotik/config"),
      mock: (globalThis as unknown as { __mockAcs: MockAcs }).__mockAcs,
    };
    await d.migrate.migrate();
    await d.db.query("DELETE FROM integration_configs");
    await d.db.query("DELETE FROM users");
    const adminHash = await d.password.hashPassword("AdminKuat12345");
    const viewerHash = await d.password.hashPassword("ViewerKuat12345");
    await d.db.query(
      `INSERT INTO users (email, name, role, password_hash) VALUES
        ('admin@test.local','Admin','admin',$1), ('viewer@test.local','Viewer','viewer',$2)`,
      [adminHash, viewerHash],
    );
    app = await d.app.buildApp({ logger: false, serveStatic: false });
    await app.ready();
    admin = await login("admin@test.local", "AdminKuat12345");
    viewer = await login("viewer@test.local", "ViewerKuat12345");
  }, 120000);

  afterAll(async () => {
    if (app) await app.close();
    if (d) await d.db.pool.end().catch(() => undefined);
  });

  it("awalnya belum tersimpan dan tidak aktif", async () => {
    const res = await app.inject({ method: "GET", url: "/api/integrations/mikrotik", headers: hdr(admin) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.config.saved).toBe(false);
    expect(body.effective.enabled).toBe(false);
    expect(body.secretsAvailable).toBe(true);
    expect(body.library).toMatch(/node-routeros-v2/);
  });

  it("menyimpan konfigurasi: password terenkripsi, tidak pernah dikembalikan", async () => {
    const secret = "RouterRahasia123";
    const res = await app.inject({
      method: "PUT", url: "/api/integrations/mikrotik", headers: hdr(admin),
      payload: { enabled: true, host: "10.243.255.50", port: 9, tls: false, username: "ont-telemetry", password: secret, pppoePrefix: "pppoe-" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(secret);
    const body = res.json();
    expect(body.config.enabled).toBe(true);
    expect(body.config.hasSecret).toBe(true);
    expect(body.config.username).toBe("ont-telemetry");
    expect(body.config).not.toHaveProperty("secret_ciphertext");

    const row = await d.db.one<{ secret_ciphertext: string }>("SELECT secret_ciphertext FROM integration_configs WHERE key = 'mikrotik'");
    expect(row!.secret_ciphertext).not.toContain(secret);
    expect(d.secrets.decryptSecret(row!.secret_ciphertext)).toBe(secret);

    const list = await app.inject({ method: "GET", url: "/api/integrations/mikrotik", headers: hdr(admin) });
    expect(list.body).not.toContain(secret);
  });

  it("konfigurasi DB dipakai sebagai sumber aktif", async () => {
    const cfg = await d.config.resolveMikrotik();
    expect(cfg.source).toBe("db");
    expect(cfg.enabled).toBe(true);
    expect(cfg.password).toBe("RouterRahasia123");
  });

  it("menolak host publik (bukan jaringan internal)", async () => {
    const res = await app.inject({
      method: "PUT", url: "/api/integrations/mikrotik", headers: hdr(admin),
      payload: { enabled: true, host: "8.8.8.8", port: 8728, tls: false, username: "x", password: "y" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_body");
  });

  it("test koneksi melaporkan penolakan port dengan kode jelas", async () => {
    const res = await app.inject({ method: "POST", url: "/api/integrations/mikrotik/test", headers: hdr(admin), payload: {} });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.probe.ok).toBe(false);
    expect(["econnrefused", "timeout", "unreachable", "network"]).toContain(body.probe.code);
    const row = await d.db.one<{ last_test_ok: boolean; last_test_error: string }>("SELECT last_test_ok, last_test_error FROM integration_configs WHERE key='mikrotik'");
    expect(row!.last_test_ok).toBe(false);
    expect(row!.last_test_error).toBeTruthy();
  });

  it("viewer tidak dapat menyimpan atau menguji integrasi", async () => {
    const put = await app.inject({
      method: "PUT", url: "/api/integrations/mikrotik", headers: hdr(viewer),
      payload: { enabled: true, host: "10.243.255.50", port: 8728, tls: false, username: "x", password: "y" },
    });
    expect(put.statusCode).toBe(403);
    const test = await app.inject({ method: "POST", url: "/api/integrations/mikrotik/test", headers: hdr(viewer), payload: {} });
    expect(test.statusCode).toBe(403);
    // Konfigurasi integrasi bukan untuk viewer: hanya admin/technician (settings.read).
    const read = await app.inject({ method: "GET", url: "/api/integrations/mikrotik", headers: hdr(viewer) });
    expect(read.statusCode).toBe(403);
  });

  it("mutasi tetap wajib CSRF", async () => {
    const res = await app.inject({
      method: "PUT", url: "/api/integrations/mikrotik", headers: hdr(admin, false),
      payload: { enabled: false, host: "10.243.255.50", port: 8728, tls: false, username: "x" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("csrf_invalid");
  });

  it("audit mencatat perubahan tanpa password", async () => {
    const rows = await d.db.query<{ after: Record<string, unknown> }>(
      "SELECT after FROM audit_logs WHERE action = 'integration.mikrotik.saved' ORDER BY id DESC LIMIT 1",
    );
    expect(rows[0]).toBeTruthy();
    expect(JSON.stringify(rows[0]!.after)).not.toContain("RouterRahasia123");
    expect(rows[0]!.after["passwordChanged"]).toBe(true);
  });

  it("menonaktifkan integrasi menghapus secret", async () => {
    const res = await app.inject({ method: "DELETE", url: "/api/integrations/mikrotik", headers: hdr(admin) });
    expect(res.statusCode).toBe(200);
    const row = await d.db.one<{ enabled: boolean; secret_ciphertext: string | null }>("SELECT enabled, secret_ciphertext FROM integration_configs WHERE key='mikrotik'");
    expect(row!.enabled).toBe(false);
    expect(row!.secret_ciphertext).toBeNull();
    const cfg = await d.config.resolveMikrotik();
    expect(cfg.source).not.toBe("db");
  });

  it("endpoint sesi mengembalikan status non-aktif dengan jelas", async () => {
    const res = await app.inject({ method: "GET", url: "/api/integrations/mikrotik/sessions", headers: hdr(admin) });
    expect(res.statusCode).toBe(200);
    expect(res.json().enabled).toBe(false);
    expect(res.json().error).toMatch(/belum aktif/i);
  });
});
