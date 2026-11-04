// 4307g (card 10.64) — a Nest holds the byte key and the account token, never
// the account secret. Whoever hosts a Nest (a rented server, its disk) must not
// derive the keys the account's devices seal its content with, nor any other
// account key.
//
// Driven: the REAL Nest store (`daemon/nest/account-store.js`, a real nest.db
// on disk), the REAL anchor and hand-over readers (`account-crypto.js`), the
// REAL rotation door (`nest-rotation.js`, only the server registry is a stub)
// and the REAL app helper that builds the wire material (`nest-byte-crypto.ts`).
//
// Held here:
//   [core] a nest.db from before 4307g (the secret in it): opened once, it
//          holds the same byte key + token, and no byte of nest.db, its WAL or
//          its SHM contains the secret any more
//   [core] a pairing with the current app's anchor (`nest_key`/`nest_auth`)
//          stores the material and no secret; an anchor of an older app (the
//          secret) stores the same material and still no secret
//   [core] a rotation hand-over v2 is taken: the new material serves, the
//          file holds neither the old nor the new secret; a v1 hand-over
//          (older app) is taken the same way, its secret dropped
//   [core] the app's `nestMaterialWire` writes exactly what the Nest reads
//          (`materialFromWire`) — the key and token of `deriveNestByteMaterial`
//   [core] a broken `nest_key` (wrong length) is no material
//
// Runs as:  npx tsx tests/nest-without-root.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k), clear: () => ls.clear(), key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { nestMaterialWire } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { deriveNestByteMaterial, materialFromWire, materialToWire } = await import('../daemon/nest/nest-byte-crypto.js');
const { decryptNestPairAnchor, encryptNestPairAnchorForTest, encryptNestHandoverForTest, deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');
const { createRotationDoor, handoverSignedData } = await import('../daemon/nest/nest-rotation.js');
const { loadOrCreateIdentity, importPrivateKey, signWithKey } = await import('../daemon/identity.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const EUDI = 'eudi-hash-4307g';
const OLD = 'account-secret-4307g-the-old-one';
const NEW = 'account-secret-4307g-after-rotation';
const V1 = 'account-secret-4307g-from-an-old-app';

/** Every byte nest.db and its sidecars hold, as latin1 text (a secret is ASCII). */
function fileText(dir) {
  return ['nest.db', 'nest.db-wal', 'nest.db-shm']
    .map((n) => join(dir, n)).filter((p) => existsSync(p))
    .map((p) => readFileSync(p).toString('latin1')).join('\n');
}
const sameMaterial = (a, b) => !!a && !!b && Buffer.from(a.key).equals(Buffer.from(b.key)) && a.authToken === b.authToken;

const dirs = [];
const freshDir = (n) => { const d = mkdtempSync(join(tmpdir(), `nest-noroot-${n}-`)); dirs.push(d); return d; };

try {
  // ── 1. a nest.db from before 4307g ────────────────────────────────────────
  {
    const dir = freshDir('old');
    // Lay the old form by hand: the secret as a row, written and rewritten,
    // so old pages and the WAL carry it too.
    const s0 = openNestStore(dir);
    s0.set('eudi_hash', EUDI); s0.set('device_id', 'AC-NEST'); s0.set('linked_at', 'x');
    const raw = s0.db;
    const put = raw.prepare(`INSERT INTO account (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    put.run('account_secret', OLD);
    for (let i = 0; i < 50; i++) put.run(`filler_${i}`, 'x'.repeat(200));
    put.run('account_secret', OLD);
    s0.close();
    ok(fileText(dir).includes(OLD), '1 setup: the old nest.db carries the secret');

    const s1 = openNestStore(dir);
    const acc = s1.loadAccount();
    ok(sameMaterial(acc?.material, deriveNestByteMaterial(OLD)), '1 [core] opened once: the same byte key + token as before');
    ok(s1.get('account_secret') === null, '1 [core] no account_secret row any more');
    s1.close();
    ok(!fileText(dir).includes(OLD), '1 [core] no byte of nest.db / WAL / SHM holds the secret');
    const s2 = openNestStore(dir);
    ok(sameMaterial(s2.loadMaterial(), deriveNestByteMaterial(OLD)), '1 a second start keeps the material');
    s2.close();
  }

  // ── 2. pairing ────────────────────────────────────────────────────────────
  const nestDir = freshDir('pair');
  const identity = await loadOrCreateIdentity(nestDir);
  const nestId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);
  {
    const wire = await nestMaterialWire(EUDI, OLD);
    const read = materialFromWire(wire.nest_key, wire.nest_auth);
    ok(sameMaterial(read, deriveNestByteMaterial(OLD)), '2 [core] the app\'s nest_key/nest_auth are the Nest\'s byte key + token');
    ok(!JSON.stringify(wire).includes(OLD), '2 [core] the app\'s wire material carries no secret');
    ok(materialFromWire(wire.nest_key.slice(4), wire.nest_auth) === null, '2 [core] a broken nest_key is no material');

    const sealed = await encryptNestPairAnchorForTest(nestId, identity.publicKeyJwk, EUDI, 'K7P2QX', 'Telefon', null, read);
    const anchor = await decryptNestPairAnchor(identity.privateKeyJwk, nestId, sealed);
    const store = openNestStore(nestDir);
    store.saveAccount({ eudiHash: EUDI, material: anchor.material, deviceId: nestId, deviceName: 'Nest' });
    ok(sameMaterial(store.loadAccount().material, read), '2 [core] the current anchor pairs: material stored');
    store.close();
    ok(!fileText(nestDir).includes(OLD), '2 [core] nest.db holds no secret after a pairing');

    const dirOld = freshDir('pair-old');
    const sealedOld = await encryptNestPairAnchorForTest(nestId, identity.publicKeyJwk, EUDI, 'K7P2QX', 'Telefon', OLD);
    const anchorOld = await decryptNestPairAnchor(identity.privateKeyJwk, nestId, sealedOld);
    const s3 = openNestStore(dirOld);
    s3.saveAccount({ eudiHash: EUDI, material: anchorOld.material, deviceId: nestId, deviceName: 'Nest' });
    ok(sameMaterial(s3.loadMaterial(), read), '2 [core] an older app\'s anchor (the secret) pairs to the same material');
    s3.close();
    ok(!fileText(dirOld).includes(OLD), '2 [core] … and nest.db still holds no secret');
  }

  // ── 3. rotation hand-over v2 and v1 ───────────────────────────────────────
  {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const phoneJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
    const phoneId = await deriveDeviceIdFromJwk(phoneJwk);
    const phoneKey = await importPrivateKey(await crypto.subtle.exportKey('jwk', pair.privateKey));

    const store = openNestStore(nestDir);
    let account = store.loadAccount();
    let held = account.material;
    let heldAt = null;
    const door = createRotationDoor({
      cfg: { serverUrl: '' }, identity, account,
      held: () => ({ rotatedAt: heldAt }),
      adopt: (m, at) => { store.saveRotatedMaterial(m, at); held = m; heldAt = at; },
      registry: async () => 'linked',
    });
    const post = async (inner, outerV) => {
      const sealed = await encryptNestHandoverForTest(nestId, identity.publicKeyJwk, inner);
      const sig = await signWithKey(phoneKey, handoverSignedData(nestId, phoneId, inner.rotated_at, sealed));
      return door(Buffer.from(JSON.stringify({ v: outerV, issuer: phoneId, issuer_jwk: phoneJwk, rotated_at: inner.rotated_at, sealed, sig })));
    };

    const at2 = new Date(Date.now() - 120_000).toISOString();
    const r2 = await post({ v: 2, nest: nestId, ...(await nestMaterialWire(EUDI, NEW)), rotated_at: at2 }, 2);
    ok(r2.status === 200, '3 [core] a hand-over v2 is taken');
    ok(sameMaterial(held, deriveNestByteMaterial(NEW)) && sameMaterial(store.loadMaterial(), held), '3 [core] the new byte key + token serve and are stored');

    const at1 = new Date(Date.now() - 60_000).toISOString();
    const r1 = await post({ v: 1, nest: nestId, account_secret: V1, rotated_at: at1 }, 1);
    ok(r1.status === 200 && sameMaterial(store.loadMaterial(), deriveNestByteMaterial(V1)), '3 [core] a v1 hand-over (older app) is taken as its material');
    store.close();
    const text = fileText(nestDir);
    ok(![OLD, NEW, V1].some((s) => text.includes(s)), '3 [core] nest.db holds none of the three secrets');

    const bad = await (async () => {
      const s = openNestStore(nestDir);
      const d = createRotationDoor({ cfg: { serverUrl: '' }, identity, account: s.loadAccount(), held: () => ({ rotatedAt: null }), adopt: () => {}, registry: async () => 'linked' });
      const inner = { v: 2, nest: nestId, nest_key: 'AAAA', nest_auth: 'x', rotated_at: new Date().toISOString() };
      const sealed = await encryptNestHandoverForTest(nestId, identity.publicKeyJwk, inner);
      const sig = await signWithKey(phoneKey, handoverSignedData(nestId, phoneId, inner.rotated_at, sealed));
      const r = await d(Buffer.from(JSON.stringify({ v: 2, issuer: phoneId, issuer_jwk: phoneJwk, rotated_at: inner.rotated_at, sealed, sig })));
      s.close();
      return r.status;
    })();
    ok(bad === 403, '3 a v2 hand-over with broken material is refused');
    ok(materialToWire(deriveNestByteMaterial(OLD)).nest_key.length === 44, '3 wire key is base64 of 32 bytes');
  }
} finally {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nnest-without-root: all green');
