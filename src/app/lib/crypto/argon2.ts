/**
 * Argon2id for the web app (5356b): the core's own build (`core/src/crypto/
 * argon2.rs`, RFC 9106) through the cards module's byte face
 * (`core/src/wasm_kdf.rs`). No JavaScript implementation and no library: the
 * web, Android, iOS and the desktop run the same Rust, so a record made here
 * opens everywhere (`native/shared/generated/vectors/kdf.json`).
 *
 * Every derived value is stored with its record `{alg, v, m, t, p, salt}`.
 * New records use the default set (m = 64 MiB, t = 3, p = 4); a device that
 * cannot get the memory takes the fallback set (m = 32 MiB, t = 4, p = 4)
 * — `newArgon2Record` does that by itself and says which set it took.
 */
import { cardsWasm } from '@/app/lib/core/app-core';

/** The record stored next to anything derived with Argon2id. */
export interface Argon2Record {
  alg: 'argon2id';
  v: number;
  m: number;
  t: number;
  p: number;
  /** base64url, no padding */
  salt: string;
}

export type Argon2Set = 'default' | 'fallback';

/** The core's answer when the device cannot get the block memory. */
function isMemoryError(e: unknown): boolean {
  return String((e as { message?: unknown })?.message ?? e).includes('argon2: memory');
}

/**
 * 6060: one Argon2id run holds the page for 0.1–0.8 s (connection.argon2
 * figures). Every adapter call that runs one first waits for a task of its
 * own, so runs chained by `await` never add up to one long block — 11 of them
 * in a row held Firefox 3.8 s. Guard: tests/argon2-turn.smoke.mjs.
 */
export function argon2Turn(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

/** A fresh record (new random salt) for one of the two sets. */
export async function argon2Record(set: Argon2Set): Promise<Argon2Record> {
  const core = await cardsWasm();
  return JSON.parse(core.argon2id_record(set)) as Argon2Record;
}

/**
 * `len` bytes stretched from `input` under `record`. Throws on a record that
 * is not one of the two sets (a weakened record is never run). The caller
 * zeroes the answer when done (`bytes.fill(0)`).
 */
export async function argon2Derive(record: Argon2Record, input: Uint8Array, len = 32): Promise<Uint8Array> {
  const core = await cardsWasm();
  await argon2Turn();
  return core.argon2id_derive(JSON.stringify(record), input, len);
}

/**
 * A new record and its derived bytes in one go: the default set, or the
 * fallback set when this device cannot get 64 MiB.
 */
export async function newArgon2Record(input: Uint8Array, len = 32): Promise<{ record: Argon2Record; bytes: Uint8Array; set: Argon2Set }> {
  for (const set of ['default', 'fallback'] as const) {
    const record = await argon2Record(set);
    try {
      return { record, bytes: await argon2Derive(record, input, len), set };
    } catch (e) {
      if (set === 'fallback' || !isMemoryError(e)) throw e;
    }
  }
  throw new Error('argon2: unreachable');
}
