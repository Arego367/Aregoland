// 5530w — THE NOTICES OUTLIVE THE HOUSE (card 6.73, 6.87).
//
// When the founder closes the house, our server clears everything it keeps of
// it, this node's row too — so the node's next login is answered
// `node_revoked`, and the node deletes its keys and falls silent
// (revocation.js). But the death notices of the members who were away wait
// HERE (house-held.js): with the node silent they would keep a house in their
// list that is no more.
//
// So a node turned away at its LOGIN that still holds notices puts them — and
// nothing else — into `closed-notices.json` in its data folder and keeps its
// door open for them: whoever proves themselves gets the notices sealed for
// them, then `not_member`. No house state, no key, no other frame; it cannot
// open what it hands over. A node the house took off by hand
// (`space_node_revoked` on its line) does not do this: the house lives on,
// elsewhere.
//
// The file goes, and the door closes, with the last notice handed over or
// after HELD_DAYS. It survives a restart (index.js asks at start).

import Database from 'better-sqlite3';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHouseHeld, HELD_DAYS } from './house-held.js';
import { startHouseLineServer } from './house-line-server.js';

export const CLOSED_FILE = 'closed-notices.json';
const SWEEP_EVERY_MS = 60 * 60 * 1000;

function write(path, content) {
  writeFileSync(`${path}.new`, JSON.stringify(content), { mode: 0o600 });
  renameSync(`${path}.new`, path);
}

/** Puts the waiting notices aside before the node's tables and keys go. How many. */
export function keepClosedNotices({ dataDir, spaceId, nodeId, held }) {
  const rows = held?.notices() ?? [];
  if (rows.length) write(resolve(dataDir, CLOSED_FILE), { v: 1, space_id: spaceId, node_id: nodeId, rows });
  return rows.length;
}

/**
 * Opens the door for the notices put aside, if there are any. `line` is the
 * house line's settings (config.js `houseLine`). Returns the running door
 * (`reload`, `close`) or null.
 */
export function serveClosedNotices({ dataDir, line, log = () => {}, now = Date.now }) {
  const path = resolve(dataDir, CLOSED_FILE);
  if (!line || !existsSync(path)) return null;
  let kept;
  try { kept = JSON.parse(readFileSync(path, 'utf8')); } catch { kept = null; }
  if (kept?.v !== 1 || typeof kept.space_id !== 'string' || !Array.isArray(kept.rows)) {
    log('[held] Aufgehobene Hinweise unlesbar — die Haus-Leitung bleibt zu');
    return null;
  }
  const held = createHouseHeld({ db: new Database(':memory:'), spaceId: kept.space_id, now, log });
  held.load(kept.rows);

  let server = null;
  let sweep = null;
  const close = async () => { clearInterval(sweep); const s = server; server = null; await s?.close(); };
  /** Writes what is left; the last one gone ends it all. */
  const settle = () => {
    const rows = held.notices();
    if (rows.length) { write(path, { ...kept, rows }); return; }
    rmSync(path, { force: true });
    log('[held] Alle Hinweise des geschlossenen Hauses übergeben oder abgelaufen — die Haus-Leitung schließt');
    // The line that took the last one still gets its `not_member`.
    setTimeout(() => { void close(); }, 5_000).unref?.();
  };
  server = startHouseLineServer({
    port: line.port, host: line.host, tls: line.tls,
    spaceId: kept.space_id, nodeId: String(kept.node_id ?? ''),
    waiting: (id) => {
      const w = held.waiting(id, { member: false });
      return { frames: w.frames, read() { w.read(); settle(); } };
    },
    log,
  });
  server.server.on('listening', () => log(`[held] Das Haus ist geschlossen — ${held.size()} Hinweise warten hier noch auf ihre Mitglieder, höchstens ${HELD_DAYS} Tage`));
  server.server.on('error', (err) => log(`[held] Haus-Leitung für die Hinweise nicht offen: ${err.code ?? err.message}`));
  sweep = setInterval(settle, SWEEP_EVERY_MS);
  sweep.unref?.();
  return { server: server.server, reload: () => server?.reload(), close };
}
