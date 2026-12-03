import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, Copy, KeyRound, Link2, ShieldCheck, ShieldOff, Trash2, Unlink, UserPlus, Users as UsersIcon } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ssoErrorMessage, ssoUrls, type AuthUser } from "@/lib/api";
import { DashboardPage, DashboardScrollArea } from "@/components/DashboardPage";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";

type PasswordType = "temporary" | "permanent";
type CreateType = PasswordType | "invite";

function SegmentedChoice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { key: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="grid gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={value === option.key}
          onClick={() => onChange(option.key)}
          className={cn(
            "rounded-lg px-3 py-2 text-xs font-medium transition-colors duration-200",
            value === option.key
              ? "bg-primary/15 text-primary"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SecretValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable — value stays visible */
    }
  };

  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] py-1 pl-2.5 pr-1">
      <code className="break-all font-mono text-xs text-primary">{value}</code>
      <button
        type="button"
        onClick={copy}
        aria-label="Copy password"
        className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}

export function UsersPage() {
  const { status, user: me } = useAuth();
  const ssoReady = Boolean(status?.auth?.sso);
  const passwordLogin = status?.auth?.passwordLogin ?? true;
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [username, setUsername] = useState("");
  const [passwordType, setPasswordType] = useState<CreateType>(passwordLogin ? "temporary" : "invite");
  const [permanentPassword, setPermanentPassword] = useState("");
  const [createdInfo, setCreatedInfo] = useState<
    { username: string; password?: string; inviteUrl?: string } | null
  >(null);
  const [invites, setInvites] = useState<Record<number, string>>({});
  const [searchParams, setSearchParams] = useSearchParams();
  const [adminChange, setAdminChange] = useState<{ id: number; isAdmin: boolean } | null>(null);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirming, setConfirming] = useState(false);
  const ssoLabel = status?.auth?.sso?.label ?? null;
  const canConfirmWithSso = Boolean(ssoLabel && me?.ssoLinked);
  const canConfirmWithPassword = passwordLogin && me?.passwordMode !== "sso";
  const [revealed, setRevealed] = useState<Record<number, string>>({});
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetType, setResetType] = useState<PasswordType>("temporary");
  const [resetPassword, setResetPassword] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const load = () => api.listUsers().then((r) => setUsers(r.users)).catch(() => undefined);
  useEffect(() => {
    load();
    // Back from the SSO confirmation: apply the admin change that was confirmed.
    const grant = Number(searchParams.get("grant"));
    const ssoError = searchParams.get("sso_error");
    const makeAdmin = searchParams.get("admin") === "1";
    if (!grant && !ssoError) return;
    setSearchParams({}, { replace: true });
    if (ssoError) {
      setError(ssoErrorMessage(ssoError));
      return;
    }
    api
      .setUserAdmin(grant, makeAdmin)
      .then(() => load())
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to change admin rights"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async () => {
    setError("");
    setCreatedInfo(null);
    setCreating(true);
    try {
      const result = await api.createUser({
        username,
        passwordType,
        password: passwordType === "permanent" ? permanentPassword : undefined,
      });
      setCreatedInfo({ username: result.username, password: result.password, inviteUrl: result.inviteUrl });
      setUsername("");
      setPermanentPassword("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    } finally {
      setCreating(false);
    }
  };

  const reveal = async (id: number) => {
    setError("");
    try {
      const result = await api.revealUserPassword(id);
      setRevealed((prev) => ({ ...prev, [id]: result.password }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password not available");
      load();
    }
  };

  const reset = async () => {
    if (resetUserId === null) return;
    setError("");
    try {
      const result = await api.resetUserPassword(resetUserId, {
        passwordType: resetType,
        password: resetType === "permanent" ? resetPassword : undefined,
      });
      setRevealed((prev) => ({
        ...prev,
        ...(result.canRevealPassword ? { [resetUserId]: result.password } : {}),
      }));
      if (!result.canRevealPassword) {
        setRevealed((prev) => {
          const next = { ...prev };
          delete next[resetUserId];
          return next;
        });
      }
      setResetUserId(null);
      setResetPassword("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset password");
    }
  };

  const createInvite = async (id: number) => {
    setError("");
    try {
      const result = await api.ssoInvite(id);
      setInvites((prev) => ({ ...prev, [id]: result.url }));
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invite link");
    }
  };

  const unlinkSso = async (id: number) => {
    setError("");
    try {
      await api.ssoUnlinkUser(id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unlink");
    }
  };

  const confirmWithSso = () => {
    if (!adminChange) return;
    setConfirming(true);
    const returnTo = `/admin/users?grant=${adminChange.id}&admin=${adminChange.isAdmin ? 1 : 0}`;
    // Same window: the provider asks for the passkey, then sends you back here.
    window.location.assign(ssoUrls.admin(returnTo, "confirm"));
  };

  const confirmWithPassword = async () => {
    if (!adminChange) return;
    setError("");
    setConfirming(true);
    try {
      await api.setUserAdmin(adminChange.id, adminChange.isAdmin, confirmPassword);
      setAdminChange(null);
      setConfirmPassword("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change admin rights");
    } finally {
      setConfirming(false);
    }
  };

  const remove = async (id: number) => {
    setError("");
    try {
      await api.deleteUser(id);
      setConfirmDeleteId(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
    }
  };

  const minerUsers = [...users].sort((a, b) => Number(b.id === me?.id) - Number(a.id === me?.id));
  const resetTarget = users.find((u) => u.id === resetUserId);
  const adminTarget = users.find((u) => u.id === adminChange?.id);

  return (
    <DashboardPage className="gap-4">
      <div className="shrink-0 space-y-3.5">
        <PageHeader
          eyebrow="Admin"
          title="Users"
          description="Create and manage accounts and admin rights."
          actions={
            <Badge variant="neutral" size="md" className="tabular-nums">
              {minerUsers.length} account{minerUsers.length === 1 ? "" : "s"}
            </Badge>
          }
        />
        {error && (
          <Alert tone="danger" role="alert" className="py-3">
            {error}
          </Alert>
        )}
      </div>

      <DashboardScrollArea className="pb-2">
        <div className="grid gap-3.5 xl:grid-cols-[22rem_minmax(0,1fr)] xl:items-start">
          <div className="space-y-3.5">
            <Card>
              <CardHeader className="pb-4">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <UserPlus className="h-4 w-4 text-muted-foreground" />
                  Add user
                </CardTitle>
                <CardDescription className="text-xs">
                  {ssoReady
                    ? "Send an SSO invite link or give the user a password."
                    : "Use a temporary password or set a permanent one."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="new-username">Username</Label>
                  <Input
                    id="new-username"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <Label>Sign-in</Label>
                  <SegmentedChoice
                    value={passwordType}
                    onChange={setPasswordType}
                    options={[
                      ...(ssoReady ? [{ key: "invite" as const, label: "SSO invite" }] : []),
                      ...(passwordLogin
                        ? [
                            { key: "temporary" as const, label: "Temporary" },
                            { key: "permanent" as const, label: "Permanent" },
                          ]
                        : []),
                    ]}
                  />
                </div>

                {passwordType === "invite" ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    You get a link that is valid for 7 days. The user opens it, signs in with SSO and the
                    account is linked.
                  </p>
                ) : passwordType === "permanent" ? (
                  <div className="space-y-2">
                    <Label htmlFor="permanent-password">Password (min 8 characters)</Label>
                    <Input
                      id="permanent-password"
                      type="password"
                      autoComplete="new-password"
                      value={permanentPassword}
                      onChange={(e) => setPermanentPassword(e.target.value)}
                    />
                  </div>
                ) : (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    A temporary password is generated automatically. You can reveal it any time until
                    the user sets their own password.
                  </p>
                )}

                {createdInfo && (
                  <Alert tone="success" title={`Account created: ${createdInfo.username}`}>
                    {createdInfo.inviteUrl ? (
                      <span className="mt-1 flex flex-wrap items-center gap-2">
                        Invite link: <SecretValue value={createdInfo.inviteUrl} />
                      </span>
                    ) : (
                      createdInfo.password && (
                        <span className="mt-1 flex flex-wrap items-center gap-2">
                          Password: <SecretValue value={createdInfo.password} />
                        </span>
                      )
                    )}
                  </Alert>
                )}

                <Button onClick={create} loading={creating} className="w-full">
                  <UserPlus className="h-4 w-4" />
                  Create user
                </Button>
              </CardContent>
            </Card>

            {adminChange && adminTarget && (
              <Card className="border-primary/25">
                <CardHeader className="pb-4">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    {adminChange.isAdmin ? (
                      <ShieldCheck className="h-4 w-4 text-primary" />
                    ) : (
                      <ShieldOff className="h-4 w-4 text-primary" />
                    )}
                    {adminChange.isAdmin ? "Make admin" : "Remove admin"}
                    <span className="font-normal text-muted-foreground">· {adminTarget.username}</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {canConfirmWithSso && canConfirmWithPassword
                      ? "Confirm with your passkey or your password."
                      : canConfirmWithSso
                        ? "Confirm with your passkey."
                        : "Confirm with your password."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {canConfirmWithSso && (
                    <Button
                      className="w-full"
                      variant={canConfirmWithPassword ? "outline" : "default"}
                      loading={confirming && !confirmPassword}
                      onClick={confirmWithSso}
                    >
                      <KeyRound className="h-4 w-4" />
                      {ssoLabel}
                    </Button>
                  )}
                  {canConfirmWithPassword && (
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void confirmWithPassword();
                      }}
                    >
                      <div className="space-y-2">
                        <Label htmlFor="admin-confirm-password">Your password</Label>
                        <Input
                          id="admin-confirm-password"
                          type="password"
                          autoComplete="current-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                        />
                      </div>
                      <Button type="submit" className="w-full" loading={confirming && Boolean(confirmPassword)}>
                        Confirm
                      </Button>
                    </form>
                  )}
                  <Button variant="ghost" className="w-full" onClick={() => setAdminChange(null)}>
                    Cancel
                  </Button>
                </CardContent>
              </Card>
            )}

            {resetUserId !== null && (
              <Card className="border-primary/25">
                <CardHeader className="pb-4">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <KeyRound className="h-4 w-4 text-primary" />
                    Reset password
                    {resetTarget && (
                      <span className="font-normal text-muted-foreground">
                        · {resetTarget.username}
                      </span>
                    )}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Resets login credentials and sends the user back to setup.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <SegmentedChoice
                    value={resetType}
                    onChange={setResetType}
                    options={[
                      { key: "temporary", label: "New temporary" },
                      { key: "permanent", label: "New permanent" },
                    ]}
                  />

                  {resetType === "permanent" && (
                    <div className="space-y-2">
                      <Label htmlFor="reset-password">New password</Label>
                      <Input
                        id="reset-password"
                        type="password"
                        autoComplete="new-password"
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value)}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button onClick={reset} className="flex-1">
                      Confirm reset
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1"
                      onClick={() => setResetUserId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          <div className="space-y-2.5">
            {minerUsers.length === 0 && (
              <EmptyState
                icon={UsersIcon}
                title="No miner accounts yet"
                description="Create the first account on the left, the user links their own Twitch profile after signing in."
              />
            )}

            {minerUsers.map((u) => (
              <Card key={u.id} className="p-4">
                <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-sm font-semibold uppercase ring-1 ring-inset ring-primary/25">
                      {u.username.slice(0, 1)}
                    </span>
                    <div className="min-w-0 space-y-1.5">
                      <p className="truncate text-sm font-semibold tracking-tight">{u.username}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {u.id === me?.id && <Badge variant="primary">You</Badge>}
                        {u.role === "admin" ? (
                          <Badge variant="warning">Standalone admin</Badge>
                        ) : (
                          u.isAdmin && <Badge variant="primary">Admin</Badge>
                        )}
                        <Badge variant={u.setupComplete ? "success" : "warning"}>
                          {u.setupComplete ? "Setup complete" : `Setup step ${u.setupStep}`}
                        </Badge>
                        {u.mustChangePassword && <Badge variant="warning">Must change password</Badge>}
                        {u.passwordMode === "permanent" && !u.canRevealPassword && (
                          <Badge variant="neutral">Permanent password</Badge>
                        )}
                        {u.passwordMode === "user" && (
                          <Badge variant="neutral">Password set by user</Badge>
                        )}
                        {u.passwordMode === "sso" && <Badge variant="neutral">No password</Badge>}
                        {ssoReady &&
                          (u.ssoLinked ? (
                            <Badge variant="success" title={u.ssoEmail ?? undefined}>
                              SSO linked
                            </Badge>
                          ) : u.ssoInvitePending ? (
                            <Badge variant="warning">Invite sent</Badge>
                          ) : (
                            <Badge variant="warning">SSO not linked</Badge>
                          ))}
                      </div>
                      {u.ssoLinked && u.ssoEmail && (
                        <p className="truncate text-xs text-muted-foreground">{u.ssoEmail}</p>
                      )}
                      {invites[u.id] && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-muted-foreground">
                          Invite link: <SecretValue value={invites[u.id]} />
                        </div>
                      )}
                      {revealed[u.id] && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-muted-foreground">
                          Password: <SecretValue value={revealed[u.id]} />
                        </div>
                      )}
                    </div>
                  </div>

                  {u.id !== me?.id && (
                    <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
                      {u.role === "user" && (
                        <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setAdminChange({ id: u.id, isAdmin: !u.isAdmin });
                          setConfirmPassword("");
                          setResetUserId(null);
                        }}
                      >
                          {u.isAdmin ? <ShieldOff className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                          {u.isAdmin ? "Remove admin" : "Make admin"}
                        </Button>
                      )}
                      {ssoReady && !u.ssoLinked && (
                        <Button variant="outline" size="sm" onClick={() => createInvite(u.id)}>
                          <Link2 className="h-3.5 w-3.5" />
                          {u.ssoInvitePending ? "New invite link" : "Invite link"}
                        </Button>
                      )}
                      {u.ssoLinked && (
                        <Button variant="outline" size="sm" onClick={() => unlinkSso(u.id)}>
                          <Unlink className="h-3.5 w-3.5" />
                          Unlink SSO
                        </Button>
                      )}
                      {u.canRevealPassword && (
                        <Button variant="outline" size="sm" onClick={() => reveal(u.id)}>
                          Show password
                        </Button>
                      )}
                      {passwordLogin && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setResetUserId(u.id);
                            setConfirmDeleteId(null);
                          }}
                        >
                          {u.passwordMode === "sso" ? "Set password" : "Reset password"}
                        </Button>
                      )}
                      {confirmDeleteId === u.id ? (
                        <div className="flex gap-2">
                          <Button variant="destructive" size="sm" onClick={() => remove(u.id)}>
                            Confirm delete
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteId(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmDeleteId(u.id)}
                          aria-label={`Delete ${u.username}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </div>
      </DashboardScrollArea>
    </DashboardPage>
  );
}
