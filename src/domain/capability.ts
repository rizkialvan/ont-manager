import {
  booleanOf,
  instanceKeys,
  isNode,
  isWritable,
  nodeAt,
  numberOf,
  stringOf,
  timestampOf,
} from "./tree.js";
import type { DiscoveredCapability, TrRoot, WifiSlotCapability } from "./types.js";

export interface ProfileHint {
  key: string;
  productClass?: string | null;
  trRoot?: TrRoot;
  slotHints?: Array<{ slot: number; label?: string; band?: string | null }>;
}

const KNOWN_PARAMS = {
  ssid: "SSID",
  enable: "Enable",
  keyPassphrase: "KeyPassphrase",
  beaconType: "BeaconType",
  ssidAdvertised: "SSIDAdvertisementEnabled",
  bssid: "BSSID",
  totalAssociations: "TotalAssociations",
} as const;

/**
 * Discovers WiFi capabilities from the live ACS device document.
 * Nothing is assumed per model: a slot exists only if the ACS tree contains it,
 * and a field is writable only if the ACS marks that exact node writable.
 */
export function discoverCapability(device: unknown, hint?: ProfileHint): DiscoveredCapability {
  const notes: string[] = [];
  const slots: WifiSlotCapability[] = [];
  const now = new Date().toISOString();

  const tr098Root = nodeAt(device, ["InternetGatewayDevice"]);
  const tr181Root = nodeAt(device, ["Device"]);
  const trRoot: TrRoot | null = tr098Root ? "InternetGatewayDevice" : tr181Root ? "Device" : null;

  if (!trRoot) {
    return {
      trRoot: "InternetGatewayDevice",
      slots: [],
      features: emptyFeatures(),
      unsupportedReason: "Dokumen perangkat tidak memiliki root TR-098 maupun TR-181",
      discoveredAt: now,
      notes,
    };
  }

  if (trRoot === "InternetGatewayDevice") {
    const root = nodeAt(device, ["InternetGatewayDevice"]);
    const lanDevices = nodeAt(root, ["LANDevice"]);
    const lanIdx = instanceKeys(lanDevices);
    if (lanIdx.length === 0) notes.push("Perangkat tidak mengekspos LANDevice (tidak ada data WiFi)");
    // Multi-radio devices (e.g. access points with two LANDevice branches) reuse WLAN
    // indices 1..n per branch. Slot identity must stay unique, so with more than one
    // branch the slot becomes <lanDevice><NN> (e.g. 101 = LANDevice 1, WLAN 1).
    const branchesWithWlan = lanIdx.filter((lan) =>
      instanceKeys(nodeAt(root, ["LANDevice", lan, "WLANConfiguration"])).length > 0,
    );
    const multiBranch = branchesWithWlan.length > 1;
    if (multiBranch) notes.push("Multi-radio: slot diberi nomor <radio><SSID> agar unik (mis. 101 = radio 1 SSID 1)");
    for (const lan of lanIdx) {
      const wlan = nodeAt(root, ["LANDevice", lan, "WLANConfiguration"]);
      for (const idx of instanceKeys(wlan)) {
        const slotNode = nodeAt(wlan, [idx]);
        const slotNumber = multiBranch ? Number(lan) * 100 + Number(idx) : Number(idx);
        const slot = buildSlot({
          slotNode,
          slot: slotNumber,
          lanDevice: lan,
          basePath: ["InternetGatewayDevice", "LANDevice", lan, "WLANConfiguration", idx],
          hint,
        });
        if (slot) {
          if (multiBranch) slot.label = `Radio ${lan} · SSID ${idx}`;
          slots.push(slot);
        }
      }
    }
  } else {
    // TR-181 standard object model, used only if the live tree actually contains it.
    const wifi = nodeAt(device, ["Device", "WiFi"]);
    const ssidNodes = nodeAt(wifi, ["SSID"]);
    for (const idx of instanceKeys(ssidNodes)) {
      const ssidNode = nodeAt(ssidNodes, [idx]);
      const ap = nodeAt(wifi, ["AccessPoint", idx]);
      const security = nodeAt(ap, ["Security"]);
      const paths: WifiSlotCapability["paths"] = {
        ssid: `Device.WiFi.SSID.${idx}.SSID`,
        enable: `Device.WiFi.SSID.${idx}.Enable`,
      };
      const writable = {
        ssid: isWritable(nodeAt(ssidNode, ["SSID"])),
        enable: isWritable(nodeAt(ssidNode, ["Enable"])),
        password: false,
        ssidAdvertised: false,
      };
      if (security) {
        paths.keyPassphrase = `Device.WiFi.AccessPoint.${idx}.Security.KeyPassphrase`;
        writable.password = isWritable(nodeAt(security, ["KeyPassphrase"]));
        if (nodeAt(security, ["ModeEnabled"])) {
          paths.beaconType = `Device.WiFi.AccessPoint.${idx}.Security.ModeEnabled`;
        }
      }
      if (ap && nodeAt(ap, ["SSIDAdvertisementEnabled"])) {
        paths.ssidAdvertised = `Device.WiFi.AccessPoint.${idx}.SSIDAdvertisementEnabled`;
        writable.ssidAdvertised = isWritable(nodeAt(ap, ["SSIDAdvertisementEnabled"]));
      }
      slots.push({
        slot: Number(idx),
        lanDevice: "1",
        label: `SSID ${idx}`,
        band: null,
        paths,
        writable,
        observed: {
          ssid: stringOf(nodeAt(ssidNode, ["SSID"])),
          enabled: booleanOf(nodeAt(ssidNode, ["Enable"])),
          securityMode: stringOf(nodeAt(security, ["ModeEnabled"])),
          ssidAdvertised: booleanOf(nodeAt(ap, ["SSIDAdvertisementEnabled"])),
          totalAssociations: null,
          bssid: stringOf(nodeAt(ap, ["BSSID"])),
        },
      });
    }
    if (slots.length === 0) notes.push("Root TR-181 ditemukan tetapi Device.WiFi.SSID tidak mengekspos slot apa pun");
  }

  const features = detectFeatures(device, trRoot, slots);

  return {
    trRoot,
    slots,
    features,
    unsupportedReason:
      slots.length === 0
        ? "ONT ini tidak mengekspos konfigurasi WiFi melalui TR-069 (model ini tidak mendukung manajemen SSID dari aplikasi)"
        : null,
    discoveredAt: now,
    notes,
  };
}

function buildSlot(args: {
  slotNode: unknown;
  slot: number;
  lanDevice: string;
  basePath: string[];
  hint?: ProfileHint;
}): WifiSlotCapability | null {
  const { slotNode, slot, lanDevice, basePath, hint } = args;
  if (!isNode(slotNode)) return null;

  const pathFor = (leaf: string): string | undefined =>
    nodeAt(slotNode, [leaf]) !== null ? [...basePath, leaf].join(".") : undefined;

  const paths: WifiSlotCapability["paths"] = {
    ssid: pathFor(KNOWN_PARAMS.ssid),
    enable: pathFor(KNOWN_PARAMS.enable),
    keyPassphrase: pathFor(KNOWN_PARAMS.keyPassphrase),
    beaconType: pathFor(KNOWN_PARAMS.beaconType),
    ssidAdvertised: pathFor(KNOWN_PARAMS.ssidAdvertised),
    bssid: pathFor(KNOWN_PARAMS.bssid),
    totalAssociations: pathFor(KNOWN_PARAMS.totalAssociations),
  };
  const assocRoot = nodeAt(slotNode, ["AssociatedDevice"]);
  if (assocRoot && instanceKeys(assocRoot).length >= 0) {
    paths.associatedRoot = [...basePath, "AssociatedDevice"].join(".");
  }

  const hintSlot = hint?.slotHints?.find((h) => h.slot === slot || (slot >= 100 && h.slot === slot % 100));
  return {
    slot,
    lanDevice,
    label: hintSlot?.label ?? `SSID ${slot}`,
    band: hintSlot?.band ?? null,
    paths,
    writable: {
      ssid: isWritable(nodeAt(slotNode, [KNOWN_PARAMS.ssid])),
      enable: isWritable(nodeAt(slotNode, [KNOWN_PARAMS.enable])),
      password: isWritable(nodeAt(slotNode, [KNOWN_PARAMS.keyPassphrase])),
      ssidAdvertised: isWritable(nodeAt(slotNode, [KNOWN_PARAMS.ssidAdvertised])),
    },
    observed: {
      ssid: stringOf(nodeAt(slotNode, [KNOWN_PARAMS.ssid])),
      enabled: booleanOf(nodeAt(slotNode, [KNOWN_PARAMS.enable])),
      securityMode: stringOf(nodeAt(slotNode, [KNOWN_PARAMS.beaconType])),
      ssidAdvertised: booleanOf(nodeAt(slotNode, [KNOWN_PARAMS.ssidAdvertised])),
      totalAssociations: numberOf(nodeAt(slotNode, [KNOWN_PARAMS.totalAssociations])),
      bssid: stringOf(nodeAt(slotNode, [KNOWN_PARAMS.bssid])),
    },
  };
}

function emptyFeatures(): DiscoveredCapability["features"] {
  return {
    supported: false,
    wifiClients: false,
    rssi: false,
    clientHostnames: false,
    associatedDeviceTable: false,
    hostsTable: false,
    wifiByteCounters: false,
    opticalPower: false,
  };
}

function detectFeatures(
  device: unknown,
  trRoot: TrRoot,
  slots: WifiSlotCapability[],
): DiscoveredCapability["features"] {
  const root = nodeAt(device, [trRoot]);
  let associatedDeviceTable = false;
  let rssi = false;
  let wifiByteCounters = false;

  for (const slot of slots) {
    if (!slot.paths.associatedRoot) continue;
    const node = nodeAt(root, slot.paths.associatedRoot.split(".").slice(1));
    const firstIdx = instanceKeys(node)[0];
    const entry = firstIdx ? nodeAt(node, [firstIdx]) : null;
    if (entry) {
      associatedDeviceTable = true;
      if (Object.keys(entry).some((k) => /rssi|signal/i.test(k) && stringOf(entry[k]) !== null)) rssi = true;
    }
    if (slot.observed.totalAssociations !== null) associatedDeviceTable = true;
  }

  // Hosts table (TR-098 LANDevice.*.Hosts.Host.*)
  let hostsTable = false;
  let clientHostnames = false;
  if (trRoot === "InternetGatewayDevice") {
    for (const lan of instanceKeys(nodeAt(root, ["LANDevice"]))) {
      const hosts = nodeAt(root, ["LANDevice", lan, "Hosts", "Host"]);
      for (const idx of instanceKeys(hosts)) {
        const entry = nodeAt(hosts, [idx]);
        if (!entry) continue;
        if (stringOf(nodeAt(entry, ["InterfaceType"]))?.toUpperCase() === "WLAN") hostsTable = true;
        if (stringOf(nodeAt(entry, ["HostName"]))) clientHostnames = true;
      }
    }
  }

  for (const slot of slots) {
    if (slot.paths.totalAssociations) {
      const node = nodeAt(root, slot.paths.totalAssociations.split(".").slice(1));
      if (numberOf(node) !== null) wifiByteCounters = wifiByteCounters || false;
    }
    const bytes = nodeAt(root, [
      ...slot.paths.ssid!.split(".").slice(1, -1),
      "TotalBytesReceived",
    ]);
    if (numberOf(bytes) !== null) wifiByteCounters = true;
  }

  let opticalPower = false;
  const vp = nodeAt(device, ["VirtualParameters"]);
  if (vp) {
    for (const [k, v] of Object.entries(vp)) {
      if (/rxpower|rx_power|rxoptical/i.test(k) && numberOrNullWrapped(v) !== null) opticalPower = true;
    }
  }
  if (!opticalPower) {
    const scan = (node: unknown, depth: number): void => {
      if (!isNode(node) || depth > 6 || opticalPower) return;
      for (const [k, v] of Object.entries(node)) {
        if (k.startsWith("_")) continue;
        if (/RXPower/i.test(k) && numberOrNullWrapped(v) !== null) {
          opticalPower = true;
          return;
        }
        if (isNode(v)) scan(v, depth + 1);
      }
    };
    scan(root, 0);
  }

  return {
    supported: slots.length > 0,
    wifiClients: associatedDeviceTable || hostsTable,
    rssi,
    clientHostnames,
    associatedDeviceTable,
    hostsTable,
    wifiByteCounters,
    opticalPower,
  };
}

function numberOrNullWrapped(node: unknown): number | null {
  const n = numberOf(node);
  return n;
}

/** Reports which params exist but are read-only, so the UI can explain disabled controls. */
export function describeRestrictions(slot: WifiSlotCapability): string[] {
  const out: string[] = [];
  if (!slot.paths.ssid) out.push("Parameter SSID tidak diekspos");
  else if (!slot.writable.ssid) out.push("SSID hanya-baca pada perangkat ini");
  if (!slot.paths.keyPassphrase) out.push("Parameter password tidak diekspos");
  else if (!slot.writable.password) out.push("Password hanya-baca pada perangkat ini");
  if (!slot.paths.enable) out.push("Parameter enable tidak diekspos");
  else if (!slot.writable.enable) out.push("Enable hanya-baca pada perangkat ini");
  return out;
}

export function slotFreshness(device: unknown, trRoot: TrRoot, slot: WifiSlotCapability): string | null {
  if (!slot.paths.ssid) return null;
  const node = nodeAt(device, [trRoot, ...slot.paths.ssid.split(".").slice(1)]);
  return timestampOf(node);
}
