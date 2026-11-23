import { describe, expect, it } from "vitest";
import { discoverCapability, describeRestrictions } from "../src/domain/capability";
import { computeStatus } from "../src/domain/status";
import { extractWifiClients, normalizeDevice, parseDeviceId, readOpticalPower, normalizeDbm } from "../src/domain/normalize";
import { buildWritePlan, isAllowedParameterPath, validatePassword, validateSsid } from "../src/domain/validation";
import { computeRate } from "../src/services/traffic";
import { deviceById, loadDevices, THRESHOLDS } from "./helpers";

describe("parseDeviceId", () => {
  it("memecah OUI/product class/serial termasuk karakter URL-encoded", () => {
    const parts = parseDeviceId("1C25E1-GM220%2DS-CIOT156BDF40");
    expect(parts.oui).toBe("1C25E1");
    expect(parts.productClass).toBe("GM220-S");
    expect(parts.serial).toBe("CIOT156BDF40");
  });

  it("menangani product class dengan spasi", () => {
    const parts = parseDeviceId("6CD2B5-F477V2%20EPON-RTEGC6B55F34");
    expect(parts.productClass).toBe("F477V2 EPON");
    expect(parts.serial).toBe("RTEGC6B55F34");
  });
});

describe("capability discovery (data nyata dari ACS)", () => {
  it("GM630 hanya mengekspos slot 1 dan 5", () => {
    const cap = discoverCapability(deviceById("1C25E1-GM630-CIOT25888E28"));
    expect(cap.slots.map((s) => s.slot)).toEqual([1, 5]);
    expect(cap.trRoot).toBe("InternetGatewayDevice");
    expect(cap.features.supported).toBe(true);
    expect(cap.slots[0]!.paths.ssid).toBe("InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID");
    expect(cap.slots[0]!.writable.ssid).toBe(true);
    expect(cap.slots[0]!.writable.password).toBe(true);
  });

  it("GM220-S yang sama model dapat punya 4 atau 1 slot — tidak diasumsikan", () => {
    const four = discoverCapability(deviceById("1C25E1-GM220%2DS-CIOT156BDF40"));
    const one = discoverCapability(deviceById("1C25E1-GM220%2DS-CIOT2330F1D0"));
    expect(four.slots.map((s) => s.slot)).toEqual([1, 2, 3, 4]);
    expect(one.slots.map((s) => s.slot)).toEqual([1]);
  });

  it("SIGMA ZX-F609V9 tanpa LANDevice ditandai unsupported dengan alasan", () => {
    const cap = discoverCapability(deviceById("28C01B-SIGMA"));
    expect(cap.slots).toHaveLength(0);
    expect(cap.features.supported).toBe(false);
    expect(cap.unsupportedReason).toMatch(/tidak mengekspos konfigurasi WiFi/i);
  });

  it("mendeteksi RSSI hanya pada model yang melaporkannya", () => {
    const huawei = discoverCapability(deviceById("00259E-HG8245H5"));
    const zte = discoverCapability(deviceById("1C25E1-GM630"));
    const ruckus = discoverCapability(deviceById("001392-ZoneFlex"));
    expect(huawei.features.rssi).toBe(true);
    expect(zte.features.rssi).toBe(false);
    // Ruckus ZF7372 punya 2 LANDevice × 8 WLANConfiguration → 16 slot unik
    expect(ruckus.slots).toHaveLength(16);
    expect(new Set(ruckus.slots.map((s) => s.slot)).size).toBe(16);
    expect(ruckus.slots[0]!.slot).toBe(101);
    expect(ruckus.slots[8]!.slot).toBe(201);
    expect(ruckus.features.rssi).toBe(true);
  });

  it("slot hints model hanya memberi label, bukan menentukan jumlah slot", () => {
    const cap = discoverCapability(deviceById("1C25E1-GM220%2DS-CIOT2330F1D0"), {
      key: "tr098.zte.gm220s",
      slotHints: [
        { slot: 1, band: "2.4GHz" },
        { slot: 2, band: "5GHz" },
        { slot: 3 },
        { slot: 4 },
      ],
    });
    expect(cap.slots).toHaveLength(1);
    expect(cap.slots[0]!.band).toBe("2.4GHz");
  });

  it("menandai parameter read-only sebagai batasan yang terlihat", () => {
    const dev = deviceById("1C25E1-GM630");
    const cap = discoverCapability(dev);
    const slot = cap.slots[0]!;
    // Password readable? Ini hanya memastikan deskripsi konsisten dengan flag writable.
    const notes = describeRestrictions(slot);
    expect(Array.isArray(notes)).toBe(true);
    if (!slot.writable.password) expect(notes.join(" ")).toMatch(/password/i);
  });
});

describe("status & freshness", () => {
  const now = new Date("2026-11-23T12:00:00Z");
  it("online bila inform segar", () => {
    expect(computeStatus("2026-11-23T11:58:00Z", THRESHOLDS, now).status).toBe("online");
  });
  it("delayed bila lewat ambang online tapi belum offline", () => {
    expect(computeStatus("2026-11-23T11:30:00Z", THRESHOLDS, now).status).toBe("delayed");
  });
  it("offline bila melewati ambang stale", () => {
    expect(computeStatus("2026-11-20T11:30:00Z", THRESHOLDS, now).status).toBe("offline");
  });
  it("unknown tanpa timestamp", () => {
    const r = computeStatus(null, THRESHOLDS, now);
    expect(r.status).toBe("unknown");
    expect(r.ageSeconds).toBeNull();
  });
  it("timestamp invalid tidak dianggap online", () => {
    expect(computeStatus("bukan-tanggal", THRESHOLDS, now).status).toBe("unknown");
  });
});

describe("normalisasi perangkat", () => {
  it("menurunkan vendor/model/serial saat DeviceInfo kosong", () => {
    const { device } = normalizeDevice(deviceById("6CD2B5-F477V2"), THRESHOLDS);
    expect(device.manufacturer).toBeTruthy();
    expect(device.serialNumber).toBe("6c:d2:b5:fc:1d:f9");
    expect(device.model).toBe("F477V2 EPON");
    expect(device.wanPppoeUsername).toBe("DianKC2");
  });

  it("membaca optical power dari VirtualParameters dan menormalkan satuan", () => {
    const rx = readOpticalPower(deviceById("1C25E1-GM630"));
    expect(rx.value).not.toBeNull();
    expect(rx.value!).toBeLessThan(0);
    expect(normalizeDbm(632)).toBe(-6.32);
    expect(normalizeDbm(-11.95)).toBe(-11.95);
  });

  it("semua fixture menghasilkan identitas yang dapat dipakai", () => {
    for (const raw of loadDevices()) {
      const { device } = normalizeDevice(raw, THRESHOLDS);
      expect(device.acsDeviceId).toBe(raw._id);
      expect(device.lastInformAt).toBeTruthy();
    }
  });
});

describe("WiFi clients", () => {
  it("menggabungkan tabel asosiasi dan host tanpa duplikasi MAC", () => {
    const dev = deviceById("6CD2B5-F477V2");
    const cap = discoverCapability(dev);
    const clients = extractWifiClients(dev, cap);
    expect(clients.length).toBeGreaterThan(0);
    const macs = clients.map((c) => c.mac.toLowerCase());
    expect(new Set(macs).size).toBe(macs.length);
    expect(clients.every((c) => /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(c.mac))).toBe(true);
    expect(clients.some((c) => c.source === "associated-device")).toBe(true);
  });

  it("mengembalikan kosong untuk perangkat tanpa WiFi", () => {
    const dev = deviceById("28C01B-SIGMA");
    const cap = discoverCapability(dev);
    expect(extractWifiClients(dev, cap)).toHaveLength(0);
  });
});

describe("validasi input WiFi", () => {
  it("menolak SSID kosong, terlalu panjang, atau karakter kontrol", () => {
    expect(validateSsid("")).not.toBeNull();
    expect(validateSsid("a".repeat(33))).not.toBeNull();
    expect(validateSsid("wifi\u0007x")).not.toBeNull();
    expect(validateSsid("  spasi  ")).not.toBeNull();
    expect(validateSsid("Rumah Jose")).toBeNull();
  });

  it("menghitung panjang SSID dalam byte UTF-8", () => {
    // 11 karakter emoji × 4 byte = 44 byte > 32
    expect(validateSsid("😀".repeat(9))).not.toBeNull();
  });

  it("menolak password di luar 8-63 karakter ASCII", () => {
    expect(validatePassword("pendek")).not.toBeNull();
    expect(validatePassword("a".repeat(64))).not.toBeNull();
    expect(validatePassword("validpass123")).toBeNull();
  });
});

describe("buildWritePlan", () => {
  it("membangun parameter hanya untuk field yang dikirim", () => {
    const cap = discoverCapability(deviceById("6CD2B5-F477V2"));
    const plan = buildWritePlan(cap, 1, { ssid: "Rumah Baru", password: "rahasia12345" });
    expect(plan.ok).toBe(true);
    const paths = plan.plan!.parameterValues.map(([p]) => p);
    expect(paths).toEqual([
      "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID",
      "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase",
    ]);
    expect(plan.plan!.parameterValues[1]![2]).toBe("xsd:string");
  });

  it("menolak slot yang tidak ada pada perangkat", () => {
    const cap = discoverCapability(deviceById("1C25E1-GM630"));
    const plan = buildWritePlan(cap, 2, { ssid: "X" });
    expect(plan.ok).toBe(false);
    expect(plan.issues[0]!.field).toBe("slot");
  });

  it("menolak perubahan kosong", () => {
    const cap = discoverCapability(deviceById("6CD2B5-F477V2"));
    const plan = buildWritePlan(cap, 1, {});
    expect(plan.ok).toBe(false);
  });

  it("semua path yang dihasilkan ada di allowlist perangkat", () => {
    const cap = discoverCapability(deviceById("00259E-HG8245H5"));
    const plan = buildWritePlan(cap, 1, { ssid: "Test", enabled: false });
    expect(plan.ok).toBe(true);
    for (const [p] of plan.plan!.parameterValues) {
      expect(isAllowedParameterPath(cap, p)).toBe(true);
    }
  });

  it("path di luar allowlist ditolak", () => {
    const cap = discoverCapability(deviceById("00259E-HG8245H5"));
    expect(isAllowedParameterPath(cap, "InternetGatewayDevice.DeviceInfo.SerialNumber")).toBe(false);
    expect(isAllowedParameterPath(cap, "InternetGatewayDevice.LANDevice.1.WLANConfiguration.9.SSID")).toBe(false);
  });
});

describe("perhitungan rate trafik", () => {
  it("ambang interval minimum mencegah spike saat worker restart", async () => {
    const { MIN_RATE_INTERVAL_SECONDS } = await import("../src/services/traffic");
    expect(MIN_RATE_INTERVAL_SECONDS).toBeGreaterThanOrEqual(20);
  });

  it("menghitung bps dari delta byte", () => {
    expect(computeRate(0, 1_250_000, 10)).toBe(1_000_000);
  });
  it("mengembalikan null saat counter reset/wrap", () => {
    expect(computeRate(1000, 500, 10)).toBeNull();
  });
  it("mengembalikan null tanpa sampel sebelumnya", () => {
    expect(computeRate(null, 500, 10)).toBeNull();
    expect(computeRate(0, 500, null)).toBeNull();
  });
});
