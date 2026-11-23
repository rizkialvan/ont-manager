import { findFirstString, instanceKeys, isNode, nodeAt, numberOf, stringOf, booleanOf } from "./tree.js";
import { computeStatus, type StatusThresholds } from "./status.js";
import { identifyClient } from "./deviceIdentity.js";
import type { DiscoveredCapability, NormalizedDevice, WifiClientRecord } from "./types.js";

/** OUIs confirmed from this network's own device population. Unknown OUIs stay unknown. */
const OUI_VENDOR: Record<string, string> = {
  "1C25E1": "ZTE",
  "00259E": "Huawei",
  "001392": "Ruckus Wireless",
  "6CD2B5": "Nokia",
};

export function decodeIdPart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export interface DeviceIdParts {
  oui: string | null;
  productClass: string | null;
  serial: string | null;
}

/** GenieACS device id format: <OUI>-<ProductClass>-<Serial>, parts URL-encoded. */
export function parseDeviceId(id: string): DeviceIdParts {
  const parts = id.split("-");
  if (parts.length < 3) {
    return { oui: parts[0] ? decodeIdPart(parts[0]) : null, productClass: null, serial: null };
  }
  const oui = decodeIdPart(parts[0]!);
  const productClass = decodeIdPart(parts.slice(1, -1).join("-"));
  const serial = decodeIdPart(parts[parts.length - 1]!);
  return { oui, productClass, serial };
}

export function normalizeDevice(raw: unknown, thresholds: StatusThresholds, now: Date = new Date()): {
  device: NormalizedDevice;
  status: ReturnType<typeof computeStatus>;
  capability: DiscoveredCapability | null;
} {
  const id = isNode(raw) && typeof raw["_id"] === "string" ? raw["_id"] : "";
  const parts = parseDeviceId(id);
  const root = nodeAt(raw, ["InternetGatewayDevice"]) ?? nodeAt(raw, ["Device"]);
  const rootKey = nodeAt(raw, ["InternetGatewayDevice"]) ? "InternetGatewayDevice" : "Device";
  const info = nodeAt(root, [rootKey === "InternetGatewayDevice" ? "DeviceInfo" : "DeviceInfo"]);

  const manufacturer =
    stringOf(nodeAt(info, ["Manufacturer"])) ?? (parts.oui ? OUI_VENDOR[parts.oui.toUpperCase()] ?? null : null);
  const model = stringOf(nodeAt(info, ["ModelName"])) ?? parts.productClass;
  const serial =
    stringOf(nodeAt(info, ["SerialNumber"])) ??
    stringOf(nodeAt(info, ["X_CU_SerialNumber"])) ??
    parts.serial;

  const wan = findWanProfile(raw, rootKey);
  const optical = readOpticalPower(raw);

  const device: NormalizedDevice = {
    acsDeviceId: id,
    oui: parts.oui,
    productClass: parts.productClass,
    serialNumber: serial,
    manufacturer,
    model,
    hardwareVersion: stringOf(nodeAt(info, ["HardwareVersion"])),
    firmwareVersion: stringOf(nodeAt(info, ["SoftwareVersion"])),
    lastInformAt: isoOf(raw, "_lastInform"),
    lastBootAt: isoOf(raw, "_lastBoot"),
    lastBootstrapAt: isoOf(raw, "_lastBootstrap"),
    registeredAt: isoOf(raw, "_registered"),
    informIntervalSec: numberOf(nodeAt(root, ["ManagementServer", "PeriodicInformInterval"])),
    uptimeSec: numberOf(nodeAt(info, ["UpTime"])),
    wanPppoeUsername: wan.pppoeUsername,
    wanIp: wan.ipAddress,
    opticalRxDbm: optical.value,
    tags: Array.isArray(isNode(raw) ? raw["_tags"] : null)
      ? ((raw as Record<string, unknown>)["_tags"] as unknown[]).filter((t): t is string => typeof t === "string")
      : [],
  };

  return { device, status: computeStatus(device.lastInformAt, thresholds, now), capability: null };
}

function isoOf(raw: unknown, key: string): string | null {
  if (!isNode(raw)) return null;
  const v = raw[key];
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  return null;
}

function findWanProfile(raw: unknown, rootKey: string): { pppoeUsername: string | null; ipAddress: string | null } {
  const root = nodeAt(raw, [rootKey]);
  const wanDevices = nodeAt(root, ["WANDevice"]);
  let pppoe: string | null = null;
  let ip: string | null = null;
  for (const wi of instanceKeys(wanDevices)) {
    const connDevices = nodeAt(wanDevices, [wi, "WANConnectionDevice"]);
    for (const ci of instanceKeys(connDevices)) {
      for (const type of ["WANPPPConnection", "WANIPConnection"]) {
        const conns = nodeAt(connDevices, [ci, type]);
        for (const ni of instanceKeys(conns)) {
          const conn = nodeAt(conns, [ni]);
          if (!pppoe) {
            pppoe =
              stringOf(nodeAt(conn, ["Username"])) ??
              stringOf(nodeAt(conn, ["X_CU_Username"])) ??
              stringOf(nodeAt(conn, ["X_CT-COM_Username"]));
          }
          if (!ip) ip = stringOf(nodeAt(conn, ["ExternalIPAddress"]));
        }
      }
    }
  }
  return { pppoeUsername: pppoe, ipAddress: ip };
}

/** Optical RX power from virtual parameters first, then vendor TR-069 paths. */
export function readOpticalPower(raw: unknown): { value: number | null; source: string | null } {
  const vp = nodeAt(raw, ["VirtualParameters"]);
  if (vp) {
    for (const key of Object.keys(vp)) {
      if (!/rxpower|rx_power|rxoptical/i.test(key)) continue;
      const n = numericValue(vp[key]);
      if (n !== null) return { value: normalizeDbm(n), source: `VirtualParameters.${key}` };
    }
  }
  const scan = (node: unknown, path: string, depth: number): { value: number; source: string } | null => {
    if (!isNode(node) || depth > 7) return null;
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("_")) continue;
      const next = path ? `${path}.${k}` : k;
      if (/RXPower$/i.test(k)) {
        const n = numericValue(v);
        if (n !== null) return { value: n, source: next };
      }
      if (isNode(v)) {
        const found = scan(v, next, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  const found = scan(raw, "", 0);
  if (!found) return { value: null, source: null };
  return { value: normalizeDbm(found.value), source: found.source };
}

/** Some vendors report RX power in 0.01 dBm or 0.1 dBm units (e.g. 632 → 6.32 dBm is still wrong; 632 → -6.32). */
export function normalizeDbm(raw: number): number {
  let v = raw;
  if (Math.abs(v) > 100) v = v / 100;
  else if (Math.abs(v) > 40) v = v / 10;
  // Optical RX is always negative dBm for a working link; vendor paths sometimes drop the sign.
  if (v > 0 && v < 40) v = -v;
  return Math.round(v * 100) / 100;
}

function numericValue(node: unknown): number | null {
  if (!isNode(node)) return null;
  const v = node["_value"];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Extracts WiFi clients from both the association table and the LAN host table, deduped by MAC.
 *  Host tables report wireless clients as `WLAN` (Nokia/ZTE older) or `802.11` (Huawei/ZTE newer),
 *  and wired hosts as `Ethernet` — only wireless interfaces are clients of the WiFi network. */
export function extractWifiClients(
  raw: unknown,
  capability: DiscoveredCapability,
): WifiClientRecord[] {
  const byMac = new Map<string, WifiClientRecord>();
  const root = isNode(raw) ? nodeAt(raw, [capability.trRoot]) : null;
  if (!root) return [];

  for (const slot of capability.slots) {
    if (!slot.paths.associatedRoot) continue;
    const assocRoot = nodeAt(root, slot.paths.associatedRoot.split(".").slice(1));
    for (const idx of instanceKeys(assocRoot)) {
      const entry = nodeAt(assocRoot, [idx]);
      if (!entry) continue;
      const mac = firstMac(entry);
      if (!mac) continue;
      const rssiKey = Object.keys(entry).find((k) => /rssi|signal/i.test(k));
      const rssiNode = rssiKey ? entry[rssiKey] : undefined;
      const rssi = typeof rssiNode === "object" && rssiNode !== null
        ? normalizeRssi(numberOf(rssiNode))
        : null;
      const ip = stringOf(nodeAt(entry, ["AssociatedDeviceIPAddress"])) ?? stringOf(nodeAt(entry, ["AssociatedDeviceIPv6Address"]));
      const hostname = stringOf(nodeAt(entry, ["HostName"])) ?? hostnameFromVendor(entry);
      const key = mac.toLowerCase();
      const existing = byMac.get(key);
      const record: WifiClientRecord = {
        mac,
        ip: ip ?? existing?.ip ?? null,
        hostname: hostname ?? existing?.hostname ?? null,
        slot: slot.slot,
        ssid: slot.observed.ssid,
        rssi: rssi ?? existing?.rssi ?? null,
        interfaceType: "WLAN",
        // Presence in the association table is the strongest evidence TR-069 gives us:
        // the station is associated to this SSID right now.
        active: true,
        presence: "associated",
        source: "associated-device",
      };
      byMac.set(key, record);
    }
  }

  // Hosts table adds hostnames/IPs for clients that are also in the association table.
  const lanDevices = nodeAt(root, ["LANDevice"]);
  for (const lan of instanceKeys(lanDevices)) {
    const hosts = nodeAt(root, ["LANDevice", lan, "Hosts", "Host"]);
    for (const idx of instanceKeys(hosts)) {
      const entry = nodeAt(hosts, [idx]);
      if (!entry) continue;
      const iface = stringOf(nodeAt(entry, ["InterfaceType"])) ?? "";
      if (!isWirelessInterface(iface)) continue;
      const mac = stringOf(nodeAt(entry, ["MACAddress"]));
      if (!mac || !isMac(mac)) continue;
      const ip = stringOf(nodeAt(entry, ["IPAddress"]));
      const hostname = stringOf(nodeAt(entry, ["HostName"])) ?? hostnameFromVendor(entry);
      const hostActive = booleanOf(nodeAt(entry, ["Active"]));
      const key = mac.toLowerCase();
      const existing = byMac.get(key);
      if (existing) {
        existing.hostname = existing.hostname ?? hostname;
        existing.ip = existing.ip ?? ip;
        // Association evidence outranks the host table; only upgrade "lease" to "host-active".
        if (existing.presence === "lease" && hostActive === true) {
          existing.presence = "host-active";
          existing.active = true;
        }
        continue;
      }
      byMac.set(key, {
        mac,
        ip,
        hostname,
        slot: null,
        ssid: null,
        rssi: null,
        interfaceType: iface || "WLAN",
        // ZTE reports Host.Active; Nokia/Huawei/F460 do not. A bare host entry is a DHCP lease,
        // which proves the device used the network at some point, not that it is online now.
        // Active=false is real evidence of the opposite, so it must not be flattened into "lease".
        active: hostActive,
        presence: hostActive === true ? "host-active" : hostActive === false ? "host-inactive" : "lease",
        source: "hosts-table",
      });
    }
  }

  const clients = [...byMac.values()];
  for (const client of clients) {
    const identity = identifyClient({ mac: client.mac, hostname: client.hostname });
    client.vendor = identity.vendor;
    client.brand = identity.brand;
    client.deviceKind = identity.kind;
    client.deviceLabel = identity.label;
    client.identityConfidence = identity.confidence;
    client.macRandomized = identity.macRandomized;
  }
  return clients.sort((a, b) => a.mac.localeCompare(b.mac));
}

/** WLAN / 802.11 / WiFi — the host table's wireless interface labels differ per vendor. */
export function isWirelessInterface(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (!v) return false;
  if (v === "wlan" || v === "wifi" || v === "wireless") return true;
  return /^802\.11/.test(v) || /wireless|wlan/.test(v);
}

function isMac(value: string): boolean {
  return /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(value);
}

/** RSSI is dBm and always <= 0; some APs export the absolute value and 0 means "not measured". */
export function normalizeRssi(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (value === 0) return null;
  const v = value > 0 ? -value : value;
  if (v < -120 || v > -1) return null;
  return Math.round(v);
}

function firstMac(entry: Record<string, unknown>): string | null {
  for (const key of Object.keys(entry)) {
    if (!/macaddress/i.test(key)) continue;
    const v = entry[key];
    const s = isNode(v) ? stringOf(v) : typeof v === "string" ? v : null;
    if (s && /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(s)) return s;
  }
  return null;
}

function hostnameFromVendor(entry: Record<string, unknown>): string | null {
  for (const [k, v] of Object.entries(entry)) {
    if (!/hostname|description/i.test(k)) continue;
    const s = isNode(v) ? stringOf(v) : null;
    if (s) return s;
  }
  return null;
}

/** Convenience for the UI: human-readable "how stale is this" string. */
export function relativeAge(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds} dtk lalu`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} mnt lalu`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} jam lalu`;
  return `${Math.floor(seconds / 86400)} hari lalu`;
}

export { findFirstString };
