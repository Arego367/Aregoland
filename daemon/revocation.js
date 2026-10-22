// 3510cn — A REMOVED NODE DELETES ITS KEYS (Aras 3510bf, card 6.73).
//
// „Wird ein Knoten entfernt, löscht er ALLE seine Schlüssel — nur Schlüssel,
// nie Inhalte." When the house takes the node off (DELETE /space-node), the
// server tells the node on its line (`space_node_revoked`) and closes it; a
// node that was offline hears it at its next login (`node_auth_error`
// `node_revoked`). Either way the daemon then deletes:
//   * its Olm account and every session (node-olm.js `wipe`),
//   * the sender keys and MLS group state it holds for the house (3510cq:
//     `node_mls`, its group state and KeyPackages; 3510de: `node_folder_keys`),
//   * the account-key lineage it learned (3510ct); the house state it keeps
//     (3510cu) stays — content — but its seal key comes from the node key, so
//     with that key it is unreadable,
//   * its own identity key, where it lies in the data folder. On a node set up
//     by the installer the identity lies sealed under /etc/aregoland-node,
//     where the service cannot write; the daily update run (root) deletes it
//     there when it finds the mark below (daemon/install.sh).
// and leaves a mark `revoked` in the data folder, so a restart does nothing
// any more instead of logging in again. The house's posts it kept (chat_posts),
// its log and the Wünsche stay — content is never deleted unasked.
//
// The house's own keys rotate on the members' side (3510co: the node leaves
// the readers, every member's channel key turns over; 3510cq: its MLS leaf).

import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { resolve } from 'path';

export const REVOKED_MARK = 'revoked';

export function revokedMark(dataDir) {
  const path = resolve(dataDir, REVOKED_MARK);
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return { revoked_at: null }; }
}

/** Deletes every key the node holds; idempotent. Returns what it removed. */
export function wipeNodeKeys({ db, dataDir, identity, nodeId, nodeOlm = null, log = () => {} }) {
  const removed = [];
  if (nodeOlm) { nodeOlm.wipe(); removed.push('olm'); }
  for (const table of ['node_olm_sessions', 'node_olm', 'sender_keys', 'mls_group_state', 'node_account_lineage', 'node_mls', 'node_folder_keys']) {
    try { db.exec(`DELETE FROM ${table}`); removed.push(table); } catch { /* table not there */ }
  }
  if (identity?.path && !identity.sealed && existsSync(identity.path)) {
    rmSync(identity.path, { force: true });
    removed.push('identity');
  }
  writeFileSync(resolve(dataDir, REVOKED_MARK), JSON.stringify({ node_id: nodeId, revoked_at: new Date().toISOString() }), { mode: 0o600 });
  log(`[knoten] Aus dem Haus entfernt — alle Schlüssel gelöscht (${removed.join(', ')}). Inhalte bleiben; der Knoten tut nichts mehr.`);
  return removed;
}
