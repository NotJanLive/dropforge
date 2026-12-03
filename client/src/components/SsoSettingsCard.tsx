import { useEffect, useState } from "react";
import { Check, Copy, ShieldCheck } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, type SsoSettings } from "@/lib/api";
import { cn } from "@/lib/utils";

function ToggleRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-3",
        disabled && "cursor-not-allowed opacity-60"
      )}
    >
      <span className="min-w-0 space-y-0.5">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{hint}</span>
      </span>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="h-6 w-10 rounded-full bg-white/[0.1] transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary/50" />
        <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable, value stays visible */
    }
  };
  return (
    <div className="flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] py-1.5 pl-3 pr-1.5">
      <code className="min-w-0 flex-1 break-all font-mono text-xs text-primary">{value}</code>
      <button
        type="button"
        onClick={copy}
        aria-label="Copy"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

export function SsoSettingsCard({ onSaved }: { onSaved?: () => void | Promise<void> }) {
  const [settings, setSettings] = useState<SsoSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [issuer, setIssuer] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [buttonLabel, setButtonLabel] = useState("");
  const [publicUrl, setPublicUrl] = useState("");
  const [autoCreate, setAutoCreate] = useState(false);
  const [passwordLogin, setPasswordLogin] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const apply = (s: SsoSettings) => {
    setSettings(s);
    setEnabled(s.enabled);
    setIssuer(s.issuer);
    setClientId(s.clientId);
    setButtonLabel(s.buttonLabel);
    setPublicUrl(s.publicUrl || window.location.origin);
    setAutoCreate(s.autoCreate);
    setPasswordLogin(s.passwordLogin);
    setClientSecret("");
  };

  useEffect(() => {
    api.ssoSettings().then(apply).catch(() => undefined);
  }, []);

  const save = async () => {
    setError("");
    setMessage("");
    setSaving(true);
    try {
      const result = await api.updateSsoSettings({
        enabled,
        issuer,
        clientId,
        buttonLabel,
        publicUrl,
        autoCreate,
        passwordLogin,
        ...(clientSecret ? { clientSecret } : {}),
      });
      apply({ ...settings, ...result.settings });
      setMessage("Single sign-on settings saved");
      await onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const callback = `${(publicUrl || window.location.origin).replace(/\/+$/, "")}/api/auth/oidc/callback`;

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            Single sign-on
          </CardTitle>
          <div className="flex flex-wrap gap-1.5">
            {settings && typeof settings.linkedUsers === "number" && (
              <Badge variant="neutral" className="tabular-nums">
                {settings.linkedUsers}/{settings.totalUsers} linked
              </Badge>
            )}
            <Badge variant={settings?.ready ? "success" : "neutral"}>{settings?.ready ? "On" : "Off"}</Badge>
          </div>
        </div>
        <CardDescription className="text-xs">
          OpenID Connect login, for example with Pocket ID. Users link their account once, then sign in
          with it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="sso-issuer">Issuer URL</Label>
            <Input
              id="sso-issuer"
              placeholder="https://id.example.com"
              autoCapitalize="none"
              spellCheck={false}
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sso-client-id">Client ID</Label>
            <Input
              id="sso-client-id"
              autoCapitalize="none"
              spellCheck={false}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sso-client-secret">Client secret</Label>
            <Input
              id="sso-client-secret"
              type="password"
              autoComplete="off"
              placeholder={settings?.hasClientSecret ? "Saved. Leave empty to keep it" : ""}
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sso-label">Button text</Label>
            <Input
              id="sso-label"
              placeholder="Sign in with Pocket ID"
              value={buttonLabel}
              onChange={(e) => setButtonLabel(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sso-public-url">Public URL</Label>
            <Input
              id="sso-public-url"
              placeholder="https://drops.example.com"
              autoCapitalize="none"
              spellCheck={false}
              value={publicUrl}
              onChange={(e) => setPublicUrl(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label>Callback URL for the provider</Label>
          <CopyField value={callback} />
        </div>

        <div className="space-y-2">
          <ToggleRow
            id="sso-enabled"
            label="SSO login"
            hint="Show the sign-in button on the login page."
            checked={enabled}
            onChange={(value) => {
              setEnabled(value);
              if (!value) setPasswordLogin(true);
            }}
          />
          <ToggleRow
            id="sso-auto-create"
            label="Create accounts on first login"
            hint="Anyone your provider lets through gets a new miner account. Off: only linked or invited users get in."
            checked={autoCreate}
            disabled={!enabled}
            onChange={setAutoCreate}
          />
          <ToggleRow
            id="sso-password-login"
            label="Password login"
            hint="Off: the login page only shows the SSO button. Link your own account first."
            checked={passwordLogin}
            disabled={!enabled}
            onChange={setPasswordLogin}
          />
        </div>

        {settings?.passwordLoginForced && (
          <Alert tone="warning" className="py-3">
            FORCE_PASSWORD_LOGIN is set on the server, so password login stays on.
          </Alert>
        )}
        {error && (
          <Alert tone="danger" role="alert" className="py-3">
            {error}
          </Alert>
        )}
        {message && (
          <Alert tone="success" className="py-3">
            {message}
          </Alert>
        )}

        <Button onClick={save} loading={saving} className="max-sm:w-full">
          Save single sign-on
        </Button>
      </CardContent>
    </Card>
  );
}
