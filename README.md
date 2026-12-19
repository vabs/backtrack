# Backtrack

A password-protected pain diary. The Node.js server checks the password before it sends the dashboard. It refuses to start if `BACKTRACK_PASSWORD` is missing or blank.

## Deploy on Coolify

1. Connect the repository and choose the [Dockerfile build pack](https://coolify.io/docs/applications/builds/dockerfile) with the repository root as the base directory. The container listens on port `3000`.
2. Set `BACKTRACK_PASSWORD` to a long, unique password in the application's runtime environment variables. Disable build-time access for this variable.
3. Configure an HTTPS domain. Keep the existing domain if possible so the browser can find your entries. Use the Coolify proxy without publishing the container port directly.
4. To keep sessions through redeploys, add a persistent Docker volume mounted at `/data`. The app runs as the unprivileged `node` user (UID 1000) and needs write access there. Without a volume, replacing the container signs everyone out.
5. Deploy and open the domain in a private window to check that the password prompt appears. Remove any old static deployment that still serves the diary.

Use one app instance. The volume holds the session database only. There is no need for a separate database service.

## Local development

Use Node.js 24.2 or newer. No package installation is required.

1. Copy `.env.example` to `.env` and fill in `BACKTRACK_PASSWORD`.
2. Run `npm start` and open http://127.0.0.1:3000. Serve the app with Node instead of opening the HTML file.
3. Run `npm test` to check authentication, expiration, sign-out, and session persistence.

## Sessions and privacy

Each successful login starts a fixed 48-hour session. Refreshing or using the app does not extend it. Open tabs lock at expiry. Re-entering the password in the same tab keeps unsaved edits. **Settings → Lock diary** ends this browser's session early. Changing the password and redeploying invalidates previous cookies on the next session check.

The browser stores an opaque session cookie. The server stores session identifiers and expiration times in SQLite. It limits failed logins to 10 per minute per connecting address. Behind a reverse proxy, several visitors can share that limit.

The password protects access to the dashboard. **Diary entries remain unencrypted in this browser's local storage** under `backtrack:v1`. Anyone with access to the browser profile may be able to read them. Locking the diary does not clear entries or encrypt backups.

Use **Save entry** to persist the selected calendar date. Unrecorded pain scores are distinct from zero. Export JSON before changing domains, protocols, ports, browsers, or devices. Import can merge new dates (existing dates win) or replace all entries after confirmation. Keep exported files private. Clearing browser storage can erase the diary.

## Disclaimer

This is a tracking tool, not a medical device or diagnostic service.
