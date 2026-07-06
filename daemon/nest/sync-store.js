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

/** Lösch-Notizen verfallen wie in der App nach 180 Tagen (device-sync-tombstones). */
const TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

function tsMs(iso) {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Öffnet den Abgleich-Speicher auf der bestehenden nest.db (`store.db` aus
 * account-store.js). Idempotent — legt die Tabellen beim ersten Aufruf an.
 */
export function openSyncStore(db) {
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

  const getMeta = (key) => db.prepare(`SELECT value FROM sync_meta WHERE key = ?`).get(key)?.value ?? null;
  const setMeta = (key, value) => db.prepare(
    `INSERT INTO sync_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));

  function maxSeq() {
    const v = Number(getMeta('seq'));
    return Number.isFinite(v) ? v : 0;
  }
  function nextSeq() {
    const next = Math.max(maxSeq() + 1, Date.now());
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

  return {
    maxSeq,

    /**
     * Übernimmt einen Batch expliziter Änderungen (NestChangeEntry aus der
     * Engine): LWW über `updatedAt`, Lösch-Notizen mit Lösch-Bias (Notiz nicht
     * älter als der Eintrag → Eintrag abgelehnt). Gibt die Zahl der wirklich
     * übernommenen Änderungen + den neuen Sequenz-Stand zurück.
     */
    applyChanges(changes) {
      let applied = 0;
      const upsert = db.prepare(
        `INSERT INTO sync_items (pot, id, updated_at, origin, payload, seq)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(pot, id) DO UPDATE SET
           updated_at = excluded.updated_at,
           origin     = excluded.origin,
           payload    = excluded.payload,
           seq        = excluded.seq`
      );
      const readItem = db.prepare(`SELECT updated_at FROM sync_items WHERE pot = ? AND id = ?`);
      const deleteItem = db.prepare(`DELETE FROM sync_items WHERE pot = ? AND id = ?`);
      const markTomb = db.prepare(
        `INSERT INTO sync_tombstones (pot, id, deleted_at, seq) VALUES (?, ?, ?, ?)
         ON CONFLICT(pot, id) DO UPDATE SET
           deleted_at = MAX(deleted_at, excluded.deleted_at),
           seq        = excluded.seq`
      );
      const clearTomb = db.prepare(`DELETE FROM sync_tombstones WHERE pot = ? AND id = ?`);

      const run = db.transaction((entries) => {
        for (const c of entries) {
          if (!c || typeof c.pot !== 'string' || typeof c.id !== 'string' || !c.pot || !c.id) continue;
          if (c.op === 'remove') {
            const deletedAt = Number.isFinite(c.deletedAt) ? c.deletedAt : (tsMs(c.updatedAt) || Date.now());
            const existing = readItem.get(c.pot, c.id);
            markTomb.run(c.pot, c.id, deletedAt, nextSeq());
            // Eintrag nur entfernen, wenn die Löschung nicht älter ist (Lösch-Bias).
            if (existing && tsMs(existing.updated_at) <= deletedAt) {
              deleteItem.run(c.pot, c.id);
            }
            applied++;
            continue;
          }
          if (c.op !== 'upsert' || c.item === undefined) continue;
          const incoming = tsMs(c.updatedAt);
          // Lösch-Notiz verdeckt einen nicht-jüngeren Eintrag (Wiederbelebungs-Schutz).
          const tomb = tombstoneAt(c.pot, c.id);
          if (tomb > 0 && tomb >= incoming) continue;
          const existing = readItem.get(c.pot, c.id);
          if (existing && tsMs(existing.updated_at) >= incoming) continue;
          upsert.run(c.pot, c.id, c.updatedAt || '', typeof c.origin === 'string' ? c.origin : null,
            JSON.stringify(c.item), nextSeq());
          if (tomb > 0) clearTomb.run(c.pot, c.id);
          applied++;
        }
      });
      run(Array.isArray(changes) ? changes : []);
      gcTombstones();
      return { applied, maxSeq: maxSeq() };
    },

    /**
     * Alle Änderungen seit Sequenz `since` (0 = Voll-Stand — das Nest räumt
     * Einträge nie weg, jede Sequenz ist ein gültiger Delta-Anker). Einträge
     * kommen als explizite Upserts (Payload wieder als Objekt), Löschungen als
     * remove-Einträge samt Lösch-Zeitpunkt.
     */
    changesSince(since) {
      const s = Number.isFinite(since) && since > 0 ? since : 0;
      const items = db.prepare(
        `SELECT pot, id, updated_at, origin, payload FROM sync_items WHERE seq > ? ORDER BY seq ASC`
      ).all(s);
      const tombs = db.prepare(
        `SELECT pot, id, deleted_at FROM sync_tombstones WHERE seq > ? ORDER BY seq ASC`
      ).all(s);
      const changes = [];
      for (const r of items) {
        let item;
        try { item = JSON.parse(r.payload); } catch { continue; }
        changes.push({ pot: r.pot, id: r.id, op: 'upsert', updatedAt: r.updated_at, origin: r.origin ?? undefined, item });
      }
      for (const r of tombs) {
        changes.push({
          pot: r.pot, id: r.id, op: 'remove',
          updatedAt: new Date(r.deleted_at).toISOString(), deletedAt: r.deleted_at,
        });
      }
      return { maxSeq: maxSeq(), full: s === 0, changes };
    },

    /** Anzahl gehaltener Einträge (Diagnose/Log). */
    itemCount() {
      return db.prepare(`SELECT COUNT(*) AS n FROM sync_items`).get().n;
    },
  };
}
