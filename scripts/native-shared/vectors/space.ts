/**
 * Space (house) vectors: folder keys (`src/app/lib/space-cloud-folder-key.ts` —
 * the key payload wrapped per member in `PWv1`, file bodies `SFv1`, names
 * `enc:fn1:`) and the bound form the upload path writes today
 * (`src/app/lib/space-cloud-crypto.ts` — `SFv2`, AAD binds space, folder and
 * record).
 *
 * Not here: `SCv1`/`SCv2` bodies and `enc:sn1:`/`enc:sn2:` names (keys from the
 * MLS exporter) wait for N1 with the other MLS vectors; `enc:fn2:` names are
 * written only by `encryptSpaceCloudName`, which asks the Signal store for the
 * house's registration id before it falls back to the folder key — so the web
 * side writes none here; the core's `enc:fn2:` (space-core.json) is opened by
 * `decryptSpaceCloudName` in `core.check` below.
 */
import { readFileSync } from 'node:fs';
import {
  SPACE_NAME_FOLDER_ID,
  decryptFileWithFolderKey, decryptNameWithFolderKey, encryptFileWithFolderKey, encryptNameWithFolderKey,
  generateFolderKey, unwrapFolderKey, wrapFolderKeyForRecipient, type FolderKey,
} from '../../../src/app/lib/space-cloud-folder-key';
import { cacheFolderKey } from '../../../src/app/lib/space-cloud-folder-key-cache';
import { decryptSpaceCloudName, decryptSpaceFileBlob, resolveUploadEncryption, spaceContentHash } from '../../../src/app/lib/space-cloud-crypto';
import { RECIPIENT } from './cloud';
import { hex, installEnv, pattern, unhex, utf8 } from './env';

const SPACE_ID = 'space-vector-0001';
const FOLDER_ID = 'folder-vector-0001';
const FILE_ID = 'file-vector-0001';

export async function build() {
  const env = installEnv('space');
  try {
    const folderKey = generateFolderKey();
    const wrapped = await wrapFolderKeyForRecipient(folderKey, RECIPIENT.deviceId, RECIPIENT.publicJwk);
    const wrapEphemeral = env.generated.filter((g) => g.algorithm === 'ECDH').at(-1)?.privateJwk ?? null;
    const plain = pattern(300, 30);
    const aad = utf8('vector-aad');
    const sfv1 = new Uint8Array(await (await encryptFileWithFolderKey(folderKey, plain.slice().buffer)).arrayBuffer());
    const sfv1Aad = new Uint8Array(await (await encryptFileWithFolderKey(folderKey, plain.slice().buffer, aad)).arrayBuffer());
    const fn1 = await encryptNameWithFolderKey(folderKey, 'Fotos Sommerfest');
    await cacheFolderKey({ spaceId: SPACE_ID, folderId: FOLDER_ID, folderKey, setBy: 'AL-FOUNDER-0001', setAt: '2026-10-21T12:00:00.000Z' });
    const upload = await resolveUploadEncryption({
      spaceId: SPACE_ID, folderId: FOLDER_ID, fileId: FILE_ID, plaintext: plain.slice().buffer,
      founderDeviceId: 'AL-FOUNDER-0001', recipientDeviceIds: [], canDistribute: false,
    });
    if (upload.folderKeyId !== folderKey.keyId) throw new Error('vectors: the upload did not take the folder key path');
    const sfv2 = new Uint8Array(await upload.body.arrayBuffer());
    return {
      format: 'space',
      sources: ['src/app/lib/space-cloud-folder-key.ts', 'src/app/lib/space-cloud-crypto.ts', 'src/app/lib/cross-owner-crypto.ts'],
      folderKey: {
        note: 'keyId = "fk-" + base64url(12 random bytes); key = 32 random bytes. Wrapped payload = u8(len(utf8(keyId))) | utf8(keyId) | key, sealed as PWv1 (cloud.json) for the member device, base64.',
        keyId: folderKey.keyId, keyBytes: hex(folderKey.keyBytes), recipient: RECIPIENT, ephemeralPrivateJwk: wrapEphemeral, wrapped,
      },
      sfv1: { note: '"SFv1" | iv(12) | AES-256-GCM(folder key); AAD optional (given when used).', plaintext: hex(plain), blob: hex(sfv1), aad: hex(aad), blobWithAad: hex(sfv1Aad) },
      fn1: { note: 'enc:fn1:<keyId>: + base64(iv(12) | AES-GCM(folder key, utf8(name)))', plaintext: 'Fotos Sommerfest', stored: fn1 },
      sfv2: {
        note: '"SFv2" | iv(12) | AES-256-GCM(folder key, AAD = utf8(JSON.stringify(["aregoland/space-cloud/aad/v2", kind, spaceId, folderId, recordId]))). For a file body kind = "file", recordId = file id.',
        spaceId: SPACE_ID, folderId: FOLDER_ID, fileId: FILE_ID, kind: 'file',
        aad: JSON.stringify(['aregoland/space-cloud/aad/v2', 'file', SPACE_ID, FOLDER_ID, FILE_ID]),
        plaintext: hex(plain), blob: hex(sfv2),
      },
      contentHash: {
        note: 'SHA-256 (lowercase hex) of the plain content, signed in the house file record (3642af). A body opens only if its plain content hashes to it, whatever its form — the old SFv1 body above (no AAD) included; otherHash is the hash of other content, under which it must be refused.',
        hash: await spaceContentHash(plain.slice().buffer), otherHash: await spaceContentHash(pattern(300, 31).slice().buffer),
      },
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('space|check');
  try {
    const fk: FolderKey = await unwrapFolderKey(doc.folderKey.wrapped, doc.folderKey.recipient.privateJwk, doc.folderKey.recipient.deviceId);
    if (fk.keyId !== doc.folderKey.keyId || hex(fk.keyBytes) !== doc.folderKey.keyBytes) bad.push('space: unwrapFolderKey does not give the folder key back');
    const one = new Uint8Array(await decryptFileWithFolderKey(fk, new Blob([unhex(doc.sfv1.blob)])));
    if (hex(one) !== doc.sfv1.plaintext) bad.push('space: SFv1 does not open');
    const two = new Uint8Array(await decryptFileWithFolderKey(fk, new Blob([unhex(doc.sfv1.blobWithAad)]), unhex(doc.sfv1.aad)));
    if (hex(two) !== doc.sfv1.plaintext) bad.push('space: SFv1 with AAD does not open');
    if ((await decryptNameWithFolderKey(fk, doc.fn1.stored)) !== doc.fn1.plaintext) bad.push('space: fn1 name does not open');
    await cacheFolderKey({ spaceId: doc.sfv2.spaceId, folderId: doc.sfv2.folderId, folderKey: fk, setBy: 'AL-FOUNDER-0001', setAt: '2026-10-21T12:00:00.000Z' });
    const body = await decryptSpaceFileBlob({
      spaceId: doc.sfv2.spaceId, folderId: doc.sfv2.folderId, fileId: doc.sfv2.fileId, folderKeyId: fk.keyId,
      mlsEpoch: null, mimeType: 'application/octet-stream', raw: new Blob([unhex(doc.sfv2.blob)]),
    });
    if (hex(new Uint8Array(await body.arrayBuffer())) !== doc.sfv2.plaintext) bad.push('space: SFv2 does not open');
    // 3642af: the record's content hash binds even the unbound SFv1 body.
    const asRecord = (contentHash: string) => decryptSpaceFileBlob({
      spaceId: doc.sfv2.spaceId, folderId: doc.sfv2.folderId, fileId: doc.sfv2.fileId, folderKeyId: fk.keyId,
      mlsEpoch: null, contentHash, mimeType: 'application/octet-stream', raw: new Blob([unhex(doc.sfv1.blob)]),
    });
    const hashed = await asRecord(doc.contentHash.hash).then(async (b) => hex(new Uint8Array(await b.arrayBuffer())), () => null);
    if (hashed !== doc.sfv1.plaintext) bad.push('space: SFv1 does not open under its content hash');
    if (await asRecord(doc.contentHash.otherHash).then(() => true, () => false)) bad.push('space: SFv1 opens under another content hash');
  } finally {
    env.restore();
  }
  return bad;
}

/**
 * The other way (3642k): `space-core.json` holds the same formats sealed by
 * the native core (`core/examples/space_vectors.rs`), plus the bound name
 * `enc:fn2:`. Written once and committed — the core draws its randomness from
 * the system — and opened here with the web app's own functions.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/space-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};

interface CoreDoc extends Awaited<ReturnType<typeof build>> {
  fn2: { spaceId: string; kind: 'file-name'; folderId: string; recordId: string; plaintext: string; stored: string };
}

async function checkCore(doc: CoreDoc): Promise<string[]> {
  const bad = (await check(doc).catch((e: unknown) => [`space: the web check threw (${String(e)})`])).map((m) => m.replace(/^space:/, 'space-core:'));
  const env = installEnv('space-core|check');
  try {
    const fk = await unwrapFolderKey(doc.folderKey.wrapped, doc.folderKey.recipient.privateJwk, doc.folderKey.recipient.deviceId);
    await cacheFolderKey({ spaceId: doc.fn2.spaceId, folderId: SPACE_NAME_FOLDER_ID, folderKey: fk, setBy: 'AL-FOUNDER-0001', setAt: '2026-10-21T12:00:00.000Z' });
    const bind = { kind: doc.fn2.kind, folderId: doc.fn2.folderId, recordId: doc.fn2.recordId };
    const name = await decryptSpaceCloudName(doc.fn2.spaceId, doc.fn2.stored, bind).catch(() => null);
    if (name !== doc.fn2.plaintext) bad.push('space-core: fn2 name does not open');
    const moved = await decryptSpaceCloudName(doc.fn2.spaceId, doc.fn2.stored, { ...bind, recordId: `${bind.recordId}-other` }).catch(() => null);
    if (moved !== null) bad.push('space-core: fn2 name opens on another record');
    await cacheFolderKey({ spaceId: doc.sfv2.spaceId, folderId: doc.sfv2.folderId, folderKey: fk, setBy: 'AL-FOUNDER-0001', setAt: '2026-10-21T12:00:00.000Z' });
    const elsewhere = await decryptSpaceFileBlob({
      spaceId: doc.sfv2.spaceId, folderId: doc.sfv2.folderId, fileId: `${doc.sfv2.fileId}-other`, folderKeyId: fk.keyId,
      mlsEpoch: null, mimeType: 'application/octet-stream', raw: new Blob([unhex(doc.sfv2.blob)]),
    }).then(() => true, () => false);
    if (elsewhere) bad.push('space-core: SFv2 opens on another file');
  } catch (e) {
    bad.push(`space-core: the app's reader failed on the bound forms — ${String(e)}`);
  } finally {
    env.restore();
  }
  return bad;
}
