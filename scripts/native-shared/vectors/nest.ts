/**
 * Nest vectors: the byte-transport material (`src/app/lib/nest/nest-byte-crypto.ts`),
 * the sealed control messages and byte pieces, and the request signature
 * (`nest-auth.ts`). The Nest itself (`daemon/nest/nest-byte-crypto.js`) is the
 * second reader: every vector is checked against it too, so the core has to
 * agree with both.
 */
import {
  decryptBytes, decryptString, deriveNestByteMaterial, encryptBytes, encryptString, sha256Hex,
} from '../../../src/app/lib/nest/nest-byte-crypto';
import { nestSignature } from '../../../src/app/lib/nest/nest-auth';
// @ts-expect-error — the daemon is plain JavaScript without types.
import * as daemon from '../../../daemon/nest/nest-byte-crypto.js';
import { FIXED_NOW, b64, hex, installEnv, pattern, unb64, unhex } from './env';

const EUDI_HASH = 'cd'.repeat(32);
const ACCOUNT_SECRET = 'vector-account-secret-0002';

export async function build() {
  const env = installEnv('nest');
  try {
    const mat = await deriveNestByteMaterial(EUDI_HASH, ACCOUNT_SECRET);
    const daemonMat = daemon.deriveNestByteMaterial(ACCOUNT_SECRET) as { key: Buffer; authToken: string };
    const control = await encryptString(mat.key, JSON.stringify({ t: 'have', hash: 'ab'.repeat(32) }));
    const piece = pattern(1000, 9);
    const sealedPiece = await encryptBytes(mat.key, piece);
    const url = 'https://nest.example:8443/bytes/photos/abc?part=2';
    return {
      format: 'nest',
      sources: ['src/app/lib/nest/nest-byte-crypto.ts', 'src/app/lib/nest/nest-auth.ts', 'src/app/lib/nest/nest-piece-client.ts', 'daemon/nest/nest-byte-crypto.js'],
      note: 'channelId = base64url(HKDF-SHA-256(utf8(eudiHash), salt "aregoland-nest-byte-channel", info "v1", 32))[0..32]; key = HKDF(utf8(accountSecret), salt "aregoland-nest-byte-key"); authToken = base64url(HKDF(utf8(accountSecret), salt "aregoland-nest-byte-auth")). AES-256-GCM, 12-byte IV, tag appended. A piece on the wire (nest-piece-client seal) is iv | ciphertext+tag. Signature header: "Nest-Sig t=<ms>,s=<hex HMAC-SHA-256(key = utf8(authToken), "<METHOD>\\n<path+query>\\n<t>")>".',
      material: {
        eudiHash: EUDI_HASH, accountSecret: ACCOUNT_SECRET,
        channelId: mat.channelId, authToken: mat.authToken, key: hex(daemonMat.key),
      },
      control: { plaintext: JSON.stringify({ t: 'have', hash: 'ab'.repeat(32) }), ...control },
      piece: {
        plaintext: hex(piece), sha256: await sha256Hex(piece),
        iv: sealedPiece.iv, ct: sealedPiece.ct,
        wireBody: hex(new Uint8Array([...unb64(sealedPiece.iv), ...unb64(sealedPiece.ct)])),
      },
      signature: { method: 'PUT', url, now: FIXED_NOW, header: await nestSignature(mat.authToken, 'PUT', url) },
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
    const daemonMat = daemon.deriveNestByteMaterial(doc.material.accountSecret) as { key: Buffer; authToken: string };
    if (daemonMat.authToken !== doc.material.authToken) bad.push('nest: the Nest derives another auth token than the app');
    if ((await decryptString(mat.key, doc.control.iv, doc.control.ct)) !== doc.control.plaintext) bad.push('nest: decryptString does not give the control message back');
    const back = await decryptBytes(mat.key, doc.piece.iv, doc.piece.ct);
    if (!back || hex(back) !== doc.piece.plaintext) bad.push('nest: decryptBytes does not give the piece back');
    const fromDaemon = daemon.decryptUploadBody(Buffer.from(daemonMat.key), Buffer.from(unhex(doc.piece.wireBody))) as Buffer | null;
    if (!fromDaemon || fromDaemon.toString('hex') !== doc.piece.plaintext) bad.push('nest: the Nest cannot open the piece');
    const u = new URL(doc.signature.url);
    if (daemon.signatureMatches(doc.material.authToken, doc.signature.header, doc.signature.method, `${u.pathname}${u.search}`, doc.signature.now) !== true) bad.push('nest: the Nest does not accept the signature');
    void b64;
  } finally {
    env.restore();
  }
  return bad;
}
