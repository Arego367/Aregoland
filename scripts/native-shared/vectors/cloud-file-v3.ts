/**
 * The chunked file format `WCv3` (3835d, card 10 10.37, card 0.133) as the
 * WEB path writes and reads it: `encryptForUpload` (WebCrypto seals each
 * chunk on the core's head, nonces and layout) for files of 0 bytes to more
 * than two chunks, opened again by `decryptDownload` and the stream
 * `openCloudFileStream` — and what the web path refuses: a file cut at a
 * chunk border (its new last chunk was not sealed as the last), cut inside a
 * chunk, with a byte added, with two chunks swapped, with a chunk of another
 * file, with a bit flipped in a chunk or in the head, with another chunk size
 * in the head. Plus what the first four bytes say (`cloud_file_kind`).
 *
 * `core/tests/vectors_cloud_file_v3.rs` seals the same files with the same
 * key, IVs and prefix through the core's software AES and must get the same
 * bytes, open them, and refuse exactly the same changes. The other way:
 * `cloud-file-v3-core.json` (`cargo run --example cloud_v3_vectors`), opened
 * here by `check`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { b64, hex, installEnv, pattern, unhex, type Env } from './env';

const ACCOUNT_SECRET = 'vector-account-secret-3835d';
const EUDI_HASH = 'd3'.repeat(32);
const DEVICE_ID = 'AL-CLOUD-V3-0001';
const OTHER_DEVICE_ID = 'AL-CLOUD-V3-0002';
const MASTER_KEY = pattern(32, 60);
const OTHER_MASTER_KEY = pattern(32, 61);
const C = 64 * 1024;
const SIZES = [0, 1, 1000, C - 1, C, C + 1, 2 * C + 5];

export const MUTATIONS = ['intact', 'cutAtBorder', 'cutInside', 'byteAdded', 'chunksSwapped', 'chunkOfOtherFile', 'chunkBitFlipped', 'headBitFlipped', 'chunkSizeChanged', 'emptyChunkAdded'] as const;

function seed(env: Env): void {
  env.storage.setItem('aregoland_account_secret', ACCOUNT_SECRET);
  env.storage.setItem('aregoland_eudi_hash', EUDI_HASH);
  env.storage.setItem(`aregoland.cloud.masterKey.v1.${DEVICE_ID}`, b64(MASTER_KEY));
  env.storage.setItem(`aregoland.cloud.masterKey.v1.${OTHER_DEVICE_ID}`, b64(OTHER_MASTER_KEY));
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const short = (b: Uint8Array) => (b.length <= 2048 ? hex(b) : `sha256:${sha(b)}`);
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

/**
 * One change of a sealed file (3 chunks: the head, two full chunks, a short
 * last one). `other` is a file of the same size under another key.
 */
export function mutate(name: string, blob: Uint8Array, headLen: number, chunk: number, other: Uint8Array): Uint8Array {
  const sealed = chunk + 16;
  const c = (i: number) => blob.subarray(headLen + i * sealed, headLen + (i + 1) * sealed);
  const join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const flip = (at: number) => { const out = blob.slice(); out[at] ^= 0x01; return out; };
  const head = blob.subarray(0, headLen);
  switch (name) {
    case 'intact': return blob.slice();
    case 'cutAtBorder': return blob.slice(0, headLen + 2 * sealed);
    case 'cutInside': return blob.slice(0, blob.length - 1);
    case 'byteAdded': return join(blob, new Uint8Array([0]));
    case 'chunksSwapped': return join(head, c(1), c(0), blob.subarray(headLen + 2 * sealed));
    case 'chunkOfOtherFile': return join(head, c(0), other.subarray(headLen + sealed, headLen + 2 * sealed), blob.subarray(headLen + 2 * sealed));
    case 'chunkBitFlipped': return flip(headLen + sealed + 100);
    case 'headBitFlipped': return flip(headLen - 5);
    case 'chunkSizeChanged': { const out = blob.slice(); out[headLen - 2] ^= 0x01; return out; }
    case 'emptyChunkAdded': return join(blob, new Uint8Array(16));
    default: throw new Error(`no mutation ${name}`);
  }
}

export async function build() {
  const env = installEnv('cloud-file-v3-vectors-3835');
  try {
    seed(env);
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const cc = await import('../../../src/app/lib/cloud-crypto');
    const files = [];
    let big: Uint8Array | null = null;
    let bigHeadLen = 0;
    for (const [i, size] of SIZES.entries()) {
      const plain = pattern(size, 70 + i);
      const before = env.generated.length;
      const blob = await bytesOf(await cc.encryptForUpload(DEVICE_ID, plain.slice().buffer));
      const fileKey = env.generated.slice(before).find((g) => g.algorithm === 'AES-GCM')?.raw ?? null;
      const wasm = await core.cardsWasm();
      const parsed = JSON.parse(wasm.cloud_file_v3_parse(blob.subarray(0, 512))) as { headLen: number };
      const back = new Uint8Array(await cc.decryptDownload(DEVICE_ID, new Blob([blob])));
      const elsewhere = new Uint8Array(await cc.decryptDownload(OTHER_DEVICE_ID, new Blob([blob])));
      const reader = (await cc.openCloudFileStream(DEVICE_ID, new Blob([blob]))).getReader();
      let pieces = 0;
      for (;;) { const r = await reader.read(); if (r.done) break; pieces++; }
      files.push({
        size, salt: 70 + i, fileKey, head: hex(blob.subarray(0, parsed.headLen)), total: blob.length, blob: short(blob),
        opens: short(back) === short(plain), opensOnOtherDevice: short(elsewhere) === short(plain), streamPieces: pieces,
      });
      if (size === 2 * C + 5) { big = blob; bigHeadLen = parsed.headLen; }
    }
    const other = await bytesOf(await cc.encryptForUpload(DEVICE_ID, pattern(2 * C + 5, 99).slice().buffer));
    const refusals: Record<string, string> = {};
    for (const m of MUTATIONS) {
      const changed = mutate(m, big!, bigHeadLen, C, other);
      try {
        const got = new Uint8Array(await cc.decryptDownload(DEVICE_ID, new Blob([changed])));
        refusals[m] = got.length === 2 * C + 5 && sha(got) === sha(pattern(2 * C + 5, 70 + SIZES.indexOf(2 * C + 5))) ? 'opens' : 'other bytes';
      } catch (e) {
        refusals[m] = `refused: ${(e as Error).message}`;
      }
    }
    const wasm = await core.cardsWasm();
    const kinds = ['WCv1', 'WCv2', 'WCv3', 'WCv4', 'WCv9', 'WCvx', 'BKv1', 'WC'].map((m) => ({ first: m, kind: wasm.cloud_file_kind(new TextEncoder().encode(m)) }));
    return {
      about: 'WCv3 as the web path seals and opens it (WebCrypto on the core\'s head, nonces and layout), and what it refuses (3835d, card 10 10.37)',
      account: { accountSecret: ACCOUNT_SECRET, eudiHash: EUDI_HASH, deviceId: DEVICE_ID, masterKey: hex(MASTER_KEY), otherDeviceId: OTHER_DEVICE_ID, otherMasterKey: hex(OTHER_MASTER_KEY) },
      chunk: C,
      files,
      other: { salt: 99, size: 2 * C + 5, blob: short(other), fileKey: env.generated.filter((g) => g.algorithm === 'AES-GCM').at(-1)?.raw ?? null, head: hex(other.subarray(0, bigHeadLen)) },
      refusals,
      kinds,
    };
  } finally {
    env.restore();
  }
}

interface CoreDoc {
  account: { accountSecret: string; eudiHash: string; deviceId: string; masterKey: string; otherDeviceId: string; otherMasterKey: string };
  files: Array<{ size: number; salt: number; chunk: number; blob: string }>;
}

/** The web path opens what it wrote and refuses every change. */
export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  for (const f of doc.files) {
    if (!f.opens) bad.push(`cloud-file-v3: a file of ${f.size} bytes does not open`);
    if (!f.opensOnOtherDevice) bad.push(`cloud-file-v3: a file of ${f.size} bytes does not open on another own device`);
  }
  for (const [m, r] of Object.entries(doc.refusals)) if ((m === 'intact') !== (r === 'opens')) bad.push(`cloud-file-v3: ${m} → ${r}`);
  return bad;
}

/** The other way: the core's `WCv3` (`cloud-file-v3-core.json`), opened by `decryptDownload` on both devices. */
async function checkCore(coreDoc: CoreDoc): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('cloud-file-v3|check-core');
  try {
    const cc = await import('../../../src/app/lib/cloud-crypto');
    await cc.wipeCloudMasterKey();
    const a = coreDoc.account;
    env.storage.setItem('aregoland_account_secret', a.accountSecret);
    env.storage.setItem('aregoland_eudi_hash', a.eudiHash);
    env.storage.setItem(`aregoland.cloud.masterKey.v1.${a.deviceId}`, b64(unhex(a.masterKey)));
    env.storage.setItem(`aregoland.cloud.masterKey.v1.${a.otherDeviceId}`, b64(unhex(a.otherMasterKey)));
    for (const f of coreDoc.files) {
      for (const device of [a.deviceId, a.otherDeviceId]) {
        try {
          const got = new Uint8Array(await cc.decryptDownload(device, new Blob([unhex(f.blob)])));
          if (hex(got) !== hex(pattern(f.size, f.salt))) bad.push(`cloud-file-v3-core: the core's file of ${f.size} bytes (chunks of ${f.chunk}) opens to other bytes on ${device}`);
        } catch (e) {
          bad.push(`cloud-file-v3-core: the core's file of ${f.size} bytes (chunks of ${f.chunk}) does not open on ${device} — ${String(e)}`);
        }
      }
    }
  } finally {
    env.restore();
  }
  return bad;
}

export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/cloud-file-v3-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};
