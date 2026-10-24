/**
 * Password- and PIN-derived keys (N2, 3642k), each at the app's real
 * iteration count (200 000 PBKDF2 rounds everywhere — slow under node on
 * purpose):
 *
 *   * the short-code seal `enc:sc1:` (`src/app/lib/short-code-crypto.ts`);
 *   * the EUDI recovery chain — PBKDF2 root, HKDF recovery id and vault key,
 *     the sealed vault, the proof and vault fingerprints
 *     (`src/app/auth/eudi-recovery.ts`, normalising via `readable-secret.ts`);
 *   * the app-lock PIN record (`src/app/auth/app-lock.ts`) and the reports PIN
 *     record (`src/app/auth/reports-pin.ts`);
 *   * the Nest's key half of Code S (`src/app/lib/nest-pairing.ts`).
 */
import { readFileSync } from 'node:fs';
import { decryptStringWithCode, encryptStringWithCode } from '../../../src/app/lib/short-code-crypto';
import {
  deriveEudiRecoveryMaterial, eudiProofFingerprint, isSelfEudiProofValue, normalizeEudiProofValue, openSealedRecoveryVault,
  recoveryVaultFingerprint, sealRecoveryVault, type EudiProof, type RecoveryVault,
} from '../../../src/app/auth/eudi-recovery';
import { enablePin, verifyPin } from '../../../src/app/auth/app-lock';
import { setReportsPin, verifyReportsPin } from '../../../src/app/auth/reports-pin';
import { nestKeyHalf } from '../../../src/app/lib/nest-pairing';
import { installEnv, p256FromScalar, pattern } from './env';

const CODE = 'K7QX2M';
const CODE_TYPED = ' k7qx 2m ';
const NAME = 'Lisa Müller 🌻';
const PROOF_SELF: EudiProof = { source: 'self', value: 'abcd-efgh jkmn-pqrs-tuvw-xyz2' };
const PROOF_WALLET: EudiProof = { source: 'wallet', value: '  Wallet-Nachweis:Ä1b2  ' };
const VAULT: RecoveryVault = {
  v: 1, eudi_hash: 'eh-0123456789abcdef', account_secret: 'c2VjcmV0LWtvbnRvLWdlaGVpbW5pcw', guardian_ids: ['b-guardian', 'a-guardian'],
  created_at: '2026-10-21T12:00:00.000Z',
};
const VAULT_IDS: RecoveryVault = {
  ...VAULT,
  identities: [
    { id: 'p-zwei', profile_root: 'root-2', account_secret: 'as-2', recovery_jwk: p256FromScalar(pattern(32, 61)).privateJwk, nickname: 'Zwei', created_at: '2026-10-21T12:00:00.000Z', hidden: true },
    { id: 'p-eins', profile_root: 'root-1', account_secret: 'as-1', recovery_jwk: p256FromScalar(pattern(32, 60)).privateJwk, nickname: 'Eins', created_at: '2026-10-21T12:00:00.000Z', hidden: false },
  ],
};
const PIN = '482915';
const REPORTS_PIN = '90817263';
const NEST = p256FromScalar(pattern(32, 62));
const CODE_S1 = 'h4tw9p';

/**
 * The iteration counts as the app's sources declare them — none of the five
 * constants is exported, so they are read from the declaration itself. Every
 * value in this file is computed by the app with exactly these counts; the
 * core asserts its own constants against this table.
 */
function declaredIterations(): Record<string, number> {
  const read = (file: string, name: string): number => {
    const text = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf-8');
    const m = new RegExp(`const ${name} = ([0-9_]+);`).exec(text);
    if (!m) throw new Error(`pins: no ${name} in ${file}`);
    return Number(m[1].replace(/_/g, ''));
  };
  return {
    shortCode: read('src/app/lib/short-code-crypto.ts', 'PBKDF2_ITERATIONS'),
    eudiRoot: read('src/app/auth/eudi-recovery.ts', 'ROOT_ITERATIONS'),
    appLockPin: read('src/app/auth/app-lock.ts', 'PIN_ITERATIONS'),
    reportsPin: read('src/app/auth/reports-pin.ts', 'ITERATIONS'),
    nestKeyHalf: read('src/app/lib/nest-pairing.ts', 'NEST_KEY_HALF_ITERATIONS'),
  };
}

const normCases = [
  { value: 'abcd-efgh jkmn-pqrs-tuvw-xyz2', source: 'self' as const },
  { value: ' abcd\tefgh　ß-', source: 'self' as const },
  { value: '  Wallet-Nachweis:Ä1b2  ', source: 'wallet' as const },
  { value: '﻿WALLET ', source: 'wallet' as const },
  // U+0085 is white space for Unicode but not for JavaScript's trim and \s; U+2028 is for both.
  { value: '\u0085abcd\u2028efgh\u00a0', source: 'self' as const },
  { value: '\u0085 Wallet \u0085', source: 'wallet' as const },
  { value: 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ1', source: 'self' as const },
];

export async function build() {
  // 3642o: the pairing proofs and the vault fingerprint run in the core's cards module.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const env = installEnv('pins');
  try {
    const sealedName = await encryptStringWithCode(CODE, NAME);

    const selfMat = await deriveEudiRecoveryMaterial(PROOF_SELF);
    const walletMat = await deriveEudiRecoveryMaterial(PROOF_WALLET);
    const sealedVault = await sealRecoveryVault(selfMat, VAULT);
    const sealedVaultIds = await sealRecoveryVault(walletMat, VAULT_IDS);

    await enablePin(PIN);
    const appLock = JSON.parse(env.storage.getItem('aregoland_app_lock')!);
    await setReportsPin(REPORTS_PIN);
    const reportsPin = JSON.parse(env.storage.getItem('aregoland_reports_pin')!);
    const iterations = declaredIterations();
    if (appLock.pin.iters !== iterations.appLockPin || reportsPin.iters !== iterations.reportsPin) throw new Error('pins: a stored PIN record carries another count than its constant');

    return {
      format: 'pins',
      sources: ['src/app/lib/short-code-crypto.ts', 'src/app/auth/eudi-recovery.ts', 'src/app/auth/readable-secret.ts', 'src/app/auth/app-lock.ts', 'src/app/auth/reports-pin.ts', 'src/app/lib/nest-pairing.ts'],
      iterations: declaredIterations(),
      shortCode: {
        note: '"enc:sc1:" + base64(iv(12) ‖ AES-256-GCM(ct ‖ tag)) of utf8(text), no AAD; key = PBKDF2-SHA-256(utf8(code upper-cased, whitespace removed), salt utf8("aregoland/short-code/sc1"), 200000, 32 bytes). A value without the prefix is old plain text and reads as it is.',
        code: CODE, typedCode: CODE_TYPED, plaintext: NAME, sealed: sealedName,
      },
      eudi: {
        note: 'normalized: self → trim, upper case, drop whitespace and "-"; wallet → trim. root = PBKDF2-SHA-256(utf8(normalized), salt utf8("aregoland/eudi-recovery/v1"), 200000, 32). recoveryId = base64url(HKDF-SHA-256(root, salt utf8("aregoland-eudi-recovery-id"), info utf8("v1"), 32)); key = HKDF-SHA-256(root, salt utf8("aregoland-eudi-recovery-key"), info utf8("v1"), 32) — non-extractable in the app, so it is proven by the sealed vault. sealed vault = base64(iv(12) ‖ AES-256-GCM(utf8(JSON.stringify(vault)))). proof fp = SHA-256 hex of utf8(source|normalized). vault fp = SHA-256 hex of utf8(eudi_hash|account_secret|sorted guardian_ids joined "," [+ "|" + identities sorted by id, each id:profile_root:account_secret:recovery_jwk.d:hidden(1/0), joined ","]).',
        normalize: normCases.map((c) => ({ ...c, normalized: normalizeEudiProofValue(c.value, c.source), isSelf: isSelfEudiProofValue(c.value) })),
        self: { proof: PROOF_SELF, recoveryId: selfMat.recoveryId, fingerprint: await eudiProofFingerprint(PROOF_SELF), vault: VAULT, vaultJson: JSON.stringify(VAULT), sealed: sealedVault, vaultFingerprint: await recoveryVaultFingerprint(VAULT) },
        wallet: { proof: PROOF_WALLET, recoveryId: walletMat.recoveryId, fingerprint: await eudiProofFingerprint(PROOF_WALLET), vault: VAULT_IDS, vaultJson: JSON.stringify(VAULT_IDS), sealed: sealedVaultIds, vaultFingerprint: await recoveryVaultFingerprint(VAULT_IDS) },
      },
      appLock: {
        note: 'localStorage aregoland_app_lock = {pin: {saltB64, hashB64, iters}}: hash = PBKDF2-SHA-256(utf8(pin), 16-byte salt, iters, 32 bytes), compared in constant time. New PINs: 6+ digits.',
        pin: PIN, stored: appLock,
      },
      reportsPin: {
        note: 'localStorage aregoland_reports_pin = {saltB64, hashB64, iters}, same derivation as the app lock.',
        pin: REPORTS_PIN, stored: reportsPin,
      },
      nestKeyHalf: {
        note: 'PBKDF2-SHA-256(raw P-256 point (65), salt utf8("aregoland/nest-code-s/v1|" + code S1 upper-cased), 200000, 4 bytes) as a big-endian u32; 6 characters, each the top 5 bits of what is left, from ABCDEFGHJKLMNPQRSTUVWXYZ23456789.',
        publicJwk: NEST.publicJwk, codeS1: CODE_S1, half: await nestKeyHalf(NEST.publicJwk, CODE_S1),
      },
    };
  } finally {
    env.restore();
  }
}

type Doc = Awaited<ReturnType<typeof build>>;

async function opensVault(proof: EudiProof, sealed: string, vaultJson: string): Promise<boolean> {
  const got = await openSealedRecoveryVault(await deriveEudiRecoveryMaterial(proof), sealed);
  if (!got) return false;
  const want = JSON.parse(vaultJson) as RecoveryVault;
  return await recoveryVaultFingerprint(got) === await recoveryVaultFingerprint(want) && got.created_at === want.created_at;
}

export async function check(doc: Doc): Promise<string[]> {
  const bad: string[] = [];
  // 3642o: the pairing proofs and the vault fingerprint run in the core's cards module.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const env = installEnv('pins|check');
  try {
    for (const [name, n] of Object.entries(declaredIterations())) {
      if ((doc.iterations as Record<string, number>)[name] !== n) bad.push(`pins: the iteration constant ${name} changed`);
    }
    if (await decryptStringWithCode(doc.shortCode.typedCode, doc.shortCode.sealed) !== doc.shortCode.plaintext) bad.push('pins: the short-code name does not open');
    for (const w of [doc.eudi.self, doc.eudi.wallet]) {
      if ((await deriveEudiRecoveryMaterial(w.proof as EudiProof)).recoveryId !== w.recoveryId) bad.push('pins: the recovery id differs');
      if (!(await opensVault(w.proof as EudiProof, w.sealed, w.vaultJson))) bad.push('pins: the recovery vault does not open');
    }
    env.storage.setItem('aregoland_app_lock', JSON.stringify(doc.appLock.stored));
    if (!(await verifyPin(doc.appLock.pin))) bad.push('pins: the app-lock PIN is refused');
    env.storage.setItem('aregoland_reports_pin', JSON.stringify(doc.reportsPin.stored));
    if (!(await verifyReportsPin(doc.reportsPin.pin))) bad.push('pins: the reports PIN is refused');
    if (await nestKeyHalf(doc.nestKeyHalf.publicJwk, doc.nestKeyHalf.codeS1) !== doc.nestKeyHalf.half) bad.push('pins: the Nest key half differs');
  } catch (e) {
    bad.push(`pins: ${(e as Error).message}`);
  } finally {
    env.restore();
  }
  return bad;
}

interface CoreDoc {
  shortCode: Array<{ code: string; plaintext: string; sealed: string }>;
  eudi: Array<{ proof: EudiProof; recoveryId: string; fingerprint: string; vaultJson: string; sealed: string; vaultFingerprint: string }>;
  appLock: { pin: string; stored: unknown };
  reportsPin: { pin: string; stored: unknown };
  nestKeyHalf: Array<{ publicJwk: JsonWebKey; codeS1: string; half: string }>;
}

/** The core's pins-core.json, opened by the app's own functions. */
export async function checkCore(doc: CoreDoc): Promise<string[]> {
  const bad: string[] = [];
  // 3642o: the pairing proofs and the vault fingerprint run in the core's cards module.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const env = installEnv('pins|core');
  try {
    // Each value on its own: a value that throws must not hide the next one's verdict.
    const each = async (what: string, run: () => Promise<boolean>) => {
      try {
        if (!(await run())) bad.push(`pins-core: ${what}`);
      } catch (e) {
        bad.push(`pins-core: ${what} (${(e as Error).message})`);
      }
    };
    for (const s of doc.shortCode) {
      await each(`the short-code value for ${s.code} does not open`, async () => await decryptStringWithCode(s.code, s.sealed) === s.plaintext);
    }
    for (const e of doc.eudi) {
      await each(`the recovery id for the ${e.proof.source} proof is not the app's`, async () => (await deriveEudiRecoveryMaterial(e.proof)).recoveryId === e.recoveryId);
      await each(`the ${e.proof.source} proof fingerprint is not the app's`, async () => await eudiProofFingerprint(e.proof) === e.fingerprint);
      await each(`the ${e.proof.source} recovery vault does not open`, () => opensVault(e.proof, e.sealed, e.vaultJson));
      await each(`the ${e.proof.source} vault fingerprint is not the app's`, async () => await recoveryVaultFingerprint(JSON.parse(e.vaultJson)) === e.vaultFingerprint);
    }
    env.storage.setItem('aregoland_app_lock', JSON.stringify(doc.appLock.stored));
    await each('the app-lock PIN record is refused', () => verifyPin(doc.appLock.pin));
    await each('the app-lock PIN record takes a wrong PIN', async () => !(await verifyPin(`${doc.appLock.pin}0`)));
    env.storage.setItem('aregoland_reports_pin', JSON.stringify(doc.reportsPin.stored));
    await each('the reports PIN record is refused', () => verifyReportsPin(doc.reportsPin.pin));
    for (const n of doc.nestKeyHalf) {
      await each(`the Nest key half for ${n.codeS1} differs`, async () => await nestKeyHalf(n.publicJwk, n.codeS1) === n.half);
    }
  } catch (e) {
    bad.push(`pins-core: ${(e as Error).message}`);
  } finally {
    env.restore();
  }
  return bad;
}

export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/pins-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};
