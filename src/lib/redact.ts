import { secretValues } from "../config.js";

const SECRET_KEY = /pass(word)?|secret|token|credential|authorization|key_passphrase|keypassphrase|pre_?shared|psk|cookie|api_?key/i;

/** Redacts secrets from nested structures before logging / auditing / persisting payloads. */
export function redact<T>(value: T): T {
  return redactInner(value, 0) as T;
}

function redactInner(value: unknown, depth: number): unknown {
  if (depth > 8) return "[depth-limit]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map((v) => redactInner(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const looksSecret = SECRET_KEY.test(k);
      // Booleans/numbers are metadata (e.g. passwordChanged, passwordLength), never the
      // secret itself, so they are preserved to keep audit entries useful.
      const keepScalar = typeof v === "boolean" || typeof v === "number";
      out[k] = looksSecret && !keepScalar ? "[redacted]" : redactInner(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function redactString(s: string): string {
  let out = s;
  for (const secret of secretValues) {
    // Only redact reasonably long secrets to avoid mangling ordinary words.
    if (secret.length >= 6 && out.includes(secret)) out = out.split(secret).join("[redacted]");
  }
  return out;
}

/** Structured summary of a WiFi change that is safe to store and display. */
export function describeWifiChange(input: {
  ssid?: string;
  password?: string;
  enabled?: boolean;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (input.ssid !== undefined) out.ssid = input.ssid;
  if (input.password !== undefined) {
    out.password = "[redacted]";
    out.passwordChanged = true;
    out.passwordLength = input.password.length;
  }
  if (input.enabled !== undefined) out.enabled = input.enabled;
  return out;
}
