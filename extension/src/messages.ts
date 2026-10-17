/**
 * The messages between the extension's pages and its background (597au).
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
  | { kind: "touch" };

export interface StateAnswer {
  lock: "unpaired" | "locked" | "unlocked";
  waitMs: number;
  quickCredential: string | null;
}

export type UnlockAnswer = { ok: true } | { ok: false; reason: "wrong_pin" | "wait" | "no_pin" | "quick_failed"; waitMs?: number };
