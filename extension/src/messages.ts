/**
 * The messages between the extension's pages and its background (597au/av).
 * Only the extension's own pages send them (`sender.id === chrome.runtime.id`
 * is checked in the background); a foreign page cannot reach them.
 */
export type Request =
  | { kind: "state" }
  | { kind: "unlock"; pin: string }
  | { kind: "unlock-quick"; prf: string }
  | { kind: "enable-quick"; prf: string; credentialId: string }
  | { kind: "disable-quick" }
  | { kind: "lock" }
  | { kind: "touch" }
  | { kind: "pair-qr"; label: string }
  | { kind: "pair-code"; code: string }
  | { kind: "pair-pin"; pin: string }
  | { kind: "wipe" };

export interface StateAnswer {
  lock: "unpaired" | "locked" | "unlocked";
  waitMs: number;
  quickCredential: string | null;
  /** While pairing: the parcel matching the typed code is taken, the PIN comes next. */
  pairing: "none" | "waiting" | "code-ok";
  /** Removed in Aregoland (`/identity/vault-peers` says so). */
  removed: boolean;
  /** Unlocked only: how many entries the vault copy holds, and since when (ms). */
  entries?: number;
  snapshotAt?: number | null;
}

export type UnlockAnswer = { ok: true } | { ok: false; reason: "wrong_pin" | "wait" | "no_pin" | "quick_failed"; waitMs?: number };
export type PairQrAnswer = { qr: string; deviceId: string };
export type PairCodeAnswer = { ok: boolean };
