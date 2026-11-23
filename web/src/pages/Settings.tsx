import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, XCircle, RefreshCw, Plus, ShieldCheck, Database, Network, Settings2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../components/Toast";
import { dateTime, relativeTime } from "../lib/format";
import { Badge, EmptyState, ErrorBox, Modal, Panel, SectionTitle, Spinner } from "../components/ui";

interface Integrations {
  genieacs: { configured: boolean; url: string; auth: boolean; connectionRequest: boolean; ok?: boolean; version?: string | null; deviceCount?: number | null; error?: string | null };
  mikrotik: { configured: boolean; host: string | null; port: number; tls: boolean; user: string | null; ok?: boolean; identity?: string | null; version?: string | null; error?: string | null };
  monitoring: { refreshIntervalSeconds: number; trafficIntervalSeconds: number; onlineMaxAgeSeconds: number; staleMaxAgeSeconds: number; allowOfflineWrite: boolean };
}

interface Profile {
  key: string;
  label: string;
  vendor: string | null;
  product_class: string | null;
  tr_root: string;
  slot_hints: Array<{ slot: number; label?: string; band?: string | null }>;
  notes: string | null;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  enabled: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  ont_scope: "all" | "assigned";
  ont_ids: string[] | null;
  ont_count: number;
}

interface OntOption {
  id: string;
  acsDeviceId: string;
  serial: string | null;
  pppoe: string | null;
  model: string | null;
  customer: { name: string } | null;
}

export default function SettingsPage() {
  const { can, user } = useAuth();
  const toast = useToast();
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [userModal, setUserModal] = useState<"new" | UserRow | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [i, p] = await Promise.all([
        api.get<Integrations>("/api/settings/integrations"),
        api.get<{ data: Profile[] }>("/api/settings/profiles"),
      ]);
      setIntegrations(i);
      setProfiles(p.data);
      if (can("users.manage")) {
        const u = await api.get<{ data: UserRow[] }>("/api/settings/users");
        setUsers(u.data);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [can]);

  useEffect(() => { void load(); }, [load]);

  const testIntegrations = async () => {
    setTesting(true);
    try {
      const i = await api.get<Integrations>("/api/settings/integrations?live=1");
      setIntegrations(i);
      toast.push(i.genieacs.ok ? "success" : "error", i.genieacs.ok ? "GenieACS merespons" : `GenieACS: ${i.genieacs.error ?? "gagal"}`);
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const refreshInventory = async () => {
    setRefreshing(true);
    try {
      const summary = await api.post<{ devices: number; updated: number; created: number; errors: Array<{ error: string }> }>("/api/admin/refresh");
      toast.push("success", `Sinkronisasi selesai: ${summary.devices} perangkat (${summary.created} baru, ${summary.updated} diperbarui)${summary.errors.length ? `, ${summary.errors.length} error` : ""}`);
      void load();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;
  if (!integrations) return <Spinner label="Memuat pengaturan…" />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Pengaturan</h1>
          <p className="mt-0.5 text-xs text-slate-500">Koneksi integrasi, profil kemampuan model, dan akun pengguna</p>
        </div>
        <div className="flex gap-2">
          {can("settings.write") ? (
            <button className="btn-ghost text-xs" onClick={refreshInventory} disabled={refreshing}>
              <Database size={13} /> {refreshing ? "Menyinkronkan…" : "Sinkronkan inventaris"}
            </button>
          ) : null}
          <button className="btn-ghost text-xs" onClick={testIntegrations} disabled={testing}>
            <Network size={13} /> {testing ? "Menguji…" : "Uji koneksi"}
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="p-4">
          <SectionTitle title="GenieACS NBI" subtitle="Sumber utama inventory, parameter, task, dan reboot" action={
            integrations.genieacs.ok === undefined ? null : integrations.genieacs.ok
              ? <Badge tone="green"><CheckCircle2 size={12} /> terhubung</Badge>
              : <Badge tone="rose"><XCircle size={12} /> gagal</Badge>
          } />
          <dl className="space-y-2 text-xs">
            <Row label="Endpoint" value={<span className="font-mono">{integrations.genieacs.url}</span>} />
            <Row label="Autentikasi" value={integrations.genieacs.auth ? "Basic auth aktif" : "Tanpa auth (jaringan internal)"} />
            <Row label="Connection request" value={integrations.genieacs.connectionRequest ? "Diaktifkan" : "Nonaktif"} />
            {integrations.genieacs.version ? <Row label="Versi" value={<span className="font-mono">{integrations.genieacs.version}</span>} /> : null}
            {integrations.genieacs.deviceCount !== null && integrations.genieacs.deviceCount !== undefined ? (
              <Row label="Perangkat terbaca" value={String(integrations.genieacs.deviceCount)} />
            ) : null}
            {integrations.genieacs.error ? <Row label="Error" value={<span className="text-rose-300">{integrations.genieacs.error}</span>} /> : null}
          </dl>
        </Panel>

        <Panel className="p-4">
          <SectionTitle title="MikroTik telemetry" subtitle="Opsional — hanya untuk bandwidth per pelanggan" action={
            !integrations.mikrotik.configured ? <Badge tone="amber">belum dikonfigurasi</Badge>
              : integrations.mikrotik.ok === undefined ? <Badge tone="slate">belum diuji</Badge>
              : integrations.mikrotik.ok ? <Badge tone="green"><CheckCircle2 size={12} /> terhubung</Badge>
              : <Badge tone="rose"><XCircle size={12} /> gagal</Badge>
          } />
          <dl className="space-y-2 text-xs">
            <Row label="Host" value={<span className="font-mono">{integrations.mikrotik.host ?? "—"}:{integrations.mikrotik.port}</span>} />
            <Row label="Transport" value={integrations.mikrotik.tls ? "API-SSL" : "API (plaintext, jaringan internal)"} />
            <Row label="User" value={<span className="font-mono">{integrations.mikrotik.user ?? "—"}</span>} />
            {integrations.mikrotik.identity ? <Row label="Identity" value={integrations.mikrotik.identity} /> : null}
            {integrations.mikrotik.version ? <Row label="RouterOS" value={integrations.mikrotik.version} /> : null}
            {integrations.mikrotik.error ? <Row label="Error" value={<span className="text-rose-300">{integrations.mikrotik.error}</span>} /> : null}
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
            <p className="flex-1 text-[11px] leading-relaxed text-slate-500">
              Kredensial dikelola di halaman integrasi (terenkripsi) atau lewat environment. Disarankan akun read-only
              dengan policy <code>api, read, test</code> dan ACL dari IP aplikasi saja.
            </p>
            <Link to="/integrations/mikrotik" className="btn-ghost text-xs"><Settings2 size={13} /> Kelola integrasi</Link>
          </div>
        </Panel>
      </div>

      <Panel>
        <div className="panel-head">
          <div>
            <h2 className="text-sm font-semibold text-slate-200">Perilaku monitoring</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">Diatur melalui environment; perubahan memerlukan restart container</p>
          </div>
        </div>
        <div className="grid gap-3 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <Row label="Refresh inventaris" value={`${integrations.monitoring.refreshIntervalSeconds} detik`} />
          <Row label="Sampling trafik" value={`${integrations.monitoring.trafficIntervalSeconds} detik`} />
          <Row label="Ambang online" value={`${integrations.monitoring.onlineMaxAgeSeconds} detik`} />
          <Row label="Ambang delayed" value={`${Math.round(integrations.monitoring.staleMaxAgeSeconds / 3600)} jam`} />
          <Row label="Tulis saat offline" value={integrations.monitoring.allowOfflineWrite ? "Diizinkan" : "Ditolak (default)"} />
        </div>
      </Panel>

      <Panel>
        <div className="panel-head">
          <div>
            <h2 className="text-sm font-semibold text-slate-200">Profil kemampuan model</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">Hint label/band saja — slot dan path tetap dideteksi dari perangkat</p>
          </div>
        </div>
        {!profiles ? <Spinner /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-white/5">
                <tr><th className="th">Key</th><th className="th">Label</th><th className="th">Vendor</th><th className="th">Slot hint</th><th className="th">Catatan</th></tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {profiles.map((p) => (
                  <tr key={p.key} className="hover:bg-white/[0.02]">
                    <td className="td font-mono text-[11px] text-slate-400">{p.key}</td>
                    <td className="td text-sm">{p.label}</td>
                    <td className="td text-xs">{p.vendor ?? "—"}</td>
                    <td className="td text-xs">{p.slot_hints.length ? p.slot_hints.map((s) => s.slot).join(", ") : "deteksi penuh"}</td>
                    <td className="td max-w-[360px] text-[11px] leading-relaxed text-slate-500">{p.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {can("users.manage") ? (
        <Panel>
          <div className="panel-head">
            <div>
              <h2 className="text-sm font-semibold text-slate-200">Pengguna & peran</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">admin · technician · viewer</p>
            </div>
            <button className="btn-primary text-xs" onClick={() => setUserModal("new")}><Plus size={13} /> Pengguna</button>
          </div>
          {!users ? <Spinner /> : users.length === 0 ? <EmptyState title="Belum ada pengguna" /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px]">
                <thead className="border-b border-white/5">
                  <tr><th className="th">Nama</th><th className="th">Email</th><th className="th">Peran</th><th className="th">Akses ONT</th><th className="th">Status</th><th className="th">Login terakhir</th><th className="th"></th></tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-white/[0.02]">
                      <td className="td text-sm">{u.name} {u.id === user?.id ? <span className="text-[10px] text-slate-500">(anda)</span> : null}</td>
                      <td className="td text-xs text-slate-400">{u.email}</td>
                      <td className="td"><Badge tone={u.role === "admin" ? "violet" : u.role === "technician" ? "sky" : u.role === "operator" ? "green" : "slate"}>{u.role}</Badge></td>
                      <td className="td text-xs">
                        {u.ont_scope === "assigned"
                          ? <Badge tone="amber">{u.ont_count} ONT</Badge>
                          : <span className="text-slate-500">semua ONT</span>}
                      </td>
                      <td className="td text-xs">{u.enabled ? <span className="text-emerald-300">aktif</span> : <span className="text-rose-300">nonaktif</span>}</td>
                      <td className="td text-xs text-slate-400">{relativeTime(u.last_login_at)}</td>
                      <td className="td text-right">
                        <button className="text-xs text-brand-300 hover:underline" onClick={() => setUserModal(u)}>Kelola</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : null}

      {userModal ? (
        <UserModal
          initial={userModal === "new" ? null : userModal}
          onClose={() => setUserModal(null)}
          onSaved={() => { setUserModal(null); void load(); }}
        />
      ) : null}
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

function UserModal({ initial, onClose, onSaved }: { initial: UserRow | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [role, setRole] = useState(initial?.role ?? "technician");
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<"all" | "assigned">(initial?.ont_scope ?? "all");
  const [selected, setSelected] = useState<string[]>(initial?.ont_ids ?? []);
  const [onts, setOnts] = useState<OntOption[] | null>(null);
  const [ontQuery, setOntQuery] = useState("");

  useEffect(() => {
    if (scope !== "assigned") return;
    let alive = true;
    api.get<{ data: OntOption[] }>("/api/onts?limit=200&sort=customer")
      .then((r) => { if (alive) setOnts(r.data); })
      .catch((e) => { if (alive) toast.push("error", (e as Error).message); });
    return () => { alive = false; };
  }, [scope, toast]);

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const label = (o: OntOption) =>
    [o.customer?.name, o.pppoe, o.serial ?? o.acsDeviceId].filter(Boolean).join(" · ");

  const visibleOnts = (onts ?? []).filter((o) => {
    const q = ontQuery.trim().toLowerCase();
    if (!q) return true;
    return label(o).toLowerCase().includes(q);
  });

  const save = async () => {
    if (scope === "assigned" && selected.length === 0) {
      toast.push("error", "Pilih minimal satu ONT, atau ubah ke seluruh ONT.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name, role, enabled,
        ontScope: scope,
        ontIds: scope === "assigned" ? selected : [],
        ...(password ? { password } : {}),
      };
      if (initial) await api.patch(`/api/settings/users/${initial.id}`, payload);
      else await api.post("/api/settings/users", { ...payload, email, password });
      toast.push("success", "Pengguna disimpan");
      onSaved();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? `Kelola ${initial.email}` : "Pengguna baru"}
      description="Password bebas — tanpa panjang minimum atau kriteria karakter."
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn-primary" onClick={save} disabled={busy || !name || (!initial && (!email || password.length === 0))}>
            {busy ? "Menyimpan…" : "Simpan"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div><label className="label">Nama</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
        {!initial ? (
          <div><label className="label">Email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        ) : null}
        <div>
          <label className="label">Peran</label>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="admin">admin — semua akses</option>
            <option value="technician">technician — monitoring, WiFi, reboot</option>
            <option value="operator">operator — hanya ganti SSID &amp; reboot (ONT ter-assign)</option>
            <option value="viewer">viewer — hanya baca</option>
          </select>
        </div>

        <div className="rounded-lg border border-white/5 bg-white/[0.02] p-3">
          <label className="label">Akses ONT</label>
          <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-300">
            <label className="flex items-center gap-2">
              <input type="radio" checked={scope === "all"} onChange={() => setScope("all")} />
              Semua ONT
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" checked={scope === "assigned"} onChange={() => setScope("assigned")} />
              Hanya ONT tertentu
            </label>
          </div>

          {scope === "assigned" ? (
            <div className="mt-2 space-y-2">
              <input
                className="input text-xs" placeholder="Cari nama pelanggan / PPPoE / serial…"
                value={ontQuery} onChange={(e) => setOntQuery(e.target.value)}
              />
              <p className="text-[11px] text-slate-500">
                {selected.length} ONT dipilih. Akun hanya bisa melihat &amp; mengelola ONT di daftar ini,
                dan diarahkan langsung ke ONT-nya setelah login.
              </p>
              <div className="max-h-52 space-y-1 overflow-y-auto rounded border border-white/5 p-2">
                {!onts ? <Spinner /> : visibleOnts.length === 0 ? (
                  <p className="px-1 py-2 text-xs text-slate-500">Tidak ada ONT yang cocok.</p>
                ) : visibleOnts.map((o) => (
                  <label key={o.id} className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 text-xs hover:bg-white/[0.03]">
                    <input
                      type="checkbox" className="mt-0.5 h-3.5 w-3.5 rounded border-white/20 bg-ink-950"
                      checked={selected.includes(o.id)} onChange={() => toggle(o.id)}
                    />
                    <span className="text-slate-300">
                      {label(o)}
                      <span className="ml-1 text-slate-500">({o.model ?? "?"})</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div>
          <label className="label">{initial ? "Password baru (opsional)" : "Password"}</label>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </div>
        {initial ? (
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" className="h-4 w-4 rounded border-white/20 bg-ink-950" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Akun aktif
          </label>
        ) : null}
        <p className="flex items-center gap-1.5 text-[11px] text-slate-500"><ShieldCheck size={12} /> Semua perubahan akun tercatat di audit log.</p>
      </div>
    </Modal>
  );
}
