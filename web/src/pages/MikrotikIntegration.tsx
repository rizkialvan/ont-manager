import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity, AlertTriangle, CheckCircle2, Eye, EyeOff, Link2, Loader2, Network, PlugZap, RefreshCw,
  Save, ShieldCheck, Trash2, XCircle,
} from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../components/Toast";
import { Badge, EmptyState, ErrorBox, Panel, SectionTitle, Spinner } from "../components/ui";
import { dateTime, formatBytes, relativeTime } from "../lib/format";

interface IntegrationConfig {
  saved: boolean;
  enabled: boolean;
  host: string | null;
  port: number;
  tls: boolean;
  username: string | null;
  hasSecret: boolean;
  secretUpdatedAt: string | null;
  pppoePrefix: string;
  readPppoe: boolean;
  readInterfaces: boolean;
  lastTestOk: boolean | null;
  lastTestAt: string | null;
  lastTestError: string | null;
  lastTestLatencyMs: number | null;
  lastSyncAt: string | null;
  lastSyncResult: { sessions?: number; recorded?: number } | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

interface IntegrationResponse {
  config: IntegrationConfig;
  effective: { enabled: boolean; source: "db" | "env" | "none"; host: string | null; port: number; tls: boolean; user: string | null; pppoePrefix: string };
  secretsAvailable: boolean;
  library: string;
  note: string;
}

interface SessionRow {
  username: string;
  address: string | null;
  uptime: string | null;
  rxBytes: number | null;
  txBytes: number | null;
  interfaceName: string | null;
  mapped?: boolean;
  ontId?: string | null;
  customer?: string | null;
}

interface ProbeInfo {
  ok: boolean;
  code?: string;
  error?: string;
  identity: string | null;
  version: string | null;
  board: string | null;
  uptime?: string | null;
  latencyMs: number | null;
}

export default function MikrotikIntegrationPage() {
  const { can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<IntegrationResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [form, setForm] = useState({
    host: "", port: 8728, tls: false, username: "", password: "",
    pppoePrefix: "pppoe-", readPppoe: true, readInterfaces: true, enabled: false,
  });
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | "disable" | "sync" | null>(null);
  const [testResult, setTestResult] = useState<{ probe: ProbeInfo; sessions: SessionRow[]; sessionCount: number; mappedCount: number; error?: string | null } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<IntegrationResponse>("/api/integrations/mikrotik");
      setData(res);
      setForm({
        // Only saved values prefill the form; environment values are hints, not edits.
        host: res.config.host ?? "",
        port: res.config.port || res.effective.port || 8728,
        tls: res.config.tls,
        username: res.config.username ?? "",
        password: "",
        pppoePrefix: res.config.pppoePrefix || "pppoe-",
        readPppoe: res.config.readPppoe,
        readInterfaces: res.config.readInterfaces,
        enabled: res.config.enabled,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setBusy("save");
    try {
      const payload: Record<string, unknown> = {
        enabled: form.enabled, host: form.host.trim(), port: Number(form.port), tls: form.tls,
        username: form.username.trim(), pppoePrefix: form.pppoePrefix.trim() || "pppoe-",
        readPppoe: form.readPppoe, readInterfaces: form.readInterfaces,
      };
      if (form.password !== "") payload.password = form.password;
      const res = await api.put<{ config: IntegrationConfig }>("/api/integrations/mikrotik", payload);
      setForm((f) => ({ ...f, password: "" }));
      toast.push("success", res.config.enabled ? "Integrasi disimpan dan diaktifkan" : "Konfigurasi disimpan (nonaktif)");
      await load();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    setTestResult(null);
    try {
      const payload: Record<string, unknown> = {
        host: form.host.trim(), port: Number(form.port), tls: form.tls, username: form.username.trim(),
        pppoePrefix: form.pppoePrefix.trim() || "pppoe-",
      };
      if (form.password !== "") payload.password = form.password;
      const res = await api.post<{ probe: ProbeInfo; sessions: SessionRow[]; sessionCount: number; mappedCount: number; error?: string | null }>(
        "/api/integrations/mikrotik/test", payload,
      );
      setTestResult(res);
      if (res.probe.ok) toast.push("success", `Terhubung ke ${res.probe.identity ?? "RouterOS"} (${res.probe.version ?? "?"})`);
      else toast.push("error", res.probe.error ?? "Koneksi gagal");
      await load();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const disable = async () => {
    setBusy("disable");
    try {
      await api.del("/api/integrations/mikrotik");
      toast.push("success", "Integrasi dinonaktifkan dan kredensial dihapus");
      setTestResult(null);
      await load();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sync = async () => {
    setBusy("sync");
    try {
      const res = await api.post<{ sessions: number; recorded: number; errors: string[] }>("/api/integrations/mikrotik/sync");
      toast.push(res.errors.length ? "error" : "success", `Sampel: ${res.sessions} sesi, ${res.recorded} tersimpan${res.errors.length ? ` — ${res.errors[0]}` : ""}`);
      await load();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <Spinner label="Memuat konfigurasi integrasi…" />;
  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;
  if (!data) return null;

  const srcLabel = data.effective.source === "db" ? "disimpan di aplikasi" : data.effective.source === "env" ? "dari environment" : "belum dikonfigurasi";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Integrasi MikroTik</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Telemetry bandwidth per pelanggan melalui RouterOS API — <span className="text-slate-500">{data.library}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={data.effective.enabled ? "green" : "slate"}>
            {data.effective.enabled ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
            {data.effective.enabled ? `aktif · ${srcLabel}` : "belum aktif"}
          </Badge>
          {can("settings.write") ? (
            <button className="btn-ghost text-xs" onClick={sync} disabled={!data.effective.enabled || busy !== null}>
              <Activity size={13} /> {busy === "sync" ? "Mengambil…" : "Ambil sampel sekarang"}
            </button>
          ) : null}
        </div>
      </div>

      {!data.secretsAvailable ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-3.5 py-3 text-xs text-amber-200">
          <p className="font-medium">APP_ENCRYPTION_KEY belum diset</p>
          <p className="mt-1 text-amber-200/80">
            Tanpa kunci ini kredensial tidak dapat disimpan di database. Jalankan <code className="rounded bg-black/30 px-1">openssl rand -base64 32</code>,
            isi ke <code className="rounded bg-black/30 px-1">.env</code>, lalu restart container web &amp; worker.
          </p>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel className="p-4 lg:col-span-2">
          <SectionTitle
            title="Kredensial RouterOS"
            subtitle="Disimpan terenkripsi AES-256-GCM; password tidak pernah dikembalikan ke browser"
            action={data.config.hasSecret ? (
              <Badge tone="green"><ShieldCheck size={12} /> kredensial tersimpan</Badge>
            ) : (
              <Badge tone="amber">belum ada kredensial</Badge>
            )}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="host">Host / IP router</label>
              <input id="host" className="input font-mono" value={form.host}
                placeholder={data.effective.host ? `${data.effective.host} (dari environment)` : "10.243.255.1"}
                disabled={!can("settings.write")}
                onChange={(e) => setForm({ ...form, host: e.target.value })} />
              <p className="mt-1 text-[11px] text-slate-500">
                Hanya IPv4 internal (10/8, 172.16/12, 192.168/16, CGNAT 100.64/10).
                {!data.config.saved && data.effective.source === "env" ? " Nilai environment dipakai selama belum disimpan." : ""}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="port">Port API</label>
                <input id="port" type="number" className="input font-mono" value={form.port}
                  disabled={!can("settings.write")}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })} />
              </div>
              <div>
                <label className="label">Transport</label>
                <select
                  className="input text-xs"
                  value={form.tls ? "ssl" : "plain"}
                  disabled={!can("settings.write")}
                  onChange={(e) => {
                    const ssl = e.target.value === "ssl";
                    setForm({ ...form, tls: ssl, port: ssl ? 8729 : 8728 });
                  }}
                >
                  <option value="plain">API · 8728 (plaintext)</option>
                  <option value="ssl">API-SSL · 8729</option>
                </select>
              </div>
            </div>

            <div>
              <label className="label" htmlFor="user">User API</label>
              <input id="user" className="input font-mono" value={form.username}
                placeholder={data.effective.user ? `${data.effective.user} (dari environment)` : "ont-telemetry"}
                disabled={!can("settings.write")}
                onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="pass">Password</label>
              <div className="relative">
                <input id="pass" className="input pr-10" type={reveal ? "text" : "password"} value={form.password}
                  placeholder={data.config.hasSecret ? "•••••••• (tersimpan, kosongkan jika tidak diubah)" : "wajib untuk mengaktifkan"}
                  disabled={!can("settings.write")}
                  onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
                <button type="button" aria-label={reveal ? "Sembunyikan" : "Tampilkan"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500"
                  onClick={() => setReveal((v) => !v)}>
                  {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div>
              <label className="label" htmlFor="prefix">Prefix interface PPPoE</label>
              <input id="prefix" className="input font-mono" value={form.pppoePrefix}
                disabled={!can("settings.write")}
                onChange={(e) => setForm({ ...form, pppoePrefix: e.target.value })} />
              <p className="mt-1 text-[11px] text-slate-500">Interface dinamis RouterOS: <code>&lt;{form.pppoePrefix}USER&gt;</code></p>
            </div>
            <div className="flex flex-col justify-end gap-2">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" className="h-4 w-4 rounded border-white/20 bg-ink-950" checked={form.readPppoe}
                  disabled={!can("settings.write")} onChange={(e) => setForm({ ...form, readPppoe: e.target.checked })} />
                Baca sesi PPPoE aktif
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" className="h-4 w-4 rounded border-white/20 bg-ink-950" checked={form.enabled}
                  disabled={!can("settings.write")} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
                Aktifkan integrasi
              </label>
            </div>
          </div>

          {can("settings.write") ? (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-white/5 pt-3">
              <button className="btn-primary text-xs" onClick={save} disabled={busy !== null || !form.host || !form.username}>
                {busy === "save" ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Simpan
              </button>
              <button className="btn-ghost text-xs" onClick={test} disabled={busy !== null || !form.host || !form.username}>
                {busy === "test" ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />} Uji koneksi
              </button>
              {data.config.saved ? (
                <button className="btn-ghost ml-auto text-xs text-rose-300" onClick={disable} disabled={busy !== null}>
                  <Trash2 size={13} /> Nonaktifkan &amp; hapus kredensial
                </button>
              ) : null}
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-slate-500">Hanya admin yang dapat mengubah integrasi.</p>
          )}
        </Panel>

        <Panel className="p-4">
          <SectionTitle title="Status terakhir" />
          <dl className="space-y-2 text-xs">
            <Row label="Sumber konfigurasi" value={srcLabel} />
            <Row label="Host aktif" value={<span className="font-mono">{data.effective.host ?? "—"}:{data.effective.port}</span>} />
            <Row label="User" value={<span className="font-mono">{data.effective.user ?? "—"}</span>} />
            <Row
              label="Uji terakhir"
              value={data.config.lastTestAt ? (
                <span className={data.config.lastTestOk ? "text-emerald-300" : "text-rose-300"}>
                  {data.config.lastTestOk ? "berhasil" : "gagal"} · {relativeTime(data.config.lastTestAt)}
                  {data.config.lastTestLatencyMs !== null ? ` · ${data.config.lastTestLatencyMs} ms` : ""}
                </span>
              ) : "belum diuji"}
            />
            {data.config.lastTestError ? <Row label="Error" value={<span className="text-rose-300">{data.config.lastTestError}</span>} /> : null}
            <Row label="Sinkron terakhir" value={data.config.lastSyncAt ? relativeTime(data.config.lastSyncAt) : "belum pernah"} />
            {data.config.lastSyncResult ? (
              <Row label="Hasil sinkron" value={`${data.config.lastSyncResult.sessions ?? 0} sesi · ${data.config.lastSyncResult.recorded ?? 0} tersimpan`} />
            ) : null}
            {data.config.updatedBy ? <Row label="Diubah oleh" value={`${data.config.updatedBy} · ${relativeTime(data.config.updatedAt)}`} /> : null}
          </dl>
          <p className="mt-3 border-t border-white/5 pt-2 text-[11px] leading-relaxed text-slate-500">{data.note}</p>
        </Panel>
      </div>

      {testResult ? (
        <Panel>
          <div className="panel-head">
            <div>
              <h2 className="text-sm font-semibold text-slate-200">Hasil uji koneksi</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">Pratinjau sesi PPPoE aktif dan status mapping ke ONT</p>
            </div>
            {testResult.probe.ok ? <Badge tone="green"><Link2 size={12} /> terhubung</Badge> : <Badge tone="rose"><AlertTriangle size={12} /> gagal</Badge>}
          </div>
          <div className="grid gap-3 p-4 text-xs sm:grid-cols-4">
            <Row label="Identity" value={testResult.probe.identity ?? "—"} />
            <Row label="RouterOS" value={testResult.probe.version ?? "—"} />
            <Row label="Board" value={testResult.probe.board ?? "—"} />
            <Row label="Latensi" value={testResult.probe.latencyMs !== null ? `${testResult.probe.latencyMs} ms` : "—"} />
          </div>
          {testResult.probe.ok ? (
            <>
              <div className="flex flex-wrap items-center gap-2 px-4 pb-2 text-[11px] text-slate-400">
                <Badge tone="sky">{testResult.sessionCount} sesi PPPoE</Badge>
                <Badge tone={testResult.mappedCount > 0 ? "green" : "amber"}>{testResult.mappedCount} terpetakan ke ONT</Badge>
                <span className="text-slate-500">Sesi yang belum terpetakan tidak akan menampilkan bandwidth di halaman ONT.</span>
              </div>
              {testResult.sessions.length === 0 ? (
                <EmptyState title="Tidak ada sesi PPPoE aktif" description="Router terhubung, tetapi tidak ada pelanggan yang sedang online saat pratinjau." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px]">
                    <thead className="border-b border-white/5">
                      <tr>
                        <th className="th">User PPPoE</th><th className="th">IP</th><th className="th">Uptime</th>
                        <th className="th text-right">RX</th><th className="th text-right">TX</th><th className="th">Mapping ONT</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {testResult.sessions.map((s) => (
                        <tr key={s.username}>
                          <td className="td font-mono text-xs">{s.username}</td>
                          <td className="td font-mono text-xs text-slate-400">{s.address ?? "—"}</td>
                          <td className="td text-xs text-slate-400">{s.uptime ?? "—"}</td>
                          <td className="td text-right font-mono text-xs">{formatBytes(s.rxBytes)}</td>
                          <td className="td text-right font-mono text-xs">{formatBytes(s.txBytes)}</td>
                          <td className="td text-xs">
                            {s.mapped ? (
                              <Link to={`/onts/${s.ontId}`} className="text-brand-300 hover:underline">{s.customer ?? "ONT tertaut"}</Link>
                            ) : <span className="text-slate-500">belum dipetakan</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            <div className="px-4 pb-4">
              <p className="rounded-lg border border-rose-500/25 bg-rose-500/[0.07] px-3 py-2 text-xs text-rose-200">
                {testResult.probe.code ? <span className="font-mono">[{testResult.probe.code}] </span> : null}
                {testResult.probe.error ?? "Koneksi gagal"}
              </p>
            </div>
          )}
        </Panel>
      ) : null}

      <Panel className="p-4">
        <SectionTitle title="Yang perlu disiapkan di router" subtitle="Akun read-only + akses terbatas" />
        <pre className="overflow-x-auto rounded-lg bg-ink-950/70 p-3 text-[11px] leading-relaxed text-slate-300">{`/user group add name=ont-telemetry policy=api,read,test,api-ssl
/user add name=ont-telemetry group=ont-telemetry password=<password-kuat> \\
     address=10.243.255.50/32

# opsional: aktifkan api-ssl dengan sertifikat
/ip service set api disabled=no address=10.243.255.50/32
/ip service set api-ssl disabled=no address=10.243.255.50/32`}</pre>
        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
          <Network size={12} className="mt-0.5 shrink-0" />
          Aplikasi hanya menjalankan print/read (allowlist). Untuk bandwidth, counter diambil dari interface dinamis
          <code className="mx-1 rounded bg-white/5 px-1">&lt;pppoe-USER&gt;</code> sehingga mapping memakai username PPPoE, bukan IP.
        </p>
      </Panel>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right text-slate-200">{value}</dd>
    </div>
  );
}
