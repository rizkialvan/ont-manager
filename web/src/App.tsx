import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { Spinner } from "./components/ui";
import LoginPage from "./pages/Login";
import DashboardPage from "./pages/Dashboard";
import InventoryPage from "./pages/Inventory";
import OntDetailPage from "./pages/OntDetail";
import CustomersPage from "./pages/Customers";
import TasksPage from "./pages/Tasks";
import AuditPage from "./pages/Audit";
import SettingsPage from "./pages/Settings";
import MikrotikIntegrationPage from "./pages/MikrotikIntegration";

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="flex h-full items-center justify-center"><Spinner label="Memeriksa sesi…" /></div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  const { user } = useAuth();
  const home = user?.ontScope === "assigned" ? (user.landingPath || "/onts") : "/";
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to={home} replace /> : <LoginPage />} />
      <Route path="/" element={<Protected>{user?.ontScope === "assigned" ? <Navigate to={home} replace /> : <DashboardPage />}</Protected>} />
      <Route path="/onts" element={<Protected><InventoryPage /></Protected>} />
      <Route path="/onts/:id" element={<Protected><OntDetailPage /></Protected>} />
      <Route path="/customers" element={<Protected><ScopedBlocked><CustomersPage /></ScopedBlocked></Protected>} />
      <Route path="/tasks" element={<Protected><TasksPage /></Protected>} />
      <Route path="/audit" element={<Protected><ScopedBlocked><AuditPage /></ScopedBlocked></Protected>} />
      <Route path="/settings" element={<Protected><ScopedBlocked><SettingsPage /></ScopedBlocked></Protected>} />
      <Route path="/integrations/mikrotik" element={<Protected><ScopedBlocked><MikrotikIntegrationPage /></ScopedBlocked></Protected>} />
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  );
}

/** Network-wide pages are off-limits for per-ONT accounts; send them back to their ONT. */
function ScopedBlocked({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.ontScope === "assigned") return <Navigate to={user.landingPath || "/onts"} replace />;
  return <>{children}</>;
}
