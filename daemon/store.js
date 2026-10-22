// Lokaler Sqlite-Store des Daemons: Pairing-State (Node.id + Space-Binding)
// plus eingehender Raum-Verkehr als Replikations-Log. Spalten bewusst breit
// und meta-erst (room, sender, type, payload, received_at) — Sub d wird mit
// der Routing-Erweiterung definieren, was genau im Payload landet (Sender-
// Keys, MLS-Commits, Member-Roster, Aufgaben, Termine). Bis dahin loggt der
// Store roh — der Verarbeitungs-Stack hört zu, dekodiert opak und speichert.

import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { resolve } from 'path';

// 2912x — RETENTION OF THE REPLICATION LOG. Until 2912x nothing ever left the
// `messages` table: every unrecognised frame, every call SDP/ICE, with its full
// payload — a long-running house node (or a chatty room member) filled its
// disk. The log is a replay buffer and a look-in for Sub d, not an archive:
// rows older than MESSAGE_MAX_AGE_MS go, and above MESSAGE_MAX_ROWS the oldest.
// The dedicated tables (sender_keys, room_state, mls_group_state, attachments)
// keep the latest state each and are not touched.
export const MESSAGE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MESSAGE_MAX_ROWS = 50_000;
/** Prune every N inserts (plus once at open) — not on every insert. */
const PRUNE_EVERY = 500;

// 3510k — THE HOUSE POSTS A NODE HANDS BACK. One row per sealed post of a
// channel (`space-chat:<house>:<channel>`), keyed by the post's id, as its
// author sent it: the node holds no key and stores what it can never open.
// A member who was away asks its channel line's usual catch-up question and
// gets from here what it misses (chat-catchup.js). Kept as long as the log
// (7 days) and at most CHAT_POSTS_PER_ROOM per channel, the newest — the app
// keeps 500 per channel itself, so more could never be taken in.
export const CHAT_POSTS_PER_ROOM = 1000;

export function openDaemonStore(dataDir, { maxAgeMs = MESSAGE_MAX_AGE_MS, maxRows = MESSAGE_MAX_ROWS } = {}) {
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

    -- Sender-Key-Speicher: ein Eintrag pro (raum, sender, channel). 3510co:
    -- payload is the member's channel key the node received over Olm, sealed
    -- under a key derived from the node key (node-sender-keys.js).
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

    -- 3510k: sealed house posts per channel room, for the catch-up answer.
    CREATE TABLE IF NOT EXISTS chat_posts (
      room        TEXT NOT NULL,
      msg_id      TEXT NOT NULL,
      ts          TEXT NOT NULL,
      wire        TEXT NOT NULL,
      received_at TEXT NOT NULL,
      PRIMARY KEY (room, msg_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chat_posts_room_ts ON chat_posts(room, ts);
  `);

  let insertsSincePrune = 0;
  function pruneMessages() {
    insertsSincePrune = 0;
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    let removed = db.prepare(`DELETE FROM messages WHERE received_at < ?`).run(cutoff).changes;
    db.prepare(`DELETE FROM chat_posts WHERE received_at < ?`).run(cutoff);
    removed += db.prepare(
      `DELETE FROM messages WHERE id <= (SELECT id FROM messages ORDER BY id DESC LIMIT 1 OFFSET ?)`
    ).run(maxRows).changes;
    return removed;
  }
  pruneMessages();

  return {
    db,
    path,
    /** 2912x: drop log rows past the age and the row cap; returns how many went. */
    pruneMessages,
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
      if (++insertsSincePrune >= PRUNE_EVERY) pruneMessages();
      return { id: info.lastInsertRowid, received_at: receivedAt };
    },
    upsertMlsGroupState(room, epoch, groupBlob) {
      db.prepare(
        `INSERT INTO mls_group_state (room, epoch, group_blob, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(room) DO UPDATE SET
           epoch = excluded.epoch,
           group_blob = excluded.group_blob,
           updated_at = excluded.updated_at`
      ).run(
        String(room),
        // 2912x: an unknown epoch stays unknown (null), not epoch 0; an object
        // blob is stored as JSON — `String(obj)` wrote "[object Object]" and
        // the group state was lost.
        epoch == null || !Number.isFinite(Number(epoch)) ? null : Number(epoch),
        typeof groupBlob === 'string' ? groupBlob : JSON.stringify(groupBlob ?? ''),
        new Date().toISOString(),
      );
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
    /** 3510co: the stored (sealed) key of one sender for one channel, or null. */
    getSenderKey(room, sender, channelId) {
      const row = db.prepare('SELECT payload FROM sender_keys WHERE room = ? AND sender = ? AND channel_id = ?')
        .get(String(room), String(sender), String(channelId));
      return row ? row.payload : null;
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
    /**
     * 3510k: keep one sealed post of a channel room. The first copy of an id
     * stays (a peer's backfill of the same post is the same post, sealed
     * anew). Returns true when it was new. Past the cap the oldest go.
     */
    putChatPost(room, msgId, ts, wire) {
      const r = String(room);
      const added = db.prepare(
        `INSERT OR IGNORE INTO chat_posts (room, msg_id, ts, wire, received_at) VALUES (?, ?, ?, ?, ?)`
      ).run(r, String(msgId), String(ts), String(wire), new Date().toISOString()).changes > 0;
      if (added) {
        db.prepare(
          `DELETE FROM chat_posts WHERE room = ? AND msg_id NOT IN
             (SELECT msg_id FROM chat_posts WHERE room = ? ORDER BY ts DESC LIMIT ?)`
        ).run(r, r, CHAT_POSTS_PER_ROOM);
      }
      return added;
    },
    /** 3510k: the posts of a channel room, oldest first: `{ id, ts, wire }`. */
    listChatPosts(room) {
      return db.prepare(
        `SELECT msg_id AS id, ts, wire FROM chat_posts WHERE room = ? ORDER BY ts ASC`
      ).all(String(room));
    },
    countMessages() {
      return db.prepare(`SELECT COUNT(*) as c FROM messages`).get().c;
    },
    close() {
      try { db.close(); } catch {}
    },
  };
}
