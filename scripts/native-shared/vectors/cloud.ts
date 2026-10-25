/**
 * Cloud vectors: the own cloud (`src/app/lib/cloud-crypto.ts` — backup packages
 * `BKv1`, files `WCv2`, names `enc:wn1:`, the master key's locked copy
 * `ck/master-<deviceId>`; `src/app/lib/cloud-backup-chunks.ts` — large items in
 * sealed parts `ABP1` with a sealed manifest) and the sealed-for-a-device
 * envelope every cross-owner path uses (`src/app/lib/cross-owner-crypto.ts` —
 * `PWv1`, names `enc:pw1:`), which space folder keys and guardian payloads
 * build on.
 *
 * `core` is the other way (3642k): values the native core sealed
 * (`core/src/formats/cloud.rs`, written once by `cargo run --example
 * cloud_vectors` and passed through), opened here with the app's own readers.
 */
import { readFileSync } from 'node:fs';

import {
  chunkObjectId, chunkPartKey, decodeChunkPart, downloadChunkedBinary, encodeChunkPart, readChunkManifest, uploadChunkedBinary,
  type ChunkTransferDeps,
} from '../../../src/app/lib/cloud-backup-chunks';
import {
  decryptBackupBlob, decryptCloudName, decryptCloudUrl, decryptDownload, encryptBackupBlob, encryptCloudName, encryptForUploadWcv2ForVectors,
  wipeCloudMasterKey,
} from '../../../src/app/lib/cloud-crypto';
import {
  decryptFromSender, decryptStringFromSender, encryptForRecipient, encryptStringForRecipient,
} from '../../../src/app/lib/cross-owner-crypto';
import { b64, hex, installEnv, p256FromScalar, pattern, unb64, unhex, utf8, type Env } from './env';

export const ACCOUNT_SECRET = 'vector-account-secret-0003';
export const EUDI_HASH = 'ef'.repeat(32);
const DEVICE_ID = 'AL-CLOUD-DEVICE-0001';
const MASTER_KEY = pattern(32, 20);
export const RECIPIENT = { deviceId: 'AL-RECIPIENT-0001', ...p256FromScalar(pattern(32, 21)) };
/** The device whose master key the app locks into the shell's file store. */
const COPY_DEVICE_ID = 'AL-CLOUD-DEVICE-0002';
const COPY_MASTER_KEY = pattern(32, 26);
/** A large item as the backup engine names it (`chunkedBinaryObjectKey`): `<id>.<ms>.<device>.bcv1`, ids base64url. */
const CHUNK_META = { itemId: 'foto-0001', updatedAt: '2026-10-21T12:00:00.000Z', deviceId: DEVICE_ID };
const b64urlText = (s: string) => Buffer.from(s, 'utf-8').toString('base64url');
const MANIFEST_KEY = `Aregoland-Dateien/Fotos/media/photo/${b64urlText(CHUNK_META.itemId)}.${Date.parse(CHUNK_META.updatedAt)}.${b64urlText(CHUNK_META.deviceId)}.bcv1`;

/** The key store as the app finds it on a device of this account. */
export function seedAccount(env: Env): void {
  env.storage.setItem('aregoland_account_secret', ACCOUNT_SECRET);
  env.storage.setItem('aregoland_eudi_hash', EUDI_HASH);
  // The pre-660j legacy slot: the app imports these raw bytes as the device's
  // cloud master key — the one way to give it a known key without patching it.
  env.storage.setItem(`aregoland.cloud.masterKey.v1.${DEVICE_ID}`, b64(MASTER_KEY));
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/**
 * The native shell's app-private file store (the `app_storage_*` commands
 * behind `src/app/lib/native/app-storage.ts`) in memory: the master key's
 * locked copy is written only where it exists. Returns the undo.
 */
function installAppStorage(files: Map<string, Uint8Array>): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(g, '__TAURI_INTERNALS__');
  const invoke = async (cmd: string, a: Record<string, unknown>): Promise<unknown> => {
    const key = String(a.storageKey ?? '');
    switch (cmd) {
      case 'app_storage_write': {
        const prev = a.append ? files.get(key) ?? new Uint8Array() : new Uint8Array();
        const add = unb64(String(a.dataB64));
        const next = new Uint8Array(prev.length + add.length);
        next.set(prev, 0);
        next.set(add, prev.length);
        files.set(key, next);
        return null;
      }
      case 'app_storage_rename': {
        const v = files.get(String(a.fromKey));
        if (v) files.set(String(a.toKey), v);
        files.delete(String(a.fromKey));
        return null;
      }
      case 'app_storage_stat': return files.get(key)?.length ?? null;
      case 'app_storage_read': {
        const v = files.get(key);
        if (!v) return null;
        const off = Number(a.offset);
        return b64(v.subarray(off, off + Number(a.maxLen)));
      }
      case 'app_storage_delete': files.delete(key); return null;
      case 'app_storage_list': return [...files.keys()].filter((k) => k.startsWith(String(a.prefix ?? ''))).sort();
      default: throw new Error(`vectors: no stand-in for ${cmd}`);
    }
  };
  Object.defineProperty(g, '__TAURI_INTERNALS__', { value: { invoke }, configurable: true, writable: true });
  return () => {
    if (had) Object.defineProperty(g, '__TAURI_INTERNALS__', had);
    else delete g.__TAURI_INTERNALS__;
  };
}

/** Lets the app's background check of the master copy (`ensureMasterCopyCovers`) finish inside the environment. */
const settle = () => new Promise((r) => setTimeout(r, 30));

/** Backup deps over an in-memory bucket, as `cloud-backup-engine.ts` hands them to the chunk code. */
function chunkDeps(bucket: Map<string, Uint8Array>): ChunkTransferDeps {
  return {
    encrypt: (plain) => encryptBackupBlob(plain),
    decrypt: (blob) => decryptBackupBlob(blob),
    upload: async (key, blob) => { bucket.set(key, await bytesOf(blob)); },
    download: async (key) => {
      const v = bucket.get(key);
      if (!v) throw new Error(`vectors: no object ${key}`);
      return new Blob([v]);
    },
  };
}

/** The master key's locked copy, written by the app (second environment: the shell's store is there). */
async function buildMasterCopy() {
  const env = installEnv('cloud|master-copy');
  const files = new Map<string, Uint8Array>();
  const drop = installAppStorage(files);
  try {
    seedAccount(env);
    env.storage.setItem(`aregoland.cloud.masterKey.v1.${COPY_DEVICE_ID}`, b64(COPY_MASTER_KEY));
    const stored = await encryptCloudName(COPY_DEVICE_ID, 'Kopie.txt');
    await settle();
    const copy = files.get(`ck/master-${COPY_DEVICE_ID}`);
    if (!copy) throw new Error('vectors: the app wrote no master copy');
    return {
      note: 'ck/master-<deviceId> in the shell\'s file store: iv(12) | AES-256-GCM(raw master key, 32 bytes). Key = HKDF-SHA-256(utf8(accountSecret), salt "aregoland-cloud-masterkey-wrap", info "v1"). `name` is enc:wn1: under this master key.',
      deviceId: COPY_DEVICE_ID, masterKey: hex(COPY_MASTER_KEY), copy: hex(copy), name: { plaintext: 'Kopie.txt', stored },
    };
  } finally {
    drop();
    env.restore();
  }
}

export async function build() {
  const env = installEnv('cloud');
  let main;
  try {
    seedAccount(env);
    const backupPlain = utf8(JSON.stringify({ pot: 'contacts', items: [1, 2, 3] }));
    const backup = await bytesOf(await encryptBackupBlob(backupPlain.slice().buffer));
    const filePlain = pattern(500, 22);
    // `WCv2` as the app wrote it until 3835d (the app writes `WCv3` since: cloud-file-v3.json).
    const file = await bytesOf(await encryptForUploadWcv2ForVectors(DEVICE_ID, filePlain.slice().buffer));
    const fileKey = env.generated.find((g) => g.algorithm === 'AES-GCM')?.raw ?? null;
    const name = await encryptCloudName(DEVICE_ID, 'Urlaub 2026.jpg');
    const pwPlain = pattern(80, 23);
    const pw = await bytesOf(await encryptForRecipient(RECIPIENT.deviceId, RECIPIENT.publicJwk, pwPlain.slice().buffer));
    const pwEphemeral = env.generated.filter((g) => g.algorithm === 'ECDH').at(-1)?.privateJwk ?? null;
    const pwName = await encryptStringForRecipient(RECIPIENT.deviceId, RECIPIENT.publicJwk, 'Vertrag.pdf');
    // Drawn after everything above, so the values above keep their bytes.
    const bucket = new Map<string, Uint8Array>();
    const chunkPlain = pattern(300, 24);
    await uploadChunkedBinary(chunkDeps(bucket), MANIFEST_KEY, new Blob([chunkPlain]), CHUNK_META);
    const partKey = chunkPartKey(MANIFEST_KEY, 0);
    const objectId = await chunkObjectId(MANIFEST_KEY);
    const loosePlain = pattern(40, 25);
    const loose = await bytesOf(await encryptBackupBlob(encodeChunkPart(objectId, 1, 3, loosePlain.slice().buffer)));
    const manifestJson = new TextDecoder().decode(await decryptBackupBlob(new Blob([bucket.get(MANIFEST_KEY)!])));
    main = {
      format: 'cloud',
      sources: ['src/app/lib/cloud-crypto.ts', 'src/app/lib/cloud-backup-chunks.ts', 'src/app/lib/cross-owner-crypto.ts'],
      account: { accountSecret: ACCOUNT_SECRET, eudiHash: EUDI_HASH, deviceId: DEVICE_ID, masterKey: hex(MASTER_KEY) },
      backup: {
        note: 'BKv1: "BKv1" | iv(12) | AES-256-GCM(ciphertext+tag). Key = HKDF-SHA-256(utf8(accountSecret), salt "aregoland-cloud-backup-key", info "v1").',
        plaintext: hex(backupPlain), blob: hex(backup),
      },
      file: {
        note: 'WCv2: "WCv2" | iv1 | u16be(len) | wrapD = AES-GCM-wrap(fileKey) under the device master key | iv3 | u16be(len) | wrapA = AES-GCM-wrap(fileKey) under HKDF(utf8(accountSecret), salt "aregoland-cloud-file-wrap", info "v1") | iv2 | AES-GCM(fileKey, iv2, AAD = everything before the ciphertext). Raw wraps are 32+16 bytes.',
        plaintext: hex(filePlain), fileKey, blob: hex(file),
      },
      name: { note: 'enc:wn1: + base64(iv(12) | AES-GCM(master key, utf8(name)))', plaintext: 'Urlaub 2026.jpg', stored: name },
      pwcv1: {
        note: 'PWv1: "PWv1" | ephemeral P-256 public key (65, uncompressed) | iv(12) | AES-GCM. Key = HKDF-SHA-256(ECDH(ephemeral, recipient), salt empty, info utf8("aregoland/cross-owner/pwcv1|<recipientDeviceId>")).',
        recipient: RECIPIENT, ephemeralPrivateJwk: pwEphemeral, plaintext: hex(pwPlain), blob: hex(pw),
      },
      pw1Name: { note: 'enc:pw1: + base64(PWv1 blob of utf8(name))', plaintext: 'Vertrag.pdf', stored: pwName },
      chunks: {
        note: 'A large backup item (uploadChunkedBinary): every part is a BKv1 package of "ABP1" | objectId(16) | u32be(index) | u32be(total) | payload, objectId = SHA-256(utf8(manifestKey))[0..16]; the manifest (written last, at manifestKey) is a BKv1 package of JSON {v,itemId,updatedAt,deviceId,size,chunkSize,parts}. `loose` is part 1 of 3 sealed on its own (encodeChunkPart + encryptBackupBlob).',
        manifestKey: MANIFEST_KEY, meta: CHUNK_META, objectId: hex(objectId), plaintext: hex(chunkPlain),
        manifestJson, manifest: hex(bucket.get(MANIFEST_KEY)!), partKey, part: hex(bucket.get(partKey)!),
        loose: { index: 1, total: 3, payload: hex(loosePlain), blob: hex(loose) },
      },
    };
  } finally {
    env.restore();
  }
  return { ...main, masterCopy: await buildMasterCopy() };
}

type CloudDoc = Awaited<ReturnType<typeof build>>;

export async function check(doc: CloudDoc): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('cloud|check');
  try {
    // No key the writer left in the module's caches may open anything here.
    await wipeCloudMasterKey();
    seedAccount(env);
    const backup = new Uint8Array(await decryptBackupBlob(new Blob([unhex(doc.backup.blob)])));
    if (hex(backup) !== doc.backup.plaintext) bad.push('cloud: decryptBackupBlob does not give the package back');
    const file = new Uint8Array(await decryptDownload(doc.account.deviceId, new Blob([unhex(doc.file.blob)])));
    if (hex(file) !== doc.file.plaintext) bad.push('cloud: decryptDownload does not give the file back');
    if ((await decryptCloudName(doc.account.deviceId, doc.name.stored)) !== doc.name.plaintext) bad.push('cloud: decryptCloudName differs');
    const pw = new Uint8Array(await decryptFromSender(doc.pwcv1.recipient.privateJwk, doc.pwcv1.recipient.deviceId, new Blob([unhex(doc.pwcv1.blob)])));
    if (hex(pw) !== doc.pwcv1.plaintext) bad.push('cloud: decryptFromSender does not give the PWv1 payload back');
    if ((await decryptStringFromSender(doc.pwcv1.recipient.privateJwk, doc.pwcv1.recipient.deviceId, doc.pw1Name.stored)) !== doc.pw1Name.plaintext) bad.push('cloud: decryptStringFromSender differs');
    const c = doc.chunks;
    const bucket = new Map<string, Uint8Array>([[c.manifestKey, unhex(c.manifest)], [c.partKey, unhex(c.part)]]);
    const item = await bytesOf(await downloadChunkedBinary(chunkDeps(bucket), c.manifestKey, c.meta));
    if (hex(item) !== c.plaintext) bad.push('cloud: downloadChunkedBinary does not give the item back');
    const loose = decodeChunkPart(unhex(c.objectId), c.loose.index, c.loose.total, await decryptBackupBlob(new Blob([unhex(c.loose.blob)])));
    if (hex(loose) !== c.loose.payload) bad.push('cloud: decodeChunkPart does not give the loose part back');
  } finally {
    env.restore();
  }
  bad.push(...await checkMasterCopy('cloud', doc.account, doc.masterCopy));
  return bad;
}

/**
 * A device that lost its browser key store finds only the locked copy in the
 * shell's file store: the app must take the master key from it and open a
 * name sealed under that key.
 */
async function checkMasterCopy(
  label: string,
  account: { accountSecret: string; eudiHash: string },
  mc: { deviceId: string; copy: string; name: { plaintext: string; stored: string } },
): Promise<string[]> {
  const env = installEnv(`${label}|check-master-copy`);
  await wipeCloudMasterKey();
  const files = new Map<string, Uint8Array>([[`ck/master-${mc.deviceId}`, unhex(mc.copy)]]);
  const drop = installAppStorage(files);
  try {
    env.storage.setItem('aregoland_account_secret', account.accountSecret);
    env.storage.setItem('aregoland_eudi_hash', account.eudiHash);
    const got = await decryptCloudName(mc.deviceId, mc.name.stored);
    await settle();
    return got === mc.name.plaintext ? [] : [`${label}: the master key taken from the locked copy does not open the name`];
  } catch (e) {
    return [`${label}: the app could not use the locked master copy — ${String(e)}`];
  } finally {
    drop();
    env.restore();
  }
}

interface Plain { plaintext: string; blob: string }
interface Text { plaintext: string; stored: string }
interface CloudCore {
  account: { accountSecret: string; eudiHash: string; deviceId: string; masterKey: string };
  backup: Plain;
  backupLegacy: Plain;
  file: Plain;
  otherDevice: { deviceId: string; masterKey: string };
  name: Text;
  url: Text;
  backupName: Text;
  masterCopy: { deviceId: string; masterKey: string; copy: string; name: Text };
  chunks: { manifestKey: string; meta: { itemId: string; updatedAt: string; deviceId: string }; plaintext: string; manifest: string; parts: string[] };
}

/**
 * The other way: the core's values (`cloud-core.json`), opened with the app's
 * own readers. Each failure is one sentence.
 */
async function checkCore(doc: CloudCore): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('cloud-core|check');
  try {
    await wipeCloudMasterKey();
    const a = doc.account;
    env.storage.setItem('aregoland_account_secret', a.accountSecret);
    env.storage.setItem('aregoland_eudi_hash', a.eudiHash);
    env.storage.setItem(`aregoland.cloud.masterKey.v1.${a.deviceId}`, b64(unhex(a.masterKey)));
    env.storage.setItem(`aregoland.cloud.masterKey.v1.${doc.otherDevice.deviceId}`, b64(unhex(doc.otherDevice.masterKey)));
    const attempt = async (what: string, run: () => Promise<boolean>) => {
      try {
        if (!(await run())) bad.push(`cloud-core: ${what} gives other bytes`);
      } catch (e) {
        bad.push(`cloud-core: ${what} fails — ${String(e)}`);
      }
    };
    await attempt("decryptBackupBlob on the core's BKv1", async () => hex(await decryptBackupBlob(new Blob([unhex(doc.backup.blob)]))) === doc.backup.plaintext);
    await attempt("decryptBackupBlob (legacy eudi window) on the core's legacy BKv1", async () =>
      hex(await decryptBackupBlob(new Blob([unhex(doc.backupLegacy.blob)]), { allowLegacyEudiKey: true })) === doc.backupLegacy.plaintext);
    await attempt("decryptDownload on the core's WCv2 (device wrap)", async () => hex(await decryptDownload(a.deviceId, new Blob([unhex(doc.file.blob)]))) === doc.file.plaintext);
    await attempt("decryptDownload on the core's WCv2 from another own device (account wrap)", async () =>
      hex(await decryptDownload(doc.otherDevice.deviceId, new Blob([unhex(doc.file.blob)]))) === doc.file.plaintext);
    await attempt("decryptCloudName on the core's enc:wn1:", async () => (await decryptCloudName(a.deviceId, doc.name.stored)) === doc.name.plaintext);
    await attempt("decryptCloudUrl on the core's enc:wu1:", async () => (await decryptCloudUrl(a.deviceId, doc.url.stored)) === doc.url.plaintext);
    await attempt("decryptCloudName on the core's enc:bk1:", async () => (await decryptCloudName(a.deviceId, doc.backupName.stored)) === doc.backupName.plaintext);
    const c = doc.chunks;
    const bucket = new Map<string, Uint8Array>([[c.manifestKey, unhex(c.manifest)]]);
    c.parts.forEach((p, i) => bucket.set(chunkPartKey(c.manifestKey, i), unhex(p)));
    await attempt("readChunkManifest on the core's manifest", async () => (await readChunkManifest(chunkDeps(bucket), c.manifestKey, c.meta)).parts === c.parts.length);
    await attempt("downloadChunkedBinary on the core's parts", async () => hex(await bytesOf(await downloadChunkedBinary(chunkDeps(bucket), c.manifestKey, c.meta))) === c.plaintext);
  } finally {
    env.restore();
  }
  bad.push(...await checkMasterCopy('cloud-core', doc.account, doc.masterCopy));
  return bad;
}

export const core = {
  async build(): Promise<CloudCore> {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/cloud-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};
