import ouiData from "../../data/oui-vendors.json";

/**
 * Client device identification.
 *
 * Sources, in order of trust:
 *  1. hostname reported by the ONT's DHCP/host table (most specific: model names like "Galaxy-A10")
 *  2. MAC OUI (IEEE MA-L registry) — only valid for globally administered (non-randomized) MACs
 *  3. nothing -> we say "tidak diketahui" instead of guessing
 *
 * Randomized (locally administered) MACs are very common on Android 10+/iOS: the 0x02 bit of the
 * first octet is set. Those MACs carry no vendor information at all, so the OUI lookup is skipped
 * instead of being tried "best effort".
 */

export type DeviceKind =
  | "phone"
  | "tablet"
  | "computer"
  | "tv"
  | "router"
  | "camera"
  | "printer"
  | "iot"
  | "console"
  | "unknown";

export type IdentityConfidence = "high" | "medium" | "low" | "none";

export interface ClientIdentity {
  vendor: string | null;
  brand: string | null;
  kind: DeviceKind;
  label: string | null;
  confidence: IdentityConfidence;
  macRandomized: boolean;
}

const OUI_MAP = ouiData.map as Record<string, number>;
const OUI_VENDORS = ouiData.vendors as string[];

export function normalizeMac(mac: string): string {
  return mac.trim().toLowerCase().replace(/[^0-9a-f]/g, "");
}

/** Locally administered bit (0x02 of the first octet) => private / randomized MAC. */
export function isRandomizedMac(mac: string): boolean {
  const hex = normalizeMac(mac);
  if (hex.length !== 12) return false;
  const first = Number.parseInt(hex.slice(0, 2), 16);
  if (!Number.isFinite(first)) return false;
  return (first & 0x02) !== 0;
}

/** IEEE MA-L vendor for a globally administered MAC. Null for randomized/unknown MACs. */
export function lookupOuiVendor(mac: string): string | null {
  const hex = normalizeMac(mac);
  if (hex.length !== 12 || isRandomizedMac(hex)) return null;
  const idx = OUI_MAP[hex.slice(0, 6).toUpperCase()];
  if (idx === undefined) return null;
  const name = OUI_VENDORS[idx];
  return name ? name.trim() : null;
}

interface BrandRule {
  re: RegExp;
  brand: string | null;
  kind: DeviceKind;
}

/** Order matters: specific device families before generic brand keywords. */
const BRAND_RULES: BrandRule[] = [
  { re: /^(iphone|ipad|ipod)|apple-?tv|macbook|imac\b|homepod|airpods/i, brand: "Apple", kind: "phone" },
  { re: /galaxy-?tab|lenovo-?tab|sm-[tx]\d{2}/i, brand: "Samsung", kind: "tablet" },
  { re: /redmi-?pad|mi-?pad|xiaomi-?pad/i, brand: "Xiaomi", kind: "tablet" },
  { re: /galaxy|sm-[agsn]\d{3}/i, brand: "Samsung", kind: "phone" },
  { re: /redmi|poco|xiaomi|mi-?note/i, brand: "Xiaomi", kind: "phone" },
  { re: /oppo/i, brand: "OPPO", kind: "phone" },
  { re: /realme/i, brand: "realme", kind: "phone" },
  { re: /^v\d{4}\b|vivo/i, brand: "vivo", kind: "phone" },
  { re: /infinix/i, brand: "Infinix", kind: "phone" },
  { re: /itel/i, brand: "itel", kind: "phone" },
  { re: /tecno/i, brand: "TECNO", kind: "phone" },
  { re: /honor/i, brand: "HONOR", kind: "phone" },
  { re: /huawei|nova-?\d/i, brand: "Huawei", kind: "phone" },
  { re: /oneplus/i, brand: "OnePlus", kind: "phone" },
  { re: /^(a|m|f)\d{2}\b|^(a|m|f)\d{2}-/i, brand: "Samsung", kind: "phone" },
  { re: /android/i, brand: null, kind: "phone" },
  { re: /^(desktop|laptop|pc)-|windows|thinkpad|ideapad|elitebook/i, brand: null, kind: "computer" },
  { re: /tl-(wr|mr|er|ax)|archer|tenda|mercusys|mw\d{3}r|miwifi|mi-?router|router|dir-\d{3}|deco\b|openwrt/i, brand: null, kind: "router" },
  { re: /smart-?cam|ip-?cam|camera|hikvision|dahua|ezviz|imou|yi-?cam|\bcam\b/i, brand: null, kind: "camera" },
  { re: /printer|deskjet|laserjet|officejet|epson|canon|brother|pixma/i, brand: null, kind: "printer" },
  { re: /bravia|chromecast|roku|android-?tv|smart-?tv|fire-?tv|mi-?tv|tizen|\btv\b/i, brand: null, kind: "tv" },
  { re: /esp32|esp8266|tasmota|tuya|sonoff|shelly|aqara|espressif|smart-?plug|smart-?bulb|sensor/i, brand: null, kind: "iot" },
  { re: /playstation|ps[45]\b|xbox|nintendo/i, brand: null, kind: "console" },
];

/** Vendor string -> brand (+ kind when the vendor only makes one class of device). */
const VENDOR_RULES: Array<{ re: RegExp; brand: string | null; kind: DeviceKind | null }> = [
  { re: /apple/i, brand: "Apple", kind: null },
  { re: /samsung/i, brand: "Samsung", kind: null },
  { re: /xiaomi/i, brand: "Xiaomi", kind: null },
  { re: /oppo|bbk/i, brand: "OPPO", kind: null },
  { re: /vivo/i, brand: "vivo", kind: null },
  { re: /huawei|honor/i, brand: "Huawei", kind: null },
  { re: /realme/i, brand: "realme", kind: null },
  { re: /espressif|tuya/i, brand: null, kind: "iot" },
  { re: /tp-?link|tenda|mercusys|ruckus|ubiquiti|aruba|mikrotik|cisco|d-?link/i, brand: null, kind: "router" },
  { re: /intel|dell|hewlett|lenovo|asustek|acer|micro-star|toshiba/i, brand: null, kind: "computer" },
];

/** "Galaxy-A10" -> "Galaxy A10"; "A14-milik-Sri" -> "A14"; leaves arbitrary names untouched. */
export function modelFromHostname(hostname: string): string {
  const trimmed = hostname.trim();
  if (!trimmed) return "";
  const withoutOwner = trimmed.replace(/[-_ ]?milik[-_ ].*$/i, "");
  const spaced = /[-_]/.test(withoutOwner) ? withoutOwner.replace(/[-_]+/g, " ") : withoutOwner;
  return spaced.replace(/\s+/g, " ").trim();
}

export function identifyClient(input: { mac: string; hostname?: string | null }): ClientIdentity {
  const mac = normalizeMac(input.mac);
  const macRandomized = isRandomizedMac(mac);
  const vendor = lookupOuiVendor(mac);
  const hostname = (input.hostname ?? "").trim();

  let brand: string | null = null;
  let kind: DeviceKind = "unknown";
  let label: string | null = null;
  let confidence: IdentityConfidence = "none";

  if (hostname) {
    // Normalize separators only (case preserved) so "Smart_Camera" matches the same rule as "Smart-Camera".
    const probe = hostname.replace(/[_ ]+/g, "-");
    for (const rule of BRAND_RULES) {
      const match = probe.match(rule.re);
      if (!match || match.index === undefined) continue;
      brand = rule.brand;
      kind = rule.kind;
      confidence = rule.brand ? "high" : "medium";
      // Trim anything before the matched token (e.g. "Joses-Galaxy-S9" -> "Galaxy-S9").
      const model = modelFromHostname(probe.slice(match.index));
      label = brand && model && !model.toLowerCase().startsWith(brand.toLowerCase())
        ? `${brand} ${model}`.trim()
        : model || brand;
      break;
    }
  }

  // Hostname unknown or absent: OUI vendor still identifies the brand (never for randomized MACs).
  if (!label && vendor) {
    const vrule = VENDOR_RULES.find((r) => r.re.test(vendor));
    brand = vrule?.brand ?? null;
    if (vrule?.kind && kind === "unknown") kind = vrule.kind;
    label = brand ?? vendor;
    confidence = brand ? "medium" : "low";
  }

  if (!label && hostname) {
    label = modelFromHostname(hostname);
    confidence = "low";
  }

  const finalLabel = label || "Tidak diketahui";
  return { vendor, brand, kind, label: finalLabel, confidence, macRandomized };
}

export const DEVICE_KIND_LABELS: Record<DeviceKind, string> = {
  phone: "Ponsel",
  tablet: "Tablet",
  computer: "Komputer",
  tv: "TV / Android TV",
  router: "Router / AP",
  camera: "Kamera CCTV",
  printer: "Printer",
  iot: "Perangkat IoT",
  console: "Konsol game",
  unknown: "Tidak diketahui",
};