# Changelog

## 0.3.5 — 2026-12-08

### Changed
- Timers use `window.setTimeout` and friends, so they keep working when the plugin runs in a popout window.
- The English README is now `README.md`; the Japanese one moved to `README.ja.md`.
- Release assets carry a GitHub build provenance attestation; check one with `gh attestation verify main.js --repo <owner>/<repo>`.

## 0.3.4 — 2026-12-08

### Fixed
- A device catching up downloaded the content of every retained version of every file before it wrote anything, so a vault with a large, often rewritten file (such as a plugin's cache under the config folder) kept a new device at "Syncing" for hours. A device now asks only for the content its vault needs: the current version of each file, the last content of a deleted file (so it can be restored), and the common ancestor of a note edited on two devices (so it still merges). Older versions still appear in the file history; their content stays on the devices that hold it.
- The mailbox likewise uploads content only for current versions, so answering a new device's request no longer copies the whole history to the relay.
- Paths matched by `.syncignore` are no longer fetched.

### Upgrade
- Install on every device. A device on 0.3.3 or older still sends what it is asked for, so updating the device that is catching up is what makes its first sync short.
- If a plugin rewrites a large cache file in the config folder, add it to `.syncignore`; history already recorded for it stays until `retentionDays` expires it.

## 0.3.3 — 2026-12-08

### Fixed
- Both devices could show "Syncing" forever, with no error, while nothing synced and the mailbox stayed empty. A data channel can stay open on a connected link while its send buffer never drains; a send waiting for it held up the whole sync engine, and with it scans, mailbox imports and replies to the other device. A channel whose buffer makes no progress for 30 seconds is now closed, logged in the console, and the link is rebuilt. A channel stuck closing also counts as lost.

### Upgrade
- Install on every device: either side of a link can be the one whose channel stalls.

## 0.3.2 — 2026-12-04
- `scripts/deploy-prod-append.sh` health-checks `DEPLOY_URL` from the git-ignored `.env` when it is set, such as a custom domain, instead of the workers.dev URL. `--url` still wins.

## 0.3.1 — 2026-12-04

### Added
- A "Rooms" page in the relay dashboard lists the vault and every share by name, with its devices, mailbox and last activity. The admin can rename a room; an empty name hands naming back to the devices.
- Pending devices show which vault or share they want to join, and the Devices page can be filtered by room.

### Changed
- When joining a room, the plugin tells the relay whether it is the vault or a share, and the share's name. The relay stores the name encrypted with its own key and shows it in the dashboard. The mailbox never receives it.

### Upgrade
- Deploy the relay to apply the new `rooms` migration. Older plugins still connect; their rooms show as unnamed.
- Older relays ignore the new parameters.

## 0.3.0 — 2026-12-02

### Added
- Shared folders: share one folder, or the whole vault, with other people's devices through your relay. Each share has its own key and room, and members can store it under a different local folder name.
- Invite links (`obsidian://peer-vault-sync-share?…`) and a "Shared folders" section in the settings to share, invite, join, re-key and leave.
- Path checks on every room: revisions with empty, `.` or `..` segments are never written, and shares also refuse `\` and `:`.

### Changed
- The vault room no longer syncs folders that belong to a share. Share rooms never sync the config folder or other dot-folders, so collaborators never receive `data.json` or your keys.
- Renaming a shared folder in Obsidian updates the share. A share whose folder is missing stops instead of sending deletes.
- The ribbon icon and status bar show the worst status across all rooms.

### Upgrade
- Update every device before creating a share. Older versions drop `shares` from `data.json` and sync that loss to your other devices.
- The relay needs no update. Each device must be approved again in each share's room.

## 0.2.5 — 2026-12-01
- Add production deploy scripts.

## 0.2.4 — 2026-11-29
- Sign in to the dashboard with Cloudflare Access.

## 0.2.3 — 2026-11-29
- Keep the vault's settings when a new device joins.

## 0.2.2 — 2026-11-25
- Shorten the READMEs.

## 0.2.1 — 2026-11-20
- Prepare for the Obsidian community directory.

## 0.2.0 — 2026-11-19
- Add notice settings.

## 0.1.1 — 2026-11-19
- Write un-ignored files at the next sync.

## 0.1.0 — 2026-11-19
- Add `.syncignore` rules.
