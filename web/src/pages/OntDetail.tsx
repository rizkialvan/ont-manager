import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft, Power, Wifi, WifiOff, Activity, RefreshCw, Eye, EyeOff, ShieldAlert, Link2, Plus, Trash2,
  CheckCircle2, Clock, XCircle, Loader2, Info, Smartphone, Tablet, Laptop, Tv, Router, Camera, Printer,
  Cpu, Gamepad2, HelpCircle,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../components/Toast";
import { Badge, EmptyState, ErrorBox, InfoRow, Modal, Panel, SectionTitle, Spinner, StatusBadge, Tabs } from "../components/ui";
import { TrafficChart } from "../components/TrafficChart";
import { dateTime, formatRate, formatUptime, relativeTime, TASK_META } from "../lib/format";

type TabId = "overview" | "clients" | "traffic" | "wifi" | "history";

interface LiveRate {
  ontId: string;
  pppoe: string;
  rxBps: number | null;
  txBps: number | null;
  rxBytes: number | null;
  txBytes: number | null;
  interfaceName: string | null;
  updatedAt: string;
}

interface LiveState {
  available: boolean;
  reason: string | null;
  sampledAt: string | null;
  rate: LiveRate | null;
  error: boolean;
}

/** Polls the live endpoint (server caches per TTL, so multiple tabs do not multiply router load). */
function useLiveRate(ontId: string, intervalMs = 3000): LiveState {
  const [state, setState] = useState<LiveState>({ available: false, reason: null, sampledAt: null, rate: null, error: false });
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await api.get<{ available: boolean; reason: string | null; sampledAt: string | null; rate: LiveRate | null }>(
          `/api/onts/${ontId}/traffic/live`,
        );
        if (cancelled) return;
        setState({ available: res.available, reason: res.reason, sampledAt: res.sampledAt, rate: res.rate, error: false });
      } catch (e) {
        if (!cancelled) setState((prev) => ({ ...prev, reason: (e as Error).message, error: true }));
      }
    };
    void tick();
    const id = setInterval(tick, intervalMs);
    return () => { cancelled = true; clearInterval(id); };
  }, [ontId, intervalMs]);
  return state;
}

function LiveIndicator({ sampledAt }: { sampledAt: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
      </span>
      LIVE · {sampledAt ? relativeTime(sampledAt) : "menunggu"}
    </span>
  );
}

interface OntDetail {
  id: string;
  acs_device_id: string;
  oui: string | null;
  product_class: string | null;
  serial_number: string | null;
  manufacturer: string | null;
  model: string | null;
  hardware_version: string | null;
  firmware_version: string | null;
  status: string;
  last_inform_at: string | null;
  last_boot_at: string | null;
  uptime_sec: number | null;
  inform_interval_sec: number | null;
  wan_pppoe_username: string | null;
  wan_ip: string | null;
  optical_rx_dbm: string | null;
  wifi_client_count: number;
  capability: {
    trRoot: string;
    slots: Array<{ slot: number; label: string; band: string | null; restrictions?: string[] }>;
    features: Record<string, boolean>;
    unsupportedReason: string | null;
    notes: string[];
  };
  statusDetail: { status: string; ageSeconds: number | null; reason: string };
  customer_id: string | null;
  customer_name: string | null;
  customer_code: string | null;
  customer_area: string | null;
  customer_phone: string | null;
  customer_address: string | null;
  refresh_error: string | null;
  mappings: Array<{ id: string; type: string; value: string; verified: boolean; source: string; verified_at: string | null; notes: string | null }>;
  restrictions: Array<{ slot: number; notes: string[] }>;
}

interface WifiSlot {
  slot: number;
  lan_device: string;
  ssid: string | null;
  enabled: boolean | null;
  security_mode: string | null;
  ssid_advertised: boolean | null;
  band: string | null;
  total_assoc: number | null;
  supported: boolean;
  unsupported_reason: string | null;
  captured_at: string;
  capability: null | {
    writable: { ssid: boolean; enable: boolean; password: boolean; ssidAdvertised: boolean };
    pathsAvailable: { ssid: boolean; enable: boolean; password: boolean; ssidAdvertised: boolean };
    restrictions: string[];
  };
}

interface TaskDetail {
  id: string;
  operation: string;
  slot: number | null;
  state: string;
  request: Record<string, unknown>;
  result: Record<string, unknown> | null;
  verification: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
}

export default function OntDetailPage() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const [ont, setOnt] = useState<OntDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("overview");
  const [rebootOpen, setRebootOpen] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api.get<OntDetail>(`/api/onts/${id}`)
      .then(setOnt)
      .catch((e) => setError((e as Error).message));
  }, [id]);

  useEffect(load, [load]);

  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!ont) return <Spinner label="Memuat detail ONT…" />;

  const feature = ont.capability.features ?? {};
  const slots = ont.capability.slots ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link to="/onts" className="mb-1 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-300">
            <ArrowLeft size={13} /> Inventaris
          </Link>
          <h1 className="truncate text-lg font-semibold text-white">
            {ont.customer_name ?? "ONT tanpa pelanggan"}
          </h1>
          <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">{ont.acs_device_id}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={ont.status} hint={ont.statusDetail.reason} />
          <button className="btn-ghost text-xs" onClick={load}><RefreshCw size={13} /> Muat ulang</button>
          {can("reboot") ? (
            <button className="btn-danger text-xs" onClick={() => setRebootOpen(true)} disabled={ont.status === "offline" || ont.status === "unknown"}>
              <Power size={13} /> Reboot
            </button>
          ) : null}
        </div>
      </div>

      {ont.refresh_error ? (
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2.5 text-xs text-amber-200">
          {ont.refresh_error}
        </div>
      ) : null}

      {activeTaskId ? <TaskWatcher taskId={activeTaskId} onDone={() => { setActiveTaskId(null); load(); }} /> : null}

      <Panel>
        <Tabs
          tabs={[
            { id: "overview", label: "Ringkasan" },
            { id: "clients", label: "WiFi Clients", count: ont.wifi_client_count },
            { id: "traffic", label: "Bandwidth" },
            { id: "wifi", label: "Pengaturan SSID", count: slots.length },
            { id: "history", label: "Riwayat" },
          ]}
          active={tab}
          onChange={setTab}
        />
        <div className="p-4">
          {tab === "overview" ? <OverviewTab ont={ont} onChanged={load} /> : null}
          {tab === "clients" ? <ClientsTab ontId={id} features={feature} /> : null}
          {tab === "traffic" ? <TrafficTab ontId={id} /> : null}
          {tab === "wifi" ? (
            <WifiTab ont={ont} onTask={(taskId) => setActiveTaskId(taskId)} />
          ) : null}
          {tab === "history" ? <HistoryTab ontId={id} /> : null}
        </div>
      </Panel>

      <RebootModal
        open={rebootOpen}
        ont={ont}
        onClose={() => setRebootOpen(false)}
        onCreated={(taskId) => { setRebootOpen(false); setActiveTaskId(taskId); }}
      />
    </div>
  );
}

function OverviewTab({ ont, onChanged }: { ont: OntDetail; onChanged: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [customers, setCustomers] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [mappingType, setMappingType] = useState("pppoe");
  const [mappingValue, setMappingValue] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!can("customer.read")) return;
    api.get<{ data: Array<{ id: string; name: string; code: string }> }>("/api/customers")
      .then((r) => setCustomers(r.data))
      .catch(() => undefined);
  }, [can]);

  const assign = async (customerId: string) => {
    setBusy(true);
    try {
      await api.post(`/api/onts/${ont.id}/customer`, { customerId: customerId || null });
      toast.push("success", "Pelanggan diperbarui");
      onChanged();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mappingValue.trim()) return;
    setBusy(true);
    try {
      await api.post(`/api/onts/${ont.id}/mappings`, {
        type: mappingType, value: mappingValue.trim(), verified: true,
        notes: "Ditambahkan manual dari UI",
      });
      setMappingValue("");
      toast.push("success", "Mapping disimpan");
      onChanged();
    } catch (err) {
      toast.push("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const removeMapping = async (mappingId: string) => {
    try {
      await api.del(`/api/onts/${ont.id}/mappings/${mappingId}`);
      toast.push("success", "Mapping dihapus");
      onChanged();
    } catch (err) {
      toast.push("error", (err as Error).message);
    }
  };

  const features = ont.capability.features ?? {};

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-3">
        <div>
          <SectionTitle title="Identitas" />
          <dl className="divide-y divide-white/5">
            <InfoRow label="Serial number" value={ont.serial_number ?? "—"} mono />
            <InfoRow label="OUI / Product class" value={`${ont.oui ?? "—"} / ${ont.product_class ?? "—"}`} mono />
            <InfoRow label="Vendor / Model" value={`${ont.manufacturer ?? "Tidak diketahui"} ${ont.model ?? ""}`} />
            <InfoRow label="Hardware / Firmware" value={`${ont.hardware_version ?? "—"} / ${ont.firmware_version ?? "—"}`} mono />
          </dl>
        </div>
        <div>
          <SectionTitle title="Konektivitas" />
          <dl className="divide-y divide-white/5">
            <InfoRow label="Status" value={<StatusBadge status={ont.status} hint={ont.statusDetail.reason} />} />
            <InfoRow label="Inform terakhir" value={`${relativeTime(ont.last_inform_at)} · ${dateTime(ont.last_inform_at)}`} />
            <InfoRow label="Uptime perangkat" value={formatUptime(ont.uptime_sec)} />
            <InfoRow label="Interval inform" value={ont.inform_interval_sec ? `${ont.inform_interval_sec} detik` : "—"} />
            <InfoRow label="PPPoE username" value={ont.wan_pppoe_username ?? "—"} mono />
            <InfoRow label="IP WAN" value={ont.wan_ip ?? "—"} mono />
            <InfoRow
              label="Redaman optik (RX)"
              value={
                ont.optical_rx_dbm === null ? <span className="text-slate-500">Tidak dilaporkan</span> : (
                  <span className={Number(ont.optical_rx_dbm) < -27 ? "text-amber-300" : "text-slate-200"}>
                    {Number(ont.optical_rx_dbm).toFixed(2)} dBm
                  </span>
                )
              }
            />
          </dl>
        </div>
        <div>
          <SectionTitle title="Kemampuan perangkat" subtitle="Dideteksi langsung dari pohon parameter ACS" />
          <div className="flex flex-wrap gap-1.5">
            {slotsChips(ont).map((f, i) => (
              <Badge key={i} tone={f.ok ? "green" : "slate"}>{f.label}</Badge>
            ))}
          </div>
          <dl className="mt-3 divide-y divide-white/5">
            <InfoRow label="Root TR" value={ont.capability.trRoot} mono />
            <InfoRow label="Slot SSID terdeteksi" value={slotsLabel(ont)} />
            <InfoRow label="Tabel client" value={features.associatedDeviceTable ? "AssociatedDevice" : features.hostsTable ? "Hosts (WLAN)" : "Tidak tersedia"} />
            <InfoRow label="RSSI client" value={features.rssi ? "Tersedia" : "Tidak dilaporkan model ini"} />
          </dl>
          {ont.capability.notes?.length ? (
            <ul className="mt-2 space-y-1 text-[11px] text-slate-400">
              {ont.capability.notes.map((n, i) => <li key={i}>• {n}</li>)}
            </ul>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <SectionTitle
            title="Pelanggan"
            subtitle="Relasi pelanggan disimpan di aplikasi, bukan diasumsikan dari ACS"
            action={can("customer.write") ? (
              <select
                className="input w-48 text-xs"
                value={ont.customer_id ?? ""}
                disabled={busy}
                onChange={(e) => void assign(e.target.value)}
              >
                <option value="">— tanpa pelanggan —</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            ) : undefined}
          />
          <dl className="divide-y divide-white/5">
            <InfoRow label="Nama" value={ont.customer_name ?? "Belum dipetakan"} />
            <InfoRow label="Kode" value={ont.customer_code ?? "—"} mono />
            <InfoRow label="Area" value={ont.customer_area ?? "—"} />
            <InfoRow label="Kontak" value={ont.customer_phone ?? "—"} />
          </dl>
        </div>

        <div>
          <SectionTitle title="Mapping jaringan" subtitle="PPPoE/queue/interface yang menghubungkan ONT ke MikroTik" />
          {ont.mappings.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada mapping. Bandwidth tidak dapat diatribusikan tanpa mapping PPPoE.</p>
          ) : (
            <ul className="space-y-1.5">
              {ont.mappings.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-slate-200">{m.value}</p>
                    <p className="text-[11px] text-slate-400">
                      {m.type} · {m.source} · {m.verified ? `terverifikasi ${relativeTime(m.verified_at)}` : "belum terverifikasi"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {m.verified ? <CheckCircle2 size={14} className="text-emerald-400" /> : <Clock size={14} className="text-amber-400" />}
                    {can("customer.write") ? (
                      <button aria-label="Hapus mapping" className="rounded p-1 text-slate-500 hover:text-rose-300" onClick={() => void removeMapping(m.id)}>
                        <Trash2 size={13} />
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {can("customer.write") ? (
            <form onSubmit={addMapping} className="mt-2 flex flex-wrap gap-2">
              <select className="input w-28 text-xs" value={mappingType} onChange={(e) => setMappingType(e.target.value)}>
                <option value="pppoe">pppoe</option>
                <option value="ip">ip</option>
                <option value="queue">queue</option>
                <option value="interface">interface</option>
              </select>
              <input className="input flex-1 text-xs" placeholder="nilai (mis. user PPPoE)" value={mappingValue} onChange={(e) => setMappingValue(e.target.value)} />
              <button type="submit" className="btn-ghost text-xs" disabled={busy}><Plus size={13} /> Tambah</button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function slotsChips(ont: OntDetail) {
  const features = ont.capability.features ?? {};
  return [
    { label: `TR-098/181: ${ont.capability.trRoot}`, ok: true },
    { label: `${ont.capability.slots?.length ?? 0} slot SSID`, ok: (ont.capability.slots?.length ?? 0) > 0 },
    { label: features.wifiClients ? "Client table" : "Tanpa client table", ok: Boolean(features.wifiClients) },
    { label: features.rssi ? "RSSI" : "Tanpa RSSI", ok: Boolean(features.rssi) },
    { label: features.opticalPower ? "Redaman optik" : "Tanpa redaman", ok: Boolean(features.opticalPower) },
  ];
}

function slotsLabel(ont: OntDetail): string {
  const slots = ont.capability.slots ?? [];
  if (slots.length === 0) return "Tidak ada (WiFi tidak dapat dikelola via ACS)";
  return slots.map((s) => `${s.slot}${s.band ? ` (${s.band})` : ""}`).join(", ");
}

const CLIENT_KIND_META: Record<string, { label: string; icon: typeof Wifi; tone: "slate" | "green" | "amber" | "rose" | "sky" | "violet" }> = {
  phone: { label: "Ponsel", icon: Smartphone, tone: "sky" },
  tablet: { label: "Tablet", icon: Tablet, tone: "sky" },
  computer: { label: "Komputer", icon: Laptop, tone: "violet" },
  tv: { label: "TV", icon: Tv, tone: "violet" },
  router: { label: "Router / AP", icon: Router, tone: "amber" },
  camera: { label: "Kamera", icon: Camera, tone: "green" },
  printer: { label: "Printer", icon: Printer, tone: "green" },
  iot: { label: "IoT", icon: Cpu, tone: "green" },
  console: { label: "Konsol", icon: Gamepad2, tone: "rose" },
  unknown: { label: "Tidak diketahui", icon: HelpCircle, tone: "slate" },
};

function clientKindMeta(kind: string | null | undefined) {
  return CLIENT_KIND_META[kind ?? "unknown"] ?? CLIENT_KIND_META.unknown!;
}

function ClientsTab({ ontId, features }: { ontId: string; features: Record<string, boolean> }) {
  const live = useLiveRate(ontId);
  const [kind, setKind] = useState<string>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<{
    clients: Array<{
      mac: string; ip: string | null; hostname: string | null; slot: number | null; ssid: string | null;
      rssi: number | null; source: string; interface_type: string | null;
      vendor: string | null; brand: string | null; device_kind: string | null; device_label: string | null;
      identity_confidence: string | null; mac_randomized: boolean | null; captured_at: string;
      presence: "associated" | "host-active" | "host-inactive" | "lease" | "absent" | null;
      first_seen_at: string | null; last_seen_at: string | null; miss_count: number | null;
    }>;
    total: number;
    perSsid: Array<{ ssid: string; count: number }>;
    perKind: Array<{ kind: string; count: number }>;
    perPresence: Record<string, number>;
    identityNote?: string;
    presenceNote?: string;
    capturedAt: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setData(await api.get<typeof data>(`/api/onts/${ontId}/clients`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [ontId]);

  useEffect(() => {
    void load();
    // The ONT snapshot only changes when the device informs; poll so the tab is not a frozen photo.
    const id = setInterval(() => { void load(); }, 60_000);
    return () => clearInterval(id);
  }, [load]);

  const refreshNow = async () => {
    setRefreshing(true);
    try {
      const res = await api.post<{ refreshed: boolean; reason: string | null; waitedMs: number; data: typeof data }>(
        `/api/onts/${ontId}/clients/refresh`,
      );
      if (res.data) setData(res.data);
      if (res.refreshed) toast.push("success", `ONT melapor ulang dalam ${(res.waitedMs / 1000).toFixed(1)} s — data client diperbarui`);
      else toast.push("error", res.reason ?? "Gagal meminta data baru ke ONT");
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  const visible = useMemo(
    () => (data?.clients ?? []).filter((c) => kind === "all" || (c.device_kind ?? "unknown") === kind),
    [data, kind],
  );

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Spinner />;

  if (!features?.wifiClients) {
    return <EmptyState title="Model ini tidak melaporkan tabel WiFi client" description="Data client bergantung pada model/firmware ONT. Tidak ada parameter asosiasi maupun tabel host WLAN yang diekspos." />;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
          <span className="text-slate-400">Trafik pelanggan (PPPoE):</span>
          {live.available ? (
            <>
              <span className="font-mono text-brand-300">↓ {live.rate?.rxBps === null ? "mengukur…" : formatRate(live.rate?.rxBps)}</span>
              <span className="font-mono text-violet-300">↑ {live.rate?.txBps === null ? "mengukur…" : formatRate(live.rate?.txBps)}</span>
              <LiveIndicator sampledAt={live.sampledAt} />
            </>
          ) : (
            <span className="text-amber-300/90">{live.reason ?? "Trafik belum tersedia"}</span>
          )}
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          Angka di atas adalah total pelanggan dari counter interface PPPoE. ONT melakukan NAT, sehingga router
          tidak melihat trafik per klien WiFi — bandwidth per klien hanya tersedia bila model ONT mengekspos
          counter per station (di jaringan ini: tidak ada, kecuali perangkat Ruckus).
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Badge tone="sky"><Wifi size={12} /> {data.total} aktif</Badge>
        {data.perSsid.map((p) => <Badge key={p.ssid} tone="slate">{p.ssid}: {p.count}</Badge>)}
        <button
          type="button"
          className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-white/10 px-2 py-1 text-[11px] text-brand-300 transition hover:border-brand-400/40 hover:bg-brand-400/10 disabled:opacity-50"
          onClick={() => void refreshNow()}
          disabled={refreshing}
          title="Minta ONT membaca ulang tabel LAN sekarang (refreshObject via ACS, read-only)"
        >
          {refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          {refreshing ? "Meminta…" : "Cek sekarang"}
        </button>
        <span>Snapshot {relativeTime(data.capturedAt)} · sumber GenieACS</span>
      </div>

      <div className="flex flex-wrap gap-1.5 text-[11px]">
        <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-200">
          Aktif (asosiasi): {data.perPresence.associated ?? 0}
        </span>
        <span className="rounded-full border border-emerald-500/20 bg-emerald-500/[0.06] px-2.5 py-1 text-emerald-200/80">
          Aktif (flag host): {data.perPresence["host-active"] ?? 0}
        </span>
        <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-amber-200">
          Tak pasti (hanya sewa DHCP): {data.perPresence.lease ?? 0}
        </span>
        <span className="rounded-full border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-rose-200">
          Ditandai tidak aktif oleh ONT: {data.perPresence["host-inactive"] ?? 0}
        </span>
        <span className="rounded-full border border-white/10 bg-white/[0.02] px-2.5 py-1 text-slate-400">
          Tidak terlihat di snapshot terakhir: {data.perPresence.absent ?? 0}
        </span>
      </div>

      {data.perKind.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setKind("all")}
            className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
              kind === "all"
                ? "border-brand-400/40 bg-brand-400/10 text-brand-200"
                : "border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/20"
            }`}
          >
            Semua ({data.total})
          </button>
          {data.perKind.map((k) => {
            const meta = clientKindMeta(k.kind);
            const Icon = meta.icon;
            const active = kind === k.kind;
            return (
              <button
                key={k.kind}
                type="button"
                onClick={() => setKind(active ? "all" : k.kind)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition ${
                  active
                    ? "border-brand-400/40 bg-brand-400/10 text-brand-200"
                    : "border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/20"
                }`}
              >
                <Icon size={12} /> {meta.label} ({k.count})
              </button>
            );
          })}
        </div>
      ) : null}

      <p className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2 text-[11px] leading-relaxed text-slate-500">
        Sumber data: tabel <span className="font-mono">AssociatedDevice</span> (WiFi yang sedang terasosiasi) dan tabel host ONT
        (<span className="font-mono">InterfaceType</span> <span className="font-mono">WLAN</span>/<span className="font-mono">802.11</span>), dideduplikasi per MAC.
        Data ini <strong className="font-medium text-slate-400">snapshot dari inform terakhir ONT</strong> — bukan hasil ping/ARP dari server, karena ONT melakukan NAT
        sehingga perangkat pelanggan tidak dapat dijangkau langsung. Klik <em>Cek sekarang</em> untuk memaksa ONT membaca ulang tabel LAN-nya;
        tab ini juga menyegarkan sendiri tiap 60 detik.
      </p>

      {data.clients.length === 0 ? (
        <EmptyState title="Tidak ada client terdeteksi" description="Perangkat melaporkan tabel client, tetapi saat snapshot terakhir tidak ada client terhubung." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px]">
            <thead className="border-b border-white/5">
              <tr>
                <th className="th">Perangkat</th><th className="th">Keberadaan</th><th className="th">Tipe</th><th className="th">Vendor (OUI)</th>
                <th className="th">Hostname</th><th className="th">MAC</th><th className="th">IP</th>
                <th className="th">SSID</th><th className="th text-right">Sinyal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {visible.map((c) => {
                const meta = clientKindMeta(c.device_kind);
                const Icon = meta.icon;
                const known = c.device_kind !== null && c.device_kind !== "unknown";
                const presence = c.presence ?? "lease";
                const present = presence !== "absent";
                return (
                  <tr key={c.mac} className={`hover:bg-white/[0.02] ${present ? "" : "opacity-55"}`}>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <Icon size={15} className={`shrink-0 ${known ? "text-brand-300/80" : "text-slate-600"}`} />
                        <span className={`whitespace-nowrap ${known ? "text-sm" : "text-sm text-slate-500"}`}>
                          {known ? c.device_label : "Tidak diketahui"}
                        </span>
                      </div>
                    </td>
                    <td className="td whitespace-nowrap text-[11px]">
                      {presence === "associated" || presence === "host-active" ? (
                        <Badge tone="green">Aktif</Badge>
                      ) : presence === "lease" ? (
                        <span title="Hanya tercatat di tabel host/DHCP; bisa sisa sewa, bukan bukti sedang terhubung">
                          <Badge tone="amber">Tak pasti</Badge>
                        </span>
                      ) : presence === "host-inactive" ? (
                        <span title="ONT menandai host ini tidak aktif (Host.Active = false)">
                          <Badge tone="rose">Nonaktif</Badge>
                        </span>
                      ) : (
                        <span className="text-slate-500" title="Tidak lagi muncul di snapshot terbaru">
                          Tidak aktif · {relativeTime(c.last_seen_at)}
                        </span>
                      )}
                    </td>
                    <td className="td">{known ? <Badge tone={meta.tone}>{meta.label}</Badge> : <span className="text-slate-600">—</span>}</td>
                    <td className="td max-w-[220px] truncate text-xs text-slate-300" title={c.vendor ?? undefined}>
                      {c.vendor ?? <span className="text-slate-600">—</span>}
                    </td>
                    <td className="td whitespace-nowrap font-mono text-[11px] text-slate-400">{c.hostname || <span className="text-slate-600">—</span>}</td>
                    <td className="td whitespace-nowrap font-mono text-[12px]">
                      {c.mac}
                      {c.mac_randomized ? (
                        <span className="ml-1.5 rounded border border-white/10 px-1 py-0.5 align-middle text-[9px] uppercase tracking-wide text-slate-400" title="MAC acak (locally administered) — vendor tidak dapat diketahui">
                          acak
                        </span>
                      ) : null}
                    </td>
                    <td className="td whitespace-nowrap font-mono text-[12px] text-slate-400">{c.ip ?? "—"}</td>
                    <td className="td whitespace-nowrap text-xs">{c.ssid ?? (c.slot !== null ? `slot ${c.slot}` : <span className="text-slate-600">—</span>)}</td>
                    <td className="td whitespace-nowrap text-right font-mono text-xs">{c.rssi === null ? <span className="text-slate-600">—</span> : `${c.rssi} dBm`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 ? (
            <p className="px-1 py-3 text-xs text-slate-500">Tidak ada client dengan tipe “{clientKindMeta(kind).label}”.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function TrafficTab({ ontId }: { ontId: string }) {
  const live = useLiveRate(ontId);
  const [hours, setHours] = useState(6);
  const [data, setData] = useState<{
    available: boolean;
    reason: string | null;
    source: string;
    scope: string | null;
    definition: string;
    points: Array<{ recorded_at: string; rx_bps: number | null; tx_bps: number | null; rx_bytes: number | null; tx_bytes: number | null }>;
    latest: { rx_bps: number | null; tx_bps: number | null; recorded_at: string } | null;
    intervalSeconds: number;
    retentionHours: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api.get<typeof data>(`/api/onts/${ontId}/traffic?hours=${hours}`).then(setData).catch((e) => setError((e as Error).message));
  }, [ontId, hours]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-white/5 bg-white/[0.02] px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Download</p>
              <p className="font-mono text-xl text-brand-300">
                {live.available ? (live.rate?.rxBps == null ? "mengukur…" : formatRate(live.rate.rxBps)) : "—"}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Upload</p>
              <p className="font-mono text-xl text-violet-300">
                {live.available ? (live.rate?.txBps == null ? "mengukur…" : formatRate(live.rate.txBps)) : "—"}
              </p>
            </div>
            {live.available ? <LiveIndicator sampledAt={live.sampledAt} /> : <span className="text-[11px] text-amber-300/90">{live.reason}</span>}
          </div>
          <p className="text-[11px] text-slate-500">
            {live.rate?.pppoe ? <span className="font-mono">{live.rate.pppoe}</span> : null}
            {live.error ? " · koneksi live terputus sementara" : ""}
          </p>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          Rate live = selisih counter interface PPPoE antar-poll (≈3 detik). Grafik memakai sampler histori tiap {data.intervalSeconds} detik.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] text-slate-500">
          {data.latest ? `Sampel histori terakhir ${relativeTime(data.latest.recorded_at)}` : "Belum ada sampel histori"}
        </div>
        <select className="input w-36 text-xs" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
          <option value={1}>1 jam</option>
          <option value={6}>6 jam</option>
          <option value={24}>24 jam</option>
          <option value={72}>72 jam</option>
        </select>
      </div>

      {!data.available ? (
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-3 text-xs text-amber-200">
          <p className="font-medium">Data bandwidth tidak tersedia</p>
          <p className="mt-1 text-amber-200/80">{data.reason}</p>
        </div>
      ) : null}

      <Panel className="p-4">
        <TrafficChart points={data.points} />
      </Panel>

      <div className="grid gap-3 text-[11px] leading-relaxed text-slate-500 sm:grid-cols-2">
        <div>
          <p className="mb-1 font-semibold text-slate-400">Definisi metrik</p>
          <p>{data.definition}</p>
        </div>
        <div>
          <p className="mb-1 font-semibold text-slate-400">Sumber & cakupan</p>
          <p>{data.source}{data.scope ? ` · ${data.scope}` : ""}</p>
          <p className="mt-1">Interval sampel {data.intervalSeconds}s · retensi {data.retentionHours} jam.</p>
        </div>
      </div>
    </div>
  );
}

function WifiTab({ ont, onTask }: { ont: OntDetail; slots?: WifiSlot[]; onTask: (taskId: string) => void }) {
  const { can } = useAuth();
  const [editing, setEditing] = useState<WifiSlot | null>(null);
  const [fetched, setFetched] = useState<WifiSlot[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ slots: WifiSlot[] }>(`/api/onts/${ont.id}/wifi`)
      .then((r) => setFetched(r.slots))
      .catch((e) => setError((e as Error).message));
  }, [ont.id]);

  const slots = fetched ?? [];
  if (error) return <ErrorBox message={error} />;
  if (!fetched) return <Spinner label="Memuat konfigurasi WiFi…" />;

  if (!ont.capability.slots?.length) {
    return (
      <EmptyState
        title="Manajemen SSID tidak didukung perangkat ini"
        description={ont.capability.unsupportedReason ?? "Tidak ada slot WLANConfiguration yang diekspos melalui TR-069."}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2 text-[11px] text-slate-400">
        <Info size={13} className="text-slate-400" />
        Password WiFi tidak pernah dibaca dari ONT dan tidak ditampilkan aplikasi. Perubahan dikirim per slot dengan verifikasi
        pembacaan ulang untuk SSID/status; password hanya dapat dipastikan terkirim, bukan terbaca kembali.
      </div>

      {slots.filter((s) => s.supported).map((s) => {
        const cap = s.capability;
        const canEdit = can("wifi.write") && Boolean(cap && (cap.writable.ssid || cap.writable.password || cap.writable.enable));
        return (
          <div key={s.slot} className="rounded-lg border border-white/5 bg-white/[0.015] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-100">
                  SSID {s.slot} {s.band ? <span className="text-xs text-slate-500">· {s.band}</span> : null}
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-400">{s.ssid ?? <span className="text-slate-600">tidak dilaporkan</span>}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {s.enabled === null ? <Badge tone="slate">status n/a</Badge> : s.enabled ? <Badge tone="green">Enabled</Badge> : <Badge tone="rose">Disabled</Badge>}
                {s.security_mode ? <Badge tone="sky">{s.security_mode}</Badge> : <Badge tone="slate">mode n/a</Badge>}
                {s.ssid_advertised === false ? <Badge tone="amber">hidden</Badge> : null}
                {s.total_assoc !== null ? <Badge tone="violet">{s.total_assoc} client</Badge> : null}
              </div>
            </div>

            {cap?.restrictions?.length ? (
              <ul className="mt-2 space-y-0.5 text-[11px] text-amber-300/90">
                {cap.restrictions.map((r, i) => <li key={i} className="flex items-center gap-1"><ShieldAlert size={11} /> {r}</li>)}
              </ul>
            ) : null}

            <div className="mt-3 flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-600">Snapshot {relativeTime(s.captured_at)}</p>
              {canEdit ? (
                <button className="btn-ghost text-xs" onClick={() => setEditing(s)}><Wifi size={13} /> Edit slot</button>
              ) : (
                <span className="text-[11px] text-slate-600">Tidak ada parameter yang dapat ditulis</span>
              )}
            </div>
          </div>
        );
      })}

      {slots.some((s) => !s.supported) ? (
        <div className="rounded-lg border border-white/5 px-3 py-2.5 text-xs text-slate-500">
          {slots.find((s) => !s.supported)?.unsupported_reason}
        </div>
      ) : null}

      {editing ? (
        <WifiEditModal
          ont={ont}
          slot={editing}
          onClose={() => setEditing(null)}
          onTask={(taskId) => { setEditing(null); onTask(taskId); }}
        />
      ) : null}
    </div>
  );
}

function WifiEditModal({ ont, slot, onClose, onTask }: { ont: OntDetail; slot: WifiSlot; onClose: () => void; onTask: (id: string) => void }) {
  const toast = useToast();
  const [ssid, setSsid] = useState(slot.ssid ?? "");
  const [password, setPassword] = useState("");
  const [enabled, setEnabled] = useState(slot.enabled ?? true);
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const changes = useMemo(() => {
    const out: Record<string, unknown> = {};
    if (slot.capability?.writable.ssid && ssid !== (slot.ssid ?? "")) out.ssid = ssid;
    if (slot.capability?.writable.password && password.length > 0) out.password = password;
    if (slot.capability?.writable.enable && enabled !== (slot.enabled ?? true)) out.enabled = enabled;
    return out;
  }, [ssid, password, enabled, slot]);

  const dirty = Object.keys(changes).length > 0;

  const submit = async () => {
    if (!confirmed) {
      toast.push("error", "Centang konfirmasi target sebelum mengirim");
      return;
    }
    setBusy(true);
    try {
      const res = await api.put<{ task: { id: string; state: string } }>(`/api/onts/${ont.id}/wifi/${slot.slot}`, changes);
      toast.push("success", "Perubahan masuk antrean. Memantau status…");
      onTask(res.task.id);
    } catch (err) {
      const e = err as ApiError;
      const details = e.details as Array<{ message: string }> | undefined;
      toast.push("error", details?.length ? `${e.message}\n• ${details.map((d) => d.message).join("\n• ")}` : e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit SSID ${slot.slot} — ${slot.ssid ?? "tanpa nama"}`}
      description={`Target: ${ont.customer_name ?? "tanpa pelanggan"} · ${ont.serial_number ?? ont.acs_device_id}`}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn-primary" onClick={submit} disabled={busy || !dirty}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : null} Kirim perubahan
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor="ssid">SSID</label>
          <input id="ssid" className="input" value={ssid} maxLength={32} disabled={!slot.capability?.writable.ssid} onChange={(e) => setSsid(e.target.value)} />
          <p className="mt-1 text-[11px] text-slate-400">Maksimal 32 byte UTF-8, tanpa karakter kontrol.</p>
        </div>
        <div>
          <label className="label" htmlFor="pw">Password baru</label>
          <div className="relative">
            <input
              id="pw" className="input pr-10" type={reveal ? "text" : "password"} value={password}
              placeholder={slot.capability?.writable.password ? "Kosongkan jika tidak diubah" : "Tidak dapat diubah pada perangkat ini"}
              disabled={!slot.capability?.writable.password}
              onChange={(e) => setPassword(e.target.value)} autoComplete="new-password"
            />
            <button type="button" aria-label={reveal ? "Sembunyikan" : "Tampilkan"} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" onClick={() => setReveal((v) => !v)}>
              {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">WPA2/WPA3: 8–63 karakter ASCII. Password tidak dapat dibaca kembali setelah disimpan.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" className="h-4 w-4 rounded border-white/20 bg-ink-950" checked={enabled} disabled={!slot.capability?.writable.enable} onChange={(e) => setEnabled(e.target.checked)} />
          Aktifkan SSID ini
        </label>

        {dirty ? (
          <div className="rounded-lg border border-white/5 bg-white/[0.02] p-3 text-xs">
            <p className="mb-1.5 font-medium text-slate-300">Ringkasan perubahan</p>
            <ul className="space-y-1 text-slate-400">
              {"ssid" in changes ? <li>SSID: <span className="font-mono">{slot.ssid ?? "(kosong)"}</span> → <span className="font-mono text-brand-300">{String(changes.ssid)}</span></li> : null}
              {"password" in changes ? <li>Password: <span className="text-slate-500">[tidak ditampilkan]</span> ({password.length} karakter)</li> : null}
              {"enabled" in changes ? <li>Status: {enabled ? "Enabled" : "Disabled"}</li> : null}
            </ul>
          </div>
        ) : null}

        <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-400">
          <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-white/20 bg-ink-950" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          Saya memastikan target sudah benar ({ont.customer_name ?? "tanpa nama"} · serial {ont.serial_number ?? "—"}).
        </label>
      </div>
    </Modal>
  );
}

function HistoryTab({ ontId }: { ontId: string }) {
  const [data, setData] = useState<{ tasks: TaskDetail[]; audit: Array<{ id: string; actor_email: string; action: string; result: string; created_at: string }> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<typeof data>(`/api/onts/${ontId}/history`).then(setData).catch((e) => setError((e as Error).message));
  }, [ontId]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Spinner />;

  return (
    <div className="space-y-5">
      <div>
        <SectionTitle title="Task operasi" />
        {data.tasks.length === 0 ? <p className="text-xs text-slate-500">Belum ada operasi untuk perangkat ini.</p> : (
          <ul className="space-y-2">
            {data.tasks.map((t) => {
              const meta = TASK_META[t.state] ?? TASK_META.unknown!;
              return (
                <li key={t.id} className="rounded-lg border border-white/5 bg-white/[0.015] p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`chip ${meta.cls}`}>{meta.label}</span>
                    <span className="text-xs text-slate-300">{t.operation}{t.slot !== null ? ` · slot ${t.slot}` : ""}</span>
                    <span className="ml-auto text-[11px] text-slate-400">{dateTime(t.created_at)}</span>
                  </div>
                  {t.error_message ? <p className="mt-1.5 text-[11px] text-rose-300">{t.error_code}: {t.error_message}</p> : null}
                  {t.verification ? (
                    <pre className="mt-2 max-h-32 overflow-auto rounded bg-ink-950/60 p-2 text-[10px] leading-relaxed text-slate-400">
{JSON.stringify(t.verification, null, 2)}
                    </pre>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div>
        <SectionTitle title="Audit terkait" />
        {data.audit.length === 0 ? <p className="text-xs text-slate-500">Tidak ada entri audit.</p> : (
          <ul className="divide-y divide-white/5 text-xs">
            {data.audit.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-mono text-[11px] text-slate-400">{a.action}</span>
                <span className="text-slate-500">oleh {a.actor_email}</span>
                <span className="ml-auto text-slate-500">{dateTime(a.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function TaskWatcher({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticks, setTicks] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const t = await api.get<TaskDetail>(`/api/tasks/${taskId}`);
        if (cancelled) return;
        setTask(t);
        const terminal = ["success", "fault", "timeout", "unknown", "rejected"].includes(t.state);
        if (terminal) {
          setTimeout(() => { if (!cancelled) onDone(); }, 4000);
          return;
        }
        setTimeout(() => { setTicks((v) => v + 1); void poll(); }, 2500);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    };
    void poll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, ticks]);

  if (error) return <ErrorBox message={error} />;
  if (!task) return <Spinner label="Memantau task…" />;

  const meta = TASK_META[task.state] ?? TASK_META.unknown!;
  const Icon = task.state === "success" ? CheckCircle2 : ["fault", "rejected"].includes(task.state) ? XCircle : ["unknown", "timeout"].includes(task.state) ? ShieldAlert : Loader2;

  return (
    <div className="flex items-start gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3">
      <Icon size={18} className={`mt-0.5 shrink-0 ${task.state === "success" ? "text-emerald-400" : ["fault", "rejected"].includes(task.state) ? "text-rose-400" : "text-amber-300"} ${["queued", "dispatched", "pending", "verifying"].includes(task.state) ? "animate-spin" : ""}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`chip ${meta.cls}`}>{meta.label}</span>
          <span className="text-xs text-slate-300">
            {task.operation === "reboot" ? "Reboot ONT" : `Ubah SSID slot ${task.slot}`}
          </span>
          <span className="ml-auto font-mono text-[10px] text-slate-500">{task.id.slice(0, 8)}</span>
        </div>
        {task.error_message ? <p className="mt-1 text-[11px] text-rose-300">{task.error_message}</p> : null}
        {task.verification ? (
          <p className="mt-1 text-[11px] text-slate-400">
            {String((task.verification as { note?: string }).note ?? "Verifikasi tercatat pada riwayat perangkat.")}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function RebootModal({ open, ont, onClose, onCreated }: { open: boolean; ont: OntDetail; onClose: () => void; onCreated: (taskId: string) => void }) {
  const [serial, setSerial] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (open) { setSerial(""); setReason(""); setError(null); } }, [open]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ task: { id: string } }>(`/api/onts/${ont.id}/reboot`, { confirmSerial: serial, reason });
      onCreated(res.task.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Reboot ONT"
      description="Perintah reboot akan memutus semua layanan pelanggan selama beberapa menit."
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn-danger" onClick={submit} disabled={busy || serial.trim().toUpperCase() !== (ont.serial_number ?? "").toUpperCase()}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Power size={14} />} Reboot sekarang
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-200">
          Target: <strong>{ont.customer_name ?? "tanpa pelanggan"}</strong> · {ont.manufacturer ?? "?"} {ont.model ?? ""}
          <br />Serial: <span className="font-mono">{ont.serial_number ?? "—"}</span>
        </div>
        <div>
          <label className="label" htmlFor="confirm-serial">Ketik serial ONT untuk konfirmasi</label>
          <input id="confirm-serial" className="input font-mono" value={serial} onChange={(e) => setSerial(e.target.value)} placeholder={ont.serial_number ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="reason">Alasan (opsional)</label>
          <input id="reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="mis. WiFi tidak merespons" />
        </div>
        {error ? <ErrorBox message={error} /> : null}
      </div>
    </Modal>
  );
}
