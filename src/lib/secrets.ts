import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "../config.js";

/**
 * Symmetric encryption for integration secrets stored in the database.
 * AES-256-GCM; the key never lives in the database, only in the environment.
 *
 * Format: v1:<iv b64>:<tag b64>:<ciphertext b64>
 */
const VERSION = "v1";

function loadKey(): Buffer | null {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (!raw) return null;
  const trimmed = raw.trim();
  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) key = Buffer.from(trimmed, "hex");
  else key = Buffer.from(trimmed, "base64");
  if (key.length !== 32) return null;
  return key;
}

export function secretsAvailable(): boolean {
  return loadKey() !== null;
}

export function assertSecretsAvailable(): void {
  if (!secretsAvailable()) {
    const err = new Error(
      "APP_ENCRYPTION_KEY belum diset (32 byte base64/hex). Kredensial integrasi tidak dapat disimpan tanpa kunci ini.",
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = "encryption_key_missing";
    throw err;
  }
}

export function encryptSecret(plaintext: string): string {
  const key = loadKey();
  if (!key) throw new Error("APP_ENCRYPTION_KEY tidak tersedia");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), tag.toString("base64"), ct.toString("base64")].join(":");
}

export function decryptSecret(payload: string): string {
  const key = loadKey();
  if (!key) throw new Error("APP_ENCRYPTION_KEY tidak tersedia");
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error("Format ciphertext tidak dikenal");
  const [, ivB64, tagB64, ctB64] = parts;
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64!, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64!, "base64"));
  const out = Buffer.concat([decipher.update(Buffer.from(ctB64!, "base64")), decipher.final()]);
  return out.toString("utf8");
}

/** True when a key exists but the value cannot be decrypted (key rotated / data corrupt). */
export function canDecrypt(payload: string | null): boolean {
  if (!payload) return false;
  try {
    decryptSecret(payload);
    return true;
  } catch {
    return false;
  }
}

export const encryptionKeyHint = (): string | null => {
  if (secretsAvailable()) return null;
  return "Set APP_ENCRYPTION_KEY (openssl rand -base64 32) lalu restart container untuk mengaktifkan penyimpanan kredensial.";
};
void config;
