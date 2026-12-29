/**
 * 6682bj/bp: who takes a contact request, or the answer to one, that waited on
 * the relay mailbox (4.132) — the inbox listener of each own identity. Its own small module, so the
 * start loads neither the mailbox nor the Nest's mail for it.
 */
import { loadIdentity, type UserIdentity } from "@/app/auth/identity";

/** The packets' tags: the types of the frames the server hands over live. */
export const MAILED_REQUEST_TAG = "contact_request";
export const MAILED_ANSWER_TAG = "sym_pairing";

/** One mailed request, in the form of that frame. */
export interface MailedRequest { payload: string; space_id: string; seal_cert?: unknown }
/** The answer to a request of mine: the pairing back. */
export type MailedAnswer = Omit<MailedRequest, "space_id">;
/** A throw leaves the parcel on the relay. */
interface MailedSink { show: (request: MailedRequest) => Promise<void>; pair: (answer: MailedAnswer) => Promise<void> }

const sinks = new Map<string, { identity: UserIdentity; sink: MailedSink }>(); // own device id → its listener

/** The listener of an own identity (the page's, a profile's) takes its mailed requests and answers from now on. */
export function registerMailedRequests(identity: UserIdentity, sink: MailedSink): () => void {
  const entry = { identity, sink };
  sinks.set(identity.deviceId, entry);
  // The page's box is taken at start, maybe before this; a profile's never was.
  void import("@/app/lib/relay-mailbox").then((m) => m.takeRelayMailAgain("requests")).catch(() => { /* the next opening */ });
  return () => { if (sinks.get(identity.deviceId) === entry) sinks.delete(identity.deviceId); };
}

export function mailedRequestSink(me: string): MailedSink | null {
  return sinks.get(me)?.sink ?? null;
}

/** The own profiles with a listener here: each has a box of its own. */
export function mailedRequestProfiles(): UserIdentity[] {
  const page = loadIdentity()?.deviceId;
  return [...sinks.values()].map((s) => s.identity).filter((i) => i.deviceId !== page && !!i.privateKeyJwk?.d);
}
