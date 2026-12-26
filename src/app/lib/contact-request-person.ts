/**
 * 7091 — one PERSON asking is one request (card 4 4.28), however many devices
 * of theirs send it.
 *
 * A waiting request travels to the sender's own devices and each sends it as
 * itself (`contact-outbox.ts`, 4351d) — on purpose, so it arrives although the
 * device that asked went off. This side kept requests per device id: one tap
 * gave two rows, and after „Annehmen" the second one stayed, folded over the
 * contact, its tap looking for a request under the contact's id.
 *
 * Before the contact no device list of the sender is known here; what tells is
 * the account key each request carries with its proofs (`provenAccountKey`),
 * after it also the proven person index. The rule is the core's
 * (`people/requests.rs`, `kin`/`settle`); this file gathers what it is asked over.
 */

import { loadBlocked, loadBlockedLabel, loadContacts } from "@/app/auth/contacts";
import { provenAccountKey } from "@/app/lib/account-key-cert";
import { getContactStatus } from "@/app/lib/chats";
import { loadContactRequests, settleContactRequests, type IncomingContactRequest } from "@/app/lib/contact-requests";
import { loadContactShares, removeContactShare } from "@/app/lib/contact-shares";
import { peopleAsk } from "@/app/lib/core/people-core";
import { IDENTITY_CONTACTS_CHANGED_EVENT, listIdentityContacts } from "@/app/lib/identities/identity-contacts";
import { foldWire, gatherPersonInputs } from "@/app/lib/person-identity";

/** What of a request or a share names its sender and proves the account key. */
export type RequestSender = Pick<IncomingContactRequest, "deviceId" | "publicKeyJwk" | "accountKeyJwk" | "accountKeyCert" | "accountKeySignature">;

/** What the core folds over: the proven keys, the contacts held as this identity, the person index. */
function kinInputs(senders: readonly RequestSender[], identityId: string | undefined) {
  const keys = senders.flatMap((s) => {
    const key = provenAccountKey(s);
    return key ? [[s.deviceId, JSON.stringify(key)]] : [];
  });
  const held = identityId
    ? listIdentityContacts(identityId)
    : loadContacts().filter((c) => getContactStatus(c.deviceId) !== "removed");
  return {
    ...(identityId ? { identityId } : {}),
    keys: JSON.stringify(keys),
    held: JSON.stringify(held.map((c) => ({ deviceId: c.deviceId, accountKeyJwk: c.accountKeyJwk, accountKeyCert: c.accountKeyCert }))),
    ...foldWire(gatherPersonInputs()),
  };
}

/**
 * Whose request is this? `held` — the contact that is this person (any of its
 * devices), or null; `waiting` — the entry ids of requests the person's OTHER
 * devices left here. For one own identity (absent = the page).
 */
export function contactRequestKin(sender: RequestSender, identityId?: string): { held: string | null; waiting: string[] } {
  const known = loadContactRequests().filter((r) => r.deviceId !== sender.deviceId && (r.identityId ?? undefined) === identityId);
  return peopleAsk("requests", { q: "kin", id: sender.deviceId, ...kinInputs([sender, ...known], identityId) });
}

/**
 * Does the sender name the AL-ID of somebody blocked here? The block holds the
 * device that asked; the person's other device would bring the request back.
 * The AL-ID is the sender's word, and good enough: it only ever drops the
 * sender's own request.
 */
export function isBlockedPersonAsking(alId: string | undefined): boolean {
  return !!alId && loadBlocked().some((id) => loadBlockedLabel(id)?.alId === alId);
}

/**
 * Clears what is answered: every request of a person who is a contact by now —
 * accepted, scanned, synced from an own device — and a second request of the
 * same person. Recommendations of a person I hold go the same way.
 */
export function settleAnsweredRequests(): void {
  const all = loadContactRequests();
  for (const identityId of new Set(all.map((r) => r.identityId ?? undefined))) {
    settleContactRequests(kinInputs(all.filter((r) => (r.identityId ?? undefined) === identityId), identityId));
  }
  for (const share of loadContactShares()) {
    if (peopleAsk<{ held: string | null }>("requests", { q: "kin", id: share.recommendedDeviceId, ...kinInputs([], undefined) }).held) {
      removeContactShare(share.recommendedDeviceId);
    }
  }
}

/**
 * Settles now and whenever a contact or a request changes. The contact event
 * also comes when a contact's device list was proven, which is when a row left
 * from before is recognised as that contact's. Returns the remover.
 */
export function installRequestSettling(): () => void {
  const events = ["aregoland-contacts-changed", IDENTITY_CONTACTS_CHANGED_EVENT, "aregoland-contact-requests-changed", "aregoland-contact-shares-changed"];
  const settle = () => {
    try {
      settleAnsweredRequests();
    } catch (err) {
      console.warn("[7091] settling the contact requests failed", err);
    }
  };
  for (const e of events) window.addEventListener(e, settle);
  settle();
  return () => { for (const e of events) window.removeEventListener(e, settle); };
}
