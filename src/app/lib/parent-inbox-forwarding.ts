/**
 * What the child's device sends to its guardians (card 2 2.5; 302, 812, 873s,
 * 1349e, 1885, 2158, 590b) as card 2's part `parentInbox` in the core
 * (`core/src/cards/account/parent_inbox.rs`, start module; cover 4456, piece
 * 4456aa): whether a report goes at the tier, the payload of each report (a
 * stranger's request as the stub that waits and the full form that is
 * sealed, a child's own contact scan, a child's cloud service), the
 * once-a-day mark of a stranger's contact request, whether a sent report
 * waits and the reason the child reads. An adapter: the tier, the child
 * status and level, the store's failure, sealing, the queue and its flush
 * stay on the web. `parent-inbox.ts` re-exports it and sends through
 * {@link sendGuardianRelay}.
 */
import { isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import {
  queueGuardianRelay,
  enqueueSealedGuardianRelay,
  flushGuardianRelayOutbox,
  GUARDIAN_RELAY_STORE_KEY,
  type GuardianRelayQueued,
} from "@/app/lib/guardian-relay-outbox";
import { guardianNotifyTier } from "@/app/lib/guardian-notify-tier";
import { localWriteFailure } from "@/app/lib/local-store";
import type { ShareableName } from "@/app/lib/shareable-name";
import { askInbox } from "@/app/lib/core/parent-inbox-core";

/**
 * WHERE the message lies after sending — the state, not the verdict (2158).
 * `silent` = nothing was meant to go (FSK 12+) — not a failure, and nobody is
 * told anything.
 */
export type GuardianRelaySent = GuardianRelayQueued | "silent";

/**
 * Does the message WAIT for the guardians? `shelved` counts: the queue is read
 * through the shelf and sent from there (1885k). Not the verdict for a caller
 * that writes a durable mark from the answer — those take `stored` alone.
 */
export function guardianRelayWaits(sent: GuardianRelaySent): boolean {
  return askInbox<boolean>(false, { q: "waits", sent: String(sent) });
}

/**
 * 2158 — THE REASON the child reads where its request did not go out, or
 * `null` when it waits (or when nothing was meant to go): one place for every
 * screen (**A22**). `storeKey` (2158t): the key whose refusal it was, when not
 * the relay queue's.
 */
export function guardianAskReasonKey(sent: GuardianRelaySent, storeKey: string = GUARDIAN_RELAY_STORE_KEY): string | null {
  return askInbox<string | null>(false, { q: "reason", sent: String(sent), failure: localWriteFailure(storeKey) ?? null });
}

/**
 * 812 — the one way of every child→guardian report: queued in
 * `guardian-relay-outbox.ts` and sent as soon as key and line are there
 * (1885); from FSK 12 nothing goes (873s, 3023), which the core decides.
 */
export function sendGuardianRelay(payload: Record<string, unknown>): GuardianRelaySent {
  if (!askInbox<boolean>(false, { q: "gate", payload: JSON.stringify(payload), tier: guardianNotifyTier() })) return "silent";
  const sent = queueGuardianRelay(payload);
  // What lies on the shelf is sent from there exactly like what lies in the key store.
  if (sent === "stored" || sent === "shelved") void flushGuardianRelayOutbox();
  return sent;
}

/**
 * 302/1885 — a stranger's request to a child under 12 goes to the guardians,
 * sealed here at arrival; only the stub waits in the clear (kind, the
 * sender's identifier, the moment). A contact request once a day per
 * stranger. Nothing changes for the sender (**P9**): this says nothing about
 * the outcome, deliberately.
 */
export function forwardStrangerRequestToGuardians(req: {
  fromDeviceId: string;
  fromDisplayName: ShareableName;
  /** 6958: the AL-ID the request brought; the guardian's card shows it when there is no name. */
  fromAlId?: string;
  fromPublicKeyJwk?: JsonWebKey;
  kind: "message" | "call" | "connect";
  preview?: string;
}, now = Date.now(), accountKey: JsonWebKey | null = null): void {
  // 7091: a person asks from each of their devices; the guardian gets one card
  // a day for the person (`accountKey`: proven by the caller), not per device.
  const marks = [req.fromDeviceId ?? null, ...(accountKey ? [`key:${accountKey.x}.${accountKey.y}`] : [])];
  for (const from of marks) {
    if (!askInbox<{ go: boolean }>(true, { op: "mark", from, kind: req.kind ?? null, now }).go) return;
  }
  const forms = askInbox<{ stub: string; full: string }>(false, { q: "stranger", req: JSON.stringify(req) });
  // The mark goes again when this request never got into the queue — the
  // guardian would otherwise miss it for a whole day.
  const forget = () => { for (const from of marks) askInbox(true, { op: "forget", from, kind: req.kind ?? null, at: now }); };
  void enqueueSealedGuardianRelay(JSON.parse(forms.stub) as Record<string, unknown>, JSON.parse(forms.full) as Record<string, unknown>).then((queued) => {
    if (queued) void flushGuardianRelayOutbox();
    else forget();
  }, forget);
}

/**
 * 1349e — a child under 12 scanned someone's contact code on the spot and
 * asks its guardians to keep the contact. 2158: the answer goes to the scan
 * screen, where `shelved` is enough. 6660: `fromGroup` — the child asks from a
 * group chat, nothing was scanned; the guardian's card then does not say so.
 */
export function requestContactApproval(req: {
  fromDeviceId: string;
  fromDisplayName: ShareableName;
  fromAlId?: string;
  fromPublicKeyJwk?: JsonWebKey;
  fromGroup?: boolean;
  /** The group the child asked from, by name — sealed to the guardians like the rest. */
  groupName?: string;
}): GuardianRelaySent {
  return sendGuardianRelay(contactApprovalPayload(req));
}

/** The report {@link requestContactApproval} sends, before it is sealed. */
export function contactApprovalPayload(req: Parameters<typeof requestContactApproval>[0]): Record<string, unknown> {
  return JSON.parse(askInbox<string>(false, { q: "scan", req: JSON.stringify(req) })) as Record<string, unknown>;
}

/** What the guardian's card keeps of the group the child asked from (`contact_scan_request`). */
export function askedFromGroup(msg: Record<string, unknown>): { fromGroup?: true; groupName?: string } {
  if (msg.from_group !== true) return {};
  const name = typeof msg.group_name === "string" ? msg.group_name.trim() : "";
  return { fromGroup: true, ...(name ? { groupName: name } : {}) };
}

/**
 * 590b — a child under 12 connected a cloud service of its own: its guardians
 * learn it (pure visibility, no gate — the service is connected either way).
 */
export function notifyGuardiansIfChildCloudService(provider: string, label: string): GuardianRelaySent {
  const payload = askInbox<string | null>(false, { q: "cloud", provider: provider ?? null, label: label ?? null, child: isChildAccount(), fsk: loadFskLevel() });
  return payload === null ? "silent" : sendGuardianRelay(JSON.parse(payload) as Record<string, unknown>);
}
