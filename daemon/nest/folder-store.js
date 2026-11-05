// The Nest's folder lists (4225z/A, CEO 4225af; card 10 10.61).
//
// A device mirrors a folder into its Nest. The bytes go up as objects of the
// area `folders` (the piece upload, content-addressed, like every other
// object); this store keeps, per folder, which file name stands for which
// content: `{path, hash, size, mtime}`. Nothing here decides anything — the
// device's core plans (core/src/cards/cloud/folder_sync.rs); the Nest only
// holds the list and refuses what cannot be right:
//
//   * a path outside the folder (absolute, `..`, `.`, empty segment,
//     backslash, control characters) — the same rule as the core's `path_ok`,
//   * an entry whose content this Nest does not hold (`missing`): a list may
//     never name bytes that are not here, or a device would drop its local
//     copy for nothing,
//   * a broken folder id or fingerprint.
//
// Taking an entry out (or the whole folder) gives its bytes back when no other
// folder entry names the same content any more — only bytes of the area
// `folders`, never a photo or document put here another way.
//
// 4307h — SEALED AT REST (core/src/formats/nest_rest.rs). New folders and
// entries come sealed: the folder id is the device's HMAC of its folder
// (`nestRestFolderId`), each entry id the HMAC of folder + path
// (`nestRestEntryId`), and what the entry says — path, size, mtime, plain
// hash, sealed hash — is a sealed meta this Nest cannot open; so is the
// folder's name. This Nest keeps per entry only `{id, addr, meta}` and checks
// only what it can: the ids' form, and that the entry names an address whose
// sealed bytes lie here. The path rule moves to the device, which opens the
// meta (the core's `path_ok` in its folder plan). A sealed object goes when
// no entry names it any more and no device pinned it (an object that stands
// on its own, rest_objects.pinned) — there is no area any more to ask.
// The plain tables above stay readable and deletable as legacy (4307i moves
// them); no new plain entry is taken.

const FOLDER_ID = /^[A-Za-z0-9_-]{8,64}$/;
const HASH = /^[0-9a-f]{64}$/;
/** 4307h: a sealed meta (base64), as in nest-uploads.js. */
const META_MAX = 24 * 1024;
const metaOk = (m) => typeof m === 'string' && m.length >= 40 && m.length <= META_MAX && /^[A-Za-z0-9+/]+={0,2}$/.test(m);

/** The core's `path_ok`, word for word (folder_sync.rs). */
export function folderPathOk(p) {
  if (typeof p !== 'string' || !p || p.length > 1024 || p.startsWith('/') || p.includes('\\')) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(p)) return false;
  return p.split('/').every((seg) => seg && seg !== '.' && seg !== '..');
}

export function folderIdOk(id) {
  return typeof id === 'string' && FOLDER_ID.test(id);
}

export function createFolderStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS folders (
      folder     TEXT PRIMARY KEY,
      name       TEXT,
      device     TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS folder_entries (
      folder TEXT NOT NULL,
      path   TEXT NOT NULL,
      hash   TEXT NOT NULL,
      size   INTEGER NOT NULL,
      mtime  INTEGER NOT NULL,
      PRIMARY KEY (folder, path)
    );
    CREATE INDEX IF NOT EXISTS idx_folder_entries_hash ON folder_entries(hash);

    -- 4307h: sealed folders and entries (see the head of this file).
    CREATE TABLE IF NOT EXISTS rest_folders (
      folder     TEXT PRIMARY KEY,
      meta       TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rest_folder_entries (
      folder TEXT NOT NULL,
      entry  TEXT NOT NULL,
      addr   TEXT NOT NULL,
      meta   TEXT NOT NULL,
      PRIMARY KEY (folder, entry)
    );
    CREATE INDEX IF NOT EXISTS idx_rest_folder_entries_addr ON rest_folder_entries(addr);
  `);

  const referenced = (hash) => !!db.prepare('SELECT 1 FROM folder_entries WHERE hash = ? LIMIT 1').get(hash);
  /** Object keys of the area `folders` holding this content. */
  const folderKeys = (hash) => db.prepare(`SELECT key FROM objects WHERE content_hash = ? AND area = 'folders'`).all(hash).map((r) => r.key);

  /** 4307h: may a sealed object go? No entry names it and nobody pinned it. */
  const restFree = (addr) => !db.prepare('SELECT 1 FROM rest_folder_entries WHERE addr = ? LIMIT 1').get(addr)
    && !db.prepare('SELECT 1 FROM rest_objects WHERE addr = ? AND pinned = 1').get(addr);

  return {
    // ── 4307h: sealed ──────────────────────────────────────────────────────
    /** Sealed folders: `{ id, meta, count, bytes (sealed), updatedAt }`. */
    restList() {
      return db.prepare(`
        SELECT f.folder AS id, f.meta AS meta, f.updated_at AS updatedAt,
               COUNT(e.entry) AS count, COALESCE(SUM(o.size_bytes), 0) AS bytes
          FROM rest_folders f
          LEFT JOIN rest_folder_entries e ON e.folder = f.folder
          LEFT JOIN rest_objects o ON o.addr = e.addr
         GROUP BY f.folder ORDER BY f.updated_at DESC
      `).all().map((r) => ({ id: r.id, meta: r.meta ?? '', count: r.count, bytes: r.bytes, updatedAt: r.updatedAt }));
    },

    /** One sealed folder's entries: `{ id, addr, meta }`. */
    restEntries(folder) {
      return db.prepare('SELECT entry AS id, addr, meta FROM rest_folder_entries WHERE folder = ? ORDER BY entry').all(folder);
    },

    /**
     * One change of a sealed folder: `{ meta?, put: [{id, addr, meta}], remove: [id] }`.
     * `holds(addr)` says whether the sealed bytes lie here. Returns
     * `{ put, removed, missing: [id], refused: [id], freed: [addr] }`.
     */
    restChange(folder, { meta, put = [], remove = [] }, holds) {
      const out = { put: 0, removed: 0, missing: [], refused: [], freed: [] };
      const now = new Date().toISOString();
      const touched = new Set();
      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO rest_folders (folder, meta, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(folder) DO UPDATE SET meta = COALESCE(excluded.meta, rest_folders.meta), updated_at = excluded.updated_at
        `).run(folder, metaOk(meta) ? meta : null, now);
        for (const e of Array.isArray(put) ? put : []) {
          const id = typeof e?.id === 'string' ? e.id : '';
          if (!HASH.test(id) || typeof e.addr !== 'string' || !HASH.test(e.addr) || !metaOk(e.meta)) {
            out.refused.push(id.slice(0, 64));
            continue;
          }
          if (!holds(e.addr)) { out.missing.push(id); continue; }
          const old = db.prepare('SELECT addr FROM rest_folder_entries WHERE folder = ? AND entry = ?').get(folder, id);
          if (old && old.addr !== e.addr) touched.add(old.addr);
          db.prepare(`
            INSERT INTO rest_folder_entries (folder, entry, addr, meta) VALUES (?, ?, ?, ?)
            ON CONFLICT(folder, entry) DO UPDATE SET addr = excluded.addr, meta = excluded.meta
          `).run(folder, id, e.addr, e.meta);
          out.put++;
        }
        for (const id of Array.isArray(remove) ? remove : []) {
          if (typeof id !== 'string' || !HASH.test(id)) { out.refused.push(String(id).slice(0, 64)); continue; }
          const old = db.prepare('SELECT addr FROM rest_folder_entries WHERE folder = ? AND entry = ?').get(folder, id);
          if (!old) continue;
          db.prepare('DELETE FROM rest_folder_entries WHERE folder = ? AND entry = ?').run(folder, id);
          touched.add(old.addr);
          out.removed++;
        }
      });
      tx();
      for (const a of touched) if (restFree(a)) out.freed.push(a);
      return out;
    },

    /** Is this a sealed folder held here? */
    restHas(folder) {
      return !!db.prepare('SELECT 1 FROM rest_folders WHERE folder = ?').get(folder);
    },

    /** The whole sealed folder goes; its objects too where nothing else names them. */
    restDrop(folder) {
      const addrs = db.prepare('SELECT DISTINCT addr FROM rest_folder_entries WHERE folder = ?').all(folder).map((r) => r.addr);
      db.transaction(() => {
        db.prepare('DELETE FROM rest_folder_entries WHERE folder = ?').run(folder);
        db.prepare('DELETE FROM rest_folders WHERE folder = ?').run(folder);
      })();
      return { freed: addrs.filter(restFree) };
    },

    // ── legacy (plain, before 4307h) ───────────────────────────────────────
    /** 4307i: does a plain entry still name this content? */
    namesHash(hash) {
      return referenced(hash);
    },

    list() {
      return db.prepare(`
        SELECT f.folder AS id, f.name AS name, f.device AS device, f.updated_at AS updatedAt,
               COUNT(e.path) AS count, COALESCE(SUM(e.size), 0) AS bytes
          FROM folders f LEFT JOIN folder_entries e ON e.folder = f.folder
         GROUP BY f.folder ORDER BY f.name
      `).all();
    },

    entries(folder) {
      return db.prepare('SELECT path, hash, size, mtime FROM folder_entries WHERE folder = ? ORDER BY path').all(folder);
    },

    /**
     * One change of a folder's list. `holds(hash)` says whether this Nest has
     * the content. Returns `{ put, removed, missing, refused, freed }` —
     * `freed` = content hashes whose bytes may go now (the caller removes them).
     */
    change(folder, { name, device, put = [], remove = [] }, holds) {
      const out = { put: 0, removed: 0, missing: [], refused: [], freed: [] };
      const now = new Date().toISOString();
      const touched = new Set();
      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO folders (folder, name, device, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(folder) DO UPDATE SET
            name = COALESCE(excluded.name, folders.name),
            device = COALESCE(excluded.device, folders.device),
            updated_at = excluded.updated_at
        `).run(folder, typeof name === 'string' ? name.slice(0, 200) : null, typeof device === 'string' ? device.slice(0, 80) : null, now);
        for (const e of Array.isArray(put) ? put : []) {
          const path = e?.path;
          if (!folderPathOk(path)) { out.refused.push(String(path).slice(0, 200)); continue; }
          if (typeof e.hash !== 'string' || !HASH.test(e.hash)) { out.refused.push(path); continue; }
          if (!holds(e.hash)) { out.missing.push(path); continue; }
          const old = db.prepare('SELECT hash FROM folder_entries WHERE folder = ? AND path = ?').get(folder, path);
          if (old && old.hash !== e.hash) touched.add(old.hash);
          db.prepare(`
            INSERT INTO folder_entries (folder, path, hash, size, mtime) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(folder, path) DO UPDATE SET hash = excluded.hash, size = excluded.size, mtime = excluded.mtime
          `).run(folder, path, e.hash, Math.max(0, Math.floor(Number(e.size) || 0)), Math.max(0, Math.floor(Number(e.mtime) || 0)));
          out.put++;
        }
        for (const path of Array.isArray(remove) ? remove : []) {
          if (!folderPathOk(path)) { out.refused.push(String(path).slice(0, 200)); continue; }
          const old = db.prepare('SELECT hash FROM folder_entries WHERE folder = ? AND path = ?').get(folder, path);
          if (!old) continue;
          db.prepare('DELETE FROM folder_entries WHERE folder = ? AND path = ?').run(folder, path);
          touched.add(old.hash);
          out.removed++;
        }
      });
      tx();
      for (const h of touched) if (!referenced(h)) out.freed.push(...folderKeys(h));
      return out;
    },

    /** The whole folder goes; its bytes too where nothing else names them. */
    drop(folder) {
      const hashes = db.prepare('SELECT DISTINCT hash FROM folder_entries WHERE folder = ?').all(folder).map((r) => r.hash);
      db.transaction(() => {
        db.prepare('DELETE FROM folder_entries WHERE folder = ?').run(folder);
        db.prepare('DELETE FROM folders WHERE folder = ?').run(folder);
      })();
      const freed = [];
      for (const h of hashes) if (!referenced(h)) freed.push(...folderKeys(h));
      return { freed };
    },
  };
}
