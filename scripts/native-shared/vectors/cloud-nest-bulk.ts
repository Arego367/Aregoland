/**
 * Nest bulk seal vectors (N2, 3835k, card 10; CEO 3835w): the Nest's pieces
 * on the wire (iv ‖ ciphertext ‖ tag) and the mesh chunks (`{iv, ct}` in
 * base64) as the WEB path seals them — WebCrypto's AES-GCM on the parameters
 * the core hands it (the nonce, the split, what may be opened) — and what the
 * web path refuses to open (a changed tag or byte, another key, another
 * piece's nonce, too short, a nonce of another length, broken base64).
 *
 * `core/tests/vectors_cloud_nest_bulk.rs` seals the same inputs with the
 * same nonces through the core's software AES and must get the same bytes,
 * and must refuse exactly what the web path refused. Before 3835k the web's
 * own seal (`nest-piece-client.ts`, a private copy) wrote these bytes; the
 * file is the same through the new path.
 */
import { createHash } from 'node:crypto';
import { installEnv, pattern, hex } from './env';

const EUDI = 'eudi-hash-of-the-account-3835';
const SECRET = 'account-secret-3835k-0123456789';
const SIZES = [0, 1, 5, 4096, 24000, 65537];

export async function build() {
  const env = installEnv('cloud-nest-bulk-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const nbc = await import('../../../src/app/lib/nest/nest-byte-crypto') as Record<string, (...a: never[]) => Promise<unknown>>;
    const call = <T>(f: string, ...a: unknown[]) => (nbc[f] as (...x: unknown[]) => Promise<T>)(...a);
    const mat = await call<{ key: unknown }>('deriveNestByteMaterial', EUDI, SECRET);
    // The piece seal: the adapter's since 3835k, the transport's private copy before.
    const sealPiece = async (key: unknown, plain: Uint8Array): Promise<Uint8Array> => {
      if (nbc.sealPiece) return call<Uint8Array>('sealPiece', key, plain);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key as CryptoKey, plain as BufferSource);
      const out = new Uint8Array(12 + ct.byteLength);
      out.set(iv, 0);
      out.set(new Uint8Array(ct), 12);
      return out;
    };
    const openPiece = async (key: unknown, wire: Uint8Array): Promise<Uint8Array | null> => {
      if (nbc.openPiece) return call<Uint8Array | null>('openPiece', key, wire);
      if (wire.length < 12 + 16) return null;
      try {
        return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: wire.subarray(0, 12) as BufferSource }, key as CryptoKey, wire.subarray(12) as BufferSource));
      } catch {
        return null;
      }
    };
    const other = await call<{ key: unknown }>('deriveNestByteMaterial', EUDI, `${SECRET}-other`);
    const short = (b: Uint8Array) => (b.length <= 64 ? hex(b) : `sha256:${createHash('sha256').update(b).digest('hex')}`);
    const pieces = [];
    const mesh = [];
    for (const [i, size] of SIZES.entries()) {
      const plain = pattern(size, i);
      const wire = await sealPiece(mat.key, plain);
      pieces.push({ size, salt: i, iv: hex(wire.subarray(0, 12)), wire: short(wire), back: short((await openPiece(mat.key, wire)) ?? new Uint8Array([0xff])) });
      const sealed = await call<{ iv: string; ct: string }>('encryptBytes', mat.key, plain);
      const back = await call<Uint8Array | null>('decryptBytes', mat.key, sealed.iv, sealed.ct);
      mesh.push({ size, salt: i, iv: sealed.iv, ct: size <= 48 ? sealed.ct : `sha256:${createHash('sha256').update(sealed.ct).digest('hex')}`, opens: back !== null && short(back) === short(plain) });
    }
    // What the web path refuses (and the one it opens), on a piece of 5 bytes.
    const p = await sealPiece(mat.key, pattern(5, 9));
    const q = await sealPiece(mat.key, pattern(5, 10));
    const flip = (b: Uint8Array, at: number) => { const c = new Uint8Array(b); c[at] ^= 1; return c; };
    const swapped = new Uint8Array(p);
    swapped.set(q.subarray(0, 12), 0);
    const refusals: Record<string, Uint8Array> = {
      intact: p,
      tagFlipped: flip(p, p.length - 1),
      ctFlipped: flip(p, 12),
      ivFlipped: flip(p, 0),
      otherPiecesIv: swapped,
      cut27: p.subarray(0, 27),
      cutTag: p.subarray(0, p.length - 1),
      empty: new Uint8Array(0),
    };
    const pieceOpens: Record<string, string | null> = {};
    for (const [name, wire] of Object.entries(refusals)) {
      const r = await openPiece(name === 'intact' ? mat.key : mat.key, wire);
      pieceOpens[name] = r === null ? null : hex(r);
    }
    pieceOpens.otherKey = await openPiece(other.key, p).then((r) => (r === null ? null : hex(r)));
    const m = await call<{ iv: string; ct: string }>('encryptBytes', mat.key, pattern(5, 11));
    const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
    const ivBytes = Buffer.from(m.iv, 'base64');
    const ctBytes = Buffer.from(m.ct, 'base64');
    const meshCases: Record<string, [string, string]> = {
      intact: [m.iv, m.ct],
      tagFlipped: [m.iv, b64(flip(new Uint8Array(ctBytes), ctBytes.length - 1))],
      iv16: [b64(new Uint8Array([...ivBytes, 0, 0, 0, 0])), m.ct],
      iv8: [b64(new Uint8Array(ivBytes.subarray(0, 8))), m.ct],
      ctShort: [m.iv, b64(new Uint8Array(ctBytes.subarray(0, 15)))],
      brokenBase64: [m.iv, '***'],
    };
    const meshOpens: Record<string, string | null> = {};
    for (const [name, [iv, ct]] of Object.entries(meshCases)) {
      const r = await call<Uint8Array | null>('decryptBytes', mat.key, iv, ct);
      meshOpens[name] = r === null ? null : hex(r);
    }
    return {
      about: "the Nest's pieces and mesh chunks as the web path seals them (WebCrypto on the core's parameters), and what it refuses to open (3835k, CEO 3835w)",
      material: { eudiHash: EUDI, accountSecret: SECRET },
      pieces,
      mesh,
      refusals: { piece: { wire: hex(p), otherIv: hex(q.subarray(0, 12)), opens: pieceOpens }, mesh: { cases: meshCases, opens: meshOpens } },
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  for (const [name, r] of Object.entries(doc.refusals.piece.opens)) if ((r !== null) !== (name === 'intact')) problems.push(`cloud-nest-bulk: the piece case ${name} ${r === null ? 'was refused' : 'opened'}`);
  if (doc.mesh.some((m) => !m.opens)) problems.push('cloud-nest-bulk: a mesh chunk did not open');
  return problems;
}
