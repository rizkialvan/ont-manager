import { type ReactNode, useEffect } from "react";
import { X, Loader2, ChevronLeft, ChevronRight, AlertTriangle } from "lucide-react";
import { STATUS_META } from "../lib/format";

export function StatusBadge({ status, hint }: { status: string; hint?: string | null }) {
  const meta = STATUS_META[status] ?? STATUS_META.unknown!;
  return (
    <span className={`chip ${meta.cls}`} title={hint ?? undefined}>
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "amber" | "rose" | "sky" | "violet" }) {
  const tones: Record<string, string> = {
    slate: "bg-slate-500/15 text-slate-300",
    green: "bg-emerald-500/12 text-emerald-300",
    amber: "bg-amber-500/12 text-amber-300",
    rose: "bg-rose-500/12 text-rose-300",
    sky: "bg-sky-500/12 text-sky-300",
    violet: "bg-violet-500/12 text-violet-300",
  };
  return <span className={`chip ${tones[tone]}`}>{children}</span>;
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`panel ${className}`}>{children}</div>;
}

export function SectionTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-sm font-semibold tracking-wide text-slate-200">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <p className="text-sm font-medium text-slate-300">{title}</p>
      {description ? <p className="max-w-md text-xs leading-relaxed text-slate-500">{description}</p> : null}
      {action}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
      <Loader2 className="animate-spin" size={16} />
      {label ?? "Memuat…"}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3.5 py-3 text-sm text-rose-200">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div className="flex-1">
        <p className="whitespace-pre-wrap">{message}</p>
        {onRetry ? (
          <button onClick={onRetry} className="mt-2 text-xs font-medium text-rose-100 underline underline-offset-2">
            Coba lagi
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Modal({
  open, onClose, title, description, children, footer, width = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className={`panel w-full ${width} max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-xl`}>
        <div className="flex items-start justify-between gap-4 border-b border-white/5 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-white">{title}</h3>
            {description ? <p className="mt-1 text-xs leading-relaxed text-slate-400">{description}</p> : null}
          </div>
          <button onClick={onClose} aria-label="Tutup" className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-white">
            <X size={18} />
          </button>
        </div>
        {children ? <div className="px-5 py-4">{children}</div> : null}
        {footer ? <div className="flex flex-wrap justify-end gap-2 border-t border-white/5 px-5 py-3.5">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({
  tabs, active, onChange,
}: { tabs: Array<{ id: T; label: string; count?: number }>; active: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-white/5">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={active === t.id}
          onClick={() => onChange(t.id)}
          className={`relative whitespace-nowrap px-3.5 py-2.5 text-sm transition-colors ${
            active === t.id ? "text-white" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          {t.label}
          {t.count !== undefined ? <span className="ml-1.5 text-xs text-slate-500">{t.count}</span> : null}
          {active === t.id ? <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-400" /> : null}
        </button>
      ))}
    </div>
  );
}

export function Pagination({
  total, limit, offset, onChange,
}: { total: number; limit: number; offset: number; onChange: (offset: number) => void }) {
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-slate-400">
      <span>
        {from}–{to} dari {total}
      </span>
      <div className="flex gap-1">
        <button className="btn-ghost px-2 py-1" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))} aria-label="Halaman sebelumnya">
          <ChevronLeft size={14} />
        </button>
        <button className="btn-ghost px-2 py-1" disabled={to >= total} onClick={() => onChange(offset + limit)} aria-label="Halaman berikutnya">
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

export function InfoRow({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 py-2">
      <dt className="text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className={`text-sm text-slate-200 ${mono ? "font-mono text-[13px]" : ""}`}>{value ?? "—"}</dd>
    </div>
  );
}
