// Lokaler Sqlite-Store des Daemons: Pairing-State (Node.id + Space-Binding)
// plus eingehender Raum-Verkehr als Replikations-Log. Spalten bewusst breit
// und meta-erst (room, sender, type, payload, received_at) — Sub d wird mit
// der Routing-Erweiterung definieren, was genau im Payload landet (Sender-
// Keys, MLS-Commits, Member-Roster, Aufgaben, Termine). Bis dahin loggt der
// Store roh — der Verarbeitungs-Stack hört zu, dekodiert opak und speichert.

import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { resolve } from 'path';

export function openDaemonStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const path = resolve(dataDir, 'daemon.db');
  const db = new Database(path);
  db.pragma('journal_mode = WAL');

  db.exec(`
    CREATE TABLE IF NOT EXISTS pairing (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      room         TEXT NOT NULL,
      sender       TEXT,
      type         TEXT NOT NULL,
      payload      TEXT NOT NULL,
      received_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_room      ON messages(room, received_at);
    CREATE INDEX IF NOT EXISTS idx_messages_type      ON messages(type, received_at);

    -- MLS-Group-State pro Raum: opake Blobs (welcome, commit, applikation).
    -- Sub d wird festlegen, was genau hier hingehört; hier liegt der Speicher.
    CREATE TABLE IF NOT EXISTS mls_group_state (
      room       TEXT PRIMARY KEY,
      epoch      INTEGER,
      group_blob TEXT,
      updated_at TEXT NOT NULL
    );

    -- Sender-Key-Speicher: ein Eintrag pro (raum, sender, channel). Payload
    -- ist der ciphertext, den der Knoten roh hält und beim Replay raussucht.
    CREATE TABLE IF NOT EXISTS sender_keys (
      room        TEXT NOT NULL,
      sender      TEXT NOT NULL,
      channel_id  TEXT NOT NULL,
      payload     TEXT NOT NULL,
      received_at TEXT NOT NULL,
      PRIMARY KEY (room, sender, channel_id)
    );

    -- Mitglieder-/Aufgaben-/Termine-Sync: jeweils der zuletzt empfangene
    -- Snapshot pro (raum, kind). Sub d füllt das mit konkreten Pakettypen.
    CREATE TABLE IF NOT EXISTS room_state (
      room        TEXT NOT NULL,
      kind        TEXT NOT NULL,  -- 'members' | 'tasks' | 'calendar' | ...
      payload     TEXT NOT NULL,
      updated_at  TEXT NOT NULL,
      PRIMARY KEY (room, kind)
    );

    -- Attachment-Index — die eigentliche Datei liegt im Storage-Adapter
    -- (Hetzner-S3 als Default). Der Daemon hält hier nur den Pointer.
    CREATE TABLE IF NOT EXISTS attachments (
      key          TEXT PRIMARY KEY,
      room         TEXT NOT NULL,
      content_type TEXT,
      size_bytes   INTEGER,
      received_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attachments_room ON attachments(room);
  `);

  return {
    db,
    path,
    getPairing(key) {
      const row = db.prepare(`SELECT value FROM pairing WHERE key = ?`).get(key);
      return row?.value ?? null;
    },
    setPairing(key, value) {
      db.prepare(
        `INSERT INTO pairing (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).run(key, value);
    },
    deletePairing(key) {
      db.prepare(`DELETE FROM pairing WHERE key = ?`).run(key);
    },
    isPaired() {
      return !!this.getPairing('node_id');
    },
    loadPairingSnapshot() {
      const nodeId = this.getPairing('node_id');
      if (!nodeId) return null;
      return {
        node_id: nodeId,
        space_id: this.getPairing('space_id'),
        scoped_rooms: JSON.parse(this.getPairing('scoped_rooms') ?? '[]'),
        label: this.getPairing('label') ?? '',
      };
    },
    savePairingSnapshot(node) {
      this.setPairing('node_id', String(node.id));
      this.setPairing('space_id', String(node.space_id));
      this.setPairing('scoped_rooms', JSON.stringify(node.scoped_rooms ?? []));
      this.setPairing('label', String(node.label ?? ''));
    },
    appendMessage({ room, sender, type, payload }) {
      const receivedAt = new Date().toISOString();
      const info = db.prepare(
        `INSERT INTO messages (room, sender, type, payload, received_at) VALUES (?, ?, ?, ?, ?)`
      ).run(String(room), sender == null ? null : String(sender), String(type), JSON.stringify(payload), receivedAt);
      return { id: info.lastInsertRowid, received_at: receivedAt };
    },
    upsertMlsGroupState(room, epoch, groupBlob) {
      db.prepare(
        `INSERT INTO mls_group_state (room, epoch, group_blob, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(room) DO UPDATE SET
           epoch = excluded.epoch,
           group_blob = excluded.group_blob,
           updated_at = excluded.updated_at`
      ).run(String(room), Number(epoch ?? 0), String(groupBlob ?? ''), new Date().toISOString());
    },
    upsertSenderKey(room, sender, channelId, payload) {
      db.prepare(
        `INSERT INTO sender_keys (room, sender, channel_id, payload, received_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(room, sender, channel_id) DO UPDATE SET
           payload = excluded.payload,
           received_at = excluded.received_at`
      ).run(
        String(room),
        String(sender),
        String(channelId),
        typeof payload === 'string' ? payload : JSON.stringify(payload),
        new Date().toISOString()
      );
    },
    upsertRoomState(room, kind, payload) {
      db.prepare(
        `INSERT INTO room_state (room, kind, payload, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(room, kind) DO UPDATE SET
           payload = excluded.payload,
           updated_at = excluded.updated_at`
      ).run(
        String(room),
        String(kind),
        typeof payload === 'string' ? payload : JSON.stringify(payload),
        new Date().toISOString()
      );
    },
    getRoomState(room, kind) {
      return db.prepare(
        `SELECT payload, updated_at FROM room_state WHERE room = ? AND kind = ?`
      ).get(String(room), String(kind)) ?? null;
    },
    deleteRoomState(room, kind) {
      db.prepare(`DELETE FROM room_state WHERE room = ? AND kind = ?`).run(String(room), String(kind));
    },
    upsertAttachment({ key, room, contentType, sizeBytes }) {
      db.prepare(
        `INSERT INTO attachments (key, room, content_type, size_bytes, received_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           room = excluded.room,
           content_type = excluded.content_type,
           size_bytes = excluded.size_bytes`
      ).run(String(key), String(room), contentType ?? null, Number.isFinite(sizeBytes) ? Number(sizeBytes) : null, new Date().toISOString());
    },
    countMessages() {
      return db.prepare(`SELECT COUNT(*) as c FROM messages`).get().c;
    },
    close() {
      try { db.close(); } catch {}
    },
  };
}
