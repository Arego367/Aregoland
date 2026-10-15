/**
 * Vault devices (597am, `13 Passwords Module.md` 13.8) — the browser extension
 * as a scoped, READ-ONLY own device of the password vault (ceo 597al, option B).
 *
 * WHY A TABLE OF ITS OWN. Every right a device has through its account hangs on
 * its row in `eudi_identity_link`: the pair rooms of device sync, recovery,
 * the AL-ID, the device lists others see, the child protection and some thirty
 * more paths, each reading „belongs to this anchor". A vault device must have
 * none of them. In its own table it is invisible to all of them at once — not
 * excluded thirty times, where the thirty-first would be forgotten (S12). It
 * appears exactly where this module puts it:
 *
 *   - the `vtrtc:` pair rooms (the vault feed, `src/app/lib/passwords/vault-feed.ts`),
 *     and only with a device of its own account;
 *   - the own devices' list (`/identity/list` → `vault_devices`), so they can
 *     feed it and remove it;
 *   - its own peer list (`/identity/vault-peers`), signed by itself.
 *
 * It never holds the EUDI hash nor the account secret: a FULL device registers
 * it (`/identity/link-vault`, signed by that device over the hash) and removes
 * it (`/identity/unlink-vault`).
 */

/** Create the table (idempotent). */
export function ensureVaultTable(db) {
  db.run(`CREATE TABLE IF NOT EXISTS vault_device (
    device_id TEXT PRIMARY KEY,
    eudi_hash TEXT NOT NULL,
    device_name TEXT,
    public_key_jwk TEXT NOT NULL,
    added_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT
  )`);
  db.run(`CREATE INDEX IF NOT EXISTS vault_device_by_anchor ON vault_device (eudi_hash)`);
}

function rows(res) {
  if (!res.length) return [];
  const { columns, values } = res[0];
  return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
}

/** The vault device with this id, or null. */
export function findVaultDevice(db, deviceId) {
  if (!db || !deviceId) return null;
  return rows(db.exec(
    `SELECT device_id, eudi_hash, device_name, public_key_jwk, added_by, created_at, last_seen_at
       FROM vault_device WHERE device_id = ? LIMIT 1`,
    [deviceId],
  ))[0] ?? null;
}

/** The anchor a vault device belongs to — only for the `vtrtc:` room gate. */
export function findVaultEudiHash(db, deviceId) {
  return findVaultDevice(db, deviceId)?.eudi_hash ?? null;
}

/** The account's vault devices, as the own full devices see them (no anchor in it). */
export function listVaultDevices(db, eudiHash) {
  if (!db || !eudiHash) return [];
  return rows(db.exec(
    `SELECT device_id, device_name, public_key_jwk, created_at, last_seen_at
       FROM vault_device WHERE eudi_hash = ? ORDER BY created_at`,
    [eudiHash],
  )).map((r) => ({
    device_id: r.device_id,
    device_name: r.device_name ?? '',
    public_key_jwk: safeJson(r.public_key_jwk),
    created_at: r.created_at,
    last_seen_at: r.last_seen_at ?? null,
    role: 'vault',
  }));
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * Register. Returns `null` on success, else the refusal reason:
 * `taken` — the id is already a device of some account (a person device or
 * another account's vault device).
 */
export function addVaultDevice(db, { eudiHash, deviceId, deviceName, publicKeyJwk, addedBy, now = new Date().toISOString() }) {
  const asPerson = db.exec(`SELECT 1 FROM eudi_identity_link WHERE device_id = ? LIMIT 1`, [deviceId]);
  if (asPerson.length && asPerson[0].values.length) return 'taken';
  const existing = findVaultDevice(db, deviceId);
  if (existing && existing.eudi_hash !== eudiHash) return 'taken';
  if (existing) {
    db.run(`UPDATE vault_device SET device_name = ?, last_seen_at = ? WHERE device_id = ?`, [deviceName ?? existing.device_name, now, deviceId]);
    return null;
  }
  db.run(
    `INSERT INTO vault_device (device_id, eudi_hash, device_name, public_key_jwk, added_by, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [deviceId, eudiHash, deviceName ?? '', JSON.stringify(publicKeyJwk), addedBy, now, now],
  );
  return null;
}

/** Remove; true when a row went. */
export function removeVaultDevice(db, eudiHash, deviceId) {
  if (!findVaultDevice(db, deviceId) || findVaultDevice(db, deviceId).eudi_hash !== eudiHash) return false;
  db.run(`DELETE FROM vault_device WHERE eudi_hash = ? AND device_id = ?`, [eudiHash, deviceId]);
  return true;
}

/** Account gone: its vault devices go with it. */
export function removeAllVaultDevices(db, eudiHash) {
  if (!db || !eudiHash) return;
  db.run(`DELETE FROM vault_device WHERE eudi_hash = ?`, [eudiHash]);
}

/**
 * The devices a vault device may feed from: the account's person devices that
 * are neither split off nor a storage node (the Nest does not run the feed).
 */
export function vaultPeerIds(db, deviceId) {
  const vault = findVaultDevice(db, deviceId);
  if (!vault) return null;
  db.run(`UPDATE vault_device SET last_seen_at = ? WHERE device_id = ?`, [new Date().toISOString(), deviceId]);
  return rows(db.exec(
    `SELECT device_id FROM eudi_identity_link
      WHERE eudi_hash = ? AND is_separated = 0 AND is_storage_device = 0`,
    [vault.eudi_hash],
  )).map((r) => r.device_id);
}

/** Room prefix of the vault feed — the only pair rooms a vault device may sit in. */
export const VAULT_ROOM_PREFIX = 'vtrtc:';
