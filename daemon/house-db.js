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
// What an older node kept of these tables on its disk moves here once at
// start and leaves the disk. Without a bucket the tables live only while the
// node runs (nothing on its disk); the founder's devices hand the house and the
// page to the node again on its next login, the members their Wünsche.

import Database from 'better-sqlite3';

/** The node's house tables (house data, never keys). */
export const HOUSE_TABLES = ['node_house_state', 'wish_records', 'wish_roster', 'public_page', 'public_page_reports'];
export const FLUSH_EVERY_MS = 5000;
const PART_BYTES = 1024 * 1024;

const ident = (name) => {
  if (!/^[a-z_]+$/.test(name)) throw new Error(`table name ${name}`);
  return `"${name}"`;
};

export function createHouseDb({ docs = null, log = () => {} } = {}) {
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
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS house_dirty_${t}_${op.toLowerCase()} AFTER ${op} ON main.${ident(t)}
          BEGIN INSERT OR IGNORE INTO house_dirty (name) VALUES ('${t}'); END`);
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
      if (!docs || !dirty.length) return 0;
      db.prepare('DELETE FROM house_dirty').run();
      let n = 0;
      for (const t of dirty) {
        try {
          await docs.putGroup(`table|${t}`, dumpTable(t));
          n++;
        } catch (err) {
          db.prepare('INSERT OR IGNORE INTO house_dirty (name) VALUES (?)').run(t);
          log(`[store] Tabelle ${t} nicht in den Haus-Speicher geschrieben: ${err.message}`);
        }
      }
      return n;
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
    /** Once: what an older node kept of these tables on its disk comes here and leaves the disk. */
    moveFromDisk(diskDb) {
      watch();
      const names = new Set(diskDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
      let moved = 0;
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
        diskDb.prepare(`DELETE FROM ${ident(t)}`).run();
        moved += rows.length;
      }
      if (moved) log(`[store] ${moved} Zeilen Haus-Daten vom Datenträger in den Haus-Speicher verschoben`);
      return moved;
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
