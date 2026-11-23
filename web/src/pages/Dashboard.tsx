import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Router, Wifi, Activity, Users, RefreshCw, ArrowDown, ArrowUp, AlertTriangle } from "lucide-react";
import { api } from "../lib/api";
import { dateTime, formatRate, relativeTime, STATUS_META } from "../lib/format";
import { EmptyState, ErrorBox, Panel, SectionTitle, Spinner, StatusBadge } from "../components/ui";

interface DashboardData {
  generatedAt: string;
  statusCounts: Record<string, number>;
  totals: { onts: number; wifiClients: number; customers: number; withCustomer: number; unsupported: number };
  byVendor: Array<{ vendor: string; count: number }>;
  byModel: Array<{ model: string; vendor: string | null; count: number }>;
  recentOffline: Array<{ id: string; acs_device_id: string; model: string | null; manufacturer: string | null; last_inform_at: string | null; customer_name: string | null; status: string }>;
  byArea: Array<{ area: string; count: number }>;
  traffic: { available: boolean; reason: string | null; activeSessions: number; rxBps: number; txBps: number; sampledAt: string | null; source: string; definition: string };
  statusDefinition: Record<string, string>;
  lastRefresh: { value: unknown; updated_at: string } | null;
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError(null);
    api.get<DashboardData>("/api/dashboard")
      .then(setData)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  if (loading) return <Spinner label="Memuat dashboard…" />;
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return null;

  const total = data.totals.onts;
  const online = data.statusCounts.online ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Dashboard</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Data per {dateTime(data.generatedAt)} · sinkronisasi inventaris {relativeTime((data.lastRefresh?.updated_at as string) ?? null)}
          </p>
        </div>
        <button className="btn-ghost text-xs" onClick={load}>
          <RefreshCw size={14} /> Muat ulang
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={<Router size={16} />} label="Total ONT" value={total} hint={`${online} online · ${((online / Math.max(1, total)) * 100).toFixed(0)}% melapor`} />
        <StatCard icon={<Activity size={16} />} label="Klien WiFi aktif" value={data.totals.wifiClients} hint="Dari tabel asosiasi/host terakhir" />
        <StatCard icon={<Users size={16} />} label="Pelanggan terdaftar" value={data.totals.customers} hint={`${data.totals.withCustomer} ONT terhubung ke pelanggan`} />
        <StatCard
          icon={<AlertTriangle size={16} />}
          label="WiFi tidak dapat dikelola"
          value={data.totals.unsupported}
          hint="ONT tidak mengekspos parameter WiFi"
          tone={data.totals.unsupported > 0 ? "amber" : "neutral"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <div className="panel-head">
            <div>
              <h2 className="text-sm font-semibold text-slate-200">Status perangkat</h2>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Online ≤ {data.statusDefinition.online} · Delayed ≤ {data.statusDefinition.delayed} · Offline lebih lama
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-px bg-white/5 sm:grid-cols-4">
            {(["online", "delayed", "offline", "unknown"] as const).map((key) => {
              const meta = STATUS_META[key]!;
              return (
                <Link key={key} to={`/onts?status=${key}`} className="bg-ink-900 px-4 py-4 transition-colors hover:bg-ink-850">
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} /> {meta.label}
                  </div>
                  <p className="mt-1.5 text-2xl font-semibold text-white">{data.statusCounts[key] ?? 0}</p>
                </Link>
              );
            })}
          </div>
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            <div>
              <SectionTitle title="Vendor" />
              <BarList items={data.byVendor.map((v) => ({ label: v.vendor, value: v.count }))} total={total} />
            </div>
            <div>
              <SectionTitle title="Model teratas" />
              <BarList items={data.byModel.map((v) => ({ label: v.model, value: v.count }))} total={total} />
            </div>
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel>
            <div className="panel-head">
              <h2 className="text-sm font-semibold text-slate-200">Trafik pelanggan</h2>
              <span className="text-[10px] uppercase tracking-wide text-slate-500">MikroTik</span>
            </div>
            <div className="space-y-3 p-4">
              {data.traffic.available ? (
                <>
                  <div className="flex items-baseline gap-4">
                    <div>
                      <p className="flex items-center gap-1 text-[11px] text-slate-500"><ArrowDown size={11} /> Download</p>
                      <p className="font-mono text-lg text-brand-300">{formatRate(data.traffic.rxBps)}</p>
                    </div>
                    <div>
                      <p className="flex items-center gap-1 text-[11px] text-slate-500"><ArrowUp size={11} /> Upload</p>
                      <p className="font-mono text-lg text-violet-300">{formatRate(data.traffic.txBps)}</p>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {data.traffic.activeSessions} sesi PPPoE aktif · sampel {relativeTime(data.traffic.sampledAt)}
                  </p>
                </>
              ) : (
                <EmptyState title="Tidak tersedia" description={data.traffic.reason ?? "Sumber trafik belum siap"} />
              )}
              <p className="border-t border-white/5 pt-2 text-[11px] leading-relaxed text-slate-500">{data.traffic.definition}</p>
            </div>
          </Panel>

          <Panel>
            <div className="panel-head"><h2 className="text-sm font-semibold text-slate-200">Per area</h2></div>
            <div className="p-4">
              {data.byArea.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada pelanggan dengan area.</p>
              ) : (
                <BarList items={data.byArea.map((a) => ({ label: a.area, value: a.count }))} total={Math.max(1, data.totals.withCustomer)} />
              )}
            </div>
          </Panel>
        </div>
      </div>

      <Panel>
        <div className="panel-head">
          <div>
            <h2 className="text-sm font-semibold text-slate-200">Perlu perhatian</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">ONT offline/delayed berdasarkan inform terakhir</p>
          </div>
          <Link to="/onts?status=offline" className="text-xs text-brand-300 hover:underline">Lihat semua</Link>
        </div>
        {data.recentOffline.length === 0 ? (
          <EmptyState title="Semua ONT melapor dengan baik" description="Tidak ada perangkat offline atau delayed saat ini." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead className="border-b border-white/5">
                <tr>
                  <th className="th">Pelanggan</th>
                  <th className="th">Perangkat</th>
                  <th className="th">Status</th>
                  <th className="th">Inform terakhir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {data.recentOffline.map((d) => (
                  <tr key={d.id} className="hover:bg-white/[0.02]">
                    <td className="td">
                      <Link to={`/onts/${d.id}`} className="text-brand-300 hover:underline">
                        {d.customer_name ?? <span className="text-slate-500">belum dipetakan</span>}
                      </Link>
                    </td>
                    <td className="td mono text-xs text-slate-400">{d.manufacturer ?? "?"} {d.model ?? ""}</td>
                    <td className="td"><StatusBadge status={d.status} /></td>
                    <td className="td text-xs text-slate-400">{dateTime(d.last_inform_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function StatCard({ icon, label, value, hint, tone = "neutral" }: { icon: React.ReactNode; label: string; value: number; hint: string; tone?: "neutral" | "amber" }) {
  const accent = tone === "amber" && value > 0;
  return (
    <Panel className={`p-4 ${accent ? "border-amber-500/25 bg-amber-500/[0.04]" : ""}`}>
      <div className={`flex items-center gap-2 ${accent ? "text-amber-300" : "text-slate-400"}`}>
        <span className={`flex h-7 w-7 items-center justify-center rounded-md ${accent ? "bg-amber-500/10" : "bg-white/5"}`}>{icon}</span>
        <span className="text-xs">{label}</span>
      </div>
      <p className="mt-2 text-2xl font-semibold text-white">{value.toLocaleString("id-ID")}</p>
      <p className="mt-1 text-[11px] text-slate-400">{hint}</p>
    </Panel>
  );
}

function BarList({ items, total }: { items: Array<{ label: string | null; value: number }>; total: number }) {
  if (items.length === 0) return <p className="text-xs text-slate-500">Belum ada data.</p>;
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i}>
          <div className="mb-1 flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-slate-300">{item.label ?? "Tidak diketahui"}</span>
            <span className="font-mono text-slate-500">{item.value}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
            <div className="h-full rounded-full bg-brand-500/70" style={{ width: `${Math.max(3, (item.value / Math.max(1, total)) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
