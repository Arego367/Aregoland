/**
 * Nest content sealed at rest (4307, card 10 „Nest — content sealed at rest";
 * CEO 3835w): objects as the WEB path seals them — WebCrypto's AES-GCM on the
 * core's piece nonce and AAD (`src/app/lib/nest/nest-rest-crypto.ts`) — the
 * addresses, folder and entry ids, a sealed meta, the held proof v2 as the
 * Nest writes it (node HMAC, the daemon's way), the range arithmetic, and
 * what the web path refuses to open (swapped pieces, an object cut after a
 * whole piece, a changed byte, another account's key). 4307p: the keys come
 * from the Nest's rest secret R, not from the account secret; R lies on the
 * Nest wrapped under the account secret — one wrap per secret, so a rotation
 * carries R over (`wrap`: the old secret's wrap, the new one's, and that the
 * new secret does not open the old wrap).
 *
 * `core/tests/vectors_cloud_nest_rest.rs` seals the same contents through the
 * core's software AES and must get the same bytes, the same addresses and
 * ids, open the meta, write the same proof, and refuse the same objects.
 */
import { createHash, createHmac } from 'node:crypto';
import { installEnv, pattern, hex } from './env';

const SECRET = 'account-secret-4307-rest-0123456789';
/** 4307p: the Nest's rest secret R (fixed for the vectors). */
const REST = '4307' + 'a5'.repeat(30);
const OTHER_REST = '4307' + '5a'.repeat(30);
const NEW_SECRET = 'account-secret-4307-rest-rotated-9876';
const MIB = 1024 * 1024;
const SIZES = [0, 1, 37, MIB - 1, MIB, MIB + 1, 2 * MIB + 3];
const TOKEN = 'tok-4307_AbC';
const NONCE = '00112233445566778899aabbccddeeff';
const IDS: [string, string][] = [['Fotos', 'a.jpg'], ['Fotos', 'Urlaub/2026/Strand ä.jpg'], ['f', '']];
const RANGES: [number, number, number][] = [[2 * MIB + 3, 0, 1], [2 * MIB + 3, MIB - 1, 2], [2 * MIB + 3, 2 * MIB + 2, 100], [2 * MIB + 3, 2 * MIB + 3, 1], [5, 0, 0]];

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const short = (b: Uint8Array) => (b.length <= 64 ? hex(b) : `sha256:${sha(b)}`);

export async function build() {
  const env = installEnv('cloud-nest-rest-vectors-4307');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const r = await import('../../../src/app/lib/nest/nest-rest-crypto');
    const keys = await r.nestRestKeys(REST);
    const other = await r.nestRestKeys(OTHER_REST);
    const objects = [];
    for (const [i, size] of SIZES.entries()) {
      const plain = pattern(size, i);
      const plainHash = sha(plain);
      const { sealed, ctHash } = await r.nestRestSealObject(keys, plainHash, plain);
      const back = await r.nestRestOpenObject(keys, plainHash, sealed);
      objects.push({
        size, salt: i, plainHash,
        addr: await r.nestRestAddress(keys, plainHash),
        sealedLen: sealed.length, ctHash, sealed: short(sealed),
        opens: back !== null && sha(back) === plainHash,
        otherKeyOpens: (await r.nestRestOpenObject(other, plainHash, sealed)) !== null,
      });
    }
    // Refusals on a two-piece content (salt 9).
    const plain = pattern(MIB + 5, 9);
    const h = sha(plain);
    const { sealed } = await r.nestRestSealObject(keys, h, plain);
    const p0 = sealed.subarray(0, MIB + 16);
    const p1 = sealed.subarray(MIB + 16);
    const join = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of a) { o.set(x, at); at += x.length; } return o; };
    const flip = (b: Uint8Array, at: number) => { const c = new Uint8Array(b); c[at] ^= 1; return c; };
    const cases: Record<string, Uint8Array> = {
      intact: sealed,
      cutAfterFirst: p0,
      byteFlipped: flip(sealed, 100),
      tagFlipped: flip(sealed, sealed.length - 1),
      // the short last piece first: a size no content seals to, or the AAD refuses
      swapped: join(p1, p0),
    };
    const opens: Record<string, boolean> = {};
    for (const [name, b] of Object.entries(cases)) opens[name] = (await r.nestRestOpenObject(keys, h, b)) !== null;
    opens.wrongHash = (await r.nestRestOpenObject(keys, sha(pattern(MIB + 5, 10)), sealed)) !== null;
    const ids = [];
    for (const [folder, path] of IDS) ids.push({ folder, path, folderId: await r.nestRestFolderId(keys, folder), entryId: await r.nestRestEntryId(keys, folder, path) });
    const metaJson = { name: 'Urlaub ä.jpg', mime: 'image/jpeg', area: 'photos', size: 37 };
    const meta = await r.nestRestSealMeta(keys, metaJson);
    const metaOpens = JSON.stringify(await r.nestRestOpenMeta(keys, meta)) === JSON.stringify(metaJson);
    const metaOtherOpens = (await r.nestRestOpenMeta(other, meta)) !== null;
    const o = objects[2];
    const proof = createHmac('sha256', TOKEN).update(`nest-held\nv2\n${o.addr}\n${o.ctHash}\n${NONCE}`).digest('hex');
    const held = {
      token: TOKEN, addr: o.addr, ctHash: o.ctHash, nonce: NONCE, proof,
      accepted: await r.nestRestHeldMatches(TOKEN, o.addr, o.ctHash, NONCE, proof),
      otherBytesAccepted: await r.nestRestHeldMatches(TOKEN, o.addr, objects[1].ctHash, NONCE, proof),
    };
    const wOld = await r.nestRestWrap(SECRET, REST);
    const wNew = await r.nestRestWrap(NEW_SECRET, REST);
    const wrap = {
      accountSecret: SECRET, newAccountSecret: NEW_SECRET,
      old: wOld, new: wNew,
      kidOld: await r.nestRestWrapKid(SECRET),
      oldOpens: (await r.nestRestUnwrap(SECRET, wOld.kid, wOld.wrapped)) === REST,
      newOpens: (await r.nestRestUnwrap(NEW_SECRET, wNew.kid, wNew.wrapped)) === REST,
      newOpensOld: (await r.nestRestUnwrap(NEW_SECRET, wOld.kid, wOld.wrapped)) !== null,
    };
    // 4307j: the sync store — pot and id tags, an entry sealed for its row.
    const syncEntry = { pot: 'calendar_events', id: 'ev-1', origin: 'Laptop', item: { title: 'Zahnarzt ä' } };
    const potTag = await r.nestRestSyncPot(keys, syncEntry.pot);
    const idTag = await r.nestRestSyncId(keys, syncEntry.pot, syncEntry.id);
    const syncSealed = await r.nestRestSyncSeal(keys, potTag, idTag, syncEntry);
    const sync = {
      entry: syncEntry, potTag, idTag, sealed: syncSealed,
      carrierIdTag: await r.nestRestSyncId(keys, 'delivery_order', 'order-1'),
      opens: JSON.stringify(await r.nestRestSyncOpen(keys, potTag, idTag, syncSealed)) === JSON.stringify(syncEntry),
      otherRowOpens: (await r.nestRestSyncOpen(keys, potTag, await r.nestRestSyncId(keys, syncEntry.pot, 'ev-2'), syncSealed)) !== null,
      otherKeyOpens: (await r.nestRestSyncOpen(other, potTag, idTag, syncSealed)) !== null,
    };
    const ranges = [];
    for (const [n, off, len] of RANGES) ranges.push({ plainLen: n, offset: off, len, pieces: await r.nestRestPiecesForRange(n, off, len) });
    return {
      about: 'Nest content sealed at rest as the web path seals it (WebCrypto on the core\'s parameters), its addresses, ids, meta, held proof v2 and refusals (4307)',
      restSecret: REST,
      otherRestSecret: OTHER_REST,
      keys: { rest: hex(keys.rest), meta: hex(keys.meta), addr: hex(keys.addr) },
      objects,
      refusals: { size: MIB + 5, salt: 9, plainHash: h, opens },
      ids,
      meta: { json: metaJson, sealed: meta, opens: metaOpens, otherKeyOpens: metaOtherOpens },
      held,
      wrap,
      sync,
      ranges,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  for (const o of doc.objects) {
    if (!o.opens) problems.push(`cloud-nest-rest: the object of ${o.size} bytes did not open`);
    if (o.otherKeyOpens) problems.push(`cloud-nest-rest: another account opened the object of ${o.size} bytes`);
    if (o.addr === o.plainHash) problems.push('cloud-nest-rest: an address is the plain hash');
  }
  for (const [name, opened] of Object.entries(doc.refusals.opens)) if (opened !== (name === 'intact')) problems.push(`cloud-nest-rest: the case ${name} ${opened ? 'opened' : 'was refused'}`);
  if (!doc.meta.opens || doc.meta.otherKeyOpens) problems.push('cloud-nest-rest: the sealed meta opens wrong');
  if (!doc.held.accepted || doc.held.otherBytesAccepted) problems.push('cloud-nest-rest: the held proof v2 is judged wrong');
  if (!doc.sync.opens || doc.sync.otherRowOpens || doc.sync.otherKeyOpens) problems.push('cloud-nest-rest: a sync entry opens wrong');
  if (!doc.wrap.oldOpens || !doc.wrap.newOpens || doc.wrap.newOpensOld || doc.wrap.old.kid === doc.wrap.new.kid) problems.push('cloud-nest-rest: the rest secret\'s wraps open wrong');
  return problems;
}
