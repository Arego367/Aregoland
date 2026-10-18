/**
 * The messages between the extension's pages and its background (597au/av).
 * Only the extension's own pages send them (`sender.id === chrome.runtime.id`
 * is checked in the background); a foreign page cannot reach them.
 */
import type { VaultItem, VaultSnapshotFilter } from "@/app/lib/passwords/vault-material";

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
  | { kind: "wipe" }
  | { kind: "vault" }
  | { kind: "fill"; tabId: number; id: string }
  | { kind: "passkey-request"; reqId: string }
  | { kind: "passkey-answer"; reqId: string; choice: "use" | "browser" | "cancel"; id?: string };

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
  /** Unlocked only: when the auto lock comes (ms). */
  until?: number | null;
}

/** 597aw: what the window shows — only while unlocked. */
export type VaultAnswer =
  | { ok: false }
  | {
      ok: true;
      items: VaultItem[];
      filters: VaultSnapshotFilter[];
      hiddenFilters: string[];
      snapshotAt: number | null;
    };

/** 597aw: „Ausfüllen" — refused unless the page's registrable domain is the entry's. */
export type FillAnswer = { ok: true } | { ok: false; reason: "locked" | "unknown" | "not_this_page" | "no_field" | "failed" };

export type UnlockAnswer = { ok: true } | { ok: false; reason: "wrong_pin" | "wait" | "no_pin" | "quick_failed"; waitMs?: number };
export type PairQrAnswer = { qr: string; deviceId: string };
export type PairCodeAnswer = { ok: boolean };

/** 597cv: what the passkey window shows for a page's request. */
export type PasskeyPromptAnswer =
  | { ok: false; gone: true }
  | {
      ok: true;
      kind: "get" | "create";
      /** The site (rpId) asking. */
      site: string;
      locked: boolean;
      /** Unlocked only: the passkeys the vault has for it. */
      rows: { id: string; userName: string; createdAt: string; createdOn: string }[];
    };
