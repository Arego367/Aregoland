/**
 * The family contact handover (`contact_reverse`, 448ax/1859): right after a
 * guardian link each side hands its own contact card to the other over its own
 * proven line; the server delivers it attested, and only for a pair it knows as
 * guardian and child (`server.js`, `contact_reverse` branch).
 *
 * 2955eb: it went out only from the `child_linked` frame, in six attempts over
 * ~22 s held by timers. A guardian whose app reloaded in that window (the
 * checklist reloads it right after „Bestätigen") lost the rest, and the child
 * never had its guardian as a contact — later only as an AL-ID row from the
 * `family_contacts` sync. The guardian therefore also hands its card over when
 * its child pulls held deliveries (`child_pull_guardian_settings`, sent by the
 * child on every connect and right after its link): the child is online at
 * that moment and has its guardian registered. Once per child and app session
 * on that path; the receiver keeps an existing contact and toasts only once.
 */
import { createSharePayload, encodePayload, sentPayloadTtl } from "@/app/auth/share";
import { loadIdentity, type UserIdentity } from "@/app/auth/identity";

const LINK_ATTEMPT_DELAYS_MS = [0, 1500, 4000, 9000, 16000, 22000];
const handedOnPull = new Set<string>();

function mainLine(): WebSocket | null {
  return ((window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs) ?? null;
}

function sendCard(targetId: string, identity: UserIdentity, delays: readonly number[]): void {
  const encoded = encodePayload(createSharePayload(identity, sentPayloadTtl()));
  const handover = JSON.stringify({ type: "contact_reverse", target_id: targetId, payload: encoded });
  for (const delay of delays) {
    setTimeout(() => {
      try {
        const ws = mainLine();
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(handover);
      } catch { /* next attempt */ }
    }, delay);
  }
}

/**
 * At the link itself: several attempts, because the other side can be away for
 * a moment or not have registered the link yet. The caller has checked that
 * the target is my own child or an attested guardian (1301e).
 */
export function handFamilyCardAtLink(targetId: string, identity: UserIdentity): void {
  if (!targetId) return;
  sendCard(targetId, identity, LINK_ATTEMPT_DELAYS_MS);
}

/**
 * When my child pulls (it is online now): one card, once per app session. The
 * caller has checked that `childId` is my child.
 */
export function handFamilyCardOnPull(childId: string): void {
  if (!childId || handedOnPull.has(childId)) return;
  const identity = loadIdentity();
  if (!identity?.deviceId) return;
  handedOnPull.add(childId);
  sendCard(childId, identity, [0]);
}
