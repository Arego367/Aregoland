// 3510dg — the node's house tables (house state, Wünsche, public page and its
// reports) live in memory and are kept sealed in the house's S3 — never on the
// node's disk (house-db.js, house-store.js `docs`; Aras 3510t, E).
//
// The real modules (wishes.js, public-page.js) on the in-memory database, the
// house store on an in-memory bucket with the S3 adapter's four calls:
//  * a page and Wünsche taken from the founder lie in the bucket after a flush,
//    none of their tables on the disk database;
//  * after a restart the node has them again from the bucket; an unchanged
//    table is not written again;
//  * the bucket holds no house name, no page text, no Wünsche text;
//  * what an older node kept on its disk is copied here and leaves the disk
//    only after the bucket has it — not without a bucket (the tables then stay
//    on the disk), not after a failed write (3510du);
//  * a write broken off halfway leaves the previous version readable;
//  * two upserts on one table before a flush do not throw (3743b);
//  * without the node key nothing comes back.
//
// Run: `node daemon/house-db.smoke.mjs`.

import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { openDaemonStore } from './store.js';
import { createHouseStore } from './house-store.js';
import { createHouseDb, HOUSE_TABLES } from './house-db.js';
import { createPublicPage } from './public-page.js';
import { createWishes } from './wishes.js';
import { loadOrCreateIdentity, importPrivateKey } from './identity.js';
import { sealFor } from './wishes-crypto.js';

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const dir = mkdtempSync(join(tmpdir(), 'house-db-'));
const disk = openDaemonStore(dir);
const identity = await loadOrCreateIdentity(dir);
const NODE = 'node-HOUSEDBHOUSEDB01';
const SPACE = 'haus-3510dg';
const bucket = new Map();
let puts = 0;
let failHead = false;
let failAll = false;
const objects = {
  put: async (k, b) => { if (failAll || (failHead && k.endsWith('/head'))) throw new Error('connection lost'); puts++; bucket.set(k, Buffer.from(b)); },
  get: async (k) => bucket.get(k) ?? null,
  delete: async (k) => { bucket.delete(k); },
  list: async (prefix) => [...bucket.keys()].filter((k) => k.startsWith(prefix)),
};

async function boot(id = identity) {
  const store = await createHouseStore({ objects, identity: id, nodeId: NODE, spaceId: SPACE });
  const houseDb = createHouseDb({ docs: store.docs });
  const signKey = await importPrivateKey(id.privateKeyJwk);
  const page = createPublicPage({ db: houseDb.db, nodeId: NODE, spaceId: SPACE, privateKeyJwk: id.privateKeyJwk, publicKeyJwk: id.publicKeyJwk, signKey, send: () => true });
  const wishes = createWishes({ db: houseDb.db, nodeId: NODE, spaceId: SPACE, privateKeyJwk: id.privateKeyJwk, signKey, send: () => true });
  houseDb.db.exec('CREATE TABLE IF NOT EXISTS node_house_state (space_id TEXT PRIMARY KEY, sealed TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  await houseDb.restore();
  return { houseDb, page, wishes };
}
const fromFounder = async (target, payload, type) => target.handleFrame({ type, space_id: SPACE, from: 'AC-GRUENDER', from_founder: true,
  enc: await sealFor(NODE, identity.publicKeyJwk, payload) });
const publish = (ts, name) => ({ kind: 'public-site', op: 'publish', space_id: SPACE, ts, report_to: [],
  page: { slug: 'sonne', space: { name, description: 'Geheimer Text', language: 'de', tags: [] },
    blocks: { impressum: { name: 'Max Muster', address: 'Weg 1, 12345 Ort', contact: 'max@example.org' } } } });
const wish = { id: 'w-1', spaceId: SPACE, authorId: 'AC-ANNA', title: 'Ein Wunschtext', text: 'Bitte mehr Bänke', status: 'neu',
  createdAt: '2026-10-22T08:00:00.000Z', updatedAt: '2026-10-22T08:00:00.000Z', writeProof: { v: 1, signer_id: 'AC-ANNA', sig: 'x' } };

try {
  console.log('── kept in the bucket, not on the disk ──');
  let n = await boot();
  await fromFounder(n.page, publish('2026-10-22T09:00:00Z', 'Haus Sonne'), 'node_site');
  await fromFounder(n.wishes, { kind: 'space-wishes', op: 'snapshot', space_id: SPACE, records: { wish: [wish] }, ts: new Date().toISOString() }, 'node_wishes');
  expect(n.page.page()?.space.name === 'Haus Sonne' && n.wishes.list().records.wish.length === 1, 'setup: the page and a Wunsch from the founder');
  const wrote = await n.houseDb.flush();
  expect(wrote.length >= 2 && [...bucket.keys()].some((k) => k.includes('/docs/')), `the changed tables go to the bucket (${wrote.join(", ")})`);
  const diskTables = new Set(disk.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  expect(HOUSE_TABLES.every((t) => !diskTables.has(t) || disk.db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c === 0), 'none of the house tables holds a row on the disk');
  const blob = [...bucket.values()].map((b) => b.toString('latin1')).join('');
  expect(!blob.includes('Haus Sonne') && !blob.includes('Geheimer') && !blob.includes('Bänke') && ![...bucket.keys()].join().includes(SPACE),
    'no house name, page text or Wünsche text in the bucket, no house id in a key');
  const putsBefore = puts;
  expect((await n.houseDb.flush()).length === 0 && puts === putsBefore, 'an unchanged table is not written again');
  await n.houseDb.close();

  console.log('\n── after a restart ──');
  n = await boot();
  expect(n.page.page()?.space.name === 'Haus Sonne' && n.wishes.list().records.wish[0]?.text === 'Bitte mehr Bänke', 'the node has the page and the Wunsch again, from the bucket');

  console.log('\n── an upsert on a table already marked (3743b) ──');
  const upsert = n.houseDb.db.prepare(`INSERT INTO node_house_state (space_id, sealed, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(space_id) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`);
  let upsertErr = null;
  try { upsert.run(SPACE, 'a', 1); upsert.run(SPACE, 'b', 2); } catch (err) { upsertErr = err; }
  expect(!upsertErr, `a second upsert before the flush does not throw (${upsertErr?.message ?? 'no error'})`);
  expect((await n.houseDb.flush()).includes('node_house_state'), '… and the table is written at the next flush');

  console.log('\n── a write broken off halfway ──');
  await fromFounder(n.page, publish('2026-10-22T10:00:00Z', 'Haus Mond'), 'node_site');
  failHead = true;
  await n.houseDb.flush();
  failHead = false;
  // The node goes down right there (no close, no second flush).
  n = await boot();
  expect(n.page.page()?.space.name === 'Haus Sonne', 'the previous, complete version is read (the half write is not taken)');
  await fromFounder(n.page, publish('2026-10-22T11:00:00Z', 'Haus Mond'), 'node_site');
  await n.houseDb.flush();
  await n.houseDb.close();
  n = await boot();
  expect(n.page.page()?.space.name === 'Haus Mond', 'the next whole write is taken');
  await n.houseDb.close();

  console.log('\n── the move from disk (3510du: nothing leaves the disk without a copy) ──');
  disk.db.exec('CREATE TABLE IF NOT EXISTS wish_roster (space_id TEXT PRIMARY KEY, json TEXT NOT NULL, received_at TEXT NOT NULL)');
  disk.db.prepare('INSERT INTO wish_roster (space_id, json, received_at) VALUES (?, ?, ?)').run(SPACE, '[{"member_id":"AC-ALT","name":"Alt","founder":true,"moderator":true,"devices":[]}]', '2026-10-01T00:00:00Z');
  const onDisk = () => disk.db.prepare('SELECT COUNT(*) AS c FROM wish_roster').get().c;
  // (a) no bucket: the house tables stay on the disk database, nothing moves.
  const bare = createHouseDb({ docs: null, diskDb: disk.db });
  const bareWishes = createWishes({ db: bare.db, nodeId: NODE, spaceId: SPACE, privateKeyJwk: identity.privateKeyJwk, signKey: await importPrivateKey(identity.privateKeyJwk), send: () => true });
  expect(bare.db === disk.db && bare.moveFromDisk(disk.db).length === 0 && (await bare.flush()).length === 0 && onDisk() === 1 && bareWishes.status().members === 1,
    '(a) no bucket: the tables stay on the disk database, the rows stay, the node works on them');
  // (b) the bucket refuses every write: copied, but the disk keeps its rows.
  failAll = true;
  n = await boot();
  const copiedB = n.houseDb.moveFromDisk(disk.db);
  const writtenB = await n.houseDb.flush();
  n.houseDb.dropFromDisk(disk.db, copiedB, writtenB);
  failAll = false;
  expect(copiedB.includes('wish_roster') && !writtenB.includes('wish_roster') && onDisk() === 1, '(b) a failed write to the bucket: the disk keeps its rows');
  // (c) the write succeeds: only then the disk lets go.
  n = await boot();
  const copiedC = n.houseDb.moveFromDisk(disk.db);
  expect(onDisk() === 1, '(c) copied — still on the disk before the flush');
  const writtenC = await n.houseDb.flush();
  n.houseDb.dropFromDisk(disk.db, copiedC, writtenC);
  expect(writtenC.includes('wish_roster') && onDisk() === 0 && n.wishes.status().members === 1, '(c) written to the bucket → then gone from the disk');
  await n.houseDb.close();
  n = await boot();
  expect(n.wishes.status().members === 1, '… and back after a restart, from the bucket');
  await n.houseDb.close();

  console.log('\n── without the node key ──');
  const otherDir = mkdtempSync(join(tmpdir(), 'house-db-other-'));
  const stranger = await boot(await loadOrCreateIdentity(otherDir));
  expect(stranger.page.page() === null && stranger.wishes.list().records.wish.length === 0, 'another key gets nothing back');
  await stranger.houseDb.close();
  rmSync(otherDir, { recursive: true, force: true });
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  disk.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
