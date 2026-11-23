export const nowIso = (): string => new Date().toISOString();

export function secondsAgo(iso: string | Date | null | undefined): number | null {
  if (!iso) return null;
  const t = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 1000));
}

export function addSeconds(seconds: number, from: Date = new Date()): Date {
  return new Date(from.getTime() + seconds * 1000);
}
