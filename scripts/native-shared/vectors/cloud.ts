/**
 * Cloud vectors: the own cloud (`src/app/lib/cloud-crypto.ts` — backup packages
 * `BKv1`, files `WCv2`, names `enc:wn1:`) and the sealed-for-a-device envelope
 * every cross-owner path uses (`src/app/lib/cross-owner-crypto.ts` — `PWv1`,
 * names `enc:pw1:`), which space folder keys and guardian payloads build on.
 */
import {
  decryptBackupBlob, decryptCloudName, decryptDownload, encryptBackupBlob, encryptCloudName, encryptForUpload,
} from '../../../src/app/lib/cloud-crypto';
import {
  decryptFromSender, decryptStringFromSender, encryptForRecipient, encryptStringForRecipient,
} from '../../../src/app/lib/cross-owner-crypto';
import { b64, hex, installEnv, p256FromScalar, pattern, unhex, utf8, type Env } from './env';

export const ACCOUNT_SECRET = 'vector-account-secret-0003';
export const EUDI_HASH = 'ef'.repeat(32);
const DEVICE_ID = 'AL-CLOUD-DEVICE-0001';
const MASTER_KEY = pattern(32, 20);
export const RECIPIENT = { deviceId: 'AL-RECIPIENT-0001', ...p256FromScalar(pattern(32, 21)) };

/** The key store as the app finds it on a device of this account. */
export function seedAccount(env: Env): void {
  env.storage.setItem('aregoland_account_secret', ACCOUNT_SECRET);
  env.storage.setItem('aregoland_eudi_hash', EUDI_HASH);
  // The pre-660j legacy slot: the app imports these raw bytes as the device's
  // cloud master key — the one way to give it a known key without patching it.
  env.storage.setItem(`aregoland.cloud.masterKey.v1.${DEVICE_ID}`, b64(MASTER_KEY));
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

export async function build() {
  const env = installEnv('cloud');
  try {
    seedAccount(env);
    const backupPlain = utf8(JSON.stringify({ pot: 'contacts', items: [1, 2, 3] }));
    const backup = await bytesOf(await encryptBackupBlob(backupPlain.slice().buffer));
    const filePlain = pattern(500, 22);
    const file = await bytesOf(await encryptForUpload(DEVICE_ID, filePlain.slice().buffer));
    const fileKey = env.generated.find((g) => g.algorithm === 'AES-GCM')?.raw ?? null;
    const name = await encryptCloudName(DEVICE_ID, 'Urlaub 2026.jpg');
    const pwPlain = pattern(80, 23);
    const pw = await bytesOf(await encryptForRecipient(RECIPIENT.deviceId, RECIPIENT.publicJwk, pwPlain.slice().buffer));
    const pwEphemeral = env.generated.filter((g) => g.algorithm === 'ECDH').at(-1)?.privateJwk ?? null;
    const pwName = await encryptStringForRecipient(RECIPIENT.deviceId, RECIPIENT.publicJwk, 'Vertrag.pdf');
    return {
      format: 'cloud',
      sources: ['src/app/lib/cloud-crypto.ts', 'src/app/lib/cross-owner-crypto.ts'],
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
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('cloud|check');
  try {
    seedAccount(env);
    const backup = new Uint8Array(await decryptBackupBlob(new Blob([unhex(doc.backup.blob)])));
    if (hex(backup) !== doc.backup.plaintext) bad.push('cloud: decryptBackupBlob does not give the package back');
    const file = new Uint8Array(await decryptDownload(doc.account.deviceId, new Blob([unhex(doc.file.blob)])));
    if (hex(file) !== doc.file.plaintext) bad.push('cloud: decryptDownload does not give the file back');
    if ((await decryptCloudName(doc.account.deviceId, doc.name.stored)) !== doc.name.plaintext) bad.push('cloud: decryptCloudName differs');
    const pw = new Uint8Array(await decryptFromSender(doc.pwcv1.recipient.privateJwk, doc.pwcv1.recipient.deviceId, new Blob([unhex(doc.pwcv1.blob)])));
    if (hex(pw) !== doc.pwcv1.plaintext) bad.push('cloud: decryptFromSender does not give the PWv1 payload back');
    if ((await decryptStringFromSender(doc.pwcv1.recipient.privateJwk, doc.pwcv1.recipient.deviceId, doc.pw1Name.stored)) !== doc.pw1Name.plaintext) bad.push('cloud: decryptStringFromSender differs');
  } finally {
    env.restore();
  }
  return bad;
}
