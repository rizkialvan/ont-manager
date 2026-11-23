import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Router, LockKeyhole, Mail, Loader2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { ApiError } from "../lib/api";

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const loggedIn = await login(email.trim(), password);
      navigate(loggedIn.landingPath || "/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Tidak dapat terhubung ke server");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(60%_50%_at_50%_0%,rgba(46,207,161,0.09),transparent)] px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-7 flex flex-col items-center gap-3 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-500/15 text-brand-300">
            <Router size={24} />
          </span>
          <div>
            <h1 className="text-xl font-semibold text-white">ONT Manager</h1>
            <p className="mt-1 text-xs text-slate-500">Monitoring & remote management ONT pelanggan</p>
          </div>
        </div>

        <form onSubmit={submit} className="panel space-y-4 p-5">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <div className="relative">
              <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                id="email" type="email" required autoComplete="username" value={email}
                onChange={(e) => setEmail(e.target.value)} className="input pl-9" placeholder="nama@metronetwork.my.id"
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <div className="relative">
              <LockKeyhole size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                id="password" type="password" required autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} className="input pl-9" placeholder="••••••••"
              />
            </div>
          </div>

          {error ? (
            <p role="alert" className="rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn-primary w-full" disabled={busy}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : null}
            {busy ? "Memproses…" : "Masuk"}
          </button>
          <p className="text-center text-[11px] leading-relaxed text-slate-500">
            Akses terbatas untuk staf Metro Network. Semua aktivitas dicatat pada audit log.
          </p>
        </form>
      </div>
    </div>
  );
}
