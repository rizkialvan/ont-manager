export type OntScope = "all" | "assigned";

/**
 * Landing page after login.
 * A per-ONT account with exactly one ONT goes straight to that ONT's page; accounts with several
 * assigned ONTs land on the (already filtered) inventory list. Network-wide accounts keep "/".
 */
export function landingPath(scope: OntScope, ontIds: string[]): string {
  if (scope !== "assigned") return "/";
  if (ontIds.length === 1) return `/onts/${ontIds[0]}`;
  return "/onts";
}

/** True when the account may touch this ONT. Kept pure so it is testable without a session. */
export function scopeAllows(scope: OntScope, ontIds: string[], ontId: string): boolean {
  return scope !== "assigned" || ontIds.includes(ontId);
}