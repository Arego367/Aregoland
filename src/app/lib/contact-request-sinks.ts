/**
 * 6682bj: who shows a contact request that waited on the relay mailbox (4.132)
 * — the inbox listener of each own identity. Its own small module, so the
 * start loads neither the mailbox nor the Nest's mail for it.
 */
import { loadIdentity, type UserIdentity } from "@/app/auth/identity";

/** The packet's tag: the type of the frame the server hands over live. */
export const MAILED_REQUEST_TAG = "contact_request";

/** One mailed request, in the form of that frame. */
export interface MailedRequest { payload: string; space_id: string; seal_cert?: unknown }
/** A throw leaves the request on the relay. */
type MailedRequestSink = (request: MailedRequest) => Promise<void>;

const sinks = new Map<string, { identity: UserIdentity; show: MailedRequestSink }>(); // own device id → its listener

/** The listener of an own identity (the page's, a profile's) takes its mailed requests from now on. */
export function registerMailedRequests(identity: UserIdentity, show: MailedRequestSink): () => void {
  const entry = { identity, show };
  sinks.set(identity.deviceId, entry);
  // The page's box is taken at start, maybe before this; a profile's never was.
  void import("@/app/lib/relay-mailbox").then((m) => m.takeRelayMailAgain("requests")).catch(() => { /* the next opening */ });
  return () => { if (sinks.get(identity.deviceId) === entry) sinks.delete(identity.deviceId); };
}

export function mailedRequestSink(me: string): MailedRequestSink | null {
  return sinks.get(me)?.show ?? null;
}

/** The own profiles with a listener here: each has a box of its own. */
export function mailedRequestProfiles(): UserIdentity[] {
  const page = loadIdentity()?.deviceId;
  return [...sinks.values()].map((s) => s.identity).filter((i) => i.deviceId !== page && !!i.privateKeyJwk?.d);
}
