import { describe, expect, it } from "vitest";
import {
  identifyClient,
  isRandomizedMac,
  lookupOuiVendor,
  modelFromHostname,
  normalizeMac,
} from "../src/domain/deviceIdentity";
import { extractWifiClients, isWirelessInterface, normalizeRssi } from "../src/domain/normalize";
import { discoverCapability } from "../src/domain/capability";
import { loadDevices } from "./helpers";

/**
 * Fixtures/expectations below come from hostnames actually reported by ONTs in this network
 * (see docs/CAPABILITY-MAP.md), not invented examples.
 */
describe("identitas client WiFi dari hostname", () => {
  const cases: Array<[string, string | null, string, string]> = [
    // hostname, expected brand, expected kind, expected label
    ["Galaxy-A10", "Samsung", "phone", "Samsung Galaxy A10"],
    ["Joses-Galaxy-S9", "Samsung", "phone", "Samsung Galaxy S9"],
    ["Galaxy-Tab-S10-Lite", "Samsung", "tablet", "Samsung Galaxy Tab S10 Lite"],
    ["A14-milik-Sri", "Samsung", "phone", "Samsung A14"],
    ["Redmi-9T", "Xiaomi", "phone", "Xiaomi Redmi 9T"],
    ["POCO-M7-Pro-5G", "Xiaomi", "phone", "Xiaomi POCO M7 Pro 5G"],
    ["OPPO-A15s", "OPPO", "phone", "OPPO A15s"],
    ["realme-C11-2021", "realme", "phone", "realme C11 2021"],
    ["V2039", "vivo", "phone", "vivo V2039"],
    ["Infinix-HOT-60-Pro", "Infinix", "phone", "Infinix HOT 60 Pro"],
    ["itel-A100C", "itel", "phone", "itel A100C"],
    ["iPhone-nya-Budi", "Apple", "phone", "Apple iPhone nya Budi"],
    ["Smart_Camera", null, "camera", "Smart Camera"],
    ["TL-WR840N", null, "router", "TL WR840N"],
    ["Tenda", null, "router", "Tenda"],
  ];

  for (const [hostname, brand, kind, label] of cases) {
    it(`mengenali "${hostname}"`, () => {
      const id = identifyClient({ mac: "00:11:22:33:44:55", hostname });
      expect(id.kind).toBe(kind);
      expect(id.label).toBe(label);
      if (brand) expect(id.brand).toBe(brand);
    });
  }

  it("menandai hostname tak dikenal tanpa OUI sebagai identitas lemah, bukan menebak", () => {
    const id = identifyClient({ mac: "00:11:22:33:44:55", hostname: "salsaaa" });
    expect(id.kind).toBe("unknown");
    expect(id.confidence).toBe("low");
  });

  it("membersihkan sufiks 'milik-<nama>' dari hostname", () => {
    expect(modelFromHostname("A06-milik-novita")).toBe("A06");
    expect(modelFromHostname("Galaxy-A01")).toBe("Galaxy A01");
  });
});

describe("OUI dan MAC acak", () => {
  it("mendeteksi MAC locally administered (private/random)", () => {
    for (const mac of ["0E:9F:77:9D:2F:B8", "2e:f7:37:9d:ba:93", "66:77:9d:cb:42:c1", "DA:47:32:AA:E9:10"]) {
      expect(isRandomizedMac(mac)).toBe(true);
    }
  });

  it("tidak menganggap MAC global sebagai acak", () => {
    for (const mac of ["F4:DB:E3:8E:D9:3C", "2C:D8:DE:9B:4C:43", "C4:FE:5B:71:4E:1D", "58:D9:D5:0F:27:48"]) {
      expect(isRandomizedMac(mac)).toBe(false);
    }
  });

  it("membaca vendor dari OUI hanya untuk MAC global", () => {
    expect(lookupOuiVendor("F4:DB:E3:8E:D9:3C")).toMatch(/Apple/i);
    expect(lookupOuiVendor("58:D9:D5:0F:27:48")).toMatch(/Tenda/i);
    expect(lookupOuiVendor("0E:9F:77:9D:2F:B8")).toBeNull();
  });

  it("memberi label 'MAC acak' saat tidak ada hostname maupun OUI", () => {
    const id = identifyClient({ mac: "0E:9F:77:9D:2F:B8", hostname: null });
    expect(id.macRandomized).toBe(true);
    expect(id.vendor).toBeNull();
    expect(id.kind).toBe("unknown");
    expect(id.label).toBe("Tidak diketahui");
  });

  it("memakai vendor OUI saat hostname tidak informatif", () => {
    const id = identifyClient({ mac: "F4:DB:E3:8E:D9:3C", hostname: "salsaaa" });
    expect(id.brand).toBe("Apple");
    expect(id.vendor).toMatch(/Apple/i);
  });
});

describe("MAC dan interface", () => {
  it("menormalkan format MAC", () => {
    expect(normalizeMac("F4-DB-E3-8E-D9-3C")).toBe("f4dbe38ed93c");
  });

  it("menerima WLAN dan 802.11, menolak Ethernet", () => {
    expect(isWirelessInterface("WLAN")).toBe(true);
    expect(isWirelessInterface("802.11")).toBe(true);
    expect(isWirelessInterface("802.11ac")).toBe(true);
    expect(isWirelessInterface("Ethernet")).toBe(false);
    expect(isWirelessInterface("")).toBe(false);
  });

  it("menormalkan RSSI absolut dan membuang nilai 0", () => {
    expect(normalizeRssi(44)).toBe(-44);
    expect(normalizeRssi(-54)).toBe(-54);
    expect(normalizeRssi(0)).toBeNull();
    expect(normalizeRssi(null)).toBeNull();
  });
});

describe("ekstraksi client dari fixture nyata", () => {
  it("menyertakan host 802.11 (Huawei/ZTE) sebagai client WiFi", () => {
    const huawei = loadDevices().find((d) => d._id.startsWith("00259E-HG8245H5"))!;
    const clients = extractWifiClients(huawei, discoverCapability(huawei));
    // Fixture punya host WiFi ber-InterfaceType 802.11 + tabel asosiasi.
    expect(clients.length).toBeGreaterThan(0);
    expect(clients.some((c) => c.interfaceType?.startsWith("802.11") || c.source === "associated-device")).toBe(true);
    for (const c of clients) {
      expect(c.deviceKind).toBeDefined();
      expect(c.identityConfidence).toBeDefined();
      expect(typeof c.macRandomized).toBe("boolean");
    }
  });

  it("tidak memasukkan host Ethernet ke daftar client WiFi", () => {
    for (const dev of loadDevices()) {
      const cap = discoverCapability(dev);
      for (const c of extractWifiClients(dev, cap)) {
        expect(c.interfaceType ?? "WLAN").not.toBe("Ethernet");
      }
    }
  });
});

describe("bukti keberadaan client (presence)", () => {
  it("host di tabel asosiasi selalu dianggap aktif", () => {
    const dev = loadDevices().find((d) => d._id.startsWith("6CD2B5-F477V2"))!;
    const clients = extractWifiClients(dev, discoverCapability(dev));
    const assoc = clients.filter((c) => c.source === "associated-device");
    expect(assoc.length).toBeGreaterThan(0);
    for (const c of assoc) {
      expect(c.presence).toBe("associated");
      expect(c.active).toBe(true);
    }
  });

  it("host tanpa flag Active hanya 'lease' dan active null (tidak diklaim aktif)", () => {
    const dev = loadDevices().find((d) => d._id.startsWith("00259E-HG8245H5"))!;
    const clients = extractWifiClients(dev, discoverCapability(dev));
    const lease = clients.filter((c) => c.presence === "lease");
    for (const c of lease) {
      expect(c.active).toBeNull();
      expect(c.source).toBe("hosts-table");
    }
  });

  it("flag Host.Active dari ZTE dipakai apa adanya (true / false / tidak ada)", () => {
    const dev = loadDevices().find((d) => d._id.startsWith("1C25E1-GM630-CIOT25888E28"))!;
    const clients = extractWifiClients(dev, discoverCapability(dev));
    expect(clients.every((c) => ["associated", "host-active", "host-inactive", "lease"].includes(c.presence))).toBe(true);

    // Fixture GM630: satu host ditandai Active=false, dua tanpa flag.
    const inactive = clients.filter((c) => c.presence === "host-inactive");
    expect(inactive.length).toBeGreaterThan(0);
    for (const c of inactive) {
      expect(c.active).toBe(false);
      expect(c.source).toBe("hosts-table");
    }
    const lease = clients.filter((c) => c.presence === "lease");
    expect(lease.length).toBeGreaterThan(0);
    for (const c of lease) expect(c.active).toBeNull();

    // Bukti asosiasi tidak boleh diturunkan oleh tabel host.
    for (const c of clients.filter((x) => x.presence === "associated")) expect(c.active).toBe(true);
  });
});