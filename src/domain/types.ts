import type { DeviceKind, IdentityConfidence } from "./deviceIdentity.js";

export type TrRoot = "InternetGatewayDevice" | "Device";

export interface WifiSlotCapability {
  slot: number;
  lanDevice: string;
  label: string;
  band: string | null;
  paths: {
    ssid?: string;
    enable?: string;
    keyPassphrase?: string;
    beaconType?: string;
    ssidAdvertised?: string;
    bssid?: string;
    totalAssociations?: string;
    associatedRoot?: string;
  };
  writable: { ssid: boolean; enable: boolean; password: boolean; ssidAdvertised: boolean };
  observed: {
    ssid: string | null;
    enabled: boolean | null;
    securityMode: string | null;
    ssidAdvertised: boolean | null;
    totalAssociations: number | null;
    bssid: string | null;
  };
}

export interface DeviceFeatures {
  supported: boolean;
  wifiClients: boolean;
  rssi: boolean;
  clientHostnames: boolean;
  associatedDeviceTable: boolean;
  hostsTable: boolean;
  wifiByteCounters: boolean;
  opticalPower: boolean;
}

export interface DiscoveredCapability {
  trRoot: TrRoot;
  slots: WifiSlotCapability[];
  features: DeviceFeatures;
  unsupportedReason: string | null;
  discoveredAt: string;
  /** Free-form notes surfaced in the UI so operators know why something is greyed out. */
  notes: string[];
}

export interface NormalizedDevice {
  acsDeviceId: string;
  oui: string | null;
  productClass: string | null;
  serialNumber: string | null;
  manufacturer: string | null;
  model: string | null;
  hardwareVersion: string | null;
  firmwareVersion: string | null;
  lastInformAt: string | null;
  lastBootAt: string | null;
  lastBootstrapAt: string | null;
  registeredAt: string | null;
  informIntervalSec: number | null;
  uptimeSec: number | null;
  wanPppoeUsername: string | null;
  wanIp: string | null;
  opticalRxDbm: number | null;
  tags: string[];
}

export interface WifiClientRecord {
  mac: string;
  ip: string | null;
  hostname: string | null;
  slot: number | null;
  ssid: string | null;
  rssi: number | null;
  interfaceType: string | null;
  /** true = associated/host aktif, false = tidak terlihat di snapshot terbaru, null = tidak dapat dipastikan. */
  active: boolean | null;
  /** Kekuatan bukti keberadaan client pada snapshot ini. */
  presence: "associated" | "host-active" | "host-inactive" | "lease" | "absent";
  source: "associated-device" | "hosts-table";
  /** Filled in by identifyClient(): OUI vendor, inferred brand/kind and a human label. */
  vendor?: string | null;
  brand?: string | null;
  deviceKind?: DeviceKind;
  deviceLabel?: string | null;
  identityConfidence?: IdentityConfidence;
  macRandomized?: boolean;
}
