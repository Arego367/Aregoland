/**
 * Cross-owner crypto vectors (N2, 3835an, card 10): the `PWv1` copy sealed
 * for one recipient device and its `enc:pw1:` text form, written by the web
 * app's own `cross-owner-crypto.ts` with the vectors' deterministic keys and
 * IVs:
 *
 *   * sealed blobs for two recipients and three plaintexts (empty included),
 *     opened again by the right device;
 *   * the refusals: a recipient key that is no P-256 key, a blob too small,
 *     foreign magic, an own key without `d` or of another curve, a blob opened
 *     under another device id (the key is bound to it);
 *   * names sealed and read back, old plain names read as they are;
 *   * the magic check and the plaintext size.
 *
 * Since 3835an the key agreement, derivation and layout are the core's
 * (`core/src/cards/cloud/cross_owner.rs` on `formats::cross_owner`); the AES
 * of the content stays WebCrypto's (CEO 3835w). The committed file is the web
 * app's behaviour from before (`core/tests/vectors_cross_owner_crypto.rs`).
 */
import { installEnv } from './env';

const hex = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('hex');

export async function build() {
  const env = installEnv('cross-owner-crypto-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const c = await import('../../../src/app/lib/cross-owner-crypto');
    const caught = async (f: () => Promise<unknown>) => {
      try { const r = await f(); return { ok: r instanceof ArrayBuffer ? hex(r) : typeof r === 'string' ? r : JSON.stringify(r) }; } catch (e) { return { throws: `${(e as Error).name}: ${(e as Error).message}` }; }
    };
    // Two recipient devices with deterministic P-256 keys (the env's generateKey).
    const keyPair = async () => {
      const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
      return { pub: await crypto.subtle.exportKey('jwk', k.publicKey), priv: await crypto.subtle.exportKey('jwk', k.privateKey) };
    };
    const a = await keyPair();
    const b = await keyPair();
    const recipients = [{ id: 'AC-DEV-A', key: a }, { id: 'AC-DEV-B', key: b }];
    const plains = [new Uint8Array(0), new TextEncoder().encode('Befund.pdf'), new Uint8Array(Array.from({ length: 300 }, (_, i) => i & 255))];

    const seals = [];
    for (const r of recipients) {
      for (const p of plains) {
        const blob = new Uint8Array(await (await c.encryptForRecipient(r.id, r.key.pub, p.slice().buffer)).arrayBuffer());
        const opened = await caught(() => c.decryptFromSender(r.key.priv, r.id, new Blob([blob])));
        const otherId = await caught(() => c.decryptFromSender(r.key.priv, r.id + 'X', new Blob([blob])));
        const otherKey = await caught(() => c.decryptFromSender((r === recipients[0] ? b : a).priv, r.id, new Blob([blob])));
        seals.push({ recipient: r.id, recipientKey: JSON.stringify(r.key.pub), myKey: JSON.stringify(r.key.priv), plain: hex(p), blob: hex(blob), opened, otherId, otherKey });
      }
    }
    const badRecipients = [{ kty: 'RSA' }, { kty: 'EC', crv: 'P-384', x: 'a', y: 'b' }, { kty: 'EC', crv: 'P-256', y: 'b' }, { kty: 'EC', crv: 'P-256', x: '', y: 'b' }];
    const recipientRefusals = [];
    for (const k of badRecipients) recipientRefusals.push({ key: JSON.stringify(k), ret: await caught(() => c.encryptForRecipient('AC-DEV-A', k as JsonWebKey, new Uint8Array(1).buffer)) });

    const good = new Uint8Array(await (await c.encryptForRecipient('AC-DEV-A', a.pub, new Uint8Array([7]).buffer)).arrayBuffer());
    const noD = { ...a.priv } as JsonWebKey; delete noD.d;
    const blobRefusals = [];
    for (const [name, blob, key] of [
      ['too small', good.slice(0, 81 + 15), a.priv], ['empty', new Uint8Array(0), a.priv], ['magic', Uint8Array.from([0x50, 0x57, 0x76, 0x32, ...good.slice(4)]), a.priv],
      ['own key without d', good, noD], ['own key other curve', good, { ...a.priv, crv: 'P-384' }], ['own key no kty', good, { ...a.priv, kty: 'oct' }],
    ] as Array<[string, Uint8Array, JsonWebKey]>) {
      blobRefusals.push({ name, blob: hex(blob), key: JSON.stringify(key), ret: await caught(() => c.decryptFromSender(key, 'AC-DEV-A', new Blob([blob as BlobPart]))) });
    }

    const names = [];
    for (const text of ['Befund.pdf', '', 'Ümlaut 😀']) {
      const stored = await c.encryptStringForRecipient('AC-DEV-B', b.pub, text);
      names.push({ text, stored, read: await caught(() => c.decryptStringFromSender(b.priv, 'AC-DEV-B', stored)) });
    }
    const plainNames = ['Alter Name.pdf', 'enc:pw1', 'ENC:PW1:x'].map((s) => ({ stored: s, isEncrypted: c.isEncryptedRecipientName(s) }));
    const plainRead = [];
    for (const s of ['Alter Name.pdf', 'ENC:PW1:x']) plainRead.push({ stored: s, read: await caught(() => c.decryptStringFromSender(b.priv, 'AC-DEV-B', s)) });
    const magic = [good.slice(0, 4), good.slice(0, 3), new Uint8Array(0), Uint8Array.from([0x50, 0x57, 0x76, 0x31, 9]), Uint8Array.from([0x70, 0x57, 0x76, 0x31])].map((m) => ({ bytes: hex(m), ret: c.isPwcv1Blob(m) }));
    const sizes = [0, 96, 97, 98, 1000, -5].map((n) => ({ n, ret: c.plaintextSizeFromPwcv1(n) }));
    return { about: 'a copy sealed for one recipient device, PWv1 (3835an, card 10)', seals, recipientRefusals, blobRefusals, names, plainNames, plainRead, magic, sizes };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (doc.seals.some((s) => 'ok' in s.otherId)) bad.push('cross-owner-crypto: a blob opened under another device id');
  return bad;
}
