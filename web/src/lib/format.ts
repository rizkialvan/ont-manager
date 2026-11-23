export function relativeTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const t = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  if (Number.isNaN(t)) return "—";
  const diff = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diff < 60) return `${diff} dtk lalu`;
  if (diff < 3600) return `${Math.floor(diff / 60)} mnt lalu`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} jam lalu`;
  return `${Math.floor(diff / 86400)} hari lalu`;
}

export function dateTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("id-ID", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    timeZone: "Asia/Jakarta",
  });
}

export function formatRate(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "—";
  if (bps < 1000) return `${bps} bps`;
  if (bps < 1_000_000) return `${(bps / 1000).toFixed(1)} Kbps`;
  if (bps < 1_000_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m`;
}

export const STATUS_META: Record<string, { label: string; cls: string; dot: string }> = {
  online: { label: "Online", cls: "bg-emerald-500/12 text-emerald-300", dot: "bg-emerald-400" },
  delayed: { label: "Delayed", cls: "bg-amber-500/12 text-amber-300", dot: "bg-amber-400" },
  offline: { label: "Offline", cls: "bg-rose-500/12 text-rose-300", dot: "bg-rose-400" },
  unknown: { label: "Unknown", cls: "bg-slate-500/15 text-slate-300", dot: "bg-slate-400" },
};

export const TASK_META: Record<string, { label: string; cls: string }> = {
  queued: { label: "Queued", cls: "bg-slate-500/15 text-slate-300" },
  dispatched: { label: "Dispatched", cls: "bg-sky-500/12 text-sky-300" },
  pending: { label: "Pending", cls: "bg-sky-500/12 text-sky-300" },
  verifying: { label: "Verifying", cls: "bg-indigo-500/12 text-indigo-300" },
  success: { label: "Success", cls: "bg-emerald-500/12 text-emerald-300" },
  fault: { label: "Fault", cls: "bg-rose-500/12 text-rose-300" },
  timeout: { label: "Timeout", cls: "bg-amber-500/12 text-amber-300" },
  unknown: { label: "Unknown", cls: "bg-amber-500/12 text-amber-300" },
  rejected: { label: "Rejected", cls: "bg-rose-500/12 text-rose-300" },
};

export function shortId(id: string, keep = 10): string {
  if (id.length <= keep * 2) return id;
  return `${id.slice(0, keep)}…${id.slice(-4)}`;
}
