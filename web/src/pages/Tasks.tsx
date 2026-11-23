import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { dateTime, TASK_META } from "../lib/format";
import { EmptyState, ErrorBox, Modal, Panel, Spinner } from "../components/ui";

interface TaskRow {
  id: string;
  ont_id: string;
  operation: string;
  slot: number | null;
  state: string;
  requested_by_email: string;
  request: Record<string, unknown>;
  result: Record<string, unknown> | null;
  verification: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  acs_task_id: string | null;
  created_at: string;
  finished_at: string | null;
  acs_device_id: string;
  serial_number: string | null;
  customer_name: string | null;
}

const STATES = ["all", "queued", "dispatched", "pending", "verifying", "success", "fault", "timeout", "unknown", "rejected"];

export default function TasksPage() {
  const toast = useToast();
  const [rows, setRows] = useState<TaskRow[] | null>(null);
  const [state, setState] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<TaskRow | null>(null);

  const load = useCallback(() => {
    setError(null);
    api.get<{ data: TaskRow[] }>(`/api/tasks?state=${state}&limit=100`)
      .then((r) => setRows(r.data))
      .catch((e) => setError((e as Error).message));
  }, [state]);

  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);

  const recheck = async (id: string) => {
    try {
      const t = await api.post<TaskRow>(`/api/tasks/${id}/recheck`);
      toast.push("success", "Task dikembalikan ke verifikasi");
      setDetail(t);
      load();
    } catch (e) {
      toast.push("error", (e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Task operasi</h1>
          <p className="mt-0.5 text-xs text-slate-500">Semua perubahan WiFi dan reboot yang dikirim melalui aplikasi</p>
        </div>
        <div className="flex items-center gap-2">
          <select className="input w-40 text-xs" value={state} onChange={(e) => setState(e.target.value)}>
            {STATES.map((s) => <option key={s} value={s}>{s === "all" ? "Semua status" : s}</option>)}
          </select>
          <button className="btn-ghost text-xs" onClick={load}><RefreshCw size={13} /> Muat ulang</button>
        </div>
      </div>

      {error ? <ErrorBox message={error} onRetry={load} /> : null}

      <Panel className="overflow-hidden">
        {!rows ? <Spinner /> : rows.length === 0 ? (
          <EmptyState title="Belum ada task" description="Task muncul saat teknisi mengubah SSID/password atau melakukan reboot." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-white/5">
                <tr>
                  <th className="th">Waktu</th><th className="th">Operasi</th><th className="th">Perangkat</th>
                  <th className="th">Status</th><th className="th">Oleh</th><th className="th">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {rows.map((t) => {
                  const meta = TASK_META[t.state] ?? TASK_META.unknown!;
                  return (
                    <tr key={t.id} className="cursor-pointer hover:bg-white/[0.02]" onClick={() => setDetail(t)}>
                      <td className="td text-xs text-slate-400">{dateTime(t.created_at)}</td>
                      <td className="td text-sm">{t.operation === "reboot" ? "Reboot" : `WiFi slot ${t.slot}`}</td>
                      <td className="td">
                        <Link to={`/onts/${t.ont_id}`} className="text-brand-300 hover:underline" onClick={(e) => e.stopPropagation()}>
                          {t.customer_name ?? t.acs_device_id}
                        </Link>
                        <p className="font-mono text-[11px] text-slate-500">{t.serial_number ?? "—"}</p>
                      </td>
                      <td className="td"><span className={`chip ${meta.cls}`}>{meta.label}</span></td>
                      <td className="td text-xs text-slate-400">{t.requested_by_email}</td>
                      <td className="td max-w-[280px] truncate text-xs text-slate-500">{t.error_message ?? (t.verification ? "terverifikasi" : "—")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Modal
        open={detail !== null}
        onClose={() => setDetail(null)}
        title="Detail task"
        width="max-w-2xl"
        footer={detail && ["unknown", "timeout", "fault"].includes(detail.state) ? (
          <>
            <button className="btn-ghost" onClick={() => setDetail(null)}>Tutup</button>
            <button className="btn-primary" onClick={() => void recheck(detail.id)}><RefreshCw size={13} /> Periksa ulang perangkat</button>
          </>
        ) : <button className="btn-ghost" onClick={() => setDetail(null)}>Tutup</button>}
      >
        {detail ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Detail label="Status" value={<span className={`chip ${(TASK_META[detail.state] ?? TASK_META.unknown!).cls}`}>{detail.state}</span>} />
              <Detail label="Operasi" value={detail.operation} />
              <Detail label="Slot" value={detail.slot ?? "—"} />
              <Detail label="Dibuat" value={dateTime(detail.created_at)} />
              <Detail label="Selesai" value={dateTime(detail.finished_at)} />
              <Detail label="Oleh" value={detail.requested_by_email} />
            </div>
            {detail.error_message ? (
              <p className="rounded border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-rose-200">{detail.error_code}: {detail.error_message}</p>
            ) : null}
            <div>
              <p className="mb-1 font-semibold text-slate-400">Request (rahasia disamarkan)</p>
              <pre className="max-h-40 overflow-auto rounded bg-ink-950/70 p-2 text-[11px] text-slate-400">{JSON.stringify(detail.request, null, 2)}</pre>
            </div>
            {detail.verification ? (
              <div>
                <p className="mb-1 font-semibold text-slate-400">Verifikasi</p>
                <pre className="max-h-40 overflow-auto rounded bg-ink-950/70 p-2 text-[11px] text-slate-400">{JSON.stringify(detail.verification, null, 2)}</pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-0.5 text-xs text-slate-200">{value}</p>
    </div>
  );
}
