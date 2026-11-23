import { describe, expect, it } from "vitest";
import { landingPath, scopeAllows } from "../src/domain/scope";
import { can, permissionsFor } from "../src/auth/rbac";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

describe("landing page setelah login", () => {
  it("akun scoped dengan satu ONT langsung ke halaman ONT itu", () => {
    expect(landingPath("assigned", [A])).toBe(`/onts/${A}`);
  });

  it("akun scoped dengan beberapa ONT ke inventaris (sudah terfilter)", () => {
    expect(landingPath("assigned", [A, B])).toBe("/onts");
  });

  it("akun scoped tanpa ONT tetap di inventaris kosong, bukan dashboard", () => {
    expect(landingPath("assigned", [])).toBe("/onts");
  });

  it("akun jaringan-wide tetap ke dashboard", () => {
    expect(landingPath("all", [])).toBe("/");
    expect(landingPath("all", [A])).toBe("/");
  });
});

describe("cek akses per ONT", () => {
  it("menolak ONT yang tidak di-assign", () => {
    expect(scopeAllows("assigned", [A], A)).toBe(true);
    expect(scopeAllows("assigned", [A], B)).toBe(false);
    expect(scopeAllows("assigned", [], A)).toBe(false);
  });

  it("akun jaringan-wide boleh semua ONT", () => {
    expect(scopeAllows("all", [], A)).toBe(true);
  });
});

describe("izin peran operator", () => {
  it("hanya boleh ganti SSID dan reboot (plus baca) pada ONT ter-assign", () => {
    expect(can("operator", "wifi.write")).toBe(true);
    expect(can("operator", "reboot")).toBe(true);
    expect(can("operator", "ont.read")).toBe(true);
    expect(can("operator", "traffic.read")).toBe(true);
    expect(can("operator", "task.read")).toBe(true);
  });

  it("tidak boleh mengelola pelanggan, pengaturan, user, atau audit", () => {
    expect(can("operator", "customer.write")).toBe(false);
    expect(can("operator", "customer.read")).toBe(false);
    expect(can("operator", "settings.read")).toBe(false);
    expect(can("operator", "settings.write")).toBe(false);
    expect(can("operator", "users.manage")).toBe(false);
    expect(can("operator", "audit.read")).toBe(false);
  });

  it("peran lain tidak terpengaruh", () => {
    expect(permissionsFor("technician")).toContain("customer.write");
    expect(permissionsFor("viewer")).not.toContain("wifi.write");
    expect(permissionsFor("admin")).toContain("users.manage");
  });
});