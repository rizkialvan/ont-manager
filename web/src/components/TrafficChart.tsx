import { useMemo } from "react";
import { formatRate } from "../lib/format";

export interface TrafficPoint {
  recorded_at: string;
  rx_bps: number | null;
  tx_bps: number | null;
}

interface Props {
  points: TrafficPoint[];
  height?: number;
}

/** Dependency-free SVG chart. RX = download (brand), TX = upload (violet). */
export function TrafficChart({ points, height = 220 }: Props) {
  const { pathRx, pathTx, max, labels } = useMemo(() => {
    const valid = points.filter((p) => p.rx_bps !== null || p.tx_bps !== null);
    if (valid.length < 2) return { pathRx: "", pathTx: "", max: 0, labels: [] as string[] };
    const maxVal = Math.max(1, ...valid.map((p) => Math.max(p.rx_bps ?? 0, p.tx_bps ?? 0)));
    const w = 100;
    const h = 100;
    const x = (i: number) => (i / (valid.length - 1)) * w;
    const y = (v: number | null) => h - ((v ?? 0) / maxVal) * h * 0.92 - 4;
    const build = (key: "rx_bps" | "tx_bps") =>
      valid.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(2)},${y(p[key]).toFixed(2)}`).join(" ");
    const labelIdx = [0, Math.floor(valid.length / 2), valid.length - 1];
    return {
      pathRx: build("rx_bps"),
      pathTx: build("tx_bps"),
      max: maxVal,
      labels: labelIdx.map((i) => new Date(valid[i]!.recorded_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })),
    };
  }, [points]);

  if (!pathRx) {
    return (
      <div className="flex h-[180px] items-center justify-center rounded-lg border border-dashed border-white/10 text-xs text-slate-500">
        Belum ada sampel trafik yang cukup untuk digambar
      </div>
    );
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-slate-400">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-400" /> Download</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-violet-400" /> Upload</span>
        <span className="ml-auto font-mono text-[11px] text-slate-500">puncak {formatRate(max)}</span>
      </div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ height }} className="w-full overflow-visible">
        {[0, 25, 50, 75, 100].map((g) => (
          <line key={g} x1="0" x2="100" y1={g} y2={g} stroke="rgba(148,163,184,0.12)" strokeWidth="0.3" />
        ))}
        <path d={pathTx} fill="none" stroke="#a78bfa" strokeWidth="0.9" vectorEffect="non-scaling-stroke" />
        <path d={pathRx} fill="none" stroke="#2ecfa1" strokeWidth="0.9" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
        {labels.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
    </div>
  );
}
