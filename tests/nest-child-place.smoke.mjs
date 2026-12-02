// 5673 — a child's place on a guardian's Nest (plan 5593c task 6 of 6;
// daemon/nest/nest-contact-line.js vault, nest-mail.js, child-place.js,
// index.js startPlace `child`; card 10 10.80). The guardian is root on the
// host: the disk must not tell how many contacts the child has nor when mail
// comes.
//
// Held here:
//   [core] the register lies only as the vault: always CHILD_LINE_ROWS rows,
//          no ref, no key, no time in clear; one more contact changes no count
//   [core] it stays shut until a child's device hands the vault key (memory
//          only); after a start it is shut again, the same key opens the same keys
//   [core] another key is refused and overwrites nothing
//   [core] the shared key never opens a line at a child's place
//   [core] the door: keys without the vault key → 409 vault_required; with it
//          the keys come; the mail answer says lineVault locked/open
//   [core] the inbox is closed: a nest_mail is swallowed, nothing kept
//   [core] a row's plain time is its day only
//   [core] the file times show only the round; a .part names no device
//   [core] the owner's list shows a child's place with its share only
//
// Runs as:  npx tsx tests/nest-child-place.smoke.mjs

import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';

const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));
const line = await import('../daemon/nest/nest-contact-line.js');
const nestMail = await import('../daemon/nest/nest-mail.js');
const { flattenTimes, CHILD_TIME_ROUND_MS } = await import('../daemon/nest/child-place.js');
const { openPlaceRegistry } = await import('../daemon/nest/places.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
const { deriveNestByteMaterial, sealPiece, openPiece } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { smokePort } = await import('../signaling-server/test-port.mjs');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const ref = () => randomBytes(16).toString('base64url');
const vaultKey = randomBytes(32).toString('base64url');

// ── 1. the register ─────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'ncp-'));
let store = openNestStore(dir);
line.setChildLine(store);
const A = ref();
const B = ref();
ok(line.lineVaultState(store) === 'locked' && line.lineKeysFor(store, [A]).locked === true && line.lineKeyOf(store, A) === null, '[core] the register stays shut until a device hands the vault key');
ok(line.lineRegistered(store), '[core] the shared key never opens a line at a child\'s place');
ok(line.unlockLineVault(store, vaultKey) === 'open' && line.lineVaultState(store) === 'open', '[core] the vault key opens it');
const r1 = line.lineKeysFor(store, [A], Date.now(), { devices: { [A]: ['AABBCCDDEEFF0011'] } });
const disk1 = JSON.parse(store.get(line.CONTACT_LINE_VAULT));
const raw1 = store.get(line.CONTACT_LINE_VAULT);
ok(r1.keys[A] && Array.isArray(disk1) && disk1.length === line.CHILD_LINE_ROWS, `[core] the register lies as ${line.CHILD_LINE_ROWS} rows`);
ok(!raw1.includes(A) && !raw1.includes(r1.keys[A]) && !raw1.includes('AABBCCDDEEFF0011') && !/\d{4}-\d{2}-\d{2}T/.test(raw1) && !store.get(line.CONTACT_LINE_REFS), '[core] …no ref, no key, no device, no time in clear; no plain register');
line.lineKeysFor(store, [B]);
const disk2 = JSON.parse(store.get(line.CONTACT_LINE_VAULT));
ok(disk2.length === line.CHILD_LINE_ROWS && new Set(disk2.map((r) => r.length)).size === 1 && disk2.filter((r) => disk1.includes(r)).length === 0, '[core] one more contact changes no count, no row length, and every row is sealed anew');
const keyA = line.lineKeyOf(store, A);
const keyB = line.lineKeyOf(store, B);
ok(line.unlockLineVault(store, randomBytes(32).toString('base64url')) === 'mismatch' && line.lineKeyOf(store, A) === keyA && store.get(line.CONTACT_LINE_VAULT) === JSON.stringify(disk2), '[core] another key is refused and overwrites nothing');
// A start: a fresh store over the same disk.
store.close();
store = openNestStore(dir);
line.setChildLine(store);
ok(line.lineVaultState(store) === 'locked' && line.lineKeyOf(store, A) === null, '[core] after a start it is shut again (the key lay in memory only)');
ok(line.unlockLineVault(store, vaultKey) === 'open' && line.lineKeyOf(store, A) === keyA && line.lineKeyOf(store, B) === keyB && line.lineRefOfKid(store, line.lineKid(keyB)) === B, '[core] …the same key opens the same keys');
ok(line.dropLineRefs(store, [A]) === 1 && line.lineKeyOf(store, A) === null && JSON.parse(store.get(line.CONTACT_LINE_VAULT)).length === line.CHILD_LINE_ROWS, '[core] a dropped contact goes; the row count stays');
store.close();

// A place from before with a plain register: it moves in, the plain one goes.
{
  const d = mkdtempSync(join(tmpdir(), 'ncp-old-'));
  const s = openNestStore(d);
  const C = ref();
  line.lineKeysFor(s, [C]);
  const kc = line.lineKeyOf(s, C);
  line.setChildLine(s);
  line.unlockLineVault(s, vaultKey);
  ok(line.lineKeyOf(s, C) === kc && !s.get(line.CONTACT_LINE_REFS) && !s.get(line.CONTACT_LINE_VAULT).includes(C), '[core] a plain register from before moves into the vault and is wiped');
  s.close();
}

// ── 2. the doors ────────────────────────────────────────────────────────────
{
  const ddir = mkdtempSync(join(tmpdir(), 'ncp-door-'));
  const dkeys = await daemonIdentity.loadOrCreateIdentity(ddir);
  const dstore = openNestStore(ddir);
  line.setChildLine(dstore);
  const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(ddir, 'data') };
  const logs = [];
  const server = startByteServer({
    cfg, nestStorage: createNestStorage({ backend: createFsStorage(ddir), store: dstore, limitBytes: null }),
    accountSecret: vec.material.accountSecret, store: dstore, account: { deviceId: await deriveDeviceIdFromJwk(dkeys.publicKeyJwk), deviceName: 'Nest (t)' },
    identity: dkeys, mailStore: nestMail.openMailStore(dstore.db, { child: true }), log: (m) => logs.push(m),
  });
  await once(server.server, 'listening');
  const base = `http://127.0.0.1:${cfg.bytePort}`;
  const material = await deriveNestByteMaterial(vec.material.eudiHash, vec.material.accountSecret);
  const post = async (path, payload) => nestFetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
    body: await sealPiece(material.key, new TextEncoder().encode(JSON.stringify(payload))),
  }, material.authToken);
  const mailAnswer = async () => {
    const res = await nestFetch(`${base}/nest/mail?v=2`, { method: 'GET' }, material.authToken);
    return res.ok ? JSON.parse(new TextDecoder().decode(await openPiece(material.key, new Uint8Array(await res.arrayBuffer())))) : null;
  };
  ok((await mailAnswer())?.lineVault === 'locked', '[core] the mail answer says the register is locked');
  const r0 = await post('/nest/line/keys', { refs: [A] });
  ok(r0.status === 409 && (await r0.json()).error === 'vault_required', '[core] keys without the vault key → 409 vault_required');
  const r1d = await post('/nest/line/keys', { refs: [A], vault: vaultKey });
  const ans = r1d.ok ? JSON.parse(new TextDecoder().decode(await openPiece(material.key, new Uint8Array(await r1d.arrayBuffer())))) : null;
  ok(ans?.keys?.[A] && ans.keys[A] === line.lineKeyOf(dstore, A), '[core] …with it the keys come');
  ok((await mailAnswer())?.lineVault === 'open', '[core] …and the mail answer says open');
  const r2 = await post('/nest/line/keys', { refs: [B], vault: randomBytes(32).toString('base64url') });
  ok(r2.status === 409 && (await r2.json()).error === 'vault_mismatch' && line.lineKeyOf(dstore, B) === null, '[core] another vault key → 409 vault_mismatch');
  ok(!logs.some((l) => l.includes('Kontakt-Schlüssel')), '[core] the journal says nothing of contacts');
  server.server.close();
}

// ── 3. the inbox and the row time ───────────────────────────────────────────
{
  const mdir = mkdtempSync(join(tmpdir(), 'ncp-mail-'));
  const s = openNestStore(mdir);
  const t = Date.UTC(2026, 11, 2, 13, 37, 11);
  const mail = nestMail.openMailStore(s.db, { child: true, now: () => t });
  const sent = [];
  const box = nestMail.createNestMailbox({ line: { send: (m) => sent.push(m), nonce: () => null }, nestId: 'AC-0000-1111', identity: {}, mailStore: mail, inboxClosed: true });
  ok(box.handle({ type: 'nest_mail', v: 1, id: 'abcdefgh123', from: 'AC-2222-3333', sealed: 'x' }) === true, '[core] the inbox frame is taken off the line…');
  await new Promise((r) => setTimeout(r, 50));
  ok(mail.count() === 0 && sent.length === 0, '[core] …and nothing is kept, no receipt (inbox closed, line mail only)');
  ok(await mail.put({ id: 'mail-000001', from: 'AC-2222-3333', inner: 'hi' }) === true, 'a line mail is kept');
  const at = s.db.prepare('SELECT kept_at FROM nest_mail').get().kept_at;
  ok(at === Date.UTC(2026, 11, 2) && at !== t, '[core] a row\'s plain time is its day only');
  s.close();
}

// ── 4. file times and file names ────────────────────────────────────────────
{
  const fdir = mkdtempSync(join(tmpdir(), 'ncp-files-'));
  mkdirSync(join(fdir, 'mail-bodies'));
  writeFileSync(join(fdir, 'nest.db'), 'x');
  writeFileSync(join(fdir, 'mail-bodies', 'm1'), 'y');
  const now = Date.UTC(2026, 11, 2, 13, 37, 11);
  const n = flattenTimes(fdir, { now });
  const round = Math.floor(now / CHILD_TIME_ROUND_MS) * CHILD_TIME_ROUND_MS;
  const times = [fdir, join(fdir, 'nest.db'), join(fdir, 'mail-bodies'), join(fdir, 'mail-bodies', 'm1')].map((p) => statSync(p).mtimeMs);
  ok(n === 4 && times.every((m) => m === round), '[core] every file and folder shows only the round\'s start');
  const bdir = join(fdir, 'contact-line');
  const peer = 'AC-ABCD-EF01-2345';
  const hidden = line.createFsBodies(bdir, { hideNames: true });
  hidden.open(peer, 'mailid0001', { size: 3, sha: 'a'.repeat(64), headSha: 'b'.repeat(64) });
  await hidden.append(peer, 'mailid0001', Buffer.from('abc'));
  ok(readdirSync(bdir).every((f) => !f.includes('ABCDEF012345') && !f.includes('mailid0001')) && hidden.open(peer, 'mailid0001', { size: 3, sha: 'a'.repeat(64), headSha: 'b'.repeat(64) }) === 3, '[core] a .part names no device (and still resumes)');
}

// ── 5. the owner's list ─────────────────────────────────────────────────────
{
  const odir = mkdtempSync(join(tmpdir(), 'ncp-owner-'));
  const s = openNestStore(odir);
  const reg = openPlaceRegistry({ store: s });
  reg.add({ id: 'kidplace1', name: 'Kind', child: true, limit: 1000 });
  const view = reg.ownerView({ usedOf: () => 123 });
  const g = view.guests[0];
  ok(g.child && JSON.stringify(g.space) === JSON.stringify({ share: g.space.share }) && !JSON.stringify(g).includes('123'), '[core] the owner sees a child\'s place with its share only — no used figure, no counts');
  s.close();
}

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
