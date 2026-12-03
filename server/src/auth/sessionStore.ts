import { createHash } from "crypto";
import session from "express-session";
import { runDeferred, runQuery } from "../db/index.js";

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Only a hash of the session id is stored, so a copy of the database cannot be used to sign in. */
function key(sid: string): string {
  return createHash("sha256").update(sid).digest("hex");
}

/**
 * Keeps login sessions in the SQLite database, so a restart or a deploy
 * does not sign everyone out.
 */
export class SqliteSessionStore extends session.Store {
  private lastCleanup = 0;

  private expiresAt(sess: session.SessionData): number {
    const expires = sess.cookie?.expires;
    if (expires) return new Date(expires).getTime();
    return Date.now() + DEFAULT_TTL_MS;
  }

  private cleanup() {
    if (Date.now() - this.lastCleanup < 60 * 60 * 1000) return;
    this.lastCleanup = Date.now();
    runDeferred(`DELETE FROM sessions WHERE expires_at < ?`, [Date.now()]);
  }

  get(sid: string, callback: (err: unknown, session?: session.SessionData | null) => void) {
    try {
      const row = runQuery(`SELECT sess, expires_at FROM sessions WHERE sid = ?`, [key(sid)])[0];
      if (!row || Number(row.expires_at) < Date.now()) {
        callback(null, null);
        return;
      }
      callback(null, JSON.parse(String(row.sess)) as session.SessionData);
    } catch (err) {
      callback(err);
    }
  }

  set(sid: string, sess: session.SessionData, callback?: (err?: unknown) => void) {
    try {
      runDeferred(
        `INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires_at = excluded.expires_at`,
        [key(sid), JSON.stringify(sess), this.expiresAt(sess)]
      );
      this.cleanup();
      callback?.();
    } catch (err) {
      callback?.(err);
    }
  }

  destroy(sid: string, callback?: (err?: unknown) => void) {
    try {
      runDeferred(`DELETE FROM sessions WHERE sid = ?`, [key(sid)]);
      callback?.();
    } catch (err) {
      callback?.(err);
    }
  }

  touch(sid: string, sess: session.SessionData, callback?: () => void) {
    try {
      runDeferred(`UPDATE sessions SET expires_at = ? WHERE sid = ?`, [this.expiresAt(sess), key(sid)]);
    } catch {
      /* best effort */
    }
    callback?.();
  }
}
