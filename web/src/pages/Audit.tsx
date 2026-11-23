import { Fragment, useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Search } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime } from "../lib/format";
import { EmptyState, ErrorBox, Panel, Spinner } from "../components/ui";

interface AuditRow {
  id: number;
  actor_email: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_label: string | null;
  result: string;
  ip: string | null;
  before: unknown;
  after: unknown;
  created_at: string;
}

const ACTIONS = [
  "", "auth.", "wifi.update", "reboot", "ont.", "customer.", "user.", "settings.", "task.", "inventory.",
];

export default function AuditPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);

  const load = useCallback(() => {
    setError(null);
    const p = new URLSearchParams({ limit: "150" });
    if (action) p.set("action", action);
    if (actor) p.set("actor", actor);
    api.get<{ data: AuditRow[] }>(`/api/audit?${p.toString()}`)
      .then((r) => setRows(r.data))
      .catch((e) => setError((e as Error).message));
  }, [action, actor]);

  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Audit log</h1>
          <p className="mt-0.5 text-xs text-slate-500">Password dan kredensial tidak pernah dicatat</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input className="input w-48 pl-9" placeholder="Aktor (email)" value={actor} onChange={(e) => setActor(e.target.value)} />
          </div>
          <select className="input w-40 text-xs" value={action} onChange={(e) => setAction(e.target.value)}>
            {ACTIONS.map((a) => <option key={a} value={a}>{a === "" ? "Semua aksi" : a}</option>)}
          </select>
          <button className="btn-ghost text-xs" onClick={load}><RefreshCw size={13} /> Muat ulang</button>
          {user?.role === "admin" ? (
            <a className="btn-ghost text-xs" href="/api/audit/export.csv"><Download size={13} /> CSV</a>
          ) : null}
        </div>
      </div>

      {error ? <ErrorBox message={error} onRetry={load} /> : null}

      <Panel className="overflow-hidden">
        {!rows ? <Spinner /> : rows.length === 0 ? (
          <EmptyState title="Tidak ada entri audit" description="Filter yang dipilih tidak menghasilkan data." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead className="border-b border-white/5">
                <tr>
                  <th className="th">Waktu</th><th className="th">Aktor</th><th className="th">Aksi</th>
                  <th className="th">Target</th><th className="th">Hasil</th><th className="th">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {rows.map((r) => (
                  <Fragment key={r.id}>
                    <tr key={r.id} className="cursor-pointer hover:bg-white/[0.02]" onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                      <td className="td text-xs text-slate-400">{dateTime(r.created_at)}</td>
                      <td className="td text-xs">{r.actor_email}</td>
                      <td className="td font-mono text-[11px] text-slate-300">{r.action}</td>
                      <td className="td max-w-[240px] truncate text-xs text-slate-400">{r.target_label ?? r.target_id ?? "—"}</td>
                      <td className="td">
                        <span className={`chip ${r.result === "ok" ? "bg-emerald-500/12 text-emerald-300" : r.result === "denied" ? "bg-amber-500/12 text-amber-300" : "bg-rose-500/12 text-rose-300"}`}>{r.result}</span>
                      </td>
                      <td className="td font-mono text-[11px] text-slate-500">{r.ip ?? "—"}</td>
                    </tr>
                    {expanded === r.id ? (
                      <tr className="bg-ink-950/40">
                        <td colSpan={6} className="px-4 py-3">
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <p className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">Before</p>
                              <pre className="max-h-40 overflow-auto rounded bg-ink-950/70 p-2 text-[11px] text-slate-400">{JSON.stringify(r.before, null, 2)}</pre>
                            </div>
                            <div>
                              <p className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">After</p>
                              <pre className="max-h-40 overflow-auto rounded bg-ink-950/70 p-2 text-[11px] text-slate-400">{JSON.stringify(r.after, null, 2)}</pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
