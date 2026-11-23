import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem?: number },
) => Promise<Buffer>;

const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEYLEN = 32;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEYLEN, PARAMS);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const salt = Buffer.from(saltB64!, "base64");
  const expected = Buffer.from(hashB64!, "base64");
  const derived = await scrypt(password, salt, expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

/** Same cost as a real verify, used to keep login timing uniform for unknown emails. */
export async function dummyVerify(password: string): Promise<void> {
  await scrypt(password, "ont-manager-timing-salt", KEYLEN, PARAMS);
}

/**
 * Password policy is intentionally free-form: no length minimum, no character-class rules.
 * The only rejections are the two cases that cannot work at all:
 *  - empty password: nothing to hash, and the login form cannot submit it
 *  - longer than 200 chars: the login/password schemas cap at 200, so it could never be used
 */
export function passwordPolicyError(password: string): string | null {
  if (password.length === 0) return "Password tidak boleh kosong";
  if (password.length > 200) return "Password maksimal 200 karakter";
  return null;
}
