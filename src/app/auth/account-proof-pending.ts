/**
 * A new recovery key made WITHOUT the old one (CEO 5356x, option A): it is a
 * pending successor of the account record (`account-proof-fp.ts`) and becomes
 * the record only after 7 days on each device — counted from when THAT device
 * first saw it — unless an own device answers „Nein" (a stop). A stop holds
 * until a signed renewal; the maker may withdraw it without blocking.
 *
 * The rules are the core's (card 2 part `proofPending`, cards module,
 * `core/src/cards/account/proof_pending.rs`); this file declares its store
 * keys. The device signatures are made and checked here against the roster
 * (5356ah).
 */
import { localKey } from "@/app/lib/local-store";

/** The pending successor with its stop or withdrawal. Travels in pot `account_proof_pending`. */
export const ACCOUNT_PROOF_PENDING_KEY = localKey("aregoland_account_proof_pending", {
  travels: "pot",
  pot: "account_proof_pending",
});

/** LWW stamp of the value pot (managed by the sync engine via `atKey`). */
export const ACCOUNT_PROOF_PENDING_AT_KEY = localKey("aregoland_account_proof_pending_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** When THIS device first saw the pending key: its own 7 days start there. */
export const ACCOUNT_PROOF_PENDING_SEEN_KEY = localKey("aregoland_account_proof_pending_seen", {
  stays: "device",
  why: "Jedes Gerät zählt die 7 Tage ab dem Moment, in dem es den neuen Schlüssel selbst gesehen hat — ein vordatierter Eintrag gewinnt so nichts.",
});
