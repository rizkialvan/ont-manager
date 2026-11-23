export type OntStatus = "online" | "delayed" | "offline" | "unknown";

export interface StatusThresholds {
  onlineMaxAgeSeconds: number;
  staleMaxAgeSeconds: number;
}

export interface StatusResult {
  status: OntStatus;
  ageSeconds: number | null;
  reason: string;
}

/**
 * Status is derived from ACS inform freshness, never from cached booleans.
 * online  : informed within onlineMaxAge   → device is reachable by the ACS
 * delayed : informed within staleMaxAge    → reachable recently but not fresh
 * offline : older than staleMaxAge
 * unknown : no inform timestamp at all
 */
export function computeStatus(
  lastInformAt: string | Date | null | undefined,
  thresholds: StatusThresholds,
  now: Date = new Date(),
): StatusResult {
  if (!lastInformAt) {
    return { status: "unknown", ageSeconds: null, reason: "Belum pernah melapor ke ACS" };
  }
  const t = typeof lastInformAt === "string" ? Date.parse(lastInformAt) : lastInformAt.getTime();
  if (Number.isNaN(t)) {
    return { status: "unknown", ageSeconds: null, reason: "Timestamp inform tidak valid" };
  }
  const age = Math.max(0, Math.floor((now.getTime() - t) / 1000));
  if (age <= thresholds.onlineMaxAgeSeconds) {
    return { status: "online", ageSeconds: age, reason: `Inform ${age} detik lalu` };
  }
  if (age <= thresholds.staleMaxAgeSeconds) {
    return { status: "delayed", ageSeconds: age, reason: `Inform terakhir ${Math.floor(age / 60)} menit lalu` };
  }
  return { status: "offline", ageSeconds: age, reason: `Tidak ada inform sejak ${Math.floor(age / 3600)} jam lalu` };
}

export const STATUS_LABEL: Record<OntStatus, string> = {
  online: "Online",
  delayed: "Delayed",
  offline: "Offline",
  unknown: "Unknown",
};
