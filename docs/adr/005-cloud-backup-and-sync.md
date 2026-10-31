# ADR-005: Cloud backup, restore and sync (direction for after 1.0)

Status: proposed (not implemented). Recorded before 1.0 so the 1.0 data model and
privacy promises leave room for it.

## Context

1.0 is local-only by design (ARCHITECTURE §10): no network, `connect-src 'none'`,
backups are files the user downloads, and the only thing that leaves the device is
the settings record through the browser's own `storage.sync`. Users of similar tools
expect, in this order: (1) a backup they cannot lose with the device, (2) restore on a
new machine, (3) live sync between machines. `storage.sync` cannot carry (1)–(3): its
quota (about 100 KB in total, 8 KB per item) is far below one workspace set.

## Options considered

- **A. User-owned cloud storage, client-side encrypted.** The extension writes the
  existing backup file to a folder the user owns (Google Drive "app data" folder,
  Dropbox app folder, OneDrive, or a WebDAV URL), encrypted on the device with a key
  derived from a user passphrase. Tabitat runs no server; the provider sees only
  ciphertext. Needs an optional host permission for the chosen provider's API,
  requested only when the user turns the feature on.
- **B. A Tabitat backend.** Accounts, a server, a privacy policy with data processing
  terms, and running costs. Contradicts the project's positioning; rejected.
- **C. Stretch `storage.sync`.** Chunking a compressed workspace set across items
  still hits the per-item and total quota for ordinary users; rejected.

## Decision (direction)

Pursue **A**, in two steps, each behind its own opt-in in Options › Sync:

1. **Cloud backup and restore** (first): upload the current backup file (format
   `tabitat-backup`, version 1) to the provider's app folder on a schedule and on
   demand; keep N versions; restore picks a version and goes through the existing
   import path (replace or merge, with the trash as the undo). Encryption:
   AES-GCM with a key derived from the passphrase (PBKDF2 or Argon2id via WebCrypto
   where available); the passphrase is never stored, only a verifier. Losing the
   passphrase loses the backups; the UI must say so.
2. **Record-level sync** (later): per-record last-write-wins using the fields that
   already exist (`rev`, `updatedAt`, trash `deletedAt` as tombstones), serialised
   through the worker's lanes like `settings-sync` today, with a per-device id and a
   per-record "last synced" marker so a device can tell its own unsynced edits from
   remote ones. Notes get keep-both on conflict (the dashboard already shows "changed
   elsewhere"), todos merge per item, workspaces and tabs are LWW per record.

## What 1.0 must keep stable for this

- Ids are UUIDs generated on the device (no sequential ids); never reuse them.
- Every synced record carries `updatedAt` and `rev`; the backup file version bumps on
  any shape change, with `validateBackup` kept backward compatible.
- Deletions are tombstoned through the trash (workspaces, links, replace-import
  archives). Gap to close before step 2: removing a tab inside `ws:tabs` is not
  tombstoned (the whole record is LWW); acceptable for step 1.
- The import path stays the single entry point for restores (validation, limits,
  quarantine), so a restore from the cloud is no more dangerous than a file import.

## Consequences

- The privacy promise changes only when the user opts in: PRIVACY.md and the store
  listing will need an "if you turn on cloud backup" section, an optional host
  permission per provider, and the CSP `connect-src` must list that provider only
  (never a wildcard). Remote code stays forbidden.
- A provider SDK is not bundled; the REST surface needed (list, upload, download,
  delete in an app folder) is small enough to call directly and keeps budgets intact.
- The trash's 30-day purge becomes a sync concern (a device offline for 31 days could
  resurrect a workspace); step 2 needs purged-tombstone retention or a "deleted
  before" watermark.
