// 5672 — sealed mail rows and their body files padded to size buckets
// (5148p §F3, every place): the host learns no exact sizes
// (`daemon/nest/nest-mail-seal.js` `padBucket`/`sealRow`/`padFile`,
// `daemon/nest/nest-mail.js` `put`/`resealPlain`/`padBodies`).
//
// Held here:
//   [core] the buckets are 1, 4, 16, 64 KiB, above that the next multiple of 64 KiB
//   [core] a sealed row is exactly one bucket long, small or large, and opens
//          (JSON.parse) to exactly the item
//   [core] a body file lies padded with random bytes to the bucket of its sealed
//          size; `body_size` shows the bucket, the row the true sealed size; its
//          sealed bytes stay as they were
//   [core] a body from before the padding (sealed, not padded) gets its pad at
//          `padBodies`, once
//   [core] a plain row from before is padded when the Nest seals it
//
// Runs as:  npx tsx tests/nest-mail-padding.smoke.mjs

import { mkdtempSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

const seal = await import('../daemon/nest/nest-mail-seal.js');
const nestMail = await import('../daemon/nest/nest-mail.js');
const { openSealed, PWV1_OVERHEAD } = await import('../daemon/wishes-crypto.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');

let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const KiB = 1024;
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ── 1. buckets ─────────────────────────────────────────────────────────────
ok(seal.padBucket(1) === KiB && seal.padBucket(KiB) === KiB && seal.padBucket(KiB + 1) === 4 * KiB
  && seal.padBucket(4 * KiB + 1) === 16 * KiB && seal.padBucket(16 * KiB + 1) === 64 * KiB && seal.padBucket(64 * KiB) === 64 * KiB
  && seal.padBucket(64 * KiB + 1) === 128 * KiB && seal.padBucket(1_000_000) === 16 * 64 * KiB,
  '[core] the buckets are 1, 4, 16, 64 KiB, above that the next multiple of 64 KiB');

// ── 2. rows ────────────────────────────────────────────────────────────────
const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const priv = await crypto.subtle.exportKey('jwk', keys.privateKey);
const pub = { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y };
let rowsOk = true;
for (const len of [0, 10, 600, 700, 3000, 12_000, 50_000, 200_000]) {
  const item = { id: `m-${len}`, inner: 'ä'.repeat(len), from: 'x' };
  const text = await seal.sealRow(pub, item);
  const opened = await openSealed(priv, seal.MAIL_SEAL_ID, text);
  const want = seal.padBucket(4 * Math.ceil((Buffer.byteLength(JSON.stringify(item)) + PWV1_OVERHEAD) / 3));
  if (text.length !== want || JSON.stringify(opened) !== JSON.stringify(item)) { rowsOk = false; console.log(`  row ${len}: ${text.length} ≠ ${want} or not opened`); }
}
ok(rowsOk, '[core] a sealed row is exactly one bucket long, small or large, and opens to exactly the item');

// ── 3. a mail store with the key: body padded on put ──────────────────────
const dir = mkdtempSync(join(tmpdir(), 'nest-pad-'));
const nstore = openNestStore(dir);
const bodiesDir = join(dir, 'mail-bodies');
const store = nestMail.openMailStore(nstore.db, { bodiesDir });

// A plain row from before the key, with a plain body.
const oldBody = randomBytes(5000);
const oldPath = join(dir, 'old.body');
writeFileSync(oldPath, oldBody);
const FROM = 'a'.repeat(64);
await store.put({ id: 'mail-old-0000001', from: FROM, inner: 'alt' }, { path: oldPath, size: oldBody.length, sha: sha(oldBody) });

const wrapped = Buffer.from('wrapped').toString('base64');
ok(store.setMailKey(await seal.checkMailKey({ jwk: pub, wrapped })) === 'set', 'setup: the mail key lies');
await store.resealPlain();
const rowOf = (id) => nstore.db.prepare('SELECT body, body_size, sealed FROM nest_mail WHERE id = ?').get(id);
const openRowOf = async (id) => openSealed(priv, seal.MAIL_SEAL_ID, rowOf(id).body);

const oldRow = rowOf('mail-old-0000001');
const oldItem = await openRowOf('mail-old-0000001');
ok(oldRow.sealed === 1 && oldRow.body.length === seal.padBucket(oldRow.body.length) && oldRow.body_size === seal.padBucket(seal.sealedLen(oldBody.length))
  && oldItem?.body?.rest?.size === seal.sealedLen(oldBody.length) && statSync(join(bodiesDir, 'mail-old-0000001')).size === oldRow.body_size,
  '[core] a plain row from before is padded when the Nest seals it (row and body file)');

// A body sealed as it came (as the contact line hands it).
const newBody = randomBytes(70_000);
const sealer = seal.createBodySealer(newBody.length);
const sealedBytes = sealer.push(newBody);
const newPath = join(dir, 'new.part');
writeFileSync(newPath, sealedBytes);
const kept = await store.put({ id: 'mail-new-0000002', from: FROM, inner: 'neu' },
  { path: newPath, size: newBody.length, sha: sealer.sha(), rest: { key: sealer.key, size: sealer.sealedSize } });
const newRow = rowOf('mail-new-0000002');
const newItem = await openRowOf('mail-new-0000002');
const file = store.bodyFile('mail-new-0000002');
const onDisk = readFileSync(file.path);
ok(kept === true && newRow.body_size === 128 * KiB && file.size === 128 * KiB && onDisk.length === 128 * KiB
  && newItem?.body?.rest?.size === sealedBytes.length && Buffer.compare(onDisk.subarray(0, sealedBytes.length), sealedBytes) === 0
  && !onDisk.subarray(sealedBytes.length).equals(Buffer.alloc(onDisk.length - sealedBytes.length)),
  '[core] a body file lies padded with random bytes to its bucket; body_size shows the bucket, the row the true sealed size; the sealed bytes stay');

// ── 4. a body from before the padding ──────────────────────────────────────
const preBody = randomBytes(3000);
const preSealer = seal.createBodySealer(preBody.length);
const preSealed = preSealer.push(preBody);
writeFileSync(join(bodiesDir, 'mail-pre-0000003'), preSealed);
const preText = await seal.sealRow(pub, { id: 'mail-pre-0000003', from: FROM, body: { size: preBody.length, sha: preSealer.sha(), rest: { key: preSealer.key.toString('base64'), size: preSealed.length } } });
nstore.db.prepare('INSERT INTO nest_mail (id, sender, body, kept_at, seq, body_size, sealed) VALUES (?, ?, ?, ?, ?, ?, 1)')
  .run('mail-pre-0000003', '', preText, Date.now(), 99, preSealed.length);
const n1 = await store.padBodies();
const n2 = await store.padBodies();
const pre = readFileSync(join(bodiesDir, 'mail-pre-0000003'));
ok(n1 === 1 && n2 === 0 && rowOf('mail-pre-0000003').body_size === 4 * KiB && pre.length === 4 * KiB && Buffer.compare(pre.subarray(0, preSealed.length), preSealed) === 0,
  '[core] a body from before the padding gets its pad at padBodies, once');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
