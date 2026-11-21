/**
 * Nest vectors: the byte-transport material (`src/app/lib/nest/nest-byte-crypto.ts`),
 * the sealed control messages and byte pieces, the request signature
 * (`nest-auth.ts`) and the held proof (`nest-piece-client.ts` `nestProvesHeld`).
 * The Nest itself (`daemon/nest/nest-byte-crypto.js`, `byte-server.js`) is the
 * second reader: every vector is checked against it too, so the core has to
 * agree with both.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { nestSignature } from '../../../src/app/lib/nest/nest-auth';
import {
  decryptBytes, decryptString, deriveNestByteMaterial, encryptBytes, encryptString, sha256Hex,
} from '../../../src/app/lib/nest/nest-byte-crypto';
import { downloadFromNest, nestProvesHeld } from '../../../src/app/lib/nest/nest-piece-client';
import { nestRestKeys } from '../../../src/app/lib/nest/nest-rest-crypto';
// @ts-expect-error — the daemon is plain JavaScript without types.
import * as daemon from '../../../daemon/nest/nest-byte-crypto.js';
import { FIXED_NOW, hex, installEnv, pattern, unb64, unhex } from './env';
import { sealedDoor } from './nest-sealed-door';

const EUDI_HASH = 'cd'.repeat(32);
const ACCOUNT_SECRET = 'vector-account-secret-0002';
const HELD_NEST = 'https://nest.example:8443';

type DaemonMaterial = { key: Buffer; authToken: string };
type Material = Awaited<ReturnType<typeof deriveNestByteMaterial>>;

/**
 * A Nest as `fetch` sees it, for the app's piece client: `/nest/health` says
 * it signs, every other request must carry a signature the daemon accepts
 * (else a failure sentence goes to `bad`), and `route` answers it.
 */
function fakeNest(token: string, bad: string[], label: string, route: (path: string) => Response | null): () => void {
  const real = globalThis.fetch;
  // 5130: behind the sealed door, as the real Nest.
  globalThis.fetch = sealedDoor(token, async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (u.pathname === '/nest/health') return Response.json({ ok: true, sig: 1 });
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
    const method = (init?.method ?? 'GET').toUpperCase();
    if (daemon.signatureMatches(token, auth, method, `${u.pathname}${u.search}`, Date.now()) !== true) {
      bad.push(`${label}: the app's request to ${u.pathname} carries no signature the Nest accepts`);
    }
    return route(`${u.pathname}${u.search}`) ?? new Response(null, { status: 404 });
  });
  return () => { globalThis.fetch = real; };
}

/** The proof the Nest writes for GET /nest/held (`byte-server.js`). */
const daemonHeldProof = (token: string, hash: string, nonce: string): string =>
  createHmac('sha256', token).update(`nest-held\n${hash}\n${nonce}`).digest('hex');

/**
 * One `nestProvesHeld` round against a fake Nest. Without `given` the app
 * draws its nonce from the stand-in and the Nest answers as `byte-server.js`
 * does; with `given` the app is made to draw that nonce and the Nest answers
 * with that proof. Returns what went over the line and the app's verdict.
 */
async function heldExchange(
  mat: Material, hash: string, bad: string[], label: string, given: { nonceHex: string; proof: string } | null,
): Promise<{ hash: string; nonceHex: string; proof: string; accepted: boolean }> {
  let seen = { nonceHex: '', proof: '' };
  const draw = crypto.getRandomValues;
  if (given) {
    const nonce = unhex(given.nonceHex);
    // 5130: only the nonce's draw — the envelope (its id, its iv) draws too.
    let given16 = false;
    crypto.getRandomValues = (<T extends ArrayBufferView | null>(arr: T): T => {
      if (!arr || given16 || arr.byteLength !== nonce.length) return draw.call(crypto, arr as never) as T;
      given16 = true;
      new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).set(nonce);
      return arr;
    }) as typeof crypto.getRandomValues;
  }
  const restore = fakeNest(mat.authToken, bad, label, (path) => {
    const m = /^\/nest\/held\/([0-9a-f]{64})\?n=([0-9a-f]+)$/.exec(path);
    if (!m || m[1] !== hash) return null;
    seen = { nonceHex: m[2], proof: given ? given.proof : daemonHeldProof(mat.authToken, hash, m[2]) };
    return Response.json({ ok: true, held: true, proof: seen.proof });
  });
  try {
    const accepted = await nestProvesHeld(HELD_NEST, { key: mat.key, authToken: mat.authToken }, hash);
    return { hash, ...seen, accepted };
  } finally {
    restore();
    crypto.getRandomValues = draw;
  }
}

const wireOf = (s: { iv: string; ct: string }): string => hex(new Uint8Array([...unb64(s.iv), ...unb64(s.ct)]));

export async function build() {
  const env = installEnv('nest');
  try {
    const mat = await deriveNestByteMaterial(EUDI_HASH, ACCOUNT_SECRET);
    const daemonMat = daemon.deriveNestByteMaterial(ACCOUNT_SECRET) as DaemonMaterial;
    const control = await encryptString(mat.key, JSON.stringify({ t: 'have', hash: 'ab'.repeat(32) }));
    const piece = pattern(1000, 9);
    const sealedPiece = await encryptBytes(mat.key, piece);
    const url = 'https://nest.example:8443/bytes/photos/abc?part=2';
    const emptyPiece = await encryptBytes(mat.key, new Uint8Array(0));
    const bad: string[] = [];
    const held = await heldExchange(mat, await sha256Hex(piece), bad, 'nest', null);
    if (bad.length || !held.accepted) throw new Error(`vectors: the held round failed — ${bad.join('; ')}`);
    return {
      format: 'nest',
      sources: ['src/app/lib/nest/nest-byte-crypto.ts', 'src/app/lib/nest/nest-auth.ts', 'src/app/lib/nest/nest-piece-client.ts', 'daemon/nest/nest-byte-crypto.js', 'daemon/nest/byte-server.js'],
      note: 'channelId = base64url(HKDF-SHA-256(utf8(eudiHash), salt "aregoland-nest-byte-channel", info "v1", 32))[0..32]; key = HKDF(utf8(accountSecret), salt "aregoland-nest-byte-key"); authToken = base64url(HKDF(utf8(accountSecret), salt "aregoland-nest-byte-auth")). AES-256-GCM, 12-byte IV, tag appended. A piece on the wire (nest-piece-client seal) is iv | ciphertext+tag. Signature header: "Nest-Sig t=<ms>,s=<hex HMAC-SHA-256(key = utf8(authToken), "<METHOD>\\n<path+query>\\n<t>")>". Held proof (GET /nest/held/<hash>?n=<nonceHex>, nonce = 16 random bytes): hex(HMAC-SHA-256(key = utf8(authToken), "nest-held\\n<hash>\\n<nonceHex>")).',
      material: {
        eudiHash: EUDI_HASH, accountSecret: ACCOUNT_SECRET,
        channelId: mat.channelId, authToken: mat.authToken, key: hex(daemonMat.key),
      },
      control: { plaintext: JSON.stringify({ t: 'have', hash: 'ab'.repeat(32) }), ...control },
      piece: {
        plaintext: hex(piece), sha256: await sha256Hex(piece),
        iv: sealedPiece.iv, ct: sealedPiece.ct, wireBody: wireOf(sealedPiece),
      },
      emptyPiece: { iv: emptyPiece.iv, ct: emptyPiece.ct, wireBody: wireOf(emptyPiece) },
      signature: { method: 'PUT', url, now: FIXED_NOW, header: await nestSignature(mat.authToken, 'PUT', url) },
      held: { nest: HELD_NEST, hash: held.hash, nonceHex: held.nonceHex, proof: held.proof },
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('nest|check');
  try {
    const mat = await deriveNestByteMaterial(doc.material.eudiHash, doc.material.accountSecret);
    if (mat.channelId !== doc.material.channelId || mat.authToken !== doc.material.authToken) bad.push('nest: material does not derive again');
    const daemonMat = daemon.deriveNestByteMaterial(doc.material.accountSecret) as DaemonMaterial;
    if (daemonMat.authToken !== doc.material.authToken) bad.push('nest: the Nest derives another auth token than the app');
    if ((await decryptString(mat.key, doc.control.iv, doc.control.ct)) !== doc.control.plaintext) bad.push('nest: decryptString does not give the control message back');
    const back = await decryptBytes(mat.key, doc.piece.iv, doc.piece.ct);
    if (!back || hex(back) !== doc.piece.plaintext) bad.push('nest: decryptBytes does not give the piece back');
    const fromDaemon = daemon.decryptUploadBody(Buffer.from(daemonMat.key), Buffer.from(unhex(doc.piece.wireBody))) as Buffer | null;
    if (!fromDaemon || fromDaemon.toString('hex') !== doc.piece.plaintext) bad.push('nest: the Nest cannot open the piece');
    const empty = daemon.decryptUploadBody(Buffer.from(daemonMat.key), Buffer.from(unhex(doc.emptyPiece.wireBody))) as Buffer | null;
    if (!empty || empty.length !== 0) bad.push('nest: the Nest cannot open the empty piece');
    const u = new URL(doc.signature.url);
    if (daemon.signatureMatches(doc.material.authToken, doc.signature.header, doc.signature.method, `${u.pathname}${u.search}`, doc.signature.now) !== true) bad.push('nest: the Nest does not accept the signature');
    if (doc.held.proof !== daemonHeldProof(doc.material.authToken, doc.held.hash, doc.held.nonceHex)) bad.push('nest: the held proof is not the one the Nest writes');
    if (!(await heldExchange(mat, doc.held.hash, bad, 'nest', doc.held)).accepted) bad.push('nest: the app does not take the held proof');
  } finally {
    env.restore();
  }
  return bad;
}

/**
 * The other way (3642k): `nest-core.json`, written by the core
 * (`cargo run --example nest_vectors` in `core/`), committed once and opened
 * here with the web app's own functions and the Nest daemon's.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/nest-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};

interface CoreDoc {
  material: { eudiHash: string; accountSecret: string; channelId: string; authToken: string; key: string };
  control: { plaintext: string; iv: string; ct: string };
  piece: { plaintext: string; sha256: string; iv: string; ct: string; wireBody: string };
  emptyPiece: { wireBody: string };
  signature: { method: string; url: string; now: number; header: string };
  held: { hash: string; nonceHex: string; proof: string };
}

export async function checkCore(doc: CoreDoc): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('nest|core-check');
  try {
    const mat = await deriveNestByteMaterial(doc.material.eudiHash, doc.material.accountSecret);
    if (mat.channelId !== doc.material.channelId) bad.push('nest-core: the app derives another channel id');
    if (mat.authToken !== doc.material.authToken) bad.push('nest-core: the app derives another auth token');
    const daemonMat = daemon.deriveNestByteMaterial(doc.material.accountSecret) as DaemonMaterial;
    if (daemonMat.key.toString('hex') !== doc.material.key) bad.push('nest-core: the Nest derives another key');
    if (daemonMat.authToken !== doc.material.authToken) bad.push('nest-core: the Nest derives another auth token');

    if ((await decryptString(mat.key, doc.control.iv, doc.control.ct)) !== doc.control.plaintext) bad.push('nest-core: decryptString does not open the core\'s control message');
    const piece = await decryptBytes(mat.key, doc.piece.iv, doc.piece.ct);
    if (!piece || hex(piece) !== doc.piece.plaintext) bad.push('nest-core: decryptBytes does not open the core\'s piece');
    if ((await sha256Hex(unhex(doc.piece.plaintext))) !== doc.piece.sha256) bad.push('nest-core: the fingerprint differs');
    const wire = Buffer.from(unhex(doc.piece.wireBody));
    if (wire.toString('hex') !== wireOf(doc.piece)) bad.push('nest-core: the wire body is not iv | ct of the piece');
    const fromDaemon = daemon.decryptUploadBody(daemonMat.key, wire) as Buffer | null;
    if (!fromDaemon || fromDaemon.toString('hex') !== doc.piece.plaintext) bad.push('nest-core: the Nest cannot open the core\'s piece');
    const flipped = Buffer.from(wire);
    flipped[20] ^= 1;
    if (daemon.decryptUploadBody(daemonMat.key, flipped) !== null) bad.push('nest-core: the Nest opens a changed piece');
    const empty = daemon.decryptUploadBody(daemonMat.key, Buffer.from(unhex(doc.emptyPiece.wireBody))) as Buffer | null;
    if (!empty || empty.length !== 0) bad.push('nest-core: the Nest cannot open the core\'s empty piece');

    // The app's own download path (`nest-piece-client` open + fingerprint) over the core's wire body.
    const nest = new URL(doc.signature.url).origin;
    const restore = fakeNest(mat.authToken, bad, 'nest-core', (path) => (path.startsWith(`/nest/object/${doc.piece.sha256}?offset=0&`)
      ? new Response(wire, { headers: { 'x-nest-size': String(wire.length - 28) } })
      : null));
    try {
      // 4307h: the sealed read comes first (404 here) — then the plain object from before.
      const blob = await downloadFromNest(nest, { key: mat.key, authToken: mat.authToken, rest: await nestRestKeys('4307abababababababababababababababababababababababababababababab') }, doc.piece.sha256);
      if (!blob || hex(new Uint8Array(await blob.arrayBuffer())) !== doc.piece.plaintext) bad.push('nest-core: downloadFromNest does not open the core\'s piece');
    } finally {
      restore();
    }

    // The core signs at the stand-in's fixed clock, so the app's signature must be the same text.
    const u = new URL(doc.signature.url);
    if (daemon.signatureMatches(doc.material.authToken, doc.signature.header, doc.signature.method, `${u.pathname}${u.search}`, doc.signature.now) !== true) bad.push('nest-core: the Nest does not accept the core\'s signature');
    if (doc.signature.now !== FIXED_NOW || (await nestSignature(mat.authToken, doc.signature.method, doc.signature.url)) !== doc.signature.header) bad.push('nest-core: the app signs the same request otherwise');

    // The held proof as the app checks it (`nestProvesHeld`), with the core's nonce drawn.
    if (!(await heldExchange(mat, doc.held.hash, bad, 'nest-core', doc.held)).accepted) bad.push('nest-core: the app does not take the core\'s held proof');
    const changed = { ...doc.held, proof: doc.held.proof.replace(/^./, (c) => (c === '0' ? '1' : '0')) };
    if ((await heldExchange(mat, doc.held.hash, bad, 'nest-core', changed)).accepted) bad.push('nest-core: the app takes a changed held proof');
    if (doc.held.proof !== daemonHeldProof(doc.material.authToken, doc.held.hash, doc.held.nonceHex)) bad.push('nest-core: the Nest writes another held proof');
  } finally {
    env.restore();
  }
  return bad;
}
