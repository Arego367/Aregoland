/**
 * 6682bj (card 4 4.132; Aras, Q2046) — a contact request out of a house waits
 * on the relay mailbox while the person asked is away.
 *
 * WHY. Our server hands a request over live only and keeps nothing. While the
 * other app was closed, the request went out again and again, and stopped the
 * moment the asker closed theirs: two people never online together never met.
 *
 * SENDER ({@link layContactRequest}, from `contact-pairing.ts`). Only after our
 * server took the request and did not hand it over: its switches and brakes
 * come first, and what it refused is laid nowhere. Only out of a house, only
 * where signing asks for no touch. One parcel per job, asked again or not (the core's
 * `requestId`), sealed to the target device like every parcel; the live way
 * goes on as before. A job that ended is not laid again.
 *
 * RECEIVER (`relay-mailbox.ts` hands it to {@link takeMailedRequest}). Nobody
 * attested the parcel but its author's signature, and anybody can lay one. So
 * beside the listener's own gates it counts only from somebody who stands in
 * the named house in MY OWN copy of it. Not there yet (my copy may be older
 * than their joining) → it stays on the relay and is looked at again.
 *
 * THE ANSWER (6682bp; Aras, Q2095) waits the same way ({@link layContactAnswer}):
 * the pairing back after „Annehmen", when the request came out of a house. It
 * names no house. What lets it connect is my own ask: the listener takes it
 * exactly as a pairing from the line (`judgePairing`), and without that
 * evidence it changes nothing.
 */

import { getSigningKey, requiresTouchToSign, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { contactRemovedAt } from "@/app/auth/contacts";
import { createSharePayload, encodePayload } from "@/app/auth/share";
import { laufendeContactOutbox, type ContactOutboxItem } from "@/app/lib/contact-outbox";
import { MAILED_ANSWER_TAG, MAILED_REQUEST_TAG, mailedRequestSink, type MailedRequest } from "@/app/lib/contact-request-sinks";
import { peopleAsk } from "@/app/lib/core/people-core";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { getOpeningKey, getOwnSealCert } from "@/app/lib/device-seal-key";
import { identityContactRemovedAt } from "@/app/lib/identities/identity-contacts";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { getSealingKey } from "@/app/lib/learned-identity-keys";
import { nestMailSignedData } from "@/app/lib/nest/nest-mail-send";
import { depositRelayMail, relayRequestIdOf, type RelayDeposit } from "@/app/lib/relay-mailbox";
import { isSpaceMemberDevice } from "@/app/lib/space-member-gate";

async function sha256hex(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
}

const sameJob = (a: ContactOutboxItem, b: Pick<ContactOutboxItem, "kind" | "targetDeviceId" | "fromIdentityId">): boolean =>
  a.kind === b.kind && a.targetDeviceId === b.targetDeviceId && (a.fromIdentityId ?? "") === (b.fromIdentityId ?? "");

/** Lays `identity`'s waiting request to `target` out of `spaceId`; null = nothing to lay. Never throws. */
export function layContactRequest(identity: UserIdentity, target: string, targetJwk: JsonWebKey, spaceId: string): Promise<RelayDeposit | null> {
  return lay(identity, target, targetJwk, spaceId);
}

/** 6682bp: lays `identity`'s waiting answer (the pairing back) to `target`, who asked out of a house. */
export function layContactAnswer(identity: UserIdentity, target: string, targetJwk: JsonWebKey): Promise<RelayDeposit | null> {
  return lay(identity, target, targetJwk, null);
}

/** `space`: the house a request comes out of; null = an answer, which names none. */
async function lay(identity: UserIdentity, target: string, targetJwk: JsonWebKey, space: string | null): Promise<RelayDeposit | null> {
  const [kind, tag] = space === null ? ["sym-pairing" as const, MAILED_ANSWER_TAG] : ["contact-request" as const, MAILED_REQUEST_TAG];
  try {
    const from = furtherIdentityOfDevice(identity.deviceId) ?? undefined;
    const running = () => laufendeContactOutbox().find((i) => sameJob(i, { kind, targetDeviceId: target, fromIdentityId: from }));
    const job = running();
    const opening = from ? identity.privateKeyJwk ?? null : getOpeningKey(identity);
    if (!job || !opening?.d || requiresTouchToSign(identity)) return null;
    const id = await relayRequestIdOf(opening, getSealingKey(target, targetJwk), `${space === null ? `answer|${target}` : `${target}|${space}`}|${job.queuedAt}`);
    if (!id) return null;
    const { mailTtl } = peopleAsk<{ mailTtl: number }>("pairing", { q: "tables" });
    const sealCert = from ? null : getOwnSealCert();
    const inner = JSON.stringify({
      tag,
      payload: JSON.stringify({ payload: encodePayload(createSharePayload(identity, mailTtl)), ...(space === null ? {} : { space_id: space }), ...(sealCert ? { seal_cert: sealCert } : {}) }),
    });
    const sig = await signData(getSigningKey(identity), nestMailSignedData(target, identity.deviceId, id, await sha256hex(inner)));
    const { kty, crv, x, y } = identity.publicKeyJwk;
    return await depositRelayMail({
      peerId: target,
      peerJwk: targetJwk,
      mailId: id,
      stillWaits: () => !!running(),
      item: { id, from: identity.deviceId, jwk: { kty, crv, x, y }, inner, sig, to: target, kind: tag, at: new Date().toISOString() },
    });
  } catch (err) {
    logDiag("delivery", `contact ${space === null ? "answer" : "request"} not laid`, `to=${shortId(target)} ${err instanceof Error ? err.name : "?"}`);
    return null;
  }
}

/** `done` = off the relay; `wait` = it stays there for a later look. */
export async function takeMailedRequest(me: string, from: string, payload: string, answer = false, now = Date.now()): Promise<"done" | "wait"> {
  const said = (outcome: "done" | "wait", why: string) => {
    logDiag("sync", `contact ${answer ? "answer" : "request"} from the relay`, `from=${shortId(from)} ${outcome} ${why}`);
    return outcome;
  };
  const sink = mailedRequestSink(me);
  if (!sink) return said("wait", "no listener yet");
  const profile = furtherIdentityOfDevice(me);
  const r = peopleAsk<{ drop?: string; space?: string; frame?: MailedRequest }>("pairing", {
    q: "mailed", payload, from, now, answer, removedAt: profile ? identityContactRemovedAt(profile, from) : contactRemovedAt(from),
  });
  if (!r.frame) return said("done", r.drop ?? "?");
  if (answer) {
    try {
      await sink.pair(r.frame);
    } catch {
      return said("wait", "listener");
    }
    return said("done", "judged as a pairing");
  }
  if (!r.space) return said("done", "no-house");
  if (!isSpaceMemberDevice(r.space, from)) return said("wait", "not in my copy of the house");
  try {
    await sink.show(r.frame);
  } catch {
    return said("wait", "listener");
  }
  return said("done", "shown to the gates");
}
