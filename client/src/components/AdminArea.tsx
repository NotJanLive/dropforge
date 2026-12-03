import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { KeyRound, Lock, ShieldCheck } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DashboardPage } from "@/components/DashboardPage";
import { api, ssoErrorMessage, ssoUrls } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

const adminTabs = [
  { to: "/admin", label: "Miners" },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/settings", label: "Settings" },
];

function AdminUnlock() {
  const { user, status, refresh } = useAuth();
  const { pathname } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [password, setPassword] = useState("");
  const [error, setError] = useState(() => ssoErrorMessage(searchParams.get("sso_error")));
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);

  const ssoLabel = status?.auth?.sso?.label ?? null;
  const canUseSso = Boolean(ssoLabel && user?.ssoLinked);
  const canUsePassword = (status?.auth?.passwordLogin ?? true) && user?.passwordMode !== "sso";

  useEffect(() => {
    if (searchParams.get("sso_error")) setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unlockWithSso = () => {
    setRedirecting(true);
    // Same window: the provider sends you back here after the sign-in.
    window.location.assign(ssoUrls.admin(pathname));
  };

  const unlockWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.adminUnlock(password);
      setPassword("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <DashboardPage className="items-center pt-6 sm:pt-12">
      <Card className="w-full max-w-sm shadow-lift">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Admin
          </CardTitle>
          <CardDescription>Sign in again to open the admin menu.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {canUseSso && (
            <Button
              type="button"
              className="w-full"
              size="lg"
              variant={canUsePassword ? "outline" : "default"}
              loading={redirecting}
              onClick={unlockWithSso}
            >
              {!redirecting && <KeyRound className="h-4 w-4" />}
              {ssoLabel}
            </Button>
          )}

          {canUseSso && canUsePassword && (
            <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-muted-foreground/60">
              <span className="h-px flex-1 bg-white/[0.07]" />
              or
              <span className="h-px flex-1 bg-white/[0.07]" />
            </div>
          )}

          {canUsePassword && (
            <form onSubmit={unlockWithPassword} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="admin-password">Password</Label>
                <Input
                  id="admin-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" loading={loading}>
                Unlock
              </Button>
            </form>
          )}

          {!canUseSso && !canUsePassword && (
            <Alert tone="warning" className="py-3">
              Link your account with single sign-on in your settings first.
            </Alert>
          )}

          {error && (
            <Alert tone="danger" role="alert" className="py-3">
              {error}
            </Alert>
          )}
        </CardContent>
      </Card>
    </DashboardPage>
  );
}

function AdminNav() {
  const { pathname } = useLocation();
  const { refresh } = useAuth();

  const lock = async () => {
    await api.adminLock().catch(() => undefined);
    await refresh();
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
      <div className="flex gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1">
        {adminTabs.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            aria-current={pathname === tab.to ? "page" : undefined}
            className={cn(
              "rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors duration-200",
              pathname === tab.to ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {tab.label}
          </Link>
        ))}
      </div>
      <Button variant="ghost" size="sm" onClick={lock}>
        <Lock className="h-3.5 w-3.5" />
        Lock
      </Button>
    </div>
  );
}

/** Admin pages: only for admins, and only after a fresh sign-in. */
export function AdminArea({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user?.isAdmin) return <Navigate to="/dashboard" replace />;
  if (!user.adminUnlocked) return <AdminUnlock />;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <AdminNav />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
