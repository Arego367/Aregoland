// 3510dg — THE NODE'S HOUSE TABLES LIVE IN MEMORY, KEPT IN THE HOUSE'S S3
// (card 6.73; Aras 3510t, E: no house data on the node's own disk).
//
// The house state (house-state.js), the Wünsche (wishes.js) and the public page
// with its reports (public-page.js) keep their tables in SQLite. Since 3510dg
// that SQLite runs in memory only; the node's disk database keeps its keys and
// pairing alone. Each table here is written whole, sealed, into the house store
// (house-store.js `docs`, the house's S3 bucket) a moment after it changed, and
// read back from there when the node starts. Temp triggers mark which table
// changed, so an unchanged table is not written again.
//
// What an older node kept of these tables on its disk is copied here at start
// and leaves the disk only after a flush wrote it into the house store (3510du).
// Without a bucket nothing moves: the tables stay on the node's disk database,
// written as before, until the node is given a bucket.

import Database from 'better-sqlite3';

/** The node's house tables (house data, never keys). */
// 3510ef: `node_room_tasks` — the house's tasks the node keeps for who was away.
// 5686a: `node_soft_blocks` — the house's posting and call blocks (house-blocks.js).
// 5530bh: `node_mls_epoch` — the newest commit epoch of the house's MLS group, one number (house-mls-epoch.js).
// 5530x: `node_house_bans` — the devices the house has banned, as fingerprints (house-bans.js).
// 6791g: `node_house_points` — the house's points for who was away (node-house-points.js).
// 5530v: `node_held_envelopes` — notices and reports that wait for their person (house-held.js).
// 5526b: `node_push_subs` — the members' browser push subscriptions (node-web-push.js).
export const HOUSE_TABLES = ['node_house_state', 'wish_records', 'wish_roster', 'public_page', 'public_page_reports', 'node_room_tasks', 'node_soft_blocks', 'node_house_bans', 'node_mls_epoch', 'node_push_subs', 'node_house_points', 'node_held_envelopes'];
export const FLUSH_EVERY_MS = 5000;
const PART_BYTES = 1024 * 1024;

const ident = (name) => {
  if (!/^[a-z_]+$/.test(name)) throw new Error(`table name ${name}`);
  return `"${name}"`;
};

export function createHouseDb({ docs = null, diskDb = null, log = () => {} } = {}) {
  // 3510du: without a bucket the house tables stay where they were — on the
  // node's disk database, written as before. Nothing may be dropped from the
  // disk without a verified copy elsewhere (Aras 3510bf); the "nothing on
  // disk" goal then simply waits for a bucket.
  if (!docs && diskDb) {
    return {
      db: diskDb,
      onDisk: true,
      async restore() { return 0; },
      moveFromDisk() { return []; },
      async flush() { return []; },
      dropFromDisk() { return 0; },
      start() {},
      async close() {},
    };
  }
  const db = new Database(':memory:');
  const watched = new Set();
  db.exec('CREATE TEMP TABLE IF NOT EXISTS house_dirty (name TEXT PRIMARY KEY)');

  function tablesPresent() {
    const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    return HOUSE_TABLES.filter((t) => names.has(t));
  }
  /** Marks a table dirty on every write (once the module made it). */
  function watch() {
    for (const t of tablesPresent()) {
      if (watched.has(t)) continue;
      // Not INSERT OR IGNORE: the firing statement's conflict policy wins over the
      // trigger's, so an upsert's DO UPDATE turned a second mark into
      // „UNIQUE constraint failed: house_dirty.name" (3743b).
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS house_dirty_${t}_${op.toLowerCase()} AFTER ${op} ON main.${ident(t)}
          BEGIN INSERT INTO house_dirty (name) SELECT '${t}' WHERE NOT EXISTS (SELECT 1 FROM house_dirty WHERE name = '${t}'); END`);
      }
      watched.add(t);
    }
  }

  function dumpTable(t) {
    const cols = db.prepare(`PRAGMA table_info(${ident(t)})`).all().map((c) => c.name);
    const rows = db.prepare(`SELECT ${cols.map(ident).join(', ')} FROM ${ident(t)}`).raw().all();
    // In parts of about PART_BYTES (one object per part).
    const parts = [];
    let cur = [];
    let size = 0;
    for (const r of rows) {
      const s = JSON.stringify(r).length;
      if (cur.length && size + s > PART_BYTES) { parts.push(cur); cur = []; size = 0; }
      cur.push(r);
      size += s;
    }
    parts.push(cur);
    return parts.map((p) => ({ cols, rows: p }));
  }

  function loadTable(t, parts) {
    const cols = db.prepare(`PRAGMA table_info(${ident(t)})`).all().map((c) => c.name);
    let n = 0;
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM ${ident(t)}`).run();
      for (const part of parts) {
        const use = (part?.cols ?? []).filter((c) => cols.includes(c));
        if (!use.length) continue;
        const ins = db.prepare(`INSERT OR REPLACE INTO ${ident(t)} (${use.map(ident).join(', ')}) VALUES (${use.map(() => '?').join(', ')})`);
        for (const r of part.rows ?? []) {
          const byName = Object.fromEntries(part.cols.map((c, i) => [c, r[i]]));
          ins.run(...use.map((c) => byName[c]));
          n++;
        }
      }
    });
    tx();
    return n;
  }

  let flushing = null;
  async function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      watch();
      const dirty = db.prepare('SELECT name FROM house_dirty').all().map((r) => r.name);
      if (!docs || !dirty.length) return [];
      db.prepare('DELETE FROM house_dirty').run();
      const written = [];
      for (const t of dirty) {
        try {
          await docs.putGroup(`table|${t}`, dumpTable(t));
          written.push(t);
        } catch (err) {
          db.prepare('INSERT OR IGNORE INTO house_dirty (name) VALUES (?)').run(t);
          log(`[store] Tabelle ${t} nicht in den Haus-Speicher geschrieben: ${err.message}`);
        }
      }
      return written;
    })().finally(() => { flushing = null; });
    return flushing;
  }

  let timer = null;
  return {
    db,
    /** After the modules made their tables: read them back from the house store. */
    async restore() {
      let rows = 0;
      if (docs) {
        for (const t of tablesPresent()) {
          const parts = await docs.getGroup(`table|${t}`);
          if (parts) rows += loadTable(t, parts);
        }
      }
      watch();
      db.prepare('DELETE FROM house_dirty').run();
      if (rows) log(`[store] Haus-Daten aus dem Haus-Speicher gelesen (${rows} Zeilen)`);
      return rows;
    },
    /**
     * Once: what an older node kept of these tables on its disk is COPIED here
     * (3510du: copied, not moved). Returns the tables copied; they leave the
     * disk only through {@link dropFromDisk}, after a flush wrote them.
     */
    moveFromDisk(diskDb) {
      watch();
      const names = new Set(diskDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
      const copied = [];
      let rowsCopied = 0;
      for (const t of tablesPresent()) {
        if (!names.has(t)) continue;
        const cols = diskDb.prepare(`PRAGMA table_info(${ident(t)})`).all().map((c) => c.name);
        const rows = diskDb.prepare(`SELECT ${cols.map(ident).join(', ')} FROM ${ident(t)}`).raw().all();
        if (!rows.length) continue;
        const here = db.prepare(`PRAGMA table_info(${ident(t)})`).all().map((c) => c.name);
        const use = cols.filter((c) => here.includes(c));
        const ins = db.prepare(`INSERT OR IGNORE INTO ${ident(t)} (${use.map(ident).join(', ')}) VALUES (${use.map(() => '?').join(', ')})`);
        const idx = use.map((c) => cols.indexOf(c));
        db.transaction(() => { for (const r of rows) ins.run(...idx.map((i) => r[i])); })();
        // Marked dirty even when every row was already here: the bucket must hold them before the disk lets go.
        db.prepare('INSERT OR IGNORE INTO house_dirty (name) VALUES (?)').run(t);
        copied.push(t);
        rowsCopied += rows.length;
      }
      if (rowsCopied) log(`[store] ${rowsCopied} Zeilen Haus-Daten vom Datenträger übernommen (sie verlassen ihn erst, wenn der Haus-Speicher sie hat)`);
      return copied;
    },
    /** The disk lets go of a table only once a flush wrote it into the house store (`written`). */
    dropFromDisk(diskDb, tables, written) {
      let n = 0;
      for (const t of tables) {
        if (!written.includes(t)) continue;
        n += diskDb.prepare(`DELETE FROM ${ident(t)}`).run().changes;
      }
      if (n) log(`[store] ${n} Zeilen Haus-Daten vom Datenträger gelöscht — sie liegen im Haus-Speicher`);
      return n;
    },
    flush,
    /** Writes changed tables every FLUSH_EVERY_MS. */
    start(everyMs = FLUSH_EVERY_MS) {
      clearInterval(timer);
      timer = setInterval(() => { void flush().catch(() => {}); }, everyMs);
      timer.unref?.();
    },
    async close() {
      clearInterval(timer);
      try { await flush(); } catch {}
      try { db.close(); } catch {}
    },
  };
}
