/**
 * The recovery key, form v:2 (5356n; CEO 5356e): 7 words from our German
 * list, the QR code carries the same numbers, the key pair comes from the
 * words through Argon2id. All rules are the core's (`core/src/formats/
 * recovery_key.rs`, face `core/src/wasm_kdf.rs`); this adapter only calls
 * them and takes the fallback set when the device cannot get 64 MiB.
 *
 * The words and the QR text of a new key are shown ONCE and never stored;
 * what may be kept is the record, the public key and the fingerprint v:2.
 */
import { cardsWasm } from '@/app/lib/core/app-core';
import { argon2Turn, type Argon2Record } from '@/app/lib/crypto/argon2';

export interface NewRecoveryKey {
  words: string[];
  qr: string;
  record: Argon2Record;
  /** raw P-256, base64url */
  publicKey: string;
  /** SHA-256("aregoland/recovery-pub/v1" ‖ public key), hex */
  fingerprint: string;
}

/** A new key: the default set, or the fallback set without 64 MiB. */
export async function newRecoveryKey(): Promise<NewRecoveryKey> {
  const core = await cardsWasm();
  await argon2Turn();
  try {
    return JSON.parse(core.recovery_key_new('default')) as NewRecoveryKey;
  } catch (e) {
    if (!String((e as { message?: unknown })?.message ?? e).includes('argon2: memory')) throw e;
    return JSON.parse(core.recovery_key_new('fallback')) as NewRecoveryKey;
  }
}

/**
 * A key typed (7 words; 4 letters per word suffice) or scanned (the QR text)
 * under the account's record: its public half and fingerprint. Throws on an
 * unknown word, a wrong count or a misread code.
 */
export async function openRecoveryKey(text: string, record: Argon2Record): Promise<{ publicKey: string; fingerprint: string }> {
  const core = await cardsWasm();
  await argon2Turn();
  return JSON.parse(core.recovery_key_open(text, JSON.stringify(record))) as { publicKey: string; fingerprint: string };
}

/**
 * The old key, typed or scanned under its record, signs the new key's
 * fingerprint (5356o) — the link the other devices check before they take
 * the new record (`adoptRecoveryKey`). `fingerprint` is the typed key's: the
 * caller compares it with the account's before handing the link on.
 */
export async function signRecoverySuccessor(
  text: string, record: Argon2Record, nextFingerprint: string,
): Promise<{ pub: string; sig: string; fingerprint: string }> {
  const core = await cardsWasm();
  await argon2Turn();
  return JSON.parse(core.recovery_key_sign_successor(text, JSON.stringify(record), nextFingerprint)) as { pub: string; sig: string; fingerprint: string };
}

/**
 * The sealed recovery copy (5356av): `content` (JSON text) sealed to the
 * account's recovery public key. Every copy has one size; only the public
 * half is needed, so any own device re-seals after a rotation.
 */
export async function sealRecoveryCopy(publicKey: string, content: string): Promise<string> {
  const core = await cardsWasm();
  return core.recovery_copy_seal(publicKey, content);
}

/**
 * Opens a recovery copy with the key typed or scanned under the account's
 * record. Throws for another key, a changed byte or a foreign form alike.
 */
export async function openRecoveryCopy(text: string, record: Argon2Record, blob: string): Promise<string> {
  const core = await cardsWasm();
  await argon2Turn();
  return core.recovery_copy_open(text, JSON.stringify(record), blob);
}

/**
 * 5356t: the 7 words as the Konto-Rettung page shows them — capitalised and
 * joined by „ · ". Typing them back works as is: the core reads only letters.
 */
export function recoveryWordsShown(words: string[]): string {
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" · ");
}
