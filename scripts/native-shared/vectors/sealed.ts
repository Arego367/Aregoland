/**
 * Sealed-store vectors: media and queued files sealed at rest under the
 * device-local key (`src/app/lib/media-at-rest.ts`), and the value encoding of
 * the IndexedDB mirror dump (`src/app/lib/native/idb-mirror.ts`). The vault's
 * sealed `localStorage` entries are in vault.json.
 *
 * Not here, and why: the mirror file's seal itself (`mirror_seal`, `{v:2, db,
 * sealed}`) is done by the native shell with the OS key store (Android
 * `MirrorSealKey.kt`) — there is no TypeScript side to write a vector from; the
 * native apps keep that code.
 */
import {
  atRestKey, forgetAtRestKeyForTests, openBlob, openBytes, openText, sealBlob, sealBytes, sealText,
} from '../../../src/app/lib/media-at-rest';
import { decodeIdbValue, encodeIdbValue } from '../../../src/app/lib/native/idb-mirror';
import { hex, installEnv, pattern, sha256hex, unhex, utf8 } from './env';

const SEGMENT = 4 * 1024 * 1024;

/** Load the at-rest key in its own environment, so it is the same key in every run. */
async function loadKey(): Promise<string> {
  forgetAtRestKeyForTests();
  const env = installEnv('sealed|key');
  try {
    await atRestKey();
    const made = env.generated.find((g) => g.algorithm === 'AES-GCM');
    if (!made?.raw) throw new Error('vectors: the at-rest key was not generated in the stand-in');
    return made.raw;
  } finally {
    env.restore();
  }
}

const mirrorSample = () => ({
  id: 'k1', n: 3, ok: true, none: null,
  ab: pattern(5, 1).slice().buffer, u8: pattern(4, 2), list: [pattern(2, 3), 'x'],
});

export async function build() {
  const key = await loadKey();
  const env = installEnv('sealed');
  try {
    const small = await sealBytes(pattern(64, 10), 'chat-media|m1');
    const text = await sealText('Grüße', 'pending-file|f1|meta');
    const one = new Uint8Array(await (await sealBlob(new Blob([pattern(1000, 11)]), 'chat-media|m2')).arrayBuffer());
    const empty = new Uint8Array(await (await sealBlob(new Blob([]), 'chat-media|m3')).arrayBuffer());
    const big = new Uint8Array(await (await sealBlob(new Blob([pattern(SEGMENT + 100, 12)]), 'chat-media|m4')).arrayBuffer());
    return {
      format: 'sealed-store',
      sources: ['src/app/lib/media-at-rest.ts', 'src/app/lib/native/idb-mirror.ts'],
      note: 'AES-256-GCM under the device-local at-rest key (raw given here; in the app it is non-extractable). Small values: {iv, data = ciphertext+tag}, AAD = utf8(aad). Blobs: segments of 4 MiB plaintext, each iv(12) | ciphertext+tag(16), back to back, AAD = utf8("<aad>|<index>|end") for the last segment and "...|more" for the others; an empty blob is one empty segment. Plaintext pattern(n, salt): byte i = (i*31 + salt) mod 251.',
      atRestKey: key,
      bytes: { aad: 'chat-media|m1', plaintext: hex(pattern(64, 10)), iv: hex(small.iv), data: hex(small.data) },
      text: { aad: 'pending-file|f1|meta', plaintext: 'Grüße', iv: hex(text.iv), data: hex(text.data) },
      blobOneSegment: { aad: 'chat-media|m2', plaintext: hex(pattern(1000, 11)), sealed: hex(one) },
      blobEmpty: { aad: 'chat-media|m3', sealed: hex(empty) },
      blobTwoSegments: {
        aad: 'chat-media|m4', plaintextPattern: { length: SEGMENT + 100, salt: 12 },
        sealedLength: big.length, sealedSha256: sha256hex(big),
        firstSegmentIv: hex(big.subarray(0, 12)), secondSegment: hex(big.subarray(12 + SEGMENT + 16)),
      },
      idbMirrorValue: {
        note: 'encodeIdbValue: ArrayBuffer → {"__ab": base64}, Uint8Array → {"__u8": base64}, arrays and objects recursively, everything else as is.',
        encoded: encodeIdbValue(mirrorSample()),
      },
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if ((await loadKey()) !== doc.atRestKey) bad.push('sealed-store: the at-rest key does not come out the same');
  const env = installEnv('sealed|check');
  try {
    const plainBytes = await openBytes({ iv: unhex(doc.bytes.iv), data: unhex(doc.bytes.data).slice().buffer }, doc.bytes.aad);
    if (hex(plainBytes) !== doc.bytes.plaintext) bad.push('sealed-store: openBytes does not give the value back');
    const plainText = await openText({ iv: unhex(doc.text.iv), data: unhex(doc.text.data).slice().buffer }, doc.text.aad);
    if (plainText !== doc.text.plaintext) bad.push('sealed-store: openText does not give the text back');
    const one = await openBlob(new Blob([unhex(doc.blobOneSegment.sealed)]), doc.blobOneSegment.aad, '');
    if (hex(new Uint8Array(await one.arrayBuffer())) !== doc.blobOneSegment.plaintext) bad.push('sealed-store: openBlob (one segment) differs');
    const empty = await openBlob(new Blob([unhex(doc.blobEmpty.sealed)]), doc.blobEmpty.aad, '');
    if (empty.size !== 0) bad.push('sealed-store: openBlob (empty) differs');
    const decoded = decodeIdbValue(doc.idbMirrorValue.encoded);
    if (JSON.stringify(encodeIdbValue(decoded)) !== JSON.stringify(doc.idbMirrorValue.encoded)) bad.push('sealed-store: decodeIdbValue does not invert encodeIdbValue');
    void utf8;
  } finally {
    env.restore();
  }
  return bad;
}
