import { Router } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, getSiteConfig, updateSiteConfig, persistDb, runRaw } from "../db/index.js";
import { users, type User } from "../db/schema.js";
import {
  adminUnlocked,
  getSessionUser,
  requireAdmin,
  requireAdminAccount,
  requireAuth,
  requireUser,
  unlockAdmin,
  ADMIN_CONFIRM_MS,
  ADMIN_UNLOCK_MS,
} from "../auth/middleware.js";
import { randomBytes } from "crypto";
import { minerManager } from "../miner/manager.js";
import { encrypt, decrypt } from "../utils/crypto.js";
import { passwordLoginAllowed, ssoReady } from "../auth/oidc.js";
import { limitAttempts, rateLimited } from "../auth/security.js";
import { createInvite, NO_PASSWORD_HASH, publicAuthOptions, saveSsoSettings, type SsoSettingsInput } from "./sso.js";
import {
  hasAdminRights,
  normalizeUser,
  normalizeUsername,
  toSqliteBool,
} from "../utils/user.js";

const router = Router();

function findUserByUsername(username: string): User | undefined {
  const normalized = normalizeUsername(username).toLowerCase();
  const match = db
    .select()
    .from(users)
    .all()
    .find((u) => normalizeUsername(u.username).toLowerCase() === normalized);
  return match ? normalizeUser(match) : undefined;
}

function findUserById(id: number): User | undefined {
  const user = db.select().from(users).where(eq(users.id, id)).get();
  return user ? normalizeUser(user) : undefined;
}

function mapUserForAdmin(u: User) {
  const user = normalizeUser(u);
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    mustChangePassword: user.mustChangePassword,
    setupComplete: user.setupComplete,
    setupStep: user.setupStep,
    createdAt: user.createdAt,
    canRevealPassword: Boolean(user.pendingPasswordEnc),
    passwordMode: user.passwordMode,
    isAdmin: hasAdminRights(user),
    ssoLinked: Boolean(user.oidcSubject),
    ssoEmail: user.oidcEmail,
    ssoInvitePending: Boolean(
      user.inviteTokenHash && user.inviteExpiresAt && new Date(user.inviteExpiresAt).getTime() > Date.now()
    ),
  };
}

function publicUser(user: User) {
  const normalized = normalizeUser(user);
  return {
    id: normalized.id,
    username: normalized.username,
    role: normalized.role,
    mustChangePassword: normalized.mustChangePassword,
    setupComplete: normalized.setupComplete,
    setupStep: normalized.setupStep,
    passwordMode: normalized.passwordMode,
    isAdmin: hasAdminRights(normalized),
    ssoLinked: Boolean(normalized.oidcSubject),
    ssoEmail: normalized.oidcEmail,
  };
}

function countOtherAdmins(excludeId: number): number {
  return db
    .select()
    .from(users)
    .all()
    .filter((u) => u.id !== excludeId && hasAdminRights(normalizeUser(u))).length;
}

function generateTempPassword() {
  return randomBytes(6).toString("base64url");
}

router.get("/status", (req, res) => {
  const config = getSiteConfig();
  const user = getSessionUser(req);
  if (req.session.userId && !user) {
    req.session.userId = undefined;
  }
  res.json({
    initialized: config?.initialized ?? false,
    adminSetupComplete: config?.adminSetupComplete ?? false,
    user: user ? { ...publicUser(user), adminUnlocked: adminUnlocked(req, user) } : null,
    auth: publicAuthOptions(),
  });
});

/**
 * First run: create the first account. It is a normal miner account with
 * admin rights. Sign-in can be a password, single sign-on, or both.
 */
router.post("/setup/admin", limitAttempts("setup", 20), async (req, res) => {
  const config = getSiteConfig();
  if (config?.initialized) {
    res.status(400).json({ error: "Already initialized" });
    return;
  }
  const { username, password, priorityMode, sso } = req.body as {
    username?: string;
    password?: string;
    priorityMode?: string;
    sso?: SsoSettingsInput | null;
  };
  const normalizedUsername = normalizeUsername(username ?? "");
  if (!normalizedUsername) {
    res.status(400).json({ error: "Username required" });
    return;
  }
  if (!password && !sso) {
    res.status(400).json({ error: "Choose at least one sign-in method" });
    return;
  }
  if (password && password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }
  if (sso) {
    const error = await saveSsoSettings({ ...sso, enabled: true, passwordLogin: Boolean(password) }, null);
    if (error) {
      res.status(400).json({ error });
      return;
    }
  }
  const hash = password ? await bcrypt.hash(password, 12) : NO_PASSWORD_HASH;
  const now = new Date().toISOString();
  runRaw(
    `INSERT INTO users (username, password_hash, role, is_admin, must_change_password, setup_complete, setup_step, password_mode, created_at)
     VALUES (?, ?, 'user', 1, 0, 0, 0, ?, ?)`,
    [normalizedUsername, hash, password ? "permanent" : "sso", now]
  );
  const admin = findUserByUsername(normalizedUsername)!;
  updateSiteConfig({
    initialized: true,
    adminSetupComplete: true,
    priorityMode: priorityMode ?? "PRIORITY_ONLY",
  });
  req.session.userId = admin.id;
  req.session.loginAt = Date.now();
  persistDb();
  res.json({ ok: true, userId: admin.id, linkSso: Boolean(sso) });
});

router.post("/login", limitAttempts("login", 20), async (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: "Credentials required" });
    return;
  }
  if (!passwordLoginAllowed()) {
    res.status(403).json({ error: "Password login is turned off. Use single sign-on." });
    return;
  }
  if (rateLimited(res, `login-user:${normalizeUsername(username).toLowerCase()}`, 10)) return;
  const user = findUserByUsername(username);
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  req.session.userId = user.id;
  req.session.loginAt = Date.now();
  req.session.adminUntil = undefined;
  if (user.role === "user" && user.setupComplete) {
    void minerManager.ensureRunning(user.id).catch(() => undefined);
  }
  res.json({
    ok: true,
    user: publicUser(user),
  });
});

router.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.json({ ok: true });
  });
});

router.post("/password", requireAuth, limitAttempts("password", 10), async (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };
  if (!newPassword || newPassword.length < 8) {
    res.status(400).json({ error: "New password must be at least 8 characters" });
    return;
  }
  if (!user.mustChangePassword && user.passwordMode !== "sso") {
    if (!currentPassword || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      res.status(401).json({ error: "Current password incorrect" });
      return;
    }
  }
  const hash = await bcrypt.hash(newPassword, 12);
  runRaw(
    `UPDATE users SET password_hash = ?, must_change_password = 0, pending_password_enc = NULL, password_mode = 'user' WHERE id = ?`,
    [hash, user.id]
  );
  res.json({ ok: true });
});

router.post("/setup/admin/complete-step", requireAdminAccount, (req, res) => {
  const user = getSessionUser(req)!;
  const { step } = req.body as { step?: number };
  const nextStep = step ?? user.setupStep + 1;
  db.update(users).set({ setupStep: nextStep }).where(eq(users.id, user.id)).run();
  res.json({ ok: true, setupStep: nextStep });
});

router.post("/setup/admin/finish", requireAdminAccount, (req, res) => {
  const user = getSessionUser(req)!;
  db.update(users).set({ setupComplete: true }).where(eq(users.id, user.id)).run();
  updateSiteConfig({ adminSetupComplete: true });
  persistDb();
  res.json({ ok: true });
});

router.post("/setup/user/complete-step", requireUser, (req, res) => {
  const user = (req as typeof req & { currentUser: typeof users.$inferSelect }).currentUser;
  const { step } = req.body as { step?: number };
  const nextStep = step ?? user.setupStep + 1;
  db.update(users).set({ setupStep: nextStep }).where(eq(users.id, user.id)).run();
  res.json({ ok: true, setupStep: nextStep });
});

router.post("/setup/user/finish", requireUser, async (req, res) => {
  const user = (req as typeof req & { currentUser: typeof users.$inferSelect }).currentUser;
  db.update(users).set({ setupComplete: true }).where(eq(users.id, user.id)).run();
  await minerManager.ensureRunning(user.id).catch(() => undefined);
  res.json({ ok: true });
});

router.get("/users", requireAdmin, (_req, res) => {
  const list = db
    .select()
    .from(users)
    .all()
    .map((u) => mapUserForAdmin(u));
  res.json({ users: list });
});

/** Unlock the admin menu with the password (when password login is allowed). */
router.post("/admin/unlock", requireAuth, limitAttempts("unlock", 10), async (req, res) => {
  const user = getSessionUser(req);
  if (!user || !hasAdminRights(user)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  if (!passwordLoginAllowed() || user.passwordMode === "sso") {
    res.status(400).json({ error: "Use single sign-on to open the admin menu." });
    return;
  }
  const { password } = req.body as { password?: string };
  if (!password || !(await bcrypt.compare(password, user.passwordHash))) {
    res.status(401).json({ error: "Wrong password" });
    return;
  }
  unlockAdmin(req);
  res.json({ ok: true, unlockedForMs: ADMIN_UNLOCK_MS });
});

router.post("/admin/lock", requireAuth, (req, res) => {
  req.session.adminUntil = undefined;
  res.json({ ok: true });
});

/**
 * Grant or remove admin rights. Needs its own confirmation: the password in
 * the request, or a fresh SSO sign-in (passkey) made just for this change.
 */
router.post("/users/:id/admin", requireAdmin, limitAttempts("confirm", 10), async (req, res) => {
  const me = getSessionUser(req)!;
  const target = findUserById(Number(req.params.id));
  const { isAdmin, password } = req.body as { isAdmin?: boolean; password?: string };
  if (password) {
    if (!passwordLoginAllowed() || me.passwordMode === "sso" || !(await bcrypt.compare(password, me.passwordHash))) {
      res.status(401).json({ error: "Wrong password", code: "confirm_failed" });
      return;
    }
  } else {
    const confirmedAt = req.session.adminConfirmedAt;
    if (!confirmedAt || Date.now() - confirmedAt > ADMIN_CONFIRM_MS) {
      res.status(403).json({ error: "Confirm this change first.", code: "confirm_required" });
      return;
    }
  }
  req.session.adminConfirmedAt = undefined;
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (target.id === req.session.userId) {
    res.status(400).json({ error: "You cannot change your own admin rights." });
    return;
  }
  if (target.role === "admin") {
    res.status(400).json({ error: "This is a standalone admin account. Delete it instead." });
    return;
  }
  if (!isAdmin && countOtherAdmins(target.id) === 0) {
    res.status(400).json({ error: "At least one admin must remain." });
    return;
  }
  runRaw(`UPDATE users SET is_admin = ? WHERE id = ?`, [toSqliteBool(Boolean(isAdmin)), target.id]);
  res.json({ ok: true });
});

router.get("/admin/miners", requireAdmin, (_req, res) => {
  res.json({ miners: minerManager.getAdminUserMinersOverview() });
});

function parseTargetUserId(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const userId = Number(value);
  return Number.isFinite(userId) && userId > 0 ? userId : null;
}

async function requireLinkedTargetUser(userId: number): Promise<string | null> {
  const overview = minerManager.getAdminUserMinerOverview(userId);
  if (!overview) return "User not found";
  if (!overview.twitchLinked) return "Twitch not linked for this user";
  return null;
}

router.post("/admin/miners/:userId/reload", requireAdmin, async (req, res) => {
  const userId = parseTargetUserId(req.params.userId);
  if (userId === null) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }
  const linkError = await requireLinkedTargetUser(userId);
  if (linkError) {
    res.status(400).json({ error: linkError });
    return;
  }
  try {
    await minerManager.reload(userId);
    res.json({ ok: true, miner: minerManager.getAdminUserMinerOverview(userId) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to reload miner" });
  }
});

router.post("/admin/miners/:userId/campaigns/refresh", requireAdmin, async (req, res) => {
  const userId = parseTargetUserId(req.params.userId);
  if (userId === null) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }
  const linkError = await requireLinkedTargetUser(userId);
  if (linkError) {
    res.status(400).json({ error: linkError });
    return;
  }
  try {
    await minerManager.refreshCampaignSummaries(userId);
    res.json({ ok: true, miner: minerManager.getAdminUserMinerOverview(userId) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to refresh campaigns" });
  }
});

router.post("/admin/miners/:userId/start", requireAdmin, async (req, res) => {
  const userId = parseTargetUserId(req.params.userId);
  if (userId === null) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }
  const overview = minerManager.getAdminUserMinerOverview(userId);
  if (!overview) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (!overview.twitchLinked) {
    res.status(400).json({ error: "Twitch not linked for this user" });
    return;
  }
  try {
    await minerManager.ensureRunning(userId);
    res.json({ ok: true, miner: minerManager.getAdminUserMinerOverview(userId) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to start miner" });
  }
});

router.post("/admin/miners/:userId/stop", requireAdmin, async (req, res) => {
  const userId = parseTargetUserId(req.params.userId);
  if (userId === null) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }
  if (!minerManager.getAdminUserMinerOverview(userId)) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  try {
    await minerManager.stop(userId);
    res.json({ ok: true, miner: minerManager.getAdminUserMinerOverview(userId) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to stop miner" });
  }
});

router.post("/users", requireAdmin, async (req, res) => {
  const { username, passwordType, password } = req.body as {
    username?: string;
    passwordType?: "temporary" | "permanent" | "invite";
    password?: string;
  };
  if (!username) {
    res.status(400).json({ error: "Username required" });
    return;
  }
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) {
    res.status(400).json({ error: "Username required" });
    return;
  }
  if (findUserByUsername(normalizedUsername)) {
    res.status(400).json({ error: "Username already exists" });
    return;
  }

  if (passwordType === "invite") {
    if (!ssoReady()) {
      res.status(400).json({ error: "Set up single sign-on first." });
      return;
    }
    runRaw(
      `INSERT INTO users (username, password_hash, role, must_change_password, setup_complete, setup_step, password_mode, created_at)
       VALUES (?, ?, 'user', 0, 0, 0, 'sso', ?)`,
      [normalizedUsername, NO_PASSWORD_HASH, new Date().toISOString()]
    );
    const created = findUserByUsername(normalizedUsername)!;
    const invite = createInvite(created.id);
    res.json({
      ok: true,
      username: normalizedUsername,
      passwordType: "invite",
      inviteUrl: invite.url,
      inviteExpiresAt: invite.expiresAt,
      canRevealPassword: false,
    });
    return;
  }

  const isPermanent = passwordType === "permanent";
  let plainPassword: string;
  let mustChangePassword: boolean;
  let pendingPasswordEnc: string | null;

  if (isPermanent) {
    if (!password || password.length < 8) {
      res.status(400).json({ error: "Permanent password must be at least 8 characters" });
      return;
    }
    plainPassword = password;
    mustChangePassword = false;
    pendingPasswordEnc = null;
  } else {
    plainPassword = generateTempPassword();
    mustChangePassword = true;
    pendingPasswordEnc = encrypt(plainPassword);
  }

  const hash = await bcrypt.hash(plainPassword, 12);
  const now = new Date().toISOString();
  runRaw(
    `INSERT INTO users (username, password_hash, role, must_change_password, setup_complete, setup_step, pending_password_enc, password_mode, created_at)
     VALUES (?, ?, 'user', ?, 0, 0, ?, ?, ?)`,
    [
      normalizedUsername,
      hash,
      toSqliteBool(mustChangePassword),
      pendingPasswordEnc,
      isPermanent ? "permanent" : "temporary",
      now,
    ]
  );

  res.json({
    ok: true,
    username: normalizedUsername,
    passwordType: isPermanent ? "permanent" : "temporary",
    password: plainPassword,
    canRevealPassword: !isPermanent,
  });
});

router.get("/users/:id/password", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const user = findUserById(id);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (!user.pendingPasswordEnc) {
    res.status(404).json({ error: "Password is no longer available" });
    return;
  }
  try {
    res.json({ password: decrypt(user.pendingPasswordEnc) });
  } catch {
    res.status(500).json({ error: "Failed to decrypt password" });
  }
});

router.post("/users/:id/reset-password", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { passwordType, password } = req.body as {
    passwordType?: "temporary" | "permanent";
    password?: string;
  };
  const user = findUserById(id);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (user.id === req.session.userId) {
    res.status(400).json({ error: "Change your own password in your settings." });
    return;
  }

  const isPermanent = passwordType === "permanent";
  let plainPassword: string;
  let mustChangePassword: boolean;
  let pendingPasswordEnc: string | null;

  if (isPermanent) {
    if (!password || password.length < 8) {
      res.status(400).json({ error: "Permanent password must be at least 8 characters" });
      return;
    }
    plainPassword = password;
    mustChangePassword = false;
    pendingPasswordEnc = null;
  } else {
    plainPassword = generateTempPassword();
    mustChangePassword = true;
    pendingPasswordEnc = encrypt(plainPassword);
  }

  const hash = await bcrypt.hash(plainPassword, 12);
  runRaw(
    `UPDATE users SET password_hash = ?, must_change_password = ?, pending_password_enc = ?, password_mode = ?, setup_complete = 0, setup_step = 0 WHERE id = ?`,
    [
      hash,
      toSqliteBool(mustChangePassword),
      pendingPasswordEnc,
      isPermanent ? "permanent" : "temporary",
      id,
    ]
  );

  res.json({
    ok: true,
    passwordType: isPermanent ? "permanent" : "temporary",
    password: plainPassword,
    canRevealPassword: !isPermanent,
  });
});

router.delete("/users/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const user = findUserById(id);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (user.id === req.session.userId) {
    res.status(400).json({ error: "You cannot delete your own account." });
    return;
  }
  if (hasAdminRights(user) && countOtherAdmins(user.id) === 0) {
    res.status(400).json({ error: "At least one admin must remain." });
    return;
  }
  if (user.role === "user") await minerManager.stop(user.id).catch(() => undefined);
  db.delete(users).where(eq(users.id, id)).run();
  persistDb();
  res.json({ ok: true });
});

router.get("/settings/global", requireAdmin, (_req, res) => {
  const config = getSiteConfig();
  res.json({ priorityMode: config?.priorityMode ?? "PRIORITY_ONLY" });
});

router.put("/settings/global", requireAdmin, (req, res) => {
  const { priorityMode } = req.body as { priorityMode?: string };
  if (priorityMode) updateSiteConfig({ priorityMode });
  res.json({ ok: true });
});

export default router;
