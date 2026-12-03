import express from "express";
import session from "express-session";
import cookieParser from "cookie-parser";
import path from "path";
import { fileURLToPath } from "url";
import { createServer } from "http";
import { initDatabase, initDb } from "./db/index.js";
import authRoutes from "./routes/auth.js";
import twitchRoutes from "./routes/twitch.js";
import ssoRoutes from "./routes/sso.js";
import { initUiWebSocket } from "./ws/hub.js";
import { minerManager } from "./miner/manager.js";
import { rewardDirectory } from "./miner/rewards.js";

import { validateEnvironment } from "./config/env.js";
import { SqliteSessionStore } from "./auth/sessionStore.js";
import { randomBytes } from "crypto";
import { SESSION_MAX_AGE_MS, sameOriginWrites, securityHeaders, sessionLifetime } from "./auth/security.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4700);

async function main() {
  validateEnvironment();
  await initDatabase();
  initDb();

  const app = express();
  const server = createServer(app);
  // Behind Pangolin/Traefik: trust the first proxy for X-Forwarded-Proto.
  app.set("trust proxy", 1);

  app.disable("x-powered-by");
  app.use(securityHeaders);
  // No CORS: the dashboard is served from the same origin as the API.
  app.use(express.json({ limit: "200kb" }));
  app.use(cookieParser());
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  const sessionParser = session({
    // Without a configured secret, use a random one: logins then end on restart, but nobody can forge them.
    secret:
      sessionSecret && !sessionSecret.startsWith("change-me") ? sessionSecret : randomBytes(32).toString("hex"),
    store: new SqliteSessionStore(),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      // Secure over HTTPS (the public domain), still usable on plain local HTTP.
      secure: "auto",
      maxAge: SESSION_MAX_AGE_MS,
    },
  });
  app.use(sessionParser);
  app.use(sessionLifetime);
  app.use("/api", sameOriginWrites);

  app.use("/api/auth", authRoutes);
  app.use("/api/auth", ssoRoutes);
  app.use("/api/twitch", twitchRoutes);

  const clientDist = path.resolve(__dirname, "../../client/dist");
  app.use(express.static(clientDist));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "dropforge", port: PORT });
  });

  app.get("*", (_req, res) => {
    res.sendFile(path.join(clientDist, "index.html"), (err) => {
      if (err) res.status(404).send("Client not built. Run npm run build.");
    });
  });

  const hub = initUiWebSocket(server, (userId) => minerManager.getStatus(userId), sessionParser);
  minerManager.setBroadcast((userId, status) => {
    hub.broadcastMinerStatus(userId, status);
  });

  server.listen(PORT, async () => {
    console.log(`Dropforge running on http://localhost:${PORT}`);
    rewardDirectory.start();
    await minerManager.startAllEligibleUsers();
  });
}

main().catch((err) => {
  console.error("Failed to start Dropforge:", err);
  process.exit(1);
});
