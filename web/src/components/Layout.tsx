import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  LayoutDashboard, Router, Users, ListChecks, ScrollText, Settings, LogOut, Menu, X, ShieldCheck, KeyRound, Network,
} from "lucide-react";
import { useAuth, type Permission } from "../lib/auth";
import { api } from "../lib/api";
import { useToast } from "./Toast";
import { Modal } from "./ui";

const NAV: Array<{ to: string; label: string; icon: typeof Router; permission: Permission; end?: boolean }> = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, permission: "ont.read", end: true },
  { to: "/onts", label: "Inventaris ONT", icon: Router, permission: "ont.read" },
  { to: "/customers", label: "Pelanggan", icon: Users, permission: "customer.read" },
  { to: "/tasks", label: "Task Operasi", icon: ListChecks, permission: "task.read" },
  { to: "/audit", label: "Audit Log", icon: ScrollText, permission: "audit.read" },
  { to: "/settings", label: "Pengaturan", icon: Settings, permission: "settings.read" },
  { to: "/integrations/mikrotik", label: "Integrasi MikroTik", icon: Network, permission: "settings.read" },
];

/** Akun dengan akses ONT terbatas hanya melihat ONT-nya sendiri dan riwayat task-nya. */
const SCOPED_NAV = ["/onts", "/tasks"];

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout, can } = useAuth();
  const scoped = user?.ontScope === "assigned";
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);

  const items = NAV.filter((n) => can(n.permission) && (!scoped || SCOPED_NAV.includes(n.to)));

  // First login with a temporary password: open the change-password dialog right away.
  useEffect(() => {
    if (user?.mustChangePassword) setPwOpen(true);
  }, [user?.mustChangePassword]);

  const onLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="flex min-h-full">
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-64 shrink-0 border-r border-white/5 bg-ink-900/95 backdrop-blur transition-transform lg:static lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/5 px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500/15 text-brand-300">
              <Router size={18} />
            </span>
            <div className="leading-tight">
              <p className="text-sm font-semibold text-white">ONT Manager</p>
              <p className="text-[11px] text-slate-500">Metro Network</p>
            </div>
          </div>
          <button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Tutup menu">
            <X size={18} />
          </button>
        </div>

        <nav className="flex flex-col gap-0.5 p-3">
          {items.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                  isActive ? "bg-brand-500/12 text-brand-200" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200"
                }`
              }
            >
              <Icon size={16} />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="absolute inset-x-0 bottom-0 border-t border-white/5 p-3">
          <div className="mb-2 flex items-center gap-2 px-1">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/5 text-xs font-semibold uppercase text-slate-300">
              {user?.name?.slice(0, 2) ?? "?"}
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-xs font-medium text-slate-200">{user?.name}</p>
              <p className="flex items-center gap-1 truncate text-[11px] text-slate-500">
                <ShieldCheck size={11} /> {user?.role}
              </p>
            </div>
          </div>
          <div className="flex gap-1">
            <button className="btn-ghost flex-1 px-2 py-1.5 text-xs" onClick={() => setPwOpen(true)}>
              <KeyRound size={13} /> Password
            </button>
            <button className="btn-ghost flex-1 px-2 py-1.5 text-xs" onClick={onLogout}>
              <LogOut size={13} /> Keluar
            </button>
          </div>
        </div>
      </aside>

      {open ? <div className="fixed inset-0 z-20 bg-black/50 lg:hidden" onClick={() => setOpen(false)} /> : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-16 items-center gap-3 border-b border-white/5 bg-ink-950/80 px-4 backdrop-blur lg:px-6">
          <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Buka menu">
            <Menu size={20} />
          </button>
          <div className="min-w-0 flex-1" />
          {user?.mustChangePassword ? (
            <button className="chip bg-amber-500/12 text-amber-300" onClick={() => setPwOpen(true)}>
              Ganti password awal
            </button>
          ) : null}
          <span className="hidden border-l border-white/10 pl-3 text-xs text-slate-400 sm:block">{user?.email}</span>
        </header>
        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>

      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}

function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (next !== confirm) {
      toast.push("error", "Konfirmasi password tidak sama");
      return;
    }
    setBusy(true);
    try {
      await api.post("/api/auth/password", { currentPassword: current, newPassword: next });
      toast.push("success", "Password diperbarui. Sesi lain telah dikeluarkan.");
      setCurrent(""); setNext(""); setConfirm("");
      onClose();
    } catch (err) {
      toast.push("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ganti password"
      description="Password bebas — tanpa panjang minimum atau kriteria karakter."
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>Batal</button>
          <button className="btn-primary" onClick={submit} disabled={busy || !current || !next}>
            {busy ? "Menyimpan…" : "Simpan"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor="cur-pw">Password saat ini</label>
          <input id="cur-pw" type="password" className="input" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </div>
        <div>
          <label className="label" htmlFor="new-pw">Password baru</label>
          <input id="new-pw" type="password" className="input" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </div>
        <div>
          <label className="label" htmlFor="conf-pw">Ulangi password baru</label>
          <input id="conf-pw" type="password" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </div>
      </div>
    </Modal>
  );
}
