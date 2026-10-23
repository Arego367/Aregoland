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
import { readFileSync } from 'node:fs';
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
    const empty = await attempt(openBlob(new Blob([unhex(doc.blobEmpty.sealed)]), doc.blobEmpty.aad, ''));
    if (!empty || empty.size !== 0) bad.push('sealed-store: openBlob (empty) differs');
    const decoded = decodeIdbValue(doc.idbMirrorValue.encoded);
    if (JSON.stringify(encodeIdbValue(decoded)) !== JSON.stringify(doc.idbMirrorValue.encoded)) bad.push('sealed-store: decodeIdbValue does not invert encodeIdbValue');
    void utf8;
  } finally {
    env.restore();
  }
  return bad;
}

/**
 * The other way (3642k): `sealed-store-core.json`, written by the core
 * (`cargo run --example sealed_store_vectors` in `core/`) under the at-rest
 * key of `sealed-store.json`, committed once and opened here with the web
 * app's own functions. The two-segment blob goes by its IVs and hash (4 MiB
 * of hex would not fit): the app seals the same plaintext from the core's
 * IVs, must hit the core's hash — so it wrote the core's bytes — and opens them.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/sealed-store-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};

interface CoreDoc {
  atRestKey: string;
  bytes: { aad: string; plaintext: string; iv: string; data: string };
  text: { aad: string; plaintext: string; iv: string; data: string };
  blobOneSegment: { aad: string; plaintext: string; sealed: string };
  blobEmpty: { aad: string; sealed: string };
  blobTwoSegments: { aad: string; plaintextPattern: { length: number; salt: number }; ivs: string[]; sealedLength: number; sealedSha256: string };
  idbMirrorValue: { encoded: unknown };
}

/** `sealBlob` with the app made to draw the given IVs, one per segment. */
async function sealBlobFrom(ivs: string[], plain: Uint8Array<ArrayBuffer>, aad: string): Promise<Uint8Array> {
  const draw = crypto.getRandomValues;
  const queue = ivs.map(unhex);
  crypto.getRandomValues = (<T extends ArrayBufferView | null>(arr: T): T => {
    const next = queue.shift();
    if (!next || !arr || arr.byteLength !== next.length) throw new Error('vectors: the app draws other randomness than one IV per segment');
    new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).set(next);
    return arr;
  }) as typeof crypto.getRandomValues;
  try {
    return new Uint8Array(await (await sealBlob(new Blob([plain]), aad)).arrayBuffer());
  } finally {
    crypto.getRandomValues = draw;
  }
}

/** JSON with the members of every object sorted — the core writes them sorted. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
    : x));
}

const refuses = async (p: Promise<unknown>): Promise<boolean> => p.then(() => false, () => true);
/** The value, or null where the app refuses it — a failure sentence, not a throw. */
const attempt = async <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

export async function checkCore(doc: CoreDoc): Promise<string[]> {
  const bad: string[] = [];
  if ((await loadKey()) !== doc.atRestKey) bad.push('sealed-store-core: written under another key than the stand-in\'s at-rest key');
  const env = installEnv('sealed|core-check');
  try {
    const small = { iv: unhex(doc.bytes.iv), data: unhex(doc.bytes.data).slice().buffer };
    const plainBytes = await attempt(openBytes(small, doc.bytes.aad));
    if (!plainBytes || hex(plainBytes) !== doc.bytes.plaintext) bad.push('sealed-store-core: openBytes does not open the core\'s value');
    if (!(await refuses(openBytes(small, `${doc.bytes.aad}x`)))) bad.push('sealed-store-core: openBytes opens the core\'s value under another record');
    const text = { iv: unhex(doc.text.iv), data: unhex(doc.text.data).slice().buffer };
    if ((await attempt(openText(text, doc.text.aad))) !== doc.text.plaintext) bad.push('sealed-store-core: openText does not open the core\'s text');
    const one = unhex(doc.blobOneSegment.sealed);
    const opened = await attempt(openBlob(new Blob([one]), doc.blobOneSegment.aad, ''));
    if (!opened || hex(new Uint8Array(await opened.arrayBuffer())) !== doc.blobOneSegment.plaintext) bad.push('sealed-store-core: openBlob does not open the core\'s blob');
    if (!(await refuses(openBlob(new Blob([one.subarray(0, one.length - 1)]), doc.blobOneSegment.aad, '')))) bad.push('sealed-store-core: openBlob opens the core\'s blob cut short');
    const empty = await attempt(openBlob(new Blob([unhex(doc.blobEmpty.sealed)]), doc.blobEmpty.aad, ''));
    if (!empty || empty.size !== 0) bad.push('sealed-store-core: openBlob does not open the core\'s empty blob');
    const two = doc.blobTwoSegments;
    const twoPlain = pattern(two.plaintextPattern.length, two.plaintextPattern.salt);
    const twoSealed = await attempt(sealBlobFrom(two.ivs, twoPlain, two.aad));
    if (!twoSealed || twoSealed.length !== two.sealedLength || sha256hex(twoSealed) !== two.sealedSha256) {
      bad.push('sealed-store-core: sealBlob from the core\'s IVs does not write the core\'s two-segment blob');
    } else {
      const twoOpened = await attempt(openBlob(new Blob([twoSealed]), two.aad, ''));
      if (!twoOpened || sha256hex(new Uint8Array(await twoOpened.arrayBuffer())) !== sha256hex(twoPlain)) bad.push('sealed-store-core: openBlob does not open the core\'s two-segment blob');
      const firstOnly = twoSealed.subarray(0, 12 + SEGMENT + 16);
      if (!(await refuses(openBlob(new Blob([firstOnly]), two.aad, '')))) bad.push('sealed-store-core: openBlob opens the core\'s two-segment blob without its last segment');
    }

    const decoded = decodeIdbValue(doc.idbMirrorValue.encoded) as Record<string, unknown>;
    const sample = mirrorSample();
    if (!(decoded.ab instanceof ArrayBuffer) || hex(decoded.ab) !== hex(sample.ab)) bad.push('sealed-store-core: the core\'s __ab is no ArrayBuffer of the sample');
    if (!(decoded.u8 instanceof Uint8Array) || hex(decoded.u8) !== hex(sample.u8)) bad.push('sealed-store-core: the core\'s __u8 is no Uint8Array of the sample');
    if (canonical(encodeIdbValue(sample)) !== canonical(doc.idbMirrorValue.encoded)) bad.push('sealed-store-core: the core encodes the mirror sample otherwise');
    if (canonical(encodeIdbValue(decoded)) !== canonical(doc.idbMirrorValue.encoded)) bad.push('sealed-store-core: decodeIdbValue does not invert the core\'s encoding');
  } finally {
    env.restore();
  }
  return bad;
}
