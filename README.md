# Peer Vault Sync

**English** | [日本語](README.ja.md) | [繁體中文](README.zh-TW.md) | [简体中文](README.zh-CN.md)

Sync a whole Obsidian vault between your own devices: notes, attachments, and the `.obsidian` folder (themes, plugins, settings). Devices talk directly over WebRTC when they are online together; otherwise they hand off end-to-end encrypted "mailbox" bundles through a self-hosted relay on Cloudflare Workers.

- `plugin/`: the Obsidian plugin (`peer-vault-sync`).
- `relay/`: the Worker (Durable Object, D1, R2), the admin dashboard (`relay/web/`) and the UI strings (`relay/locales/`).

## Features

- Syncs the whole vault, including hidden folders, on desktop and mobile.
- End-to-end encryption. The relay never sees note content, file paths or keys; the one exception is a share's name, see the security model.
- Concurrent edits to Markdown are three-way merged. Overlapping edits and non-text files take the newest version, and the other stays in history.
- Per-file history (compare, restore, restore deleted files).
- Ignore rules in gitignore format (`.syncignore`).
- Shared folders: sync one folder, or the whole vault, with other people, each share under its own key.
- A dashboard to approve and revoke devices, change settings, read the audit log and add UI languages.

## Install the plugin

- **From Community plugins**: Settings > Community plugins > Browse, search for "Peer Vault Sync".
- **Manually:** put `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/eliaya/obsidian-p2p-sync/releases/latest) in `<vault>/.obsidian/plugins/peer-vault-sync/`, then enable it.

Requires Obsidian 1.8.7 or newer. Back up your vault before the first sync.

## Deploy the relay

### Option A: one click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/eliaya/obsidian-p2p-sync/tree/main/relay)

1. Generate the secrets (needs Node.js):
   ```sh
   node -e "console.log('DB_ENC_KEY:',require('crypto').randomBytes(32).toString('base64'))"
   ```
   Save `DB_ENC_KEY` in a password manager. If it is lost, the encrypted database columns can never be read again.
2. Click the button, sign in to Cloudflare and connect GitHub.
3. Paste `DB_ENC_KEY` and deploy.
4. Set up [dashboard sign-in](#dashboard-sign-in-cloudflare-access).

Later pushes to the new repository redeploy automatically. If the build log shows a D1 migration permission error, give the Workers Builds API token "D1 Edit", or run `npx wrangler d1 migrations apply DB --remote` once and retry.

### Option B: from your computer

Needs Node.js 22.12 or newer and a clone of this repository.

1. Create a Cloudflare API token with Edit permission for Workers Scripts, D1 and Workers R2 Storage.
2. Run `cp relay/.env.example relay/.env` and set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (git-ignored).
3. Set up and deploy:
   ```sh
   cd relay
   npm install
   npm run setup          # creates D1, R2 and secrets; --dry-run only lists them
   npm run deploy:local   # build, typecheck, test, migrate, deploy, check /health
   ```
   Then set up dashboard sign-in (below).

## Dashboard sign-in (Cloudflare Access)

The dashboard has no password of its own: Cloudflare Access emails you a one-time PIN, and the Worker checks the Access token on every admin call. Devices are not affected.

1. In the Cloudflare dashboard, open Zero Trust and create your organization (choose a team name). The Free plan is enough, but onboarding still asks for payment details.
2. Zero Trust > Integrations > Identity providers > Add > **One-time PIN**.
3. Zero Trust > Access controls > Applications > Add > **Self-hosted**. Destination: the Worker's hostname with the path `api/admin/*` (for example `peer-vault-relay.<account>.workers.dev/api/admin/*`). Policy: **Allow**, Include **Emails** = your address.
4. Copy the application's **AUD tag** (Additional settings) and set two secrets on the Worker (or under Settings > Variables and Secrets, type Secret):
   ```sh
   cd relay
   npx wrangler secret put ACCESS_TEAM_DOMAIN   # <team>.cloudflareaccess.com
   npx wrangler secret put ACCESS_AUD           # AUD tag
   ```
5. Open the Worker URL and select "Sign in with Cloudflare Access".

- Protect only `/api/admin/*`. Do **not** turn on the Access switch on the Worker itself: it covers every path and blocks the devices' WebSocket connections.
- Never use `Login Methods: One-time PIN` as an Include rule: it lets anyone with an email address in.
- Until both secrets are set, every admin call is refused (`access_not_configured`). If the application does not accept the `workers.dev` hostname, add a Custom Domain to the Worker and use that.
- **Upgrading from the admin token:** the dashboard stays locked until steps 1–4 are done; devices keep syncing. The old `ADMIN_TOKEN_HASH` secret is unused and can be deleted.

## First use

1. Sign in to the dashboard. Under Settings you can add TURN credentials (Cloudflare Realtime) for strict networks (optional).
2. On the first device, enter the relay URL in the plugin settings and select "Create vault key".
3. In the dashboard, set the `pending` device to `active`.
4. On the first device select "Show setup code", paste it under "Join an existing vault" on the other device (or use the link or QR code), then approve it in the dashboard.

A new device such as an iPhone only needs an empty vault with this plugin installed from Community plugins: `.obsidian` (themes, plugins, settings) arrives with the first sync, so nothing has to be copied by hand. The vault's existing settings win over the new device's defaults. Restart Obsidian afterwards to load the plugins that arrived.

Commands: Sync now, Show sync status, View file history, Restore a deleted file.

## Shared folders

Share one folder, or the whole vault, with other people through your relay. Each share has its own key and room, so the people you invite never get your vault key, your settings folder or anything outside the share.

1. Update the plugin on every device involved first. Older versions drop the list of shares from the plugin settings, and that loss then syncs to your other devices.
2. In the plugin settings under "Shared folders", enter the folder path (for example `Projects/Team`, or `/` for the whole vault) and select "Share". Your other devices join the share by themselves.
3. Select "Invite" and send the invite to the other person. They paste it under "Join a shared folder" and choose a folder in their own vault; its name does not have to match yours.
4. Approve each new device in the dashboard, your own included. Every device is approved once per share, with a separate fingerprint for each share, shown in the share's row while it waits. The dashboard's Rooms page lists the vault and each share by name, and a waiting device shows which one it wants to join.

- Every member can read, change and delete everything in the share. Revisions are not signed, so members must trust each other. A deleted or overwritten file can be restored from its history.
- Hidden folders (names starting with a dot, such as `.obsidian`) never sync through a share. A share's `.syncignore` sits at the top of the shared folder. With the whole vault shared, your vault key syncs only the settings folder between your own devices.
- To remove someone, revoke their devices in the dashboard, then replace the share's key (the key icon) and send the new invite to everyone who stays. They join it into the same folder. Files the removed person already has stay with them.
- Renaming a shared folder in Obsidian is followed on all your devices. If the folder is moved or deleted outside Obsidian, the share stops with "folder not found" and sends no deletions: move the folder back, or leave the share.
- Each share is its own room: every member's devices count towards `max_peers_per_room` (default 8) and the mailbox quota. Raise both in the dashboard for larger groups, because every existing device answers a new device's first catch-up.
- When two members change the same non-Markdown file at once, the newer modification time wins, so a wrong clock on one device can decide.

## Security model

- **Encrypted:** note content, file paths and WebRTC signalling. The vault key never leaves your devices.
- **Visible to the relay:** room hash, device public keys and IPs, connection times, bundle sizes and times, whether each room is a vault or a share, and the labels and settings you enter in the dashboard. A share's name is visible too: the plugin tells the relay when it connects, and by default it is the folder path the share was created from, or the vault's name for a whole-vault share. The relay stores it encrypted with its own key and shows it in the dashboard; to keep it private, share a folder with a meaningless name.
- **The vault key is the access key.** Treat the setup code, QR code and link like a password. Revoking a device does not revoke the key, so if a device is lost, generate a new vault key and pair every device again.
- Mailbox bundles stay in R2 until every device has fetched them or they expire (default 30 days). The dashboard is behind Cloudflare Access; the relay stores no admin password.

## Network use disclosure

After sync is configured, the plugin connects only to:

1. Your relay (your own Cloudflare Worker): signalling, mailbox, UI languages, connection test.
2. Your other devices, directly over WebRTC.
3. Cloudflare STUN (`stun.cloudflare.com`), to find a direct route.
4. Cloudflare TURN, only if you enable it in the dashboard.

There is no telemetry or analytics. The plugin needs no account or payment; the relay needs your own Cloudflare account.

## Local development

Run `npm install` in `relay/`, `relay/web/` and `plugin/` (Node.js 22.12 or newer).

```sh
# relay
cd relay
printf 'DB_ENC_KEY=%s\n' "$(openssl rand -base64 32)" > .dev.vars
npm run db:migrate:local
npm run dev            # http://localhost:8787 (dashboard sign-in needs Cloudflare Access, so only when deployed)
npm test && npm run typecheck

# dashboard
cd relay/web && npm run build   # writes ../public

# plugin
cd plugin
npm run build          # produces main.js
npm test && npm run e2e
```

**Release:** update the version in `manifest.json`, `versions.json` and `plugin/package.json`, then push a matching tag (for example `0.2.1`, no `v`). GitHub Actions publishes it.

## Known limitations

- iOS cannot sync in the background. `RTCPeerConnection` support is not yet confirmed on a real device; without it, that device syncs through the mailbox only.
- Not supported: a `.git` repository, headless devices, live co-editing (shared folders sync whole files when they are saved), read-only members, multiple admins, automatic vault key rotation.

## License

GPL-3.0-only ([LICENSE](LICENSE)). The dashboard is based on [satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin) (MIT); see `relay/web/NOTICE.md`.
