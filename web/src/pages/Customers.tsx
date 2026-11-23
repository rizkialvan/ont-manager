import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, Pencil } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../components/Toast";
import { EmptyState, ErrorBox, Modal, Panel, Spinner } from "../components/ui";

interface Customer {
  id: string;
  code: string;
  name: string;
  address: string | null;
  area: string | null;
  phone: string | null;
  notes: string | null;
  ont_count: number;
}

const EMPTY = { code: "", name: "", address: "", area: "", phone: "", notes: "" };

export default function CustomersPage() {
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    api.get<{ data: Customer[] }>(`/api/customers${search ? `?q=${encodeURIComponent(search)}` : ""}`)
      .then((r) => setRows(r.data))
      .catch((e) => setError((e as Error).message));
  }, [search]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const openNew = () => { setForm(EMPTY); setEditing("new"); };
  const openEdit = (c: Customer) => {
    setForm({ code: c.code, name: c.name, address: c.address ?? "", area: c.area ?? "", phone: c.phone ?? "", notes: c.notes ?? "" });
    setEditing(c);
  };

  const save = async () => {
    setBusy(true);
    try {
      const payload = {
        code: form.code.trim(), name: form.name.trim(),
        address: form.address.trim() || undefined, area: form.area.trim() || undefined,
        phone: form.phone.trim() || undefined, notes: form.notes.trim() || undefined,
      };
      if (editing === "new") await api.post("/api/customers", payload);
      else if (editing) await api.patch(`/api/customers/${editing.id}`, payload);
      toast.push("success", "Data pelanggan disimpan");
      setEditing(null);
      load();
    } catch (e) {
      toast.push("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Pelanggan</h1>
          <p className="mt-0.5 text-xs text-slate-500">Relasi pelanggan ↔ ONT disimpan di aplikasi</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input className="input w-56 pl-9" placeholder="Cari nama/kode/area" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {can("customer.write") ? (
            <button className="btn-primary text-xs" onClick={openNew}><Plus size={14} /> Pelanggan</button>
          ) : null}
        </div>
      </div>

      {error ? <ErrorBox message={error} onRetry={load} /> : null}

      <Panel className="overflow-hidden">
        {!rows ? <Spinner /> : rows.length === 0 ? (
          <EmptyState
            title="Belum ada pelanggan"
            description="Tambahkan pelanggan lalu hubungkan ke ONT pada halaman detail perangkat."
            action={can("customer.write") ? <button className="btn-primary mt-2 text-xs" onClick={openNew}><Plus size={14} /> Tambah pelanggan</button> : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-white/5">
                <tr>
                  <th className="th">Kode</th><th className="th">Nama</th><th className="th">Area</th>
                  <th className="th">Kontak</th><th className="th text-right">ONT</th><th className="th"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-white/[0.02]">
                    <td className="td font-mono text-xs text-slate-400">{c.code}</td>
                    <td className="td">
                      <p className="text-sm text-slate-200">{c.name}</p>
                      {c.address ? <p className="text-[11px] text-slate-500">{c.address}</p> : null}
                    </td>
                    <td className="td text-xs">{c.area ?? "—"}</td>
                    <td className="td text-xs">{c.phone ?? "—"}</td>
                    <td className="td text-right">
                      {c.ont_count > 0 ? (
                        <Link to={`/onts?q=${encodeURIComponent(c.code)}`} className="text-brand-300 hover:underline">{c.ont_count}</Link>
                      ) : <span className="text-slate-600">0</span>}
                    </td>
                    <td className="td text-right">
                      {can("customer.write") ? (
                        <button className="rounded p-1 text-slate-500 hover:text-slate-200" aria-label="Edit" onClick={() => openEdit(c)}><Pencil size={14} /></button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? "Pelanggan baru" : "Edit pelanggan"}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(null)}>Batal</button>
            <button className="btn-primary" onClick={save} disabled={busy || !form.code.trim() || !form.name.trim()}>
              {busy ? "Menyimpan…" : "Simpan"}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kode pelanggan" value={form.code} onChange={(v) => setForm({ ...form, code: v })} placeholder="CUST-001" />
          <Field label="Nama" value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="Nama pelanggan" />
          <Field label="Area" value={form.area} onChange={(v) => setForm({ ...form, area: v })} placeholder="mis. RT 03 / Blok B" />
          <Field label="Kontak" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} placeholder="08xx" />
          <div className="sm:col-span-2"><Field label="Alamat" value={form.address} onChange={(v) => setForm({ ...form, address: v })} /></div>
          <div className="sm:col-span-2">
            <label className="label">Catatan</label>
            <textarea className="input min-h-[70px]" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
      </Modal>
    </div>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      <input className="input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
