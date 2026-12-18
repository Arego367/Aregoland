// 5527g — THE HOUSE STORAGE SET FROM THE APP (card 6.73 „The house storage
// from the app", plan 4724p/x piece 5, designer order 5527p point 6).
//
// Until now a node learned its house storage (S3) only from the installer's
// questions (`S3_*` in its .env). Now the founder and his admins set it from
// the app, over the house line straight to the node — never through our
// server:
//
//  * `node_storage_ask {spaceId, nodeId, reqId}` → `node_storage {…, endpoint,
//    bucket, accessKey, region, secretSet, moveFailed}` — the secret key is
//    never sent back, only whether one is set.
//  * `node_storage_set {spaceId, nodeId, reqId, endpoint, bucket, accessKey,
//    secretKey?, region}` → `node_storage_result {reqId, ok, moving?, error?}`.
//    An empty secret keeps the one set. The node first tries the new storage
//    (HEAD of the bucket); a refusal answers `unreachable` and changes
//    nothing.
//
// WHO: only a device of the house's helper list — the founder's and his
// admins' devices (`computeHelperAcl`, the node's copy of our server's
// `idDarfHausServer`); anyone else gets `not_allowed`. A frame naming another
// node answers `wrong_node` (a house may have several main nodes, the app's
// line reaches one of them).
//
// THE SETTING lies in `<data>/storage-settings.sealed`, AES-GCM under a key
// derived from the node key (HKDF, an info of its own) — on a node set up by
// the installer that key is itself sealed to the machine (3510bp), so the
// file opens only in the running service. It stands above the .env: once
// written, `S3_*` no longer counts.
//
// A CHANGE MOVES THE HOUSE'S DATA (rule 146: content never gets lost). The
// node writes the change as `pending` and restarts (exit 75, both the
// installer's unit and the dev units restart it); at the next start, before
// anything reads or writes the house store, `applyStorageSettings` copies
// every object of this house (`houseStorePrefix`, nothing else of a shared
// bucket) from the old storage to the new one and only then switches. A copy
// that fails keeps the old storage and is remembered (`lastMove`), and the
// next ask says so (`moveFailed`).

import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { createS3Client } from './s3-client.js';
import { houseStorePrefix } from './house-store.js';
import { computeHelperAcl } from './house-lists.js';

const { subtle } = globalThis.crypto;
const FILE = 'storage-settings.sealed';
const SEAL_INFO = 'aregoland/node/storage-settings/v1';

export const STORAGE_ASK = 'node_storage_ask';
export const STORAGE_ANSWER = 'node_storage';
export const STORAGE_SET = 'node_storage_set';
export const STORAGE_RESULT = 'node_storage_result';
/** The exit code that asks the service manager for a restart (EX_TEMPFAIL). */
export const STORAGE_RESTART_CODE = 75;

const hex = (id) => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

async function sealKey(identity) {
  const d = Buffer.from(String(identity?.privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(SEAL_INFO) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** The sealed setting, or null (none written, or it does not open). */
export async function readStorageSettings(dataDir, identity) {
  const path = resolve(dataDir, FILE);
  if (!existsSync(path)) return null;
  try {
    const b = readFileSync(path);
    if (b[0] !== 1 || b.length < 14) return null;
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(1, 13) }, await sealKey(identity), b.subarray(13));
    const obj = JSON.parse(new TextDecoder().decode(plain));
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

export async function writeStorageSettings(dataDir, identity, obj) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(identity), new TextEncoder().encode(JSON.stringify(obj)));
  const path = resolve(dataDir, FILE);
  const tmp = `${path}.neu`;
  writeFileSync(tmp, Buffer.concat([Buffer.from([1]), Buffer.from(iv), Buffer.from(ct)]), { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch { /* the mode above holds */ }
  renameSync(tmp, path);
}

/** A storage as the adapter takes it, or null when it is not complete. */
function complete(cfg) {
  if (!cfg?.endpoint || !cfg?.bucket || !cfg?.accessKey || !cfg?.secretKey) return null;
  return { endpoint: cfg.endpoint, region: cfg.region || 'eu-central', bucket: cfg.bucket, accessKey: cfg.accessKey, secretKey: cfg.secretKey };
}

const same = (a, b) => !!a && !!b && a.endpoint === b.endpoint && a.bucket === b.bucket
  && a.accessKey === b.accessKey && a.secretKey === b.secretKey && (a.region || '') === (b.region || '');

function clientOf(cfg) {
  return createS3Client({ endpoint: cfg.endpoint, region: cfg.region || 'eu-central', accessKey: cfg.accessKey, secretKey: cfg.secretKey, bucket: cfg.bucket });
}

/** Every object of this house from `from` to `to`; throws at the first that does not go. */
export async function moveHouseObjects({ from, to, prefix, log = () => {} }) {
  const a = clientOf(from);
  const b = clientOf(to);
  const list = await a.listObjects(`${prefix}/`);
  let n = 0;
  for (const { key } of list) {
    const bytes = await a.getObject(key);
    await b.putObject(key, bytes, 'application/octet-stream');
    n++;
  }
  log(`[storage] ${n} Objekte des Hauses in den neuen Speicher umgezogen`);
  return n;
}

/**
 * At start, before the house store opens: the storage this node uses — the
 * sealed setting above the .env — and a pending change moved and taken over
 * first. Returns the storage config for `createStorageAdapter`.
 */
export async function applyStorageSettings({ envStorage, dataDir, identity, nodeId, spaceId, mainNode, log = () => {}, now = () => Date.now() }) {
  const s = await readStorageSettings(dataDir, identity);
  if (!s) return envStorage;
  const current = complete(s.current) ?? envStorage;
  if (!s.pending?.to) return current;
  const to = complete(s.pending.to);
  const from = complete(s.pending.from);
  let lastMove;
  if (!to) {
    lastMove = { ok: false, at: now(), error: 'invalid' };
  } else if (!from || !mainNode) {
    lastMove = { ok: true, at: now(), moved: 0 };
  } else {
    try {
      const prefix = await houseStorePrefix({ identity, nodeId, spaceId });
      const moved = await moveHouseObjects({ from, to, prefix, log });
      lastMove = { ok: true, at: now(), moved };
    } catch (err) {
      log(`[storage] Umzug in den neuen Speicher fehlgeschlagen — der alte bleibt in Gebrauch: ${err.message}`);
      lastMove = { ok: false, at: now(), error: 'move_failed' };
    }
  }
  const next = { current: lastMove.ok ? to : (complete(s.current) ?? null), pending: null, lastMove };
  await writeStorageSettings(dataDir, identity, next);
  if (lastMove.ok) log('[storage] neuer Haus-Speicher übernommen');
  return lastMove.ok ? to : current;
}

function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t || t.length > max || /[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
}

/** The fields of a `node_storage_set`, or null when one is not acceptable. */
export function readStorageFields(msg) {
  const endpoint = cleanText(msg?.endpoint, 256);
  if (!endpoint) return null;
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const bucket = cleanText(msg?.bucket, 63);
  if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) return null;
  const accessKey = cleanText(msg?.accessKey, 128);
  if (!accessKey) return null;
  const region = msg?.region === undefined || msg?.region === '' ? 'eu-central' : cleanText(msg.region, 64);
  if (!region) return null;
  const secret = msg?.secretKey === undefined || msg?.secretKey === '' ? null : cleanText(msg.secretKey, 256);
  if (msg?.secretKey !== undefined && msg?.secretKey !== '' && !secret) return null;
  return { endpoint: endpoint.replace(/\/+$/, ''), bucket, accessKey, region, secretKey: secret };
}

/**
 * The frames on the house line. `active()` = the storage this run uses;
 * `houseState()` = the node's held house state; `restart()` ends the process
 * so the service manager starts it again on the new setting.
 */
export function createStorageLine({ spaceId, nodeId, dataDir, identity, active, houseState, restart, tryStorage = (cfg) => clientOf(cfg).headBucket(), log = () => {}, now = () => Date.now() }) {
  let busy = false;
  function isHelper(deviceId) {
    const state = houseState();
    if (!state) return false;
    const ids = computeHelperAcl(state.members ?? []).reader_ids.map(hex);
    return ids.includes(hex(deviceId));
  }
  function answer(line, frame) {
    try { line.send(JSON.stringify(frame)); } catch { /* gone */ }
  }
  return {
    onFrame(deviceId, msg, line) {
      if (msg?.type !== STORAGE_ASK && msg?.type !== STORAGE_SET) return false;
      if (String(msg.spaceId ?? '') !== spaceId) return true;
      const reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : null;
      const reply = msg.type === STORAGE_ASK ? STORAGE_ANSWER : STORAGE_RESULT;
      const base = { type: reply, spaceId, nodeId, reqId };
      if (String(msg.nodeId ?? '') !== nodeId) { answer(line, { ...base, ok: false, error: 'wrong_node' }); return true; }
      if (!isHelper(deviceId)) { answer(line, { ...base, ok: false, error: 'not_allowed' }); return true; }
      if (msg.type === STORAGE_ASK) {
        void (async () => {
          const s = await readStorageSettings(dataDir, identity).catch(() => null);
          const cur = active();
          answer(line, {
            ...base, ok: true,
            endpoint: cur?.endpoint ?? '', bucket: cur?.bucket ?? '', accessKey: cur?.accessKey ?? '', region: cur?.region ?? '',
            secretSet: !!cur?.secretKey,
            moveFailed: s?.lastMove && !s.lastMove.ok ? { at: s.lastMove.at } : null,
          });
        })();
        return true;
      }
      if (busy) { answer(line, { ...base, ok: false, error: 'busy' }); return true; }
      const fields = readStorageFields(msg);
      const cur = complete(active());
      const next = fields ? complete({ ...fields, secretKey: fields.secretKey ?? cur?.secretKey }) : null;
      if (!next) { answer(line, { ...base, ok: false, error: 'invalid' }); return true; }
      if (same(next, cur)) { answer(line, { ...base, ok: true, moving: false }); return true; }
      busy = true;
      void (async () => {
        try {
          try { await tryStorage(next); } catch (err) {
            log(`[storage] neuer Haus-Speicher nicht erreichbar: ${err.message}`);
            answer(line, { ...base, ok: false, error: 'unreachable' });
            return;
          }
          const s = await readStorageSettings(dataDir, identity).catch(() => null);
          await writeStorageSettings(dataDir, identity, { current: s?.current ?? null, pending: { from: cur, to: next, at: now() }, lastMove: s?.lastMove ?? null });
          log(`[storage] Haus-Speicher von ${String(deviceId).slice(0, 8)}… geändert — Neustart${cur ? ' mit Umzug' : ''}`);
          answer(line, { ...base, ok: true, moving: !!cur });
          setTimeout(restart, 500);
        } catch (err) {
          log(`[storage] Haus-Speicher nicht gespeichert: ${err.message}`);
          answer(line, { ...base, ok: false, error: 'not_saved' });
        } finally {
          busy = false;
        }
      })();
      return true;
    },
  };
}
