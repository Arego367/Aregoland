// Nest-Abgleich-Speicher (Aufgabe 717, Welle D) — das Nest als Daten-Drehscheibe.
//
// Hält die Töpfe des gemeinsamen Daten-Verteilers (`src/app/lib/sync-engine.ts`)
// GENERISCH: pro Eintrag nur (pot, id, updated_at, origin, payload) plus eine
// monotone Sequenz — KEINE Domänen-Logik im Daemon. Die Geräte des Besitzers
// pushen jede Änderung direkt hierher (HTTP, byte-server.js) und holen sich
// Deltas ab („was kam seit Sequenz X?"); das Nest ist immer online und damit die
// stabile Drehscheibe. Merge = Last-Write-Wins über `updated_at` (wie die
// Engine), Löschungen über Lösch-Notizen (Tombstones) mit demselben Lösch-Bias.
//
// EISERNE REGEL bleibt erfüllt: dieser Speicher liegt auf dem EIGENEN Gerät des
// Nutzers (dem Nest), nie beim Aregoland-Server. Die Payloads kommen als
// Klartext-JSON an (der HTTP-Umschlag ist E2E-verschlüsselt, byte-server.js
// entschlüsselt als vertrautes Konto-Gerät) und liegen hier wie auf jedem
// anderen eigenen Gerät lokal (nest.db, Mode 0600).
//
// Reines better-sqlite3 (schon Daemon-Abhängigkeit) — kein neuer Fremd-Code.
//
// 4307j — SEALED AT REST (core/src/formats/nest_rest.rs „sync store"; card 10
// 10.64). The Nest may run on a rented server: it must learn nothing of the
// pots. So the account's devices send every entry sealed with a key from the
// Nest's rest secret R (never here): `pot` and `id` are HMAC tags, the entry
// — its real pot, id, origin and content — is `item = { v: 2, s: <sealed> }`,
// bound to its row (the AAD carries the row's pot and id fields). What stays
// clear is `updatedAt`: the Nest still merges last-write-wins and keeps the
// deletion notes, exactly as before, without knowing what it merges. A remove
// carries the sealed {pot, id} too (`meta` of its deletion note), so a device
// that pulls it can tell which entry went.
// The one pot the Nest itself reads, `delivery_order` (nest-carrier.js), keeps
// its name and a small clear `carrier` part beside the sealed entry: target,
// carry (already sealed to the target), triesUntil, attemptsBy.
// Rows from before stay readable for an app from before only (a pull without
// `v=2`) until a device of the account resealed them and says so
// (`dropPlain`); a push of plaintext is refused (`sealedOnly`).

// 5706 — A CHILD'S PLACE on a guardian's Nest (plan 5593c, card 10.80). The
// guardian is root on the host and reads nest.db. There every row but the
// carrier's stands under one pot field, `child` (CHILD_POT): the rows cannot
// be grouped by pot, so no count of contacts or appointments shows. The clear
// stamps keep the hour only (CHILD_STAMP_MS, as the place's file times); the
// exact one is sealed inside, the devices merge on it. Within one hour the
// later arrival wins here; a device that holds a newer copy than the one it
// pulls pushes its own again (nest-sync-bridge.ts). The sequence counts on
// from 1 instead of the clock. A push of the owner's form (a pot tag) is
// refused (`child_place`): the device seals it again in the child's form.
// Rows of the owner's form found when the place opens go once, with a new
// store id — the devices start from the beginning and push their whole stand.

// 5719 — THE COUNT at a child's place. Still the number of rows under the
// child's pot would tell how much the child keeps. So it stands at a multiple
// of CHILD_ROW_BUCKET (as the child's contact register keeps 1000 rows, 5673):
// the Nest only counts (rows and deletion notes under `child`) and says in
// every sync answer how many are missing to the next multiple (`fill`); a
// device of the child pushes that many filler rows, sealed and padded like any
// entry (nest-sync-bridge.ts), and drops them when it opens a pull. The Nest
// cannot tell a filler from an entry and keeps no note of which is which.

import { randomUUID } from 'crypto';

/** 5706: the one pot field of every row at a child's place (core nest_seal.rs CHILD_POT). */
export const CHILD_POT = 'child';
/** 5706: the carrier's pot keeps its name everywhere (nest-carrier.js). */
const CARRIER_POT = 'delivery_order';
/** 5706: a child's place keeps its clear stamps to the start of the hour. */
export const CHILD_STAMP_MS = 60 * 60 * 1000;
/** 5719: rows under the child's pot stand at a multiple of this (fillers make it up). */
export const CHILD_ROW_BUCKET = 256;
const floorHour = (ms) => Math.floor(ms / CHILD_STAMP_MS) * CHILD_STAMP_MS;

/** Lösch-Notizen verfallen wie in der App nach 180 Tagen (device-sync-tombstones). */
const TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
/** 2949f: at most this many changes per pull answer; `more: true` says there is a next page. */
export const PULL_PAGE_MAX = 2000;
/** 2949f: a stamp further ahead than this is a wrong clock, not a date. */
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000;

/** 4307j: an entry sealed on the device (`{ v: 2, s, carrier? }`). */
export function isSealedEntry(item) {
  return !!item && typeof item === 'object' && item.v === 2 && typeof item.s === 'string'
    && item.s.length >= 40 && item.s.length <= 6 * 1024 * 1024 && /^[A-Za-z0-9+/]+={0,2}$/.test(item.s);
}

function tsMs(iso) {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Öffnet den Abgleich-Speicher auf der bestehenden nest.db (`store.db` aus
 * account-store.js). Idempotent — legt die Tabellen beim ersten Aufruf an.
 */
export function openSyncStore(db, { child = false } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_items (
      pot        TEXT NOT NULL,
      id         TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      origin     TEXT DEFAULT NULL,   -- GERÄTE-NAME des Schreibers (Anzeige)
      payload    TEXT NOT NULL,       -- Eintrag als JSON (opak, keine Domänen-Logik)
      seq        INTEGER NOT NULL,    -- monotone Übernahme-Sequenz (Delta-Grundlage)
      PRIMARY KEY (pot, id)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_items_seq ON sync_items(seq);

    CREATE TABLE IF NOT EXISTS sync_tombstones (
      pot        TEXT NOT NULL,
      id         TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,    -- Epoch ms
      seq        INTEGER NOT NULL,
      PRIMARY KEY (pot, id)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_tombstones_seq ON sync_tombstones(seq);

    CREATE TABLE IF NOT EXISTS sync_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // 4307j: which rows are sealed, and a deletion note's sealed {pot, id}.
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('sync_items').includes('sealed')) db.exec(`ALTER TABLE sync_items ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0`);
  if (!cols('sync_tombstones').includes('sealed')) db.exec(`ALTER TABLE sync_tombstones ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0`);
  if (!cols('sync_tombstones').includes('meta')) db.exec(`ALTER TABLE sync_tombstones ADD COLUMN meta TEXT DEFAULT NULL`);

  const getMeta = (key) => db.prepare(`SELECT value FROM sync_meta WHERE key = ?`).get(key)?.value ?? null;
  const setMeta = (key, value) => db.prepare(
    `INSERT INTO sync_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));

  // 2949f (M6): this store's own name. A Nest set up anew (or with its
  // nest.db wiped) gets a new one; the app keys its push/pull markers by it —
  // the sequence is time-based, so a fresh store never counts BELOW an old
  // marker, and the app would go on believing the Nest has its history.
  let storeId = getMeta('store_id');
  if (!storeId) {
    storeId = randomUUID();
    setMeta('store_id', storeId);
  }

  function maxSeq() {
    const v = Number(getMeta('seq'));
    return Number.isFinite(v) ? v : 0;
  }
  function nextSeq() {
    // 5706: a child's place counts — the clock would name each write's moment.
    const next = child ? maxSeq() + 1 : Math.max(maxSeq() + 1, Date.now());
    setMeta('seq', next);
    return next;
  }

  function tombstoneAt(pot, id) {
    return db.prepare(`SELECT deleted_at FROM sync_tombstones WHERE pot = ? AND id = ?`).get(pot, id)?.deleted_at ?? 0;
  }

  /** Verfallene Lösch-Notizen wegräumen (gelegentlich beim Schreiben). */
  function gcTombstones() {
    db.prepare(`DELETE FROM sync_tombstones WHERE deleted_at < ?`).run(Date.now() - TOMBSTONE_RETENTION_MS);
  }

  // 5706: a child's place holds the child's form only. Rows of another form
  // (the owner's pot tags, plain rows, clock sequences) go once; the new
  // store id makes the devices start over and push everything again.
  if (child && getMeta('child_form') !== '1') {
    db.transaction(() => {
      db.prepare(`DELETE FROM sync_items WHERE pot NOT IN (?, ?) OR sealed = 0`).run(CHILD_POT, CARRIER_POT);
      db.prepare(`DELETE FROM sync_tombstones WHERE pot NOT IN (?, ?) OR sealed = 0`).run(CHILD_POT, CARRIER_POT);
      let n = 0;
      for (const r of db.prepare(`SELECT pot, id, updated_at FROM sync_items ORDER BY seq ASC`).all()) {
        const at = tsMs(r.updated_at);
        db.prepare(`UPDATE sync_items SET seq = ?, updated_at = ? WHERE pot = ? AND id = ?`)
          .run(++n, at ? new Date(floorHour(at)).toISOString() : r.updated_at, r.pot, r.id);
      }
      for (const r of db.prepare(`SELECT pot, id, deleted_at FROM sync_tombstones ORDER BY seq ASC`).all()) {
        db.prepare(`UPDATE sync_tombstones SET seq = ?, deleted_at = ? WHERE pot = ? AND id = ?`)
          .run(++n, floorHour(r.deleted_at), r.pot, r.id);
      }
      setMeta('seq', n);
      storeId = randomUUID();
      setMeta('store_id', storeId);
      setMeta('child_form', '1');
    })();
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.exec('VACUUM');
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch { /* the rows are gone; the file is rebuilt next time */ }
  }

  /** 5719: how many filler rows the child's devices still push (0 at an owner's place). */
  function fillWanted() {
    if (!child) return 0;
    const n = db.prepare(`SELECT COUNT(*) AS n FROM sync_items WHERE pot = ?`).get(CHILD_POT).n
      + db.prepare(`SELECT COUNT(*) AS n FROM sync_tombstones WHERE pot = ?`).get(CHILD_POT).n;
    const target = Math.max(CHILD_ROW_BUCKET, Math.ceil(n / CHILD_ROW_BUCKET) * CHILD_ROW_BUCKET);
    return target - n;
  }

  return {
    maxSeq,
    fillWanted,
    /** 5706: is this a child's place (the devices seal in its form)? */
    child,

    /**
     * Übernimmt einen Batch expliziter Änderungen (NestChangeEntry aus der
     * Engine): LWW über `updatedAt`, Lösch-Notizen mit Lösch-Bias (Notiz nicht
     * älter als der Eintrag → Eintrag abgelehnt). Gibt die Zahl der wirklich
     * übernommenen Änderungen + den neuen Sequenz-Stand zurück.
     */
    applyChanges(changes, { sealedOnly = false } = {}) {
      let applied = 0;
      let refused = 0;
      /** 5706: refused for the owner's form at a child's place. */
      let wrongForm = 0;
      const upsert = db.prepare(
        `INSERT INTO sync_items (pot, id, updated_at, origin, payload, seq, sealed)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(pot, id) DO UPDATE SET
           updated_at = excluded.updated_at,
           origin     = excluded.origin,
           payload    = excluded.payload,
           seq        = excluded.seq,
           sealed     = excluded.sealed`
      );
      const readItem = db.prepare(`SELECT updated_at FROM sync_items WHERE pot = ? AND id = ?`);
      const deleteItem = db.prepare(`DELETE FROM sync_items WHERE pot = ? AND id = ?`);
      const markTomb = db.prepare(
        `INSERT INTO sync_tombstones (pot, id, deleted_at, seq, sealed, meta) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(pot, id) DO UPDATE SET
           deleted_at = MAX(deleted_at, excluded.deleted_at),
           seq        = excluded.seq,
           sealed     = excluded.sealed,
           meta       = COALESCE(excluded.meta, sync_tombstones.meta)`
      );
      const clearTomb = db.prepare(`DELETE FROM sync_tombstones WHERE pot = ? AND id = ?`);

      const run = db.transaction((entries) => {
        for (const c of entries) {
          if (!c || typeof c.pot !== 'string' || typeof c.id !== 'string' || !c.pot || !c.id) continue;
          // 4307j: from the devices only sealed entries (a remove with its sealed {pot, id}).
          const sealed = isSealedEntry(c.item);
          if (sealedOnly && !sealed) { refused++; continue; }
          // 5706: a child's place takes its own form only (and the carrier's pot).
          if (child && c.pot !== CHILD_POT && c.pot !== CARRIER_POT) { refused++; wrongForm++; continue; }
          if (c.op === 'remove') {
            // 2949f: a delete stamped in the far future would hide every later
            // edit of this entry for good — clamped to now.
            const now = Date.now();
            const claimed = Number.isFinite(c.deletedAt) ? c.deletedAt : (tsMs(c.updatedAt) || now);
            const deletedAt = child ? floorHour(Math.min(claimed, now)) : Math.min(claimed, now);
            const existing = readItem.get(c.pot, c.id);
            markTomb.run(c.pot, c.id, deletedAt, nextSeq(), sealed ? 1 : 0, sealed ? JSON.stringify({ v: 2, s: c.item.s }) : null);
            // Eintrag nur entfernen, wenn die Löschung nicht älter ist (Lösch-Bias).
            if (existing && tsMs(existing.updated_at) <= deletedAt) {
              deleteItem.run(c.pot, c.id);
            }
            applied++;
            continue;
          }
          if (c.op !== 'upsert' || c.item === undefined) continue;
          // 5706: a child's place keeps the hour; a row without a stamp has no place there.
          if (child && !tsMs(c.updatedAt)) continue;
          const incoming = child ? floorHour(tsMs(c.updatedAt)) : tsMs(c.updatedAt);
          // 2949f: same for an entry from the far future — it would win every
          // later edit. Refused; the app clamps its own stamps anyway.
          if (incoming > Date.now() + FUTURE_SLACK_MS) continue;
          // Lösch-Notiz verdeckt einen nicht-jüngeren Eintrag (Wiederbelebungs-Schutz).
          // 5706: at a child's place one hour is a tie — the later arrival wins.
          const tomb = tombstoneAt(c.pot, c.id);
          if (tomb > 0 && (child ? tomb > incoming : tomb >= incoming)) continue;
          const existing = readItem.get(c.pot, c.id);
          if (existing && (child ? tsMs(existing.updated_at) > incoming : tsMs(existing.updated_at) >= incoming)) continue;
          // 4307j: a sealed entry keeps no clear origin (the device name is inside).
          upsert.run(c.pot, c.id, child ? new Date(incoming).toISOString() : (c.updatedAt || ''), !sealed && typeof c.origin === 'string' ? c.origin : null,
            JSON.stringify(c.item), nextSeq(), sealed ? 1 : 0);
          if (tomb > 0) clearTomb.run(c.pot, c.id);
          applied++;
        }
      });
      run(Array.isArray(changes) ? changes : []);
      gcTombstones();
      return { applied, refused, wrongForm, maxSeq: maxSeq(), ...(child ? { fill: fillWanted() } : {}) };
    },

    /**
     * Alle Änderungen seit Sequenz `since` (0 = Voll-Stand — das Nest räumt
     * Einträge nie weg, jede Sequenz ist ein gültiger Delta-Anker). Einträge
     * kommen als explizite Upserts (Payload wieder als Objekt), Löschungen als
     * remove-Einträge samt Lösch-Zeitpunkt.
     */
    changesSince(since, pageMax = PULL_PAGE_MAX, { sealed = false } = {}) {
      const s = Number.isFinite(since) && since > 0 ? since : 0;
      // 4307j: an app from before (no `v=2`) gets only the rows from before —
      // it could not open a sealed one, and must not take a tag for a pot.
      const only = sealed ? '' : ' AND sealed = 0';
      // 2949f: paged — the whole store in one answer had no upper bound (and
      // sat in the Nest's memory twice, as rows and as the encrypted body).
      // One page more than asked tells whether there is a next one.
      const items = db.prepare(
        `SELECT pot, id, updated_at, origin, payload, seq FROM sync_items WHERE seq > ?${only} ORDER BY seq ASC LIMIT ?`
      ).all(s, pageMax + 1);
      const tombs = db.prepare(
        `SELECT pot, id, deleted_at, seq, meta FROM sync_tombstones WHERE seq > ?${only} ORDER BY seq ASC LIMIT ?`
      ).all(s, pageMax + 1);
      const rows = [
        ...items.map((r) => ({ r, tomb: false })),
        ...tombs.map((r) => ({ r, tomb: true })),
      ].sort((a, b) => a.r.seq - b.r.seq);
      const more = rows.length > pageMax;
      const page = more ? rows.slice(0, pageMax) : rows;
      const changes = [];
      for (const { r, tomb } of page) {
        if (tomb) {
          let meta;
          try { meta = r.meta ? JSON.parse(r.meta) : undefined; } catch { meta = undefined; }
          changes.push({
            pot: r.pot, id: r.id, op: 'remove',
            updatedAt: new Date(r.deleted_at).toISOString(), deletedAt: r.deleted_at,
            ...(meta ? { item: meta } : {}),
          });
          continue;
        }
        let item;
        try { item = JSON.parse(r.payload); } catch { continue; }
        changes.push({ pot: r.pot, id: r.id, op: 'upsert', updatedAt: r.updated_at, origin: r.origin ?? undefined, item });
      }
      // On a cut page the marker may only advance to its last row — an older
      // app sets it to `maxSeq` and simply goes on from there next time.
      const upTo = more ? page[page.length - 1].r.seq : maxSeq();
      return { maxSeq: upTo, full: s === 0, more, storeId, changes, ...(child ? { child: true, fill: fillWanted() } : {}) };
    },

    /** 2949an: bytes the rows take (payload + ids), counted against the Nest's limit. */
    bytesUsed() {
      const r = db.prepare(
        `SELECT COALESCE(SUM(LENGTH(payload) + LENGTH(pot) + LENGTH(id) + LENGTH(updated_at)), 0) AS n FROM sync_items`
      ).get();
      return Number(r?.n) || 0;
    },

    /** 4220cn: every entry of one pot, as `{ id, updatedAt, item }` (the Nest carrier reads `delivery_order`). */
    itemsOfPot(pot) {
      const out = [];
      for (const r of db.prepare(`SELECT id, updated_at, payload FROM sync_items WHERE pot = ?`).all(String(pot))) {
        try { out.push({ id: r.id, updatedAt: r.updated_at, item: JSON.parse(r.payload) }); } catch { /* a broken row is skipped */ }
      }
      return out;
    },

    /** 4307j: rows still in plain from before (entries + deletion notes). */
    plainCount() {
      const a = db.prepare(`SELECT COUNT(*) AS n FROM sync_items WHERE sealed = 0`).get().n;
      const b = db.prepare(`SELECT COUNT(*) AS n FROM sync_tombstones WHERE sealed = 0`).get().n;
      return a + b;
    },

    /**
     * 4307j: a device resealed every plain row up to `upTo` (it pulled them,
     * pushed them sealed): they go, and the file keeps no copy (nest.db runs
     * with `secure_delete`; the WAL is checkpointed and the file rebuilt).
     * Returns how many rows went.
     */
    dropPlain(upTo) {
      const n = Number(upTo);
      if (!Number.isFinite(n) || n <= 0) return 0;
      const gone = db.transaction(() =>
        db.prepare(`DELETE FROM sync_items WHERE sealed = 0 AND seq <= ?`).run(n).changes
        + db.prepare(`DELETE FROM sync_tombstones WHERE sealed = 0 AND seq <= ?`).run(n).changes)();
      if (gone > 0) {
        try {
          db.pragma('wal_checkpoint(TRUNCATE)');
          db.exec('VACUUM');
          db.pragma('wal_checkpoint(TRUNCATE)');
        } catch { /* the rows are gone; the file is rebuilt next time */ }
      }
      return gone;
    },

    /** Anzahl gehaltener Einträge (Diagnose/Log). */
    itemCount() {
      return db.prepare(`SELECT COUNT(*) AS n FROM sync_items`).get().n;
    },
  };
}
