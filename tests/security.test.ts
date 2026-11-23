import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword, passwordPolicyError } from "../src/auth/password";
import { can, permissionsFor } from "../src/auth/rbac";
import { redact, describeWifiChange } from "../src/lib/redact";
import { sha256, safeEqual } from "../src/lib/ids";

describe("password hashing", () => {
  it("hash scrypt dapat diverifikasi dan tidak menyimpan plaintext", async () => {
    const hash = await hashPassword("SangatRahasia123");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(hash).not.toContain("SangatRahasia123");
    expect(await verifyPassword("SangatRahasia123", hash)).toBe(true);
    expect(await verifyPassword("SangatRahasia124", hash)).toBe(false);
  });

  it("menolak hash yang rusak tanpa melempar error", async () => {
    expect(await verifyPassword("x", "bukan-hash")).toBe(false);
  });

  it("kebijakan password bebas: hanya menolak kosong atau >200 karakter", () => {
    for (const p of ["pendek", "123", "tanpahurufbesar123", "TANPAHURUFKECIL123", "TanpaAngkaSamaSekali", "PasswordKuat123", "a"]) {
      expect(passwordPolicyError(p)).toBeNull();
    }
    expect(passwordPolicyError("")).not.toBeNull();
    expect(passwordPolicyError("x".repeat(201))).not.toBeNull();
  });
});

describe("RBAC", () => {
  it("viewer tidak dapat menulis WiFi atau reboot", () => {
    expect(can("viewer", "wifi.write")).toBe(false);
    expect(can("viewer", "reboot")).toBe(false);
    expect(can("viewer", "ont.read")).toBe(true);
  });
  it("technician dapat WiFi & reboot tetapi bukan manajemen user/audit", () => {
    expect(can("technician", "wifi.write")).toBe(true);
    expect(can("technician", "reboot")).toBe(true);
    expect(can("technician", "users.manage")).toBe(false);
    expect(can("technician", "audit.read")).toBe(false);
  });
  it("admin memiliki semua izin", () => {
    expect(permissionsFor("admin")).toContain("users.manage");
    expect(permissionsFor("admin")).toContain("audit.read");
  });
  it("peran tidak dikenal tidak memiliki izin", () => {
    // @ts-expect-error sengaja menguji nilai di luar tipe
    expect(can("superuser", "ont.read")).toBe(false);
  });
});

describe("redaksi rahasia", () => {
  it("menyamarkan field sensitif bersarang", () => {
    const out = redact({
      ssid: "Rumah",
      password: "rahasia123",
      nested: { KeyPassphrase: "abc12345", token: "xyz", safe: "ok" },
      arr: [{ secret: "s" }],
    }) as Record<string, unknown>;
    expect((out as { password: string }).password).toBe("[redacted]");
    const nested = (out as { nested: Record<string, unknown> }).nested;
    expect(nested["KeyPassphrase"]).toBe("[redacted]");
    expect(nested["token"]).toBe("[redacted]");
    expect(nested["safe"]).toBe("ok");
  });

  it("metadata boolean/angka tentang password tetap terlihat aman", () => {
    const out = redact({ password: "rahasia123", passwordChanged: true, passwordLength: 11 }) as Record<string, unknown>;
    expect(out.password).toBe("[redacted]");
    expect(out.passwordChanged).toBe(true);
    expect(out.passwordLength).toBe(11);
  });

  it("ringkasan perubahan WiFi tidak memuat password", () => {
    const summary = describeWifiChange({ ssid: "Baru", password: "sangat-rahasia", enabled: true });
    expect(summary.ssid).toBe("Baru");
    expect(summary.password).toBe("[redacted]");
    expect(summary.passwordChanged).toBe(true);
    expect(JSON.stringify(summary)).not.toContain("sangat-rahasia");
  });
});

describe("token & hashing", () => {
  it("sha256 stabil dan safeEqual menolak nilai berbeda", () => {
    expect(sha256("a")).toBe(sha256("a"));
    expect(sha256("a")).not.toBe(sha256("b"));
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
