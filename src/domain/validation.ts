import type { DiscoveredCapability, WifiSlotCapability } from "./types.js";

export interface WifiChange {
  ssid?: string;
  password?: string;
  enabled?: boolean;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface WritePlan {
  parameterValues: Array<[string, string, "xsd:string" | "xsd:boolean"]>;
  changedFields: string[];
  warnings: string[];
}

export const SSID_MAX_BYTES = 32;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 63;

/** Validates an SSID per 802.11 rules: 1..32 octets, printable, no control characters. */
export function validateSsid(value: unknown): ValidationIssue | null {
  if (typeof value !== "string") return { field: "ssid", message: "SSID harus berupa teks" };
  const ssid = value.trim();
  if (ssid.length === 0) return { field: "ssid", message: "SSID tidak boleh kosong" };
  if (Buffer.byteLength(ssid, "utf8") > SSID_MAX_BYTES) {
    return { field: "ssid", message: `SSID maksimal ${SSID_MAX_BYTES} byte (UTF-8)` };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(ssid)) {
    return { field: "ssid", message: "SSID tidak boleh memuat karakter kontrol" };
  }
  if (ssid !== value) return { field: "ssid", message: "SSID tidak boleh diawali/diakhiri spasi" };
  return null;
}

/** WPA2/WPA3 Personal passphrase: 8..63 printable ASCII characters. */
export function validatePassword(value: unknown): ValidationIssue | null {
  if (typeof value !== "string") return { field: "password", message: "Password harus berupa teks" };
  if (value.length < PASSWORD_MIN) return { field: "password", message: `Password minimal ${PASSWORD_MIN} karakter` };
  if (value.length > PASSWORD_MAX) return { field: "password", message: `Password maksimal ${PASSWORD_MAX} karakter` };
  if (!/^[\x20-\x7e]+$/.test(value)) {
    return { field: "password", message: "Password hanya boleh karakter ASCII yang dapat dicetak" };
  }
  return null;
}

export function findSlot(capability: DiscoveredCapability, slot: number): WifiSlotCapability | null {
  return capability.slots.find((s) => s.slot === slot) ?? null;
}

export interface PlanResult {
  ok: boolean;
  plan?: WritePlan;
  issues: ValidationIssue[];
}

/**
 * Builds the exact TR-069 parameter list for a change.
 * Rules: the slot must exist on the device, the parameter must be exposed and writable,
 * and the path must come from the discovered tree (never from user input).
 */
export function buildWritePlan(
  capability: DiscoveredCapability,
  slotNumber: number,
  change: WifiChange,
): PlanResult {
  const issues: ValidationIssue[] = [];
  const warnings: string[] = [];
  const slot = findSlot(capability, slotNumber);
  if (!slot) {
    return {
      ok: false,
      issues: [{ field: "slot", message: `Slot SSID ${slotNumber} tidak tersedia pada ONT ini` }],
    };
  }

  const parameterValues: WritePlan["parameterValues"] = [];
  const changedFields: string[] = [];

  if (change.ssid !== undefined) {
    const issue = validateSsid(change.ssid);
    if (issue) issues.push(issue);
    else if (!slot.paths.ssid) issues.push({ field: "ssid", message: "Parameter SSID tidak diekspos ONT" });
    else if (!slot.writable.ssid) issues.push({ field: "ssid", message: "SSID hanya-baca pada ONT ini" });
    else {
      parameterValues.push([slot.paths.ssid, change.ssid.trim(), "xsd:string"]);
      changedFields.push("ssid");
    }
  }

  if (change.password !== undefined) {
    const issue = validatePassword(change.password);
    if (issue) issues.push(issue);
    else if (!slot.paths.keyPassphrase) issues.push({ field: "password", message: "Parameter password tidak diekspos ONT" });
    else if (!slot.writable.password) issues.push({ field: "password", message: "Password hanya-baca pada ONT ini" });
    else {
      parameterValues.push([slot.paths.keyPassphrase, change.password, "xsd:string"]);
      changedFields.push("password");
    }
  }

  if (change.enabled !== undefined) {
    if (typeof change.enabled !== "boolean") issues.push({ field: "enabled", message: "Status enable harus boolean" });
    else if (!slot.paths.enable) issues.push({ field: "enabled", message: "Parameter enable tidak diekspos ONT" });
    else if (!slot.writable.enable) issues.push({ field: "enabled", message: "Enable hanya-baca pada ONT ini" });
    else {
      parameterValues.push([slot.paths.enable, change.enabled ? "true" : "false", "xsd:boolean"]);
      changedFields.push("enabled");
    }
  }

  if (issues.length === 0 && parameterValues.length === 0) {
    issues.push({ field: "form", message: "Tidak ada perubahan yang dikirim" });
  }

  const mode = slot.observed.securityMode ?? "";
  if (/open|none/i.test(mode) && change.password !== undefined) {
    warnings.push("Mode keamanan ONT terdeteksi terbuka; password tidak akan berpengaruh sampai mode WPA diaktifkan di perangkat.");
  }

  return {
    ok: issues.length === 0,
    issues,
    plan: { parameterValues, changedFields, warnings },
  };
}

/**
 * Last line of defence: every parameter path must be one of the discovered, writable
 * WiFi paths of this device. Used before sending anything to the ACS.
 */
export function isAllowedParameterPath(capability: DiscoveredCapability, path: string): boolean {
  for (const slot of capability.slots) {
    const allowed = [slot.paths.ssid, slot.paths.enable, slot.paths.keyPassphrase, slot.paths.ssidAdvertised];
    if (allowed.some((p) => p !== undefined && p === path)) return true;
  }
  return false;
}

export function assertAllowedParameterValues(
  capability: DiscoveredCapability,
  values: Array<[string, string, string]>,
): void {
  for (const [path] of values) {
    if (!isAllowedParameterPath(capability, path)) {
      throw new Error(`Parameter di luar allowlist: ${path}`);
    }
  }
}
