import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, KeyRound, PartyPopper, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { StepWizard } from "@/components/StepWizard";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { api, ssoUrls } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

type Stage = "methods" | "provider" | "account";

function MethodChoice({
  icon: Icon,
  title,
  description,
  selected,
  onToggle,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={onToggle}
      className={cn(
        "flex w-full items-start gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors duration-200",
        selected
          ? "border-primary/40 bg-primary/[0.08]"
          : "border-white/[0.07] bg-white/[0.02] hover:border-white/[0.14]"
      )}
    >
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", selected ? "text-primary" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{description}</span>
      </span>
      <span
        className={cn(
          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
          selected ? "border-primary bg-primary text-primary-foreground" : "border-white/[0.15]"
        )}
      >
        {selected && <Check className="h-3.5 w-3.5" />}
      </span>
    </button>
  );
}

/** Old installs: a standalone admin account that never finished setup. */
function LegacyAdminFinish() {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const finish = async () => {
    setLoading(true);
    try {
      await api.finishAdminSetup();
      await refresh();
      navigate("/admin");
    } finally {
      setLoading(false);
    }
  };
  return (
    <StepWizard step={1} totalSteps={2} title="You're all set" description="Your admin account is ready.">
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl border border-success/25 bg-success/[0.07] px-4 py-3.5">
          <PartyPopper className="h-5 w-5 shrink-0 text-success" />
          <p className="text-sm leading-relaxed text-muted-foreground">
            Manage users and settings in the <span className="font-medium text-foreground">Admin</span> menu.
          </p>
        </div>
        <Button className="w-full" size="lg" loading={loading} onClick={finish}>
          Open admin menu
          {!loading && <ArrowRight className="h-4 w-4" />}
        </Button>
      </div>
    </StepWizard>
  );
}

export function AdminSetupPage() {
  const { status, user, refresh } = useAuth();
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>("methods");
  const [usePassword, setUsePassword] = useState(true);
  const [useSso, setUseSso] = useState(false);
  const [issuer, setIssuer] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [buttonLabel, setButtonLabel] = useState("Sign in with Pocket ID");
  const [publicUrl, setPublicUrl] = useState(() => window.location.origin);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [priorityMode, setPriorityMode] = useState("PRIORITY_ONLY");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (status?.initialized && user?.role === "admin" && !user.setupComplete) {
    return <LegacyAdminFinish />;
  }

  const stages: Stage[] = useSso ? ["methods", "provider", "account"] : ["methods", "account"];
  const stepIndex = stages.indexOf(stage);
  const back = () => {
    setError("");
    setStage(stages[Math.max(0, stepIndex - 1)]);
  };
  const callbackUrl = `${publicUrl.replace(/\/+$/, "")}/api/auth/oidc/callback`;

  const next = () => {
    setError("");
    if (stage === "methods") {
      if (!usePassword && !useSso) {
        setError("Choose at least one sign-in method.");
        return;
      }
      setStage(useSso ? "provider" : "account");
      return;
    }
    if (stage === "provider") {
      if (!issuer.trim() || !clientId.trim() || !publicUrl.trim()) {
        setError("Issuer URL, client ID and public URL are required.");
        return;
      }
      setStage("account");
    }
  };

  const submit = async () => {
    setError("");
    setLoading(true);
    try {
      const result = await api.setupAdmin({
        username,
        password: usePassword ? password : undefined,
        priorityMode,
        sso: useSso ? { issuer, clientId, clientSecret, buttonLabel, publicUrl } : null,
      });
      await refresh();
      if (result.linkSso) {
        // Same window: link the provider account, then continue with the setup.
        window.location.assign(ssoUrls.link("/setup/user"));
        return;
      }
      navigate("/setup/user");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
      setLoading(false);
    }
  };

  const errorAlert = error && (
    <Alert tone="danger" role="alert" className="py-3">
      {error}
    </Alert>
  );

  if (stage === "methods") {
    return (
      <StepWizard
        step={stepIndex}
        totalSteps={stages.length}
        title="Welcome to Dropforge"
        description="Choose how people sign in. You can change this later in the admin menu."
      >
        <div className="space-y-3">
          <MethodChoice
            icon={KeyRound}
            title="Password"
            description="Username and password stored in Dropforge."
            selected={usePassword}
            onToggle={() => setUsePassword((v) => !v)}
          />
          <MethodChoice
            icon={ShieldCheck}
            title="OpenID Connect"
            description="Sign in through a provider such as Pocket ID, Authentik or Keycloak. Passkeys work through the provider."
            selected={useSso}
            onToggle={() => setUseSso((v) => !v)}
          />
          {errorAlert}
          <Button className="w-full" size="lg" onClick={next}>
            Continue
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </StepWizard>
    );
  }

  if (stage === "provider") {
    return (
      <StepWizard
        step={stepIndex}
        totalSteps={stages.length}
        title="OpenID Connect"
        description="Create a client at your provider with the callback URL below, then enter its details."
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Callback URL</Label>
            <code className="block break-all rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 font-mono text-xs text-primary">
              {callbackUrl}
            </code>
          </div>
          <div className="space-y-2">
            <Label htmlFor="setup-issuer">Issuer URL</Label>
            <Input
              id="setup-issuer"
              placeholder="https://id.example.com"
              autoCapitalize="none"
              spellCheck={false}
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="setup-client-id">Client ID</Label>
            <Input
              id="setup-client-id"
              autoCapitalize="none"
              spellCheck={false}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="setup-client-secret">Client secret</Label>
            <Input
              id="setup-client-secret"
              type="password"
              autoComplete="off"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="setup-label">Button text</Label>
            <Input id="setup-label" value={buttonLabel} onChange={(e) => setButtonLabel(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="setup-public-url">Public URL</Label>
            <Input
              id="setup-public-url"
              autoCapitalize="none"
              spellCheck={false}
              value={publicUrl}
              onChange={(e) => setPublicUrl(e.target.value)}
            />
          </div>
          {errorAlert}
          <div className="flex gap-2">
            <Button variant="outline" size="lg" onClick={back}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <Button className="flex-1" size="lg" onClick={next}>
              Continue
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </StepWizard>
    );
  }

  return (
    <StepWizard
      step={stepIndex}
      totalSteps={stages.length}
      title="Your account"
      description="This account mines drops and has admin rights for this instance."
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="username">Username</Label>
          <Input
            id="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>
        {usePassword && (
          <div className="space-y-2">
            <Label htmlFor="password">Password (min 8 characters)</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="mode">Default priority mode</Label>
          <Select id="mode" value={priorityMode} onChange={(e) => setPriorityMode(e.target.value)}>
            <option value="PRIORITY_ONLY">Priority list only</option>
            <option value="ENDING_SOONEST">Ending soonest</option>
            <option value="LOW_AVBL_FIRST">Low availability first</option>
          </Select>
        </div>
        {useSso && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Next you sign in with your provider once to link this account.
          </p>
        )}
        {errorAlert}
        <div className="flex gap-2">
          <Button variant="outline" size="lg" onClick={back} disabled={loading}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <Button className="flex-1" size="lg" loading={loading} onClick={submit}>
            Create account
            {!loading && <ArrowRight className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </StepWizard>
  );
}
