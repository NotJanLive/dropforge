import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { DashboardLayout } from "@/components/DashboardLayout";
import { FullPageLoader } from "@/components/FullPageLoader";
import { LoginPage } from "@/pages/LoginPage";
import { AdminSetupPage } from "@/pages/AdminSetupPage";
import { UserSetupPage } from "@/pages/UserSetupPage";
import { OverviewPage } from "@/pages/dashboard/OverviewPage";
import { CampaignsPage } from "@/pages/dashboard/CampaignsPage";
import { ChannelsPage } from "@/pages/dashboard/ChannelsPage";
import { SettingsPage } from "@/pages/dashboard/SettingsPage";
import { TwitchLinkPage } from "@/pages/dashboard/TwitchLinkPage";
import { InventoryPage } from "@/pages/dashboard/InventoryPage";
import { UsersPage } from "@/pages/dashboard/UsersPage";
import { RewardsPage } from "@/pages/dashboard/RewardsPage";
import { AdminArea } from "@/components/AdminArea";
import { AdminMinersPage } from "@/pages/admin/AdminMinersPage";
import { AdminSettingsPage } from "@/pages/admin/AdminSettingsPage";

function CampaignsRedirect() {
  return <CampaignsPage />;
}

function ChannelsRedirect() {
  const { user } = useAuth();
  if (user?.role === "user") return <Navigate to="/dashboard" replace />;
  return <ChannelsPage />;
}

function RewardsRoute() {
  const { user } = useAuth();
  if (user?.role !== "user") return <Navigate to="/dashboard" replace />;
  return <RewardsPage />;
}

function ProtectedDashboard({ children }: { children: React.ReactNode }) {
  const { loading, status, user } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageLoader label="Loading dashboard" />;
  if (!status?.initialized) return <Navigate to="/setup/admin" replace />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  if (user.role === "admin" && !user.setupComplete) return <Navigate to="/setup/admin" replace />;
  if (user.role === "user" && (user.mustChangePassword || !user.setupComplete)) {
    return <Navigate to="/setup/user" replace />;
  }
  return <DashboardLayout>{children}</DashboardLayout>;
}

export default function App() {
  const { loading, status, user } = useAuth();

  if (loading) {
    return <FullPageLoader />;
  }

  return (
    <Routes>
      <Route
        path="/"
        element={
          !status?.initialized ? (
            <Navigate to="/setup/admin" replace />
          ) : user ? (
            <Navigate to="/dashboard" replace />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
      <Route
        path="/login"
        element={
          !status?.initialized ? (
            <Navigate to="/setup/admin" replace />
          ) : user ? (
            <Navigate to="/dashboard" replace />
          ) : (
            <LoginPage />
          )
        }
      />
      <Route
        path="/setup/admin"
        element={
          !status?.initialized || (user?.role === "admin" && !user.setupComplete) ? (
            <AdminSetupPage />
          ) : user ? (
            <Navigate to="/dashboard" replace />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
      <Route
        path="/setup/user"
        element={
          !user ? (
            <Navigate to="/login" replace />
          ) : user.setupComplete ? (
            <Navigate to="/dashboard" replace />
          ) : (
            <UserSetupPage />
          )
        }
      />
      <Route
        path="/dashboard"
        element={
          <ProtectedDashboard>
            <OverviewPage />
          </ProtectedDashboard>
        }
      />
      <Route
        path="/dashboard/campaigns"
        element={
          <ProtectedDashboard>
            <CampaignsRedirect />
          </ProtectedDashboard>
        }
      />
      <Route
        path="/dashboard/channels"
        element={
          <ProtectedDashboard>
            <ChannelsRedirect />
          </ProtectedDashboard>
        }
      />
      <Route
        path="/dashboard/twitch-link"
        element={
          <ProtectedDashboard>
            <TwitchLinkPage />
          </ProtectedDashboard>
        }
      />
      <Route
        path="/dashboard/settings"
        element={
          <ProtectedDashboard>
            <SettingsPage />
          </ProtectedDashboard>
        }
      />
      <Route
        path="/dashboard/inventory"
        element={
          <ProtectedDashboard>
            <InventoryPage />
          </ProtectedDashboard>
        }
      />
      <Route
        path="/dashboard/rewards"
        element={
          <ProtectedDashboard>
            <RewardsRoute />
          </ProtectedDashboard>
        }
      />
      <Route path="/dashboard/users" element={<Navigate to="/admin/users" replace />} />
      <Route
        path="/admin"
        element={
          <ProtectedDashboard>
            <AdminArea>
              <AdminMinersPage />
            </AdminArea>
          </ProtectedDashboard>
        }
      />
      <Route
        path="/admin/users"
        element={
          <ProtectedDashboard>
            <AdminArea>
              <UsersPage />
            </AdminArea>
          </ProtectedDashboard>
        }
      />
      <Route
        path="/admin/settings"
        element={
          <ProtectedDashboard>
            <AdminArea>
              <AdminSettingsPage />
            </AdminArea>
          </ProtectedDashboard>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
