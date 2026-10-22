// 3510de — THE NODE HANDS NEW MEMBERS THE HOUSE CLOUD'S FOLDER KEYS (card 6.73).
//
// A folder of the house cloud is read with its folder key (src/app/lib/
// space-cloud-folder-key*.ts). A member who joined, or was away when a key was
// set, asks the house's key holders (founder, admins) on opening the cloud
// (`requestSpaceCloudFolderKeys`) — none of them online, no key, no files.
// The node now holds them too and answers:
//
//  * IN: the device acting for the founder hands the node every folder key
//    generation it holds (kind `folder_keys`, with the house state,
//    src/app/lib/node-folder-keys.ts) — taken only from the founder's side of
//    the house state the node holds. Kept sealed on the node's own disk: they
//    are keys, not house data (AES-GCM under a key derived from the node key).
//  * OUT: to a member device's `folder_key_request` (over the node's Olm
//    line), the generations that member may hold, under the founder-signed
//    folder policies of the house state (3510cu) — the rule of the app's
//    `folderKeyForwardAllowed`, fail-closed (the founder's own devices get
//    every key — they handed them in):
//      - the house's name key (`__space-names__`) — never restricted;
//      - a folder with a signed policy: `all` → yes; `restricted` → only a
//        named device or a holder of a named role;
//      - no signed policy: a plain member's first-upload key (never
//        restricted) → yes; a key the handing device set itself and holds no
//        local restriction for (`open`) → yes; any other key set by the founder
//        or an admin → no (its setter may hold a local restriction the node
//        cannot see; the setter answers that one itself).
//    One answer per member every ANSWER_GAP_MS.
//
// Removal: `node_folder_keys` goes with the node's other keys (revocation.js).

import { houseDevicesOf } from './node-member-line.js';
import { founderSideOf } from './node-mls.js';
import { findSpaceMember, memberRoleList } from './house-view.js';

const { subtle } = globalThis.crypto;
const INFO = 'aregoland/node/folder-keys/v1';
export const SPACE_NAME_FOLDER_ID = '__space-names__';
export const ANSWER_GAP_MS = 30_000;
const KEY_RE = /^[A-Za-z0-9+/]{43}=$/;
const MAX_KEYS = 2000;
const PER_MESSAGE = 50;

async function sealKeyFor(privateKeyJwk, nodeId) {
  const d = Buffer.from(String(privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${INFO}|${nodeId}`) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** May the requester hold this generation? (`folderKeyForwardAllowed`, from the signed policies only.) */
export function folderKeyAllowed(state, gen, requesterId) {
  if (gen.folderId === SPACE_NAME_FOLDER_ID) return true;
  const policy = (state.folderSharePolicies ?? []).find((p) => p.folder_id === gen.folderId);
  if (!policy) return gen.trust === 'member' || gen.open === true;
  if (policy.mode === 'all') return true;
  const member = findSpaceMember(state.members ?? [], requesterId);
  const roles = member ? memberRoleList(member) : [];
  return (policy.member_device_ids ?? []).includes(requesterId) || (policy.roles ?? []).some((r) => roles.includes(r));
}

export async function createNodeFolderKeys({ db, identity, nodeId, spaceId, houseState, memberLine, now = () => Date.now(), log = () => {} }) {
  const sealKey = await sealKeyFor(identity.privateKeyJwk, nodeId);
  db.exec(`CREATE TABLE IF NOT EXISTS node_folder_keys (
    folder_id TEXT NOT NULL,
    key_id    TEXT NOT NULL,
    sealed    TEXT NOT NULL,
    PRIMARY KEY (folder_id, key_id)
  )`);
  const put = db.prepare('INSERT INTO node_folder_keys (folder_id, key_id, sealed) VALUES (?, ?, ?) ON CONFLICT(folder_id, key_id) DO UPDATE SET sealed = excluded.sealed');
  const count = db.prepare('SELECT COUNT(*) AS n FROM node_folder_keys');
  const all = db.prepare('SELECT sealed FROM node_folder_keys');
  const lastAnswered = new Map();

  async function seal(obj) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, sealKey, new TextEncoder().encode(JSON.stringify(obj)));
    return JSON.stringify({ v: 1, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') });
  }
  async function unseal(text) {
    try {
      const { v, iv, ct } = JSON.parse(text);
      if (v !== 1) return null;
      return JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(iv, 'base64') }, sealKey, Buffer.from(ct, 'base64'))));
    } catch { return null; }
  }
  const okGen = (g) => g && typeof g.folderId === 'string' && g.folderId && g.folderId.length <= 200
    && typeof g.keyId === 'string' && g.keyId && g.keyId.length <= 200 && KEY_RE.test(String(g.keyBase64 ?? ''))
    && typeof g.setBy === 'string' && g.setBy.length <= 200 && Number.isFinite(Date.parse(g.setAt ?? ''));

  return {
    /** Olm kind `folder_keys`: generations from the founder's side. Returns how many were kept. */
    async receive({ sender, message }) {
      const state = await houseState.current();
      if (!state || message?.spaceId !== spaceId || !founderSideOf(state).includes(sender)) return 0;
      let n = 0;
      for (const g of Array.isArray(message.keys) ? message.keys.slice(0, PER_MESSAGE * 4) : []) {
        if (!okGen(g)) continue;
        if (count.get().n >= MAX_KEYS) break;
        put.run(g.folderId, g.keyId, await seal({ folderId: g.folderId, keyId: g.keyId, keyBase64: g.keyBase64, setBy: g.setBy, setAt: g.setAt, trust: g.trust === 'member' ? 'member' : 'authority', open: g.open === true }));
        n++;
      }
      if (n) log(`[cloud] ${n} Ordner-Schlüssel vom Gründer gehalten`);
      return n;
    },

    /** Olm kind `folder_key_request` from a member device. Returns how many keys went out. */
    async answer({ sender }) {
      const state = await houseState.current();
      if (!state || !houseDevicesOf(state).has(sender)) return 0;
      const t = now();
      if (t - (lastAnswered.get(sender) ?? -Infinity) < ANSWER_GAP_MS) return 0;
      lastAnswered.set(sender, t);
      if (lastAnswered.size > 1000) lastAnswered.delete(lastAnswered.keys().next().value);
      const founderSide = founderSideOf(state).includes(sender);
      const gens = [];
      for (const row of all.all()) {
        const g = await unseal(row.sealed);
        if (g && (founderSide || folderKeyAllowed(state, g, sender))) gens.push(g);
      }
      let sent = 0;
      for (let i = 0; i < gens.length; i += PER_MESSAGE) {
        const keys = gens.slice(i, i + PER_MESSAGE);
        if ((await memberLine.sendTo(sender, { kind: 'folder_keys_from_node', keys })).sent) sent += keys.length;
      }
      if (sent) log(`[cloud] ${sent} Ordner-Schlüssel an ${String(sender).slice(0, 8)}… vom Knoten`);
      return sent;
    },

    /** For the status and the smoke test: the folder/key ids held. */
    held: () => db.prepare('SELECT folder_id AS folderId, key_id AS keyId FROM node_folder_keys').all(),
  };
}
