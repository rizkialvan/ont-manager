import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";

export interface User {
  id: string;
  email: string;
  name: string;
  role: "admin" | "technician" | "operator" | "viewer";
  mustChangePassword: boolean;
  /** 'all' = seluruh ONT; 'assigned' = hanya ontIds (akun operator per-ONT). */
  ontScope: "all" | "assigned";
  ontIds: string[];
  /** Halaman awal setelah login — akun scoped langsung ke ONT-nya. */
  landingPath: string;
}

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: Permission) => boolean;
}

export type Permission =
  | "ont.read" | "wifi.read" | "wifi.write" | "reboot" | "task.read"
  | "customer.read" | "customer.write" | "audit.read" | "settings.read"
  | "settings.write" | "users.manage" | "traffic.read";

const ROLE_PERMISSIONS: Record<string, Permission[]> = {
  admin: ["ont.read", "wifi.read", "wifi.write", "reboot", "task.read", "customer.read", "customer.write", "audit.read", "settings.read", "settings.write", "users.manage", "traffic.read"],
  technician: ["ont.read", "wifi.read", "wifi.write", "reboot", "task.read", "customer.read", "customer.write", "traffic.read", "settings.read"],
  viewer: ["ont.read", "wifi.read", "traffic.read", "task.read", "customer.read"],
  operator: ["ont.read", "wifi.read", "wifi.write", "reboot", "task.read", "traffic.read"],
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api.get<{ user: User }>("/api/auth/me");
      setUser(data.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setUser(null);
      else setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api.post<{ user: User }>("/api/auth/login", { email, password });
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post("/api/auth/logout");
    } finally {
      setUser(null);
    }
  }, []);

  const can = useCallback(
    (permission: Permission) => (user ? (ROLE_PERMISSIONS[user.role] ?? []).includes(permission) : false),
    [user],
  );

  const value = useMemo(
    () => ({ user, loading, login, logout, refresh, can }),
    [user, loading, login, logout, refresh, can],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth harus dipakai di dalam AuthProvider");
  return ctx;
}
