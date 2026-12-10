// Lokaler Store des Nest-Geräts (Aufgabe 577c).
//
// Hält zweierlei lokal auf der eigenen Platte — NICHTS davon liegt je beim
// Server (eiserne Regel):
//  1. account  — die Konto-Bindung dieses Geräts: eudi_hash (Account-Anker),
//     Konto-Geheimnis (662 — der E2E-Schlüssel-Seed aus dem Kopplungs-Anker,
//     daraus rechnet der Byte-Empfang Bearer-Token + AES-Schlüssel), eigene
//     Aregoland-ID, Geräte-Name, Wolke-Modus ('storage'), gewähltes
//     Speicher-Backend + Limit. Das Konto-Geheimnis sieht der Server nie; es
//     bleibt lokal (Mode 0600 über das Daten-Verzeichnis). Dazu der
//     Konto-Rettungs-Tresor (867): Marke + verschlossener Umschlag, den dieses
//     Gerät selbst NICHT öffnen kann — er gehört dem EUDI-Inhaber.
//  2. objects  — der Index der hier gehaltenen Nest-Objekte (Schlüssel, Bereich,
//     Größe, Inhalts-Fingerabdruck). Dient der Auslastungs-Rechnung fürs
//     Speicher-Limit und ist die Grundlage fürs dopplungsfreie Annehmen
//     (Fingerabdruck; Schritt E). Der Byte-Inhalt liegt im Storage-Backend.
//
// Reines Sqlite (better-sqlite3, schon Daemon-Abhängigkeit) — kein neuer Fremd-Code.

import Database from 'better-sqlite3';
import { mkdirSync, chmodSync } from 'fs';
import { resolve } from 'path';
import { deriveNestByteMaterial, materialFromWire, materialToWire, nestVerifierFromToken, verifierOk } from './nest-byte-crypto.js';

export function openNestStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const path = resolve(dataDir, 'nest.db');
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000'); // zwei Prozesse auf nest.db (Pairing + Dienst) nicht hart abwerfen
  // 4307i: a deleted row's bytes are overwritten in the file, not left in a
  // free page (the plain names and hashes from before 4307h go that way).
  db.pragma('secure_delete = ON');
  // nest.db holds this Nest's byte key and account token (4307g: never the
  // account secret itself) — like identity.json readable by the owner only.
  try { chmodSync(path, 0o600); } catch {}

  db.exec(`
    CREATE TABLE IF NOT EXISTS account (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- Index der hier gehaltenen Nest-Objekte. Der Byte-Inhalt liegt im
    -- Storage-Backend (FS oder S3); hier nur Meta für Auslastung + Dedup +
    -- den Rückholweg (843: name/mime, damit die Liste zeigen kann, was auf dem
    -- Nest liegt — der Anzeige-Name reist nur E2E-verschlüsselt, nie im Klartext).
    CREATE TABLE IF NOT EXISTS objects (
      key          TEXT PRIMARY KEY,   -- Storage-Schlüssel
      area         TEXT NOT NULL,      -- 'photos' | 'videos' | 'documents'
      size_bytes   INTEGER NOT NULL,
      content_hash TEXT,               -- SHA-256 (hex) — Dopplungs-Schlüssel (Schritt E)
      name         TEXT,               -- Anzeige-Name (843, für die Rückhol-Liste)
      mime         TEXT,               -- MIME (843, für die Rückhol-Liste)
      stored_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_objects_area ON objects(area);
    CREATE INDEX IF NOT EXISTS idx_objects_hash ON objects(content_hash);

    -- 4307h: objects sealed at rest (core/src/formats/nest_rest.rs). The
    -- account's devices seal content, name, type, area and hash with keys this
    -- Nest never gets; here lies only what a host may see: the address (an
    -- HMAC it cannot turn back into a file), the sealed size, the hash of the
    -- sealed bytes (the held proof v2 is over it), the sealed meta as an
    -- opaque string, and whether the object stands on its own ("pinned" —
    -- else it lives only as long as a folder entry names it).
    CREATE TABLE IF NOT EXISTS rest_objects (
      addr       TEXT PRIMARY KEY,
      size_bytes INTEGER NOT NULL,
      ct_hash    TEXT NOT NULL,
      meta       TEXT,
      pinned     INTEGER NOT NULL DEFAULT 0,
      stored_at  TEXT NOT NULL
    );

    -- 4307p: the rest secret R the sealed objects' keys come from, wrapped
    -- under keys from the account secret — one row per account secret a
    -- device wrapped it under (kid). This Nest opens none of them. Never
    -- deleted: a device that comes back after a rotation still finds the
    -- wrap of the secret it knows.
    CREATE TABLE IF NOT EXISTS rest_wraps (
      kid        TEXT PRIMARY KEY,
      wrapped    TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Bestands-DBs (vor 843) haben die Spalten name/mime noch nicht — nachrüsten
  // (guarded; auf einer frischen DB wirft ALTER „duplicate column" → ignoriert).
  for (const col of ['name TEXT', 'mime TEXT']) {
    try { db.exec(`ALTER TABLE objects ADD COLUMN ${col}`); } catch { /* Spalte schon da */ }
  }

  // 4307g: a Nest from before 4307g kept the ACCOUNT SECRET here, and with it
  // every key of the account (card 10.64). Turn it into the two values this
  // Nest needs, then wipe it — overwritten on delete, the WAL truncated and
  // the file rebuilt, so no old page keeps it.
  const held = db.prepare(`SELECT value FROM account WHERE key = 'account_secret'`).get()?.value ?? null;
  if (held !== null) {
    if (held && !db.prepare(`SELECT value FROM account WHERE key = 'nest_byte_key'`).get()?.value) {
      const w = materialToWire(deriveNestByteMaterial(held));
      const put = db.prepare(`INSERT INTO account (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
      db.transaction(() => { put.run('nest_byte_key', w.nest_key); put.run('nest_auth_token', w.nest_auth); })();
    }
    wipeAccountSecret(db);
  }

  // 6116bn: the marks in memory, so a busy Nest does not write each request.
  const materialMarks = { v2: null, used: null };

  return {
    db,
    path,
    // ── Konto-Bindung ────────────────────────────────────────────────────────
    get(key) {
      return db.prepare(`SELECT value FROM account WHERE key = ?`).get(key)?.value ?? null;
    },
    set(key, value) {
      db.prepare(
        `INSERT INTO account (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).run(key, value == null ? '' : String(value));
    },
    isPaired() {
      return !!this.get('eudi_hash') && !!this.get('device_id');
    },
    loadAccount() {
      if (!this.isPaired()) return null;
      return {
        eudiHash: this.get('eudi_hash'),
        // 4307g: the two derived values (byte key + token), never the account
        // secret. null for a pairing from before 662 — then byte receive stays
        // off until paired again.
        material: this.loadMaterial(),
        // 2949f: when the secret held here came in by a rotation hand-over
        // (nest-rotation.js) — only a newer one may replace it. Empty after a
        // pairing: the pairing anchor carries no stamp.
        secretRotatedAt: this.get('account_secret_rotated_at') || null,
        deviceId: this.get('device_id'),
        deviceName: this.get('device_name') ?? '',
        cloudDeviceMode: this.get('cloud_device_mode') ?? 'storage',
        linkedAt: this.get('linked_at') ?? '',
      };
    },
    // 4307g: `material` (`{ key, authToken }`); an `accountSecret` (an app from
    // before 4307g, tests) is turned into it at once and not kept.
    saveAccount({ eudiHash, material, accountSecret, verifier = null, deviceId, deviceName, cloudDeviceMode, linkedAt }) {
      this.set('eudi_hash', eudiHash);
      const m = material ?? (accountSecret ? deriveNestByteMaterial(accountSecret) : null);
      this.saveMaterial(m);
      // 6116bm: an anchor with only the verifier — no material lies here at all.
      if (!m && verifierOk(verifier)) this.saveVerifier(verifier);
      this.set('account_secret_rotated_at', '');
      this.set('device_id', deviceId);
      this.set('device_name', deviceName ?? '');
      this.set('cloud_device_mode', cloudDeviceMode ?? 'storage');
      this.set('linked_at', linkedAt ?? new Date().toISOString());
    },

    /**
     * 2949f/4307g: the material of a newer account secret from a rotation
     * hand-over (nest-rotation.js). 6116bm: a v3 hand-over brings only the new
     * verifier — the old material goes (the removed device knew it).
     */
    saveRotatedMaterial(material, rotatedAt, verifier = null) {
      db.transaction(() => {
        this.saveMaterial(material);
        if (!material && verifierOk(verifier)) this.saveVerifier(verifier);
        this.set('account_secret_rotated_at', rotatedAt);
      })();
    },

    /** 4307g: the byte key + token held here, or null. */
    loadMaterial() {
      return materialFromWire(this.get('nest_byte_key'), this.get('nest_auth_token'));
    },
    saveMaterial(material) {
      const w = material ? materialToWire(material) : { nest_key: '', nest_auth: '' };
      this.set('nest_byte_key', w.nest_key);
      this.set('nest_auth_token', w.nest_auth);
      // 6116d: the verifier goes with every new token (pairing, rotation).
      this.saveVerifier(material ? nestVerifierFromToken(material.authToken) : null);
    },

    /**
     * 6116d: the public half of the key the account's devices sign with
     * (`Nest-Sig2`) — `{ x, y }` or null. A Nest from before keeps only its
     * token: the verifier is derived from it once and kept, so the token can
     * leave the disk (6116f) and v2 still checks.
     */
    loadVerifier() {
      let v = null;
      try { v = JSON.parse(this.get('nest_verifier') || 'null'); } catch { v = null; }
      if (verifierOk(v)) return v;
      const m = this.loadMaterial();
      if (!m) return null;
      v = nestVerifierFromToken(m.authToken);
      this.saveVerifier(v);
      return v;
    },
    saveVerifier(v) {
      this.set('nest_verifier', verifierOk(v) ? JSON.stringify({ x: v.x, y: v.y }) : '');
    },
    // ── 6116bn: the material leaves the disk (Aras 5927 point 5) ───────────
    // The Nest cannot tell the account's devices apart (Nest-Sig2 is one key
    // of the account), so the gate is what it can see: when the first request
    // in the envelope v2 came, and when a request last NEEDED the byte key or
    // the token (v1 sign-in, Bearer, envelope v1, the byte-key body layer, held
    // v1/v2, the old line frame). Quiet for MATERIAL_QUIET_MS after the first
    // v2 — or MATERIAL_LAST_MS after it whatever comes — the material goes.

    /** First v2 request seen (kept once). */
    noteV2(now = Date.now()) {
      if (materialMarks.v2 != null) return;
      const held = Number(this.get('v2_first_at') || 0);
      if (held > 0) { materialMarks.v2 = held; return; }
      materialMarks.v2 = now;
      this.set('v2_first_at', String(now));
    },
    /** A request needed the material — written at most once an hour. */
    noteMaterialUse(now = Date.now()) {
      if (materialMarks.used != null && now - materialMarks.used < MATERIAL_MARK_MS) return;
      materialMarks.used = now;
      this.set('material_used_at', String(now));
    },
    /** 'gone' | 'due' | 'held' (`at` = ms when it goes at the latest, or null before the first v2). */
    materialGate(now = Date.now()) {
      if (!this.loadMaterial() && !this.get('account_secret')) return { state: 'gone', at: null };
      const v2 = Number(this.get('v2_first_at') || 0);
      if (!(v2 > 0)) return { state: 'held', at: null };
      const used = Math.max(v2, Number(this.get('material_used_at') || 0));
      const at = Math.min(v2 + MATERIAL_LAST_MS, used + MATERIAL_QUIET_MS);
      return { state: now >= at ? 'due' : 'held', at };
    },
    /**
     * The byte key, the token and any account secret go for good — the
     * verifier stays (v2 checks with it). Overwritten on delete
     * (`secure_delete`), the WAL truncated, the file rebuilt.
     */
    dropMaterial() {
      if (!this.loadVerifier()) return false;
      db.transaction(() => {
        db.prepare(`DELETE FROM account WHERE key IN ('nest_byte_key', 'nest_auth_token', 'account_secret')`).run();
        this.set('material_dropped_at', String(Date.now()));
      })();
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.exec('VACUUM');
        db.pragma('wal_checkpoint(TRUNCATE)');
      } catch { /* the rows are gone; the file is rebuilt next time */ }
      return true;
    },

    // ── Konto-Rettung (867): der E2E-verschlossene Tresor ────────────────────
    // Zwei Werte, beide aus dem EUDI-NACHWEIS des Besitzers abgeleitet — den
    // dieses Gerät nie sieht:
    //   recovery_id   Zugriffs-Marke. Nur wer sie vorweisen kann, bekommt den
    //                 Tresor ausgehändigt. Aus ihr lässt sich der Nachweis nicht
    //                 zurückrechnen (PBKDF2+HKDF, siehe src/app/auth/eudi-recovery.ts).
    //   recovery_blob Der verschlossene Tresor (AES-GCM mit dem zweiten,
    //                 abgeleiteten Wert). DIESES GERÄT KANN IHN NICHT ÖFFNEN —
    //                 es hält nur den Umschlag. Genau das ist die Bedingung:
    //                 „Nur der EUDI-Inhaber entsperrt."
    // Der eudi_hash daneben taugt dafür NICHT — er liegt hier ja im Klartext.
    saveRecoveryVault({ recoveryId, sealed }) {
      this.set('recovery_id', recoveryId);
      this.set('recovery_blob', sealed);
      this.set('recovery_at', new Date().toISOString());
    },
    loadRecoveryVault() {
      const recoveryId = this.get('recovery_id');
      const sealed = this.get('recovery_blob');
      if (!recoveryId || !sealed) return null;
      return { recoveryId, sealed, storedAt: this.get('recovery_at') || '' };
    },
    clearRecoveryVault() {
      this.set('recovery_id', '');
      this.set('recovery_blob', '');
      this.set('recovery_at', '');
    },

    // ── Objekt-Index (Auslastung + Dedup + Rückhol-Liste) ────────────────────
    upsertObject({ key, area, sizeBytes, contentHash, name, mime }) {
      // COALESCE beim Update: fehlt name/mime bei einem späteren Annehmen
      // (z.B. Dedup ohne Header), bleibt der schon bekannte Wert erhalten —
      // ein einmal gespeicherter Anzeige-Name wird nicht auf null zurückgesetzt.
      db.prepare(
        `INSERT INTO objects (key, area, size_bytes, content_hash, name, mime, stored_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           area = excluded.area,
           size_bytes = excluded.size_bytes,
           content_hash = excluded.content_hash,
           name = COALESCE(excluded.name, objects.name),
           mime = COALESCE(excluded.mime, objects.mime)`
      ).run(
        String(key), String(area), Number(sizeBytes) || 0, contentHash ?? null,
        name ?? null, mime ?? null, new Date().toISOString(),
      );
    },
    deleteObject(key) {
      db.prepare(`DELETE FROM objects WHERE key = ?`).run(String(key));
    },
    // ── 4307i: the plain rows from before 4307h, resealed by the devices ─────
    /** Every plain row of one content goes (all its keys). */
    /** 4307s: the storage keys of plain rows without a content hash. */
    listHashlessKeys() {
      return db.prepare(`SELECT key FROM objects WHERE content_hash IS NULL`).all().map((r) => r.key);
    },
    deleteObjectsByHash(contentHash) {
      db.prepare(`DELETE FROM objects WHERE content_hash = ?`).run(String(contentHash));
    },
    /** What is still plain here: `{ objects, files, folders, contents }`. */
    legacyCounts() {
      // 4307s: a count that cannot be read is no count — null, and the plain
      // routes stay open (fail closed), never „empty".
      const n = (sql) => { try { return db.prepare(sql).get().n; } catch { return null; } };
      return {
        objects: n('SELECT COUNT(DISTINCT content_hash) AS n FROM objects'),
        // every plain row, also one without a content hash (from before 843:
        // never retrievable, but its bytes are plaintext all the same)
        rows: n('SELECT COUNT(*) AS n FROM objects'),
        hashless: n('SELECT COUNT(*) AS n FROM objects WHERE content_hash IS NULL'),
        files: n('SELECT COUNT(*) AS n FROM folder_entries'),
        folders: n('SELECT COUNT(*) AS n FROM folders'),
        // distinct plain contents, whether kept on their own or as folder files
        contents: n('SELECT COUNT(*) AS n FROM (SELECT content_hash AS h FROM objects WHERE content_hash IS NOT NULL UNION SELECT hash FROM folder_entries)')
          || n('SELECT COUNT(DISTINCT content_hash) AS n FROM objects'),
      };
    },
    /** Once nothing plain is left, the plain routes close for good. */
    legacyClosed() {
      return db.prepare(`SELECT value FROM account WHERE key = 'legacy_closed'`).get()?.value === '1';
    },
    closeLegacyIfEmpty() {
      if (this.legacyClosed()) return true;
      const c = this.legacyCounts();
      if ([c.rows, c.files, c.folders].some((v) => v !== 0)) return false;
      db.prepare(`INSERT INTO account (key, value) VALUES ('legacy_closed', '1') ON CONFLICT(key) DO UPDATE SET value = '1'`).run();
      // The last plain row went: no WAL frame and no free page keeps one.
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.exec('VACUUM');
        db.pragma('wal_checkpoint(TRUNCATE)');
      } catch { /* the rows are gone either way; the file is rebuilt next time */ }
      return true;
    },
    /**
     * The resealing lease (4307i): one device of the account at a time moves
     * the plain objects. Taken when free, run out, or held by the same device.
     * Returns `{ ok, holder, until }`.
     */
    takeLegacyLease(device, ttlMs, now = Date.now()) {
      return db.transaction(() => {
        const row = db.prepare(`SELECT value FROM account WHERE key = 'legacy_lease'`).get();
        let held = null;
        try { held = row ? JSON.parse(row.value) : null; } catch { held = null; }
        if (held && held.device !== device && Number(held.until) > now) return { ok: false, holder: held.device, until: held.until };
        const until = ttlMs > 0 ? now + ttlMs : 0;
        db.prepare(`INSERT INTO account (key, value) VALUES ('legacy_lease', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
          .run(JSON.stringify({ device, until }));
        return { ok: true, holder: device, until };
      })();
    },
    hasObject(key) {
      return !!db.prepare(`SELECT 1 FROM objects WHERE key = ?`).get(String(key));
    },
    /** Der Inhalts-Fingerabdruck, unter dem die Bytes dieses Schlüssels liegen. */
    getObjectHash(key) {
      return db.prepare(`SELECT content_hash FROM objects WHERE key = ?`).get(String(key))?.content_hash ?? null;
    },
    /** Existiert schon ein Objekt mit diesem Inhalts-Fingerabdruck? (Dedup, Schritt E) */
    hasHash(contentHash) {
      if (!contentHash) return false;
      return !!db.prepare(`SELECT 1 FROM objects WHERE content_hash = ?`).get(String(contentHash));
    },
    // ── 4307p: the wrapped rest secret ──────────────────────────────────────
    /** Every wrap, oldest first: `{ kid, wrapped }`. */
    listRestWraps() {
      return db.prepare('SELECT kid, wrapped FROM rest_wraps ORDER BY created_at, kid').all();
    },
    /**
     * One wrap in. `create` = the device made R just now: taken only while
     * no wrap lies here (two devices meeting a fresh Nest at once agree on
     * the first R). Without `create` it is a further wrap of the R already
     * here, taken only when one lies here. A kid already held keeps its
     * first wrap. Returns 'added' | 'kept' | 'exists' | 'none' | 'full'.
     */
    addRestWrap({ kid, wrapped, create }) {
      return db.transaction(() => {
        const count = db.prepare('SELECT COUNT(*) AS n FROM rest_wraps').get().n;
        if (create && count > 0) return 'exists';
        if (!create && count === 0) return 'none';
        if (db.prepare('SELECT 1 FROM rest_wraps WHERE kid = ?').get(String(kid))) return 'kept';
        if (count >= 256) return 'full';
        db.prepare('INSERT INTO rest_wraps (kid, wrapped, created_at) VALUES (?, ?, ?)').run(String(kid), String(wrapped), new Date().toISOString());
        return 'added';
      })();
    },

    // ── 4307h: sealed objects (rest_objects) ─────────────────────────────────
    /** One sealed object in (or its meta/pin updated). `meta` null keeps the held one. */
    upsertRestObject({ addr, sizeBytes, ctHash, meta, pinned }) {
      db.prepare(
        `INSERT INTO rest_objects (addr, size_bytes, ct_hash, meta, pinned, stored_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(addr) DO UPDATE SET
           size_bytes = excluded.size_bytes,
           ct_hash = excluded.ct_hash,
           meta = COALESCE(excluded.meta, rest_objects.meta),
           pinned = MAX(rest_objects.pinned, excluded.pinned)`
      ).run(String(addr), Number(sizeBytes) || 0, String(ctHash), meta ?? null, pinned ? 1 : 0, new Date().toISOString());
    },
    /** The row of a sealed object, or null. */
    getRestObject(addr) {
      const r = db.prepare(`SELECT addr, size_bytes, ct_hash, meta, pinned, stored_at FROM rest_objects WHERE addr = ?`).get(String(addr));
      return r ? { addr: r.addr, sizeBytes: r.size_bytes, ctHash: r.ct_hash, meta: r.meta ?? null, pinned: !!r.pinned, storedAt: r.stored_at } : null;
    },
    hasAddr(addr) {
      return !!addr && !!db.prepare(`SELECT 1 FROM rest_objects WHERE addr = ?`).get(String(addr));
    },
    /** A device that keeps the object on its own (not only as a folder file) pins it. */
    pinRestObject(addr) {
      db.prepare(`UPDATE rest_objects SET pinned = 1 WHERE addr = ?`).run(String(addr));
    },
    setRestMeta(addr, meta) {
      if (meta) db.prepare(`UPDATE rest_objects SET meta = ? WHERE addr = ?`).run(String(meta), String(addr));
    },
    deleteRestObject(addr) {
      db.prepare(`DELETE FROM rest_objects WHERE addr = ?`).run(String(addr));
    },
    /** Every sealed object for the list (GET /nest/objects), newest first. */
    listRestObjects() {
      return db.prepare(`SELECT addr, size_bytes, meta, stored_at FROM rest_objects ORDER BY stored_at DESC`).all()
        .map((r) => ({ addr: r.addr, sizeBytes: r.size_bytes, meta: r.meta ?? '', storedAt: r.stored_at }));
    },
    /** Count + sealed bytes of the sealed objects (the host's whole view of them). */
    restUsage() {
      const r = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM rest_objects`).get();
      return { count: r.count, bytes: r.bytes };
    },

    /**
     * Physische Gesamt-Auslastung in Bytes. Die Bytes sind inhalts-adressiert
     * (ein Blob je Fingerabdruck), darum zählt jeder distinkte `content_hash` nur
     * EINMAL — zeigen mehrere Schlüssel auf denselben Inhalt (Dedup), liegt er
     * physisch nur einmal auf der Platte. Objekte ohne Hash (Altfall) zählen je
     * Eintrag.
     */
    totalUsedBytes() {
      const distinct = db.prepare(
        `SELECT COALESCE(SUM(size_bytes), 0) AS s FROM (
           SELECT MIN(size_bytes) AS size_bytes FROM objects WHERE content_hash IS NOT NULL GROUP BY content_hash
         )`
      ).get().s;
      const noHash = db.prepare(
        `SELECT COALESCE(SUM(size_bytes), 0) AS s FROM objects WHERE content_hash IS NULL`
      ).get().s;
      // 4307h: sealed objects count with their sealed size (one row per address).
      const sealed = db.prepare(`SELECT COALESCE(SUM(size_bytes), 0) AS s FROM rest_objects`).get().s;
      return distinct + noHash + sealed;
    },
    /**
     * Liste der gehaltenen Objekte für den Rückholweg (843) — optional auf einen
     * Bereich gefiltert. `hash` ist der Inhalts-Fingerabdruck (der Rückhol-
     * Schlüssel); name/mime dienen nur der Anzeige (reisen E2E-verschlüsselt).
     * Neueste zuerst.
     */
    listObjects(area = null) {
      const rows = area
        ? db.prepare(
            `SELECT key, area, size_bytes, content_hash, name, mime, stored_at
             FROM objects WHERE area = ? ORDER BY stored_at DESC`
          ).all(String(area))
        : db.prepare(
            `SELECT key, area, size_bytes, content_hash, name, mime, stored_at
             FROM objects ORDER BY stored_at DESC`
          ).all();
      return rows
        .map((r) => ({
          // NUR über den content_hash rückholbar (der Blob liegt unter dem
          // Fingerabdruck, `getByHash` löst darüber auf). Ein Altfall ohne
          // content_hash ist NICHT holbar → leerer Hash → fällt unten raus
          // (nicht auf `key` ausweichen, sonst stünde er in der Liste, würde beim
          // Zurückholen aber 404en).
          hash: /^[0-9a-f]{64}$/.test(r.content_hash || '') ? r.content_hash : '',
          area: r.area,
          sizeBytes: r.size_bytes,
          name: r.name ?? '',
          mime: r.mime ?? '',
          storedAt: r.stored_at,
        }))
        .filter((o) => o.hash !== '');
    },
    /** Auslastung je Bereich (für den Sicher-Status). */
    usageByArea() {
      const rows = db.prepare(
        `SELECT area, COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM objects GROUP BY area`
      ).all();
      const out = {};
      for (const r of rows) out[r.area] = { count: r.count, bytes: r.bytes };
      return out;
    },
    close() {
      try { db.close(); } catch {}
    },
  };
}

/** 6116bn: no request needed the material this long after the first v2 → it goes. */
export const MATERIAL_QUIET_MS = 7 * 24 * 60 * 60 * 1000;
/** 6116bn: at the latest this long after the first v2 (a device not updated by then needs an app update). */
export const MATERIAL_LAST_MS = 30 * 24 * 60 * 60 * 1000;
/** 6116bn: how often the „material used" mark is written at most. */
export const MATERIAL_MARK_MS = 60 * 60 * 1000;

/**
 * 4307g: removes the account secret from nest.db for good: SQLite overwrites
 * the freed bytes (`secure_delete`), the WAL is checkpointed and truncated,
 * and VACUUM rebuilds the file so no free page holds an old copy.
 */
export function wipeAccountSecret(db) {
  db.pragma('secure_delete = ON');
  db.prepare(`DELETE FROM account WHERE key = 'account_secret'`).run();
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.exec('VACUUM');
  db.pragma('wal_checkpoint(TRUNCATE)');
}
