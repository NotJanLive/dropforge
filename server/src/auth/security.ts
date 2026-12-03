import type { NextFunction, Request, Response } from "express";

/** A login ends after this long, however active it is. */
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

declare module "express-session" {
  interface SessionData {
    /** When this login started (ms). */
    loginAt?: number;
  }
}

/** Browser hardening headers for every response. */
export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: https:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "connect-src 'self' ws: wss:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; ")
  );
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  next();
}

/**
 * Blocks requests that change data when they come from another website.
 * Sign-in redirects (GET) are not affected.
 */
export function sameOriginWrites(req: Request, res: Response, next: NextFunction) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    next();
    return;
  }
  const origin = req.get("origin");
  if (origin) {
    let ok = false;
    try {
      ok = new URL(origin).host === req.get("host");
    } catch {
      ok = false;
    }
    if (!ok) {
      res.status(403).json({ error: "Cross-site request blocked" });
      return;
    }
  }
  next();
}

/** Ends logins that are older than SESSION_MAX_AGE_MS. */
export function sessionLifetime(req: Request, _res: Response, next: NextFunction) {
  const s = req.session;
  if (!s?.userId) {
    next();
    return;
  }
  if (!s.loginAt) s.loginAt = Date.now();
  if (Date.now() - s.loginAt > SESSION_MAX_AGE_MS) {
    s.destroy(() => next());
    return;
  }
  next();
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.resetAt < now) buckets.delete(key);
}, 10 * 60 * 1000).unref();

/** Too many tries? Then true, and the request is answered with 429. */
export function rateLimited(res: Response, key: string, max = 10, windowMs = 15 * 60 * 1000): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  bucket.count += 1;
  if (bucket.count > max) {
    const wait = Math.ceil((bucket.resetAt - now) / 60000);
    res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    res.status(429).json({ error: `Too many attempts. Try again in ${wait} min.` });
    return true;
  }
  return false;
}

/** Rate limit middleware for password checks, keyed by client address. */
export function limitAttempts(name: string, max = 10) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (rateLimited(res, `${name}:${req.ip}`, max)) return;
    next();
  };
}
