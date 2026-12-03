import { Request, Response, NextFunction } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users, type User } from "../db/schema.js";
import type { OidcFlowState } from "./oidc.js";
import { hasAdminRights, normalizeUser } from "../utils/user.js";

declare module "express-session" {
  interface SessionData {
    userId?: number;
    oidcFlow?: OidcFlowState;
    /** Admin menu unlocked until this time (ms). Needs a fresh sign-in. */
    adminUntil?: number;
    /** A fresh sign-in that confirms one admin-rights change (ms). */
    adminConfirmedAt?: number;
  }
}

/** The admin menu locks again after this long without admin activity. */
export const ADMIN_UNLOCK_MS = 15 * 60 * 1000;

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}

export function getSessionUser(req: Request): User | null {
  if (!req.session.userId) return null;
  const user = db.select().from(users).where(eq(users.id, req.session.userId)).get();
  return user ? normalizeUser(user) : null;
}

export function adminUnlocked(req: Request, user: User | null = getSessionUser(req)): boolean {
  return Boolean(user && hasAdminRights(user) && req.session.adminUntil && req.session.adminUntil > Date.now());
}

/** How long a fresh sign-in counts as confirmation for an admin-rights change. */
export const ADMIN_CONFIRM_MS = 3 * 60 * 1000;

export function unlockAdmin(req: Request) {
  req.session.adminUntil = Date.now() + ADMIN_UNLOCK_MS;
}

/** Admin rights without the fresh sign-in. Only for the first-run setup. */
export function requireAdminAccount(req: Request, res: Response, next: NextFunction) {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: "Your session has ended. Sign in again." });
    return;
  }
  if (!hasAdminRights(user)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
}

/** Admin rights and an unlocked admin menu. Each request keeps it unlocked a bit longer. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: "Your session has ended. Sign in again." });
    return;
  }
  if (!hasAdminRights(user)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  if (!adminUnlocked(req, user)) {
    res.status(403).json({ error: "Sign in again to open the admin menu.", code: "admin_locked" });
    return;
  }
  unlockAdmin(req);
  next();
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  (req as Request & { currentUser: User }).currentUser = user;
  next();
}
