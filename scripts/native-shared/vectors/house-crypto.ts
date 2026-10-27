/**
 * House cloud crypto vectors (N2, 3835dp, card 10), written by the web app's
 * own `space-cloud-crypto.ts` (its decisions, gathered as `cryptoRules`):
 *
 *   * the binding (AAD) text every new ciphertext carries, and when it is
 *     incomplete;
 *   * which form a body has from its first bytes and length — how an MLS
 *     body opens, a bound folder-key body, a markerless body that still
 *     carries a cipher magic — and the path a file opens on from its record;
 *   * the plaintext size;
 *   * the stored name forms read (fn2, fn1, sn2, sn1, plain, the refusals)
 *     and written, a key id that may travel in a name;
 *   * a folder's chain of ancestors in the house index.
 *
 * The sealing itself is WebCrypto's and stays on the web (CEO 3835w). Each
 * case holds the core call the adapter makes (`call`) and the web's answer as
 * `JSON.stringify` gives it (`ret`). Since 3835dp the rules are the core's
 * (`core/src/cards/cloud/house_crypto.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_house_crypto.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const S = 'sp-haus-1';
const enc = (t: string) => Array.from(new TextEncoder().encode(t));

export async function build() {
  const env = installEnv('house-crypto-vectors-3835');
  const win = globalThis as unknown as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const crypto = await import('../../../src/app/lib/space-cloud-crypto');
    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const R = crypto.cryptoRules;
    const ls = globalThis.localStorage;
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const F = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    const cases: Array<{ name: string; call: Record<string, unknown>; ret: string | null }> = [];
    const c = (name: string, call: Record<string, unknown>, ret: unknown) => cases.push({ name, call, ret: J(ret) });

    // ── the binding ──
    const binds: Array<[string, string, Record<string, string>]> = [
      ['a file body', S, { kind: 'file', folderId: 'fo-1', recordId: 'fi-1' }],
      ['a folder name (no folder)', S, { kind: 'folder-name', folderId: '', recordId: 'fo-1' }],
      ['a file name with quotes and brackets', S, { kind: 'file-name', folderId: 'fo "1"]', recordId: 'fi,["x"]' }],
      ['umlauts and an emoji', 'sp-häus', { kind: 'file', folderId: 'Ordner 😀', recordId: 'fi-ü' }],
      ['no house', '', { kind: 'file', folderId: 'fo-1', recordId: 'fi-1' }],
      ['no record', S, { kind: 'file', folderId: 'fo-1', recordId: '' }],
    ];
    for (const [name, space, b] of binds) {
      c(`aad: ${name}`, F({ q: 'aad', spaceId: J(space), kind: J(b.kind), folderId: J(b.folderId), recordId: J(b.recordId) }), R.aad(space, b as never));
    }

    // ── the first bytes of a body ──
    const heads: Array<[string, number[]]> = [['SCv2', enc('SCv2')], ['SCv1', enc('SCv1')], ['SFv2', enc('SFv2')], ['SFv1', enc('SFv1')], ['plain text', enc('Hall')], ['two bytes', enc('SC')], ['nothing', []]];
    for (const [hn, head] of heads) {
      for (const length of [0, 31, 32, 4096]) {
        const call = { head, length };
        c(`mls body ${hn} of ${length}`, { q: 'mlsBodyForm', ...call }, R.mlsBodyForm(head, length));
        c(`folder body ${hn} of ${length}`, { q: 'folderBodyBound', ...call }, R.folderBodyBound(head, length));
        c(`markerless ${hn} of ${length}`, { q: 'legacyCarriesCipher', ...call }, R.legacyCarriesCipher(head, length));
      }
    }
    for (const [name, fk, epoch] of [['a folder key', 'k-1', null], ['an epoch', null, 3], ['epoch 0', null, 0], ['both', 'k-1', 5], ['neither', null, null], ['an empty key id', '', 7], ['an empty key id alone', '', null]] as Array<[string, string | null, number | null]>) {
      c(`open path: ${name}`, { q: 'openPath', folderKeyId: J(fk), mlsEpoch: J(epoch) }, R.openPath(fk, epoch));
    }
    for (const size of [0, 31, 32, 33, 1000, 1_073_741_856]) c(`plain size of ${size}`, { q: 'plainSize', size }, R.plainSize(size));

    // ── names ──
    const stored = [
      'Plan.pdf', '', 'enc:sn1:12:QUJD', 'enc:sn2:7:QUJD', 'enc:sn2:0:', 'enc:sn2:007:QQ==', 'enc:sn1:12abc:QUJD', 'enc:sn1:-3:QUJD', 'enc:sn2:QUJD',
      'enc:sn2:1234567890123456:QUJD', 'enc:sn2:123456789012345:QUJD', 'enc:sn2::QUJD', 'enc:fn2:key-1:QUJD', 'enc:fn2::QUJD', 'enc:fn2:QUJD', 'enc:fn2:k:a:b',
      'enc:fn1:key-1:QUJD', 'enc:fn1::QUJD', 'enc:fn1:QUJD', 'ENC:sn1:1:QUJD', 'enc:sn3:1:QUJD', 'enc:sn2:١٢:QUJD',
    ];
    for (const s of stored) {
      c(`name ${JSON.stringify(s)}`, { q: 'parseName', stored: J(s) }, R.parseName(s));
      c(`encrypted ${JSON.stringify(s)}`, { q: 'isEncryptedName', stored: J(s) }, R.isEncryptedName(s));
    }
    for (const [form, id, payload] of [['fn2', 'key-1', 'QUJD'], ['sn2', '12', 'QUJD'], ['sn2', '0', ''], ['fn2', 'k ü', 'x+/=']] as Array<['fn2' | 'sn2', string, string]>) {
      c(`compose ${form} ${id}`, { q: 'composeName', form, id: J(id), payload: J(payload) }, R.composeName(form, id, payload));
    }
    for (const k of ['key-1', 'a:b', '', ':']) c(`key id ${JSON.stringify(k)} travels`, { q: 'nameKeyIdUsable', keyId: J(k) }, R.nameKeyIdUsable(k));

    // ── a folder's chain ──
    const ts = new Date(FIXED_NOW - 3_600_000).toISOString();
    const folder = (id: string, parentFolderId: string | null) => idx.internalSaveSpaceRecord('folder', { spaceId: S, id, parentFolderId, name: id, createdByDeviceId: 'dev', createdAt: ts, updatedAt: ts } as never);
    folder('top', null); folder('mid', 'top'); folder('low', 'mid'); folder('ring-a', 'ring-b'); folder('ring-b', 'ring-a'); folder('self', 'self');
    idx.internalSaveSpaceRecord('folder', { spaceId: 'sp-other', id: 'top', parentFolderId: 'elsewhere', name: 'x', createdByDeviceId: 'dev', createdAt: ts, updatedAt: ts } as never);
    for (const f of ['low', 'mid', 'top', 'ring-a', 'self', 'unknown']) c(`chain of ${f}`, { q: 'chain', spaceId: S, folderId: J(f) }, R.chain(S, f));

    return {
      about: 'the house cloud\'s crypto rules (3835dp, card 10)',
      sources: ['src/app/lib/space-cloud-crypto.ts'],
      note: 'The chain cases ran on `folders` (the house index\'s folder pot). `ret` is JSON.stringify of the web\'s answer.',
      now: FIXED_NOW, space: S, cases, folders: ls.getItem('aregoland_space_index_folders'),
    };
  } finally {
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('aad: no record') !== 'null') bad.push('house-crypto: an incomplete binding was given');
  if (ret('mls body SCv2 of 31') !== '{"error":"space_cloud_crypto_blob_too_small"}') bad.push('house-crypto: a too small body was taken');
  if (!(ret('name "enc:sn1:12abc:QUJD"') ?? '').includes('bad_epoch')) bad.push('house-crypto: a bent epoch was read');
  return bad;
}
