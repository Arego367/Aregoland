// Smoke: the Nest's folder lists (4225z/A, daemon/nest/folder-store.js + byte-server.js).
//
// Driven against the REAL byte server and store:
//   1. PUT /nest/folder/<id>: an entry whose content this Nest holds is
//      listed; one whose content it does not hold comes back as `missing`
//      (a list may never name bytes that are not here — a device would drop
//      its local copy for nothing); a path outside the folder is `refused`.
//   2. GET /nest/folder/<id> and /nest/folders answer encrypted and name
//      exactly what was listed (count, bytes).
//   3. Taking an entry out gives its bytes back — only area `folders`, and
//      only once no other folder entry names the same content; a document
//      with the same content stays.
//   4. DELETE /nest/folder/<id>: the list goes, its bytes too.
//   5. Without the account: 401; a broken folder id: 400.
//
// 4307h: the folders are sealed at rest. The folder id is the device's HMAC of
// its folder, each entry `{id, addr, meta}` — the entry id an HMAC of folder +
// path, the address of the sealed object, the sealed meta (path, size, mtime,
// hashes) this Nest cannot open. So the checks here are on that form: held
// address → listed, else `missing`; a broken id or meta → `refused`; an object
// goes when no entry names it and no device pinned it. The plain lists from
// before stay readable and can still be emptied (6), but take no new entry.
//
// Mutant (tests/mutants/tests/nest-folders.smoke.mjs.patch): the Nest lists
// content it does not hold — 1 goes red.
//
// Run:  node tests/nest-folders.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { createFolderStore } from '../daemon/nest/folder-store.js';
import { smokePort } from '../signaling-server/test-port.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.message ?? err}`); }
}

const dir = mkdtempSync(join(tmpdir(), 'nest-folders-'));
const store = openNestStore(dir);
const nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
const SECRET = 'secret-4225ag';
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: 'AC-4225-AG00', deviceName: 'Nest (t)' } });
await once(handle.server, 'listening');
const { authToken, key } = deriveNestByteMaterial(SECRET);
const base = `http://127.0.0.1:${cfg.bytePort}`;
const auth = { Authorization: `Bearer ${authToken}` };
const seal = (obj) => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(obj))), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]);
};
const open = (buf) => {
  const iv = buf.subarray(0, 12); const tag = buf.subarray(buf.length - 16);
  const d = createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString('utf8'));
};
const getEnc = async (path) => open(Buffer.from(await (await fetch(`${base}${path}`, { headers: auth })).arrayBuffer()));
const put = (id, patch) => fetch(`${base}/nest/folder/${id}`, { method: 'PUT', headers: auth, body: seal(patch) });

const hex = (s) => createHash('sha256').update(s).digest('hex');
// What the device would send: HMAC ids and a sealed meta — to this Nest opaque.
const ID = hex('folder-id one');
const ID2 = hex('folder-id two');
const entryId = (folder, path) => hex(`${folder}\n${path}`);
const fakeMeta = (o) => randomBytes(30).toString('base64') + Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '');
const bytesA = randomBytes(64); // the sealed object (opaque)
const addrA = hex('addr A');
const addrB = hex('addr B (not here)');
await nest.acceptRest(addrA, bytesA, { ctHash: hex(bytesA), pinned: false });

try {
  await check('1 held → listed, not held → missing, a broken id or meta → refused', async () => {
    const r = await put(ID, {
      v: 2, meta: fakeMeta({ name: 'folder' }),
      put: [
        { id: entryId(ID, 'Bank/Bericht.pdf'), addr: addrA, meta: fakeMeta({ p: 1 }) },
        { id: entryId(ID, 'Bank/Fehlt.pdf'), addr: addrB, meta: fakeMeta({ p: 2 }) },
        { id: '../etc/passwd', addr: addrA, meta: fakeMeta({ p: 3 }) },
        { id: entryId(ID, 'x'), addr: addrA, meta: 'not base64 !' },
      ],
    });
    assert.strictEqual(r.status, 200);
    const body = await r.json();
    assert.strictEqual(body.put, 1, JSON.stringify(body));
    assert.deepStrictEqual(body.missing, [entryId(ID, 'Bank/Fehlt.pdf')]);
    assert.deepStrictEqual(body.refused, ['../etc/passwd', entryId(ID, 'x')]);
  });

  await check('2 the lists answer encrypted and name exactly what was listed', async () => {
    const one = await getEnc(`/nest/folder/${ID}`);
    assert.strictEqual(one.sealed.length, 1);
    assert.strictEqual(one.sealed[0].id, entryId(ID, 'Bank/Bericht.pdf'));
    assert.strictEqual(one.sealed[0].addr, addrA);
    assert.deepStrictEqual(one.entries, [], 'no plain entries');
    const all = await getEnc('/nest/folders');
    assert.strictEqual(all.folders.length, 1);
    assert.strictEqual(all.folders[0].id, ID);
    assert.ok(typeof all.folders[0].meta === 'string' && all.folders[0].meta.length > 0, 'the name is a sealed meta');
    assert.strictEqual(all.folders[0].name, undefined, 'no plain name');
    assert.strictEqual(all.folders[0].count, 1);
    assert.strictEqual(all.folders[0].bytes, bytesA.length, 'bytes = the sealed size');
  });

  await check('3 taking an entry out frees only unreferenced, unpinned objects', async () => {
    // The same object in a second folder.
    assert.strictEqual((await (await put(ID2, { v: 2, put: [{ id: entryId(ID2, 'Kopie.pdf'), addr: addrA, meta: fakeMeta({}) }] })).json()).put, 1);
    await (await put(ID, { v: 2, remove: [entryId(ID, 'Bank/Bericht.pdf')] })).json();
    assert.ok(nest.restObject(addrA), 'still named by the second folder — the bytes stay');
    const out = await (await put(ID2, { v: 2, remove: [entryId(ID2, 'Kopie.pdf')] })).json();
    assert.strictEqual(out.removed, 1);
    assert.ok(!nest.restObject(addrA), 'no entry names it any more — the object goes');
    // An object a device keeps on its own (pinned) is never taken.
    await nest.acceptRest(addrA, bytesA, { ctHash: hex(bytesA), pinned: true });
    assert.strictEqual((await (await put(ID, { v: 2, put: [{ id: entryId(ID, 'x.pdf'), addr: addrA, meta: fakeMeta({}) }] })).json()).put, 1);
    await (await put(ID, { v: 2, remove: [entryId(ID, 'x.pdf')] })).json();
    assert.ok(nest.restObject(addrA), 'the pinned object stays');
  });

  await check('4 DELETE a folder: the list goes', async () => {
    const addrC = hex('addr C');
    await nest.acceptRest(addrC, randomBytes(40), { ctHash: hex('c'), pinned: false });
    await (await put(ID, { v: 2, put: [{ id: entryId(ID, 'y.pdf'), addr: addrC, meta: fakeMeta({}) }] })).json();
    assert.strictEqual((await fetch(`${base}/nest/folder/${ID}`, { method: 'DELETE', headers: auth })).status, 200);
    assert.deepStrictEqual((await getEnc(`/nest/folder/${ID}`)).sealed, []);
    assert.ok(!(await getEnc('/nest/folders')).folders.some((f) => f.id === ID));
    assert.ok(!nest.restObject(addrC), 'its unpinned object went with it');
  });

  await check('5 without the account 401, a broken id 400', async () => {
    assert.strictEqual((await fetch(`${base}/nest/folders`)).status, 401);
    assert.strictEqual((await fetch(`${base}/nest/folder/a%2F..%2Fb`, { headers: auth })).status, 400);
  });

  await check('6 legacy: a plain list from before is read and emptied, but takes no new entry', async () => {
    // A Nest from before 4307h: its plain routes are open (an earlier check
    // here emptied this one, which closes them for good — 4307i).
    store.set('legacy_closed', '');
    const plain = Buffer.from('Bericht an die Bank');
    const A = hex(plain);
    await nest.accept(A, 'folders', plain, { name: 'Bericht.pdf', mime: 'application/pdf' });
    const fs = createFolderStore(store.db);
    fs.change('folder-old-4225', { name: 'Alt', put: [{ path: 'Bericht.pdf', hash: A, size: plain.length, mtime: 1 }] }, () => true);
    const all = await getEnc('/nest/folders');
    const old = all.folders.find((f) => f.id === 'folder-old-4225');
    assert.ok(old && old.legacy === 1 && old.name === 'Alt', 'listed, marked legacy');
    assert.deepStrictEqual((await getEnc('/nest/folder/folder-old-4225')).entries, [{ path: 'Bericht.pdf', hash: A, size: plain.length, mtime: 1 }]);
    const refused = await put('folder-old-4225', { put: [{ path: 'Neu.pdf', hash: A, size: plain.length, mtime: 2 }] });
    assert.strictEqual(refused.status, 426, 'a new plain entry → 426');
    assert.strictEqual((await refused.json()).error, 'rest_required');
    const out = await (await put('folder-old-4225', { remove: ['Bericht.pdf'] })).json();
    assert.strictEqual(out.removed, 1, 'a plain entry can still go');
    assert.ok(!nest.holds(A), '… and its plain bytes with it (area folders)');
  });
} finally {
  handle.close?.();
  handle.server?.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `\nnest-folders.smoke: ${failed} RED` : '\nnest-folders.smoke: all green');
process.exit(failed ? 1 : 0);
