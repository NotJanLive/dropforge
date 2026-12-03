# Dropforge

Dropforge is a self-hosted web dashboard for **Twitch Drops**. It runs a background miner on the server for each user, watches eligible streams, tracks drop progress, and claims rewards automatically.

## What it does

- **Multi-user:** Admins create accounts; each user links their own Twitch account. Any account can get admin rights.
- **Automatic mining:** Finds drop campaigns, picks a suitable live channel, and watches in the background.
- **Live dashboard:** Shows miner status, drop progress, channels, and inventory filters in the browser.
- **Drop lists:** Priority and ignore lists per user to control which games are mined.

## Quick start

1. Copy `.env.example` to `.env` and set:
   - `SESSION_SECRET` — random string for login sessions
   - `ENCRYPTION_KEY` — 64 hex characters for encrypting Twitch tokens
2. Install and build: `npm install && npm run build`
3. Start: `npm start`
4. Open `http://localhost:4700` and complete the setup.

## First run

**Setup:** At `/setup/admin` you choose the sign-in methods (password, OpenID Connect or both) and create the first account. It is a normal miner account with admin rights. After that you link Twitch like every other user.

**Admin menu:** Admins get an **Admin** button in the navigation. It holds the miner overview, users and all instance settings. Opening it needs a fresh sign-in (passkey through the provider, or the password) and it locks again after 15 minutes without admin activity. Giving or removing admin rights needs its own confirmation.

**User:** Sign in with the invite link or the password from the admin, complete setup (Twitch link, optional priority games), then use the dashboard.

## Single sign-on

Dropforge can sign users in through any OpenID Connect provider, for example Pocket ID. Set it up during the first-run setup, or later under **Admin → Settings**:

1. Create an OIDC client at the provider. Use the callback URL shown in the settings (`https://your-host/api/auth/oidc/callback`).
2. Enter the issuer URL, client ID, client secret and the public URL of Dropforge, then turn on **SSO login**.
3. Link your own account with **Link account** in your own **Settings**.

Existing users link their account the same way while password login is still on. For users who have not done that, open **Admin → Users** and send them an **Invite link** (valid for 7 days). Opening it signs them in with SSO and links the account. New users can get an invite link instead of a password.

Once everyone is linked, turn off **Password login**. The login page then only shows the SSO button. If you get locked out, start the container with `FORCE_PASSWORD_LOGIN=1` to bring the password login back.

Sign-in always happens in the same window with a normal redirect, never in a popup.

## Stack

- **Client:** React, Vite, TypeScript, Tailwind
- **Server:** Express, SQLite, WebSocket
- **Port:** `4700` (configurable via `PORT`)

## Data & reset

All app data is stored in `server/data/dropforge.db`. To reset the instance, stop the app, delete that file (or the Docker volume), restart, and open `/setup/admin` again.

## Note

Automated drop farming may conflict with [Twitch's Terms of Service](https://www.twitch.tv/p/legal/terms-of-service/). Use at your own risk.
