import { query } from "../db/index.js";
import type { ProfileHint } from "../domain/capability.js";

interface ProfileRow {
  key: string;
  label: string;
  vendor: string | null;
  product_class: string | null;
  tr_root: string;
  slot_hints: Array<{ slot: number; label?: string; band?: string | null }>;
  feature_hints: Record<string, unknown>;
  notes: string | null;
}

let cache: ProfileRow[] | null = null;
let cacheAt = 0;

export async function loadProfiles(force = false): Promise<ProfileRow[]> {
  if (!force && cache && Date.now() - cacheAt < 60_000) return cache;
  cache = await query<ProfileRow>("SELECT * FROM capability_profiles ORDER BY key");
  cacheAt = Date.now();
  return cache;
}

/**
 * Model hints are advisory only (labels/bands). Slot availability always comes
 * from the device tree, never from this table.
 */
export async function matchProfile(productClass: string | null, manufacturer: string | null): Promise<ProfileHint> {
  const profiles = await loadProfiles();
  const pc = (productClass ?? "").toUpperCase();
  const vendor = (manufacturer ?? "").toUpperCase();
  const exact = profiles.find((p) => p.product_class && pc.includes(p.product_class.toUpperCase()));
  const byVendor = profiles.find((p) => p.vendor && vendor.includes(p.vendor.toUpperCase()) && p.product_class === null);
  const chosen = exact ?? byVendor ?? profiles.find((p) => p.key === "tr098.generic");
  return {
    key: chosen?.key ?? "tr098.generic",
    productClass,
    trRoot: (chosen?.tr_root as ProfileHint["trRoot"]) ?? "InternetGatewayDevice",
    slotHints: chosen?.slot_hints ?? [],
  };
}

export async function listProfiles(): Promise<ProfileRow[]> {
  return loadProfiles(true);
}
