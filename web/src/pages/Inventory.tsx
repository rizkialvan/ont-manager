import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { api } from "../lib/api";
import { dateTime, relativeTime } from "../lib/format";
import { EmptyState, ErrorBox, Pagination, Panel, Spinner, StatusBadge } from "../components/ui";

interface OntRow {
  id: string;
  acsDeviceId: string;
  serial: string | null;
  vendor: string | null;
  model: string | null;
  firmware: string | null;
  status: string;
  lastInformAt: string | null;
  pppoe: string | null;
  wanIp: string | null;
  wifiClients: number;
  opticalRxDbm: number | null;
  customer: { id: string; name: string; code: string; area: string | null } | null;
  wifiSlots: number;
}

interface Meta {
  vendors: Array<{ value: string | null; count: number }>;
  models: Array<{ value: string | null; count: number }>;
  areas: Array<{ value: string | null; count: number }>;
}

const PAGE = 25;

export default function InventoryPage() {
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<OntRow[]>([]);
  const [total, setTotal] = useState(0);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  const q = params.get("q") ?? "";
  const status = params.get("status") ?? "all";
  const vendor = params.get("vendor") ?? "";
  const model = params.get("model") ?? "";
  const area = params.get("area") ?? "";
  const unsupported = params.get("unsupported") ?? "";
  const offset = Number(params.get("offset") ?? 0);

  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);

  const queryString = useMemo(() => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (status && status !== "all") p.set("status", status);
    if (vendor) p.set("vendor", vendor);
    if (model) p.set("model", model);
    if (area) p.set("area", area);
    if (unsupported) p.set("unsupported", unsupported);
    p.set("limit", String(PAGE));
    p.set("offset", String(offset));
    return p.toString();
  }, [q, status, vendor, model, area, unsupported, offset]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api.get<{ data: OntRow[]; total: number }>(`/api/onts?${queryString}`)
      .then((r) => { setRows(r.data); setTotal(r.total); })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [queryString]);

  useEffect(load, [load]);
  useEffect(() => {
    api.get<Meta>("/api/onts/meta").then(setMeta).catch(() => undefined);
  }, []);

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "offset") next.delete("offset");
    setParams(next, { replace: true });
  };

  const activeFilters = [vendor, model, area, unsupported].filter(Boolean).length + (status !== "all" ? 1 : 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Inventaris ONT</h1>
          <p className="mt-0.5 text-xs text-slate-500">{total} perangkat terdaftar di GenieACS</p>
        </div>
        <div className="flex items-center gap-2">
          <form
            onSubmit={(e) => { e.preventDefault(); setParam("q", search.trim() || null); }}
            className="relative"
            role="search"
          >
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, serial, PPPoE, IP…"
              aria-label="Cari ONT"
              className="input w-64 pl-9"
            />
            {search ? (
              <button type="button" aria-label="Bersihkan" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500" onClick={() => { setSearch(""); setParam("q", null); }}>
                <X size={14} />
              </button>
            ) : null}
          </form>
          <button className={`btn-ghost text-xs ${activeFilters ? "border-brand-500/40 text-brand-200" : ""}`} onClick={() => setShowFilters((v) => !v)}>
            <SlidersHorizontal size={14} /> Filter{activeFilters ? ` (${activeFilters})` : ""}
          </button>
        </div>
      </div>

      {showFilters ? (
        <Panel className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <Select label="Status" value={status} onChange={(v) => setParam("status", v === "all" ? null : v)}
            options={[{ value: "all", label: "Semua" }, { value: "online", label: "Online" }, { value: "delayed", label: "Delayed" }, { value: "offline", label: "Offline" }, { value: "unknown", label: "Unknown" }]} />
          <Select label="Vendor" value={vendor} onChange={(v) => setParam("vendor", v || null)}
            options={[{ value: "", label: "Semua vendor" }, ...(meta?.vendors ?? []).filter((v) => v.value).map((v) => ({ value: v.value!, label: `${v.value} (${v.count})` }))]} />
          <Select label="Model" value={model} onChange={(v) => setParam("model", v || null)}
            options={[{ value: "", label: "Semua model" }, ...(meta?.models ?? []).filter((v) => v.value).map((v) => ({ value: v.value!, label: `${v.value} (${v.count})` }))]} />
          <Select label="Area" value={area} onChange={(v) => setParam("area", v || null)}
            options={[{ value: "", label: "Semua area" }, ...(meta?.areas ?? []).filter((v) => v.value).map((v) => ({ value: v.value!, label: `${v.value} (${v.count})` }))]} />
          <Select label="Dukungan WiFi" value={unsupported} onChange={(v) => setParam("unsupported", v || null)}
            options={[{ value: "", label: "Semua" }, { value: "false", label: "Mendukung" }, { value: "true", label: "Tidak mendukung" }]} />
        </Panel>
      ) : null}

      {error ? <ErrorBox message={error} onRetry={load} /> : null}

      <Panel className="overflow-hidden">
        {loading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <EmptyState title="Tidak ada ONT yang cocok" description="Ubah kata kunci atau filter untuk melihat perangkat lain." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead className="border-b border-white/5">
                <tr>
                  <th className="th">Pelanggan</th>
                  <th className="th">Perangkat</th>
                  <th className="th hidden lg:table-cell">Serial / ID</th>
                  <th className="th">PPPoE</th>
                  <th className="th">Status</th>
                  <th className="th">Inform terakhir</th>
                  <th className="th text-right">WiFi client</th>
                  <th className="th hidden text-right lg:table-cell">Redaman</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {rows.map((r) => (
                  <tr key={r.id} className="group hover:bg-white/[0.02]">
                    <td className="td">
                      <Link to={`/onts/${r.id}`} className="font-medium text-brand-300 hover:underline">
                        {r.customer?.name ?? "Belum dipetakan"}
                      </Link>
                      {r.customer ? <p className="text-[11px] text-slate-400">{r.customer.code}{r.customer.area ? ` · ${r.customer.area}` : ""}</p> : null}
                    </td>
                    <td className="td">
                      <p className="whitespace-nowrap text-sm text-slate-200">
                        {r.vendor ?? <span className="text-slate-500">Vendor belum diketahui</span>}{" "}
                        <span className="text-slate-400">{r.model ?? ""}</span>
                      </p>
                      <p className="whitespace-nowrap text-[11px] text-slate-400">FW {r.firmware ?? "—"} · {r.wifiSlots} slot SSID</p>
                      <p className="whitespace-nowrap font-mono text-[11px] text-slate-500 lg:hidden">{r.serial ?? "—"}</p>
                    </td>
                    <td className="td hidden whitespace-nowrap font-mono text-[12px] text-slate-400 lg:table-cell">{r.serial ?? "—"}</td>
                    <td className="td whitespace-nowrap font-mono text-[12px] text-slate-400">{r.pppoe ?? "—"}</td>
                    <td className="td"><StatusBadge status={r.status} hint={relativeTime(r.lastInformAt)} /></td>
                    <td className="td text-xs text-slate-400" title={dateTime(r.lastInformAt)}>{relativeTime(r.lastInformAt)}</td>
                    <td className="td text-right font-mono text-xs text-slate-300">{r.wifiClients}</td>
                    <td className="td hidden text-right font-mono text-xs lg:table-cell">
                      {r.opticalRxDbm === null ? <span className="text-slate-600">—</span> : (
                        <span className={r.opticalRxDbm < -27 ? "text-amber-300" : r.opticalRxDbm < -30 ? "text-rose-300" : "text-slate-300"}>
                          {r.opticalRxDbm.toFixed(2)} dBm
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && rows.length > 0 ? (
          <Pagination total={total} limit={PAGE} offset={offset} onChange={(o) => setParam("offset", String(o))} />
        ) : null}
      </Panel>
    </div>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <div>
      <label className="label">{label}</label>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}
