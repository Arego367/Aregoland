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
 * house's registration id before it falls back to the folder key — its reader
 * is covered by the `SFv2` AAD rule below, its writer waits for N1 too.
 */
import {
  decryptFileWithFolderKey, decryptNameWithFolderKey, encryptFileWithFolderKey, encryptNameWithFolderKey,
  generateFolderKey, unwrapFolderKey, wrapFolderKeyForRecipient, type FolderKey,
} from '../../../src/app/lib/space-cloud-folder-key';
import { cacheFolderKey } from '../../../src/app/lib/space-cloud-folder-key-cache';
import { decryptSpaceFileBlob, resolveUploadEncryption } from '../../../src/app/lib/space-cloud-crypto';
import { RECIPIENT } from './cloud';
import { b64, hex, installEnv, pattern, unb64, unhex, utf8 } from './env';

const SPACE_ID = 'space-vector-0001';
const FOLDER_ID = 'folder-vector-0001';
const FILE_ID = 'file-vector-0001';

export async function build() {
  const env = installEnv('space');
  try {
    const folderKey = generateFolderKey();
    const wrapped = await wrapFolderKeyForRecipient(folderKey, RECIPIENT.deviceId, RECIPIENT.publicJwk);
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
        keyId: folderKey.keyId, keyBytes: hex(folderKey.keyBytes), recipient: RECIPIENT, wrapped,
      },
      sfv1: { note: '"SFv1" | iv(12) | AES-256-GCM(folder key); AAD optional (given when used).', plaintext: hex(plain), blob: hex(sfv1), aad: hex(aad), blobWithAad: hex(sfv1Aad) },
      fn1: { note: 'enc:fn1:<keyId>: + base64(iv(12) | AES-GCM(folder key, utf8(name)))', plaintext: 'Fotos Sommerfest', stored: fn1 },
      sfv2: {
        note: '"SFv2" | iv(12) | AES-256-GCM(folder key, AAD = utf8(JSON.stringify(["aregoland/space-cloud/aad/v2", kind, spaceId, folderId, recordId]))). For a file body kind = "file", recordId = file id.',
        spaceId: SPACE_ID, folderId: FOLDER_ID, fileId: FILE_ID, kind: 'file',
        aad: JSON.stringify(['aregoland/space-cloud/aad/v2', 'file', SPACE_ID, FOLDER_ID, FILE_ID]),
        plaintext: hex(plain), blob: hex(sfv2),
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
    void b64; void unb64;
  } finally {
    env.restore();
  }
  return bad;
}
