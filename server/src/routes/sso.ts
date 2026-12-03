import { Router, type Request, type Response } from "express";
import { createHash, randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { db, persistDb, runRaw, updateSiteConfig } from "../db/index.js";
import { users, type SiteConfig, type User } from "../db/schema.js";
import { getSessionUser, requireAdmin, requireAuth, unlockAdmin } from "../auth/middleware.js";
import {
  callbackUrl,
  clearDiscoveryCache,
  discover,
  finishFlow,
  forcePasswordLogin,
  getSsoConfig,
  passwordLoginAllowed,
  safeReturnTo,
  ssoReady,
  startFlow,
  type OidcFlowMode,
  type OidcIdentity,
} from "../auth/oidc.js";
import { encrypt } from "../utils/crypto.js";
import { hasAdminRights, normalizeUser, normalizeUsername } from "../utils/user.js";
import { minerManager } from "../miner/manager.js";

const router = Router();

const INVITE_DAYS = 7;
const FLOW_MAX_AGE_MS = 15 * 60 * 1000;
/** Stored for SSO-only accounts. Never matches a bcrypt comparison. */
export const NO_PASSWORD_HASH = "!sso";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function findUserBySubject(subject: string): User | undefined {
  const user = db.select().from(users).where(eq(users.oidcSubject, subject)).get();
  return user ? normalizeUser(user) : undefined;
}

function findUserById(id: number): User | undefined {
  const user = db.select().from(users).where(eq(users.id, id)).get();
  return user ? normalizeUser(user) : undefined;
}

function findUserByInvite(token: string): User | undefined {
  if (!token || token.length > 200) return undefined;
  const hash = hashToken(token);
  const user = db.select().from(users).where(eq(users.inviteTokenHash, hash)).get();
  if (!user) return undefined;
  if (!user.inviteExpiresAt || new Date(user.inviteExpiresAt).getTime() < Date.now()) return undefined;
  return normalizeUser(user);
}

function uniqueUsername(identity: OidcIdentity): string {
  const base =
    normalizeUsername(identity.username ?? identity.email?.split("@")[0] ?? identity.name ?? "") || "user";
  const taken = new Set(db.select().from(users).all().map((u) => u.username.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i += 1) {
    const candidate = `${base}${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Link an SSO identity to a user. Clears any temporary password state. */
function linkIdentity(userId: number, identity: OidcIdentity) {
  runRaw(
    `UPDATE users SET oidc_subject = ?, oidc_email = ?, oidc_linked_at = ?, invite_token_hash = NULL,
       invite_expires_at = NULL, must_change_password = 0, pending_password_enc = NULL WHERE id = ?`,
    [identity.subject, identity.email, new Date().toISOString(), userId]
  );
}

function redirectWithError(res: Response, path: string, code: string) {
  const target = new URL(path, "http://local");
  target.searchParams.set("sso_error", code);
  res.redirect(303, `${target.pathname}${target.search}`);
}

async function beginFlow(
  req: Request,
  res: Response,
  mode: OidcFlowMode,
  options: {
    returnTo: string;
    userId?: number;
    inviteToken?: string;
    purpose?: "unlock" | "confirm";
    errorPath: string;
  }
) {
  const config = getSsoConfig();
  if (!ssoReady(config)) {
    redirectWithError(res, options.errorPath, "disabled");
    return;
  }
  try {
    const { url, flow } = await startFlow(config, { mode, ...options });
    req.session.oidcFlow = flow;
    req.session.save(() => res.redirect(303, url));
  } catch (err) {
    console.error("SSO start failed:", err instanceof Error ? err.message : err);
    redirectWithError(res, options.errorPath, "unavailable");
  }
}

/** Start a login. Full-page redirect, never a popup. */
router.get("/oidc/start", (req, res) => {
  void beginFlow(req, res, "login", {
    returnTo: safeReturnTo(req.query.returnTo),
    errorPath: "/login",
  });
});

/** Link Pocket ID (or another provider) to the account that is signed in now. */
router.get("/oidc/link", (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    redirectWithError(res, "/login", "session");
    return;
  }
  const returnTo = req.query.returnTo ? safeReturnTo(req.query.returnTo) : "/dashboard/settings";
  void beginFlow(req, res, "link", {
    returnTo,
    userId: user.id,
    errorPath: returnTo,
  });
});

/** Open the admin menu: the provider has to ask for the sign-in again. */
router.get("/oidc/admin", (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    redirectWithError(res, "/login", "session");
    return;
  }
  if (!hasAdminRights(user) || !user.oidcSubject) {
    redirectWithError(res, "/admin", "admin_denied");
    return;
  }
  const purpose = req.query.purpose === "confirm" ? "confirm" : "unlock";
  const returnTo = safeReturnTo(req.query.returnTo ?? "/admin");
  void beginFlow(req, res, "admin", {
    returnTo,
    userId: user.id,
    purpose,
    errorPath: purpose === "confirm" ? returnTo : "/admin",
  });
});

/** Invite link created by an admin: links the identity to that user. */
router.get("/oidc/invite/:token", (req, res) => {
  const token = String(req.params.token ?? "");
  if (!findUserByInvite(token)) {
    redirectWithError(res, "/login", "invite_invalid");
    return;
  }
  void beginFlow(req, res, "invite", {
    returnTo: "/dashboard",
    inviteToken: token,
    errorPath: "/login",
  });
});

router.get("/oidc/callback", async (req, res) => {
  const flow = req.session.oidcFlow;
  req.session.oidcFlow = undefined;
  const errorPath =
    flow?.mode === "link" || (flow?.mode === "admin" && flow.purpose === "confirm")
      ? flow.returnTo
      : flow?.mode === "admin"
        ? "/admin"
        : "/login";

  if (!flow || typeof req.query.state !== "string" || req.query.state !== flow.state) {
    redirectWithError(res, "/login", "state");
    return;
  }
  if (Date.now() - flow.createdAt > FLOW_MAX_AGE_MS) {
    redirectWithError(res, errorPath, "state");
    return;
  }
  if (typeof req.query.error === "string") {
    redirectWithError(res, errorPath, req.query.error === "access_denied" ? "denied" : "failed");
    return;
  }
  if (typeof req.query.code !== "string") {
    redirectWithError(res, errorPath, "failed");
    return;
  }

  const config = getSsoConfig();
  if (!ssoReady(config)) {
    redirectWithError(res, errorPath, "disabled");
    return;
  }

  let identity: OidcIdentity;
  try {
    identity = await finishFlow(config, flow, req.query.code);
  } catch (err) {
    console.error("SSO callback failed:", err instanceof Error ? err.message : err);
    redirectWithError(res, errorPath, "failed");
    return;
  }

  const linked = findUserBySubject(identity.subject);
  let user: User | undefined;

  if (flow.mode === "admin") {
    const current = getSessionUser(req);
    if (!current || current.id !== flow.userId) {
      redirectWithError(res, "/login", "session");
      return;
    }
    if (!linked || linked.id !== current.id || !hasAdminRights(current)) {
      redirectWithError(res, errorPath, "admin_denied");
      return;
    }
    // The sign-in must have happened after the button was pressed.
    if (identity.authTime === null || identity.authTime * 1000 < flow.createdAt - 30_000) {
      redirectWithError(res, errorPath, "reauth_missing");
      return;
    }
    unlockAdmin(req);
    if (flow.purpose === "confirm") req.session.adminConfirmedAt = Date.now();
    req.session.save(() => res.redirect(303, flow.returnTo));
    return;
  }

  if (flow.mode === "link") {
    const current = getSessionUser(req);
    if (!current || current.id !== flow.userId) {
      redirectWithError(res, "/login", "session");
      return;
    }
    if (linked && linked.id !== current.id) {
      redirectWithError(res, errorPath, "already_linked");
      return;
    }
    linkIdentity(current.id, identity);
    user = findUserById(current.id);
  } else if (flow.mode === "invite") {
    const invited = findUserByInvite(flow.inviteToken ?? "");
    if (!invited) {
      redirectWithError(res, errorPath, "invite_invalid");
      return;
    }
    if (linked && linked.id !== invited.id) {
      redirectWithError(res, errorPath, "already_linked");
      return;
    }
    linkIdentity(invited.id, identity);
    user = findUserById(invited.id);
  } else if (linked) {
    if (identity.email && identity.email !== linked.oidcEmail) {
      runRaw(`UPDATE users SET oidc_email = ? WHERE id = ?`, [identity.email, linked.id]);
    }
    user = linked;
  } else if (config.autoCreate) {
    const now = new Date().toISOString();
    runRaw(
      `INSERT INTO users (username, password_hash, role, must_change_password, setup_complete, setup_step,
         password_mode, oidc_subject, oidc_email, oidc_linked_at, created_at)
       VALUES (?, ?, 'user', 0, 0, 0, 'sso', ?, ?, ?, ?)`,
      [uniqueUsername(identity), NO_PASSWORD_HASH, identity.subject, identity.email, now, now]
    );
    user = findUserBySubject(identity.subject);
  } else {
    redirectWithError(res, errorPath, "no_account");
    return;
  }

  if (!user) {
    redirectWithError(res, errorPath, "failed");
    return;
  }

  const returnTo = flow.mode === "link" ? `${flow.returnTo}?sso_linked=1` : flow.returnTo;
  req.session.regenerate((err) => {
    if (err) {
      redirectWithError(res, "/login", "failed");
      return;
    }
    req.session.userId = user!.id;
    req.session.loginAt = Date.now();
    if (user!.role === "user" && user!.setupComplete) {
      void minerManager.ensureRunning(user!.id).catch(() => undefined);
    }
    persistDb();
    req.session.save(() => res.redirect(303, returnTo));
  });
});

/** Remove the link from your own account. Only while password login still works. */
router.post("/oidc/unlink", requireAuth, (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (!passwordLoginAllowed()) {
    res.status(400).json({ error: "Password login is off, so you would be locked out." });
    return;
  }
  if (user.passwordMode === "sso") {
    res.status(400).json({ error: "This account has no password. Ask an admin to set one first." });
    return;
  }
  runRaw(`UPDATE users SET oidc_subject = NULL, oidc_email = NULL, oidc_linked_at = NULL WHERE id = ?`, [user.id]);
  res.json({ ok: true });
});

router.post("/users/:id/sso/unlink", requireAdmin, (req, res) => {
  const target = findUserById(Number(req.params.id));
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (target.id === req.session.userId) {
    res.status(400).json({ error: "Unlink your own account in your settings." });
    return;
  }
  runRaw(`UPDATE users SET oidc_subject = NULL, oidc_email = NULL, oidc_linked_at = NULL WHERE id = ?`, [target.id]);
  res.json({ ok: true });
});

function inviteUrl(token: string): string {
  const config = getSsoConfig();
  return `${config.publicUrl}/api/auth/oidc/invite/${token}`;
}

export function createInvite(userId: number): { url: string; expiresAt: string } {
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  runRaw(`UPDATE users SET invite_token_hash = ?, invite_expires_at = ? WHERE id = ?`, [
    hashToken(token),
    expiresAt,
    userId,
  ]);
  return { url: inviteUrl(token), expiresAt };
}

/** One-time sign-in link that ties the user's SSO identity to this account. */
router.post("/users/:id/sso/invite", requireAdmin, (req, res) => {
  const target = findUserById(Number(req.params.id));
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (!ssoReady()) {
    res.status(400).json({ error: "Set up single sign-on first." });
    return;
  }
  res.json({ ok: true, ...createInvite(target.id) });
});

function settingsView(config = getSsoConfig()) {
  return {
    enabled: config.enabled,
    issuer: config.issuer,
    clientId: config.clientId,
    hasClientSecret: Boolean(config.clientSecret),
    buttonLabel: config.buttonLabel,
    publicUrl: config.publicUrl,
    autoCreate: config.autoCreate,
    passwordLogin: config.passwordLogin,
    passwordLoginForced: forcePasswordLogin(),
    ready: ssoReady(config),
    callbackUrl: config.publicUrl ? callbackUrl(config) : "",
  };
}

router.get("/settings/sso", requireAdmin, (_req, res) => {
  const linkedUsers = db.select().from(users).all().filter((u) => u.oidcSubject).length;
  const totalUsers = db.select().from(users).all().length;
  res.json({ ...settingsView(), linkedUsers, totalUsers });
});

export interface SsoSettingsInput {
  enabled?: boolean;
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  buttonLabel?: string;
  publicUrl?: string;
  autoCreate?: boolean;
  passwordLogin?: boolean;
}

/**
 * Validate and store SSO settings. `admin` is the account that must stay able
 * to sign in when password login is turned off (null during first-run setup).
 */
export async function saveSsoSettings(body: SsoSettingsInput, admin: User | null): Promise<string | null> {
  const current = getSsoConfig();
  const next = {
    enabled: body.enabled ?? current.enabled,
    issuer: (body.issuer ?? current.issuer).trim().replace(/\/+$/, ""),
    clientId: (body.clientId ?? current.clientId).trim(),
    buttonLabel: (body.buttonLabel ?? current.buttonLabel).trim(),
    publicUrl: (body.publicUrl ?? current.publicUrl).trim().replace(/\/+$/, ""),
    autoCreate: body.autoCreate ?? current.autoCreate,
    passwordLogin: body.passwordLogin ?? current.passwordLogin,
  };

  for (const [label, value] of [
    ["Issuer URL", next.issuer],
    ["Public URL", next.publicUrl],
  ] as const) {
    if (value && !/^https?:\/\/[^\s/]+/i.test(value)) return `${label} must start with https://`;
  }

  if (next.enabled) {
    if (!next.issuer || !next.clientId || !next.publicUrl) {
      return "Issuer URL, client ID and public URL are required.";
    }
    if (next.issuer !== current.issuer) clearDiscoveryCache();
    try {
      await discover(next.issuer);
    } catch (err) {
      return `Could not reach the provider: ${err instanceof Error ? err.message : "unknown error"}`;
    }
  }

  if (!next.passwordLogin) {
    if (!next.enabled) return "Turn on single sign-on before you turn off password login.";
    if (admin && !admin.oidcSubject) {
      return "Link your own account first (Settings, Single sign-on), so you can still sign in.";
    }
  }

  const update: Partial<SiteConfig> = {
    oidcEnabled: next.enabled,
    oidcIssuer: next.issuer,
    oidcClientId: next.clientId,
    oidcButtonLabel: next.buttonLabel,
    oidcPublicUrl: next.publicUrl,
    oidcAutoCreate: next.autoCreate,
    passwordLoginEnabled: next.passwordLogin,
  };
  if (typeof body.clientSecret === "string") {
    update.oidcClientSecretEnc = body.clientSecret.trim() ? encrypt(body.clientSecret.trim()) : null;
  }
  updateSiteConfig(update);
  return null;
}

router.put("/settings/sso", requireAdmin, async (req, res) => {
  const error = await saveSsoSettings(req.body as SsoSettingsInput, getSessionUser(req)!);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  res.json({ ok: true, settings: settingsView() });
});

/** Login screen options, visible without a session. */
export function publicAuthOptions() {
  const config = getSsoConfig();
  const sso = ssoReady(config);
  return {
    passwordLogin: passwordLoginAllowed(config),
    sso: sso ? { label: config.buttonLabel } : null,
  };
}

export default router;
