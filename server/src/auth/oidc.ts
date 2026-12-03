import { createHash, randomBytes } from "crypto";
import { getSiteConfig } from "../db/index.js";
import { decrypt } from "../utils/crypto.js";

/**
 * Minimal OpenID Connect client (authorization code flow with PKCE).
 *
 * The ID token comes straight from the token endpoint over TLS, so its
 * signature is not checked (OIDC Core 3.1.3.7). Issuer, audience, expiry
 * and nonce are checked.
 */

export interface SsoConfig {
  enabled: boolean;
  issuer: string;
  clientId: string;
  clientSecret: string;
  buttonLabel: string;
  publicUrl: string;
  autoCreate: boolean;
  passwordLogin: boolean;
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  token_endpoint_auth_methods_supported?: string[];
}

export interface OidcIdentity {
  subject: string;
  email: string | null;
  username: string | null;
  name: string | null;
  /** When the user last actually signed in at the provider (seconds), if sent. */
  authTime: number | null;
}

export type OidcFlowMode = "login" | "link" | "invite" | "admin";

export interface OidcFlowState {
  state: string;
  nonce: string;
  verifier: string;
  mode: OidcFlowMode;
  returnTo: string;
  userId?: number;
  inviteToken?: string;
  /** Admin flow: open the menu, or confirm one admin-rights change. */
  purpose?: "unlock" | "confirm";
  createdAt: number;
}

export function forcePasswordLogin(): boolean {
  const value = process.env.FORCE_PASSWORD_LOGIN?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export function getSsoConfig(): SsoConfig {
  const config = getSiteConfig() as Record<string, unknown> | undefined;
  let clientSecret = "";
  const secretEnc = config?.oidcClientSecretEnc;
  if (typeof secretEnc === "string" && secretEnc) {
    try {
      clientSecret = decrypt(secretEnc);
    } catch {
      clientSecret = "";
    }
  }
  const bool = (v: unknown, fallback: boolean) =>
    v === undefined || v === null ? fallback : v === true || v === 1 || v === "1";
  return {
    enabled: bool(config?.oidcEnabled, false),
    issuer: trimSlash(String(config?.oidcIssuer ?? "")),
    clientId: String(config?.oidcClientId ?? "").trim(),
    clientSecret,
    buttonLabel: String(config?.oidcButtonLabel ?? "").trim() || "Sign in with SSO",
    publicUrl: trimSlash(String(config?.oidcPublicUrl ?? "")),
    autoCreate: bool(config?.oidcAutoCreate, false),
    passwordLogin: bool(config?.passwordLoginEnabled, true),
  };
}

export function ssoReady(config = getSsoConfig()): boolean {
  return Boolean(config.enabled && config.issuer && config.clientId && config.publicUrl);
}

/** Password login is allowed unless SSO is ready and the admin switched it off. */
export function passwordLoginAllowed(config = getSsoConfig()): boolean {
  if (forcePasswordLogin()) return true;
  if (!ssoReady(config)) return true;
  return config.passwordLogin;
}

export function callbackUrl(config: SsoConfig): string {
  return `${config.publicUrl}/api/auth/oidc/callback`;
}

let discoveryCache: { issuer: string; doc: Discovery; at: number } | null = null;

export async function discover(issuer: string): Promise<Discovery> {
  if (discoveryCache && discoveryCache.issuer === issuer && Date.now() - discoveryCache.at < 60 * 60 * 1000) {
    return discoveryCache.doc;
  }
  const res = await fetch(`${issuer}/.well-known/openid-configuration`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Discovery failed (HTTP ${res.status})`);
  const doc = (await res.json()) as Discovery;
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new Error("Discovery document is missing endpoints");
  }
  discoveryCache = { issuer, doc, at: Date.now() };
  return doc;
}

export function clearDiscoveryCache() {
  discoveryCache = null;
}

const b64url = (buf: Buffer) => buf.toString("base64url");

/** Only same-origin paths, so the redirect cannot leave Dropforge. */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string") return "/dashboard";
  // Browsers drop tabs and newlines in URLs, so "/\t/evil.com" would turn into "//evil.com".
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return "/dashboard";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/dashboard";
  if (value.startsWith("/api/") || value === "/login") return "/dashboard";
  return value;
}

export async function startFlow(
  config: SsoConfig,
  options: {
    mode: OidcFlowMode;
    returnTo: string;
    userId?: number;
    inviteToken?: string;
    purpose?: "unlock" | "confirm";
  }
): Promise<{ url: string; flow: OidcFlowState }> {
  const doc = await discover(config.issuer);
  const flow: OidcFlowState = {
    state: b64url(randomBytes(24)),
    nonce: b64url(randomBytes(24)),
    verifier: b64url(randomBytes(32)),
    mode: options.mode,
    returnTo: safeReturnTo(options.returnTo),
    userId: options.userId,
    inviteToken: options.inviteToken,
    purpose: options.purpose,
    createdAt: Date.now(),
  };
  const challenge = b64url(createHash("sha256").update(flow.verifier).digest());
  const url = new URL(doc.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", callbackUrl(config));
  url.searchParams.set("scope", "openid profile email");
  url.searchParams.set("state", flow.state);
  url.searchParams.set("nonce", flow.nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (options.mode === "admin") {
    // Admin menu: the provider must ask for the sign-in again.
    url.searchParams.set("prompt", "login");
    url.searchParams.set("max_age", "0");
  }
  return { url: url.toString(), flow };
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length < 2) throw new Error("Malformed ID token");
  return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
}

export async function finishFlow(config: SsoConfig, flow: OidcFlowState, code: string): Promise<OidcIdentity> {
  const doc = await discover(config.issuer);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl(config),
    code_verifier: flow.verifier,
  });
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  const methods = doc.token_endpoint_auth_methods_supported ?? ["client_secret_basic"];
  if (config.clientSecret && methods.includes("client_secret_basic")) {
    const basic = Buffer.from(
      `${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`
    ).toString("base64");
    headers.Authorization = `Basic ${basic}`;
  } else {
    body.set("client_id", config.clientId);
    if (config.clientSecret) body.set("client_secret", config.clientSecret);
  }

  const res = await fetch(doc.token_endpoint, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(10_000),
  });
  const tokens = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof tokens.id_token !== "string") {
    const reason = typeof tokens.error === "string" ? tokens.error : `HTTP ${res.status}`;
    throw new Error(`Token exchange failed (${reason})`);
  }

  const claims = decodeJwtPayload(tokens.id_token);
  const aud = claims.aud;
  const audOk = Array.isArray(aud) ? aud.includes(config.clientId) : aud === config.clientId;
  if (trimSlash(String(claims.iss ?? "")) !== trimSlash(doc.issuer)) throw new Error("ID token issuer mismatch");
  if (!audOk) throw new Error("ID token audience mismatch");
  if (typeof claims.exp === "number" && claims.exp * 1000 < Date.now() - 60_000) {
    throw new Error("ID token expired");
  }
  if (claims.nonce !== flow.nonce) throw new Error("ID token nonce mismatch");
  if (typeof claims.sub !== "string" || !claims.sub) throw new Error("ID token has no subject");

  let info: Record<string, unknown> = {};
  if (doc.userinfo_endpoint && typeof tokens.access_token === "string") {
    const infoRes = await fetch(doc.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (infoRes?.ok) info = (await infoRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (info.sub !== undefined && info.sub !== claims.sub) info = {};
  }

  const pick = (key: string) => {
    const value = info[key] ?? claims[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  return {
    subject: claims.sub,
    email: pick("email"),
    username: pick("preferred_username"),
    name: pick("name"),
    authTime: typeof claims.auth_time === "number" ? claims.auth_time : null,
  };
}
