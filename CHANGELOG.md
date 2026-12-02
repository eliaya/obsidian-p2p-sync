# Changelog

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
