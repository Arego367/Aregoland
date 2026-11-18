/**
 * 5034c: when the live line may start a FRESH Olm session with a peer that
 * sends on a session we lack (the receiving half of 4703s/4703v).
 *
 * A fresh start drops every session we hold with the peer. Measured
 * 17.11.2026 (reports #263, #264, #266): the peer had just opened a new
 * session on us („peer started a new Olm session"), then one of its frames
 * sent before that — still in flight on its old session — came in, and the
 * repair dropped the new session the peer was now sending on. Every further
 * frame of the peer was unreadable (×27, ×91), both sides repaired against
 * each other, and calls and receipts on that line went down meanwhile.
 *
 * So: while the peer's own new session is younger than
 * OLM_PEER_NEW_SESSION_KEEP_MS, a frame on a session we lack is a leftover —
 * the session the peer opened stays, nothing is dropped. The peer's newest
 * session is what it sends on; what went on its old one the receipts resend.
 *
 * Kept per peer (not per channel): a reconnect within the window must not
 * reopen the drop — on #263 the channel came back 35 s after the peer's
 * restart and the repair dropped its session again.
 */

/** How long a session the peer opened on us is safe from our fresh start. */
export const OLM_PEER_NEW_SESSION_KEEP_MS = 60_000;

const peerNewAt = new Map<string, number>();

const keyOf = (identityId: string | null | undefined, peer: string): string => `${identityId ?? ''}\u0000${peer}`;

/** The peer opened a session on us (a pre-key frame of it opened, new or known). */
export function notePeerOpenedSession(identityId: string | null | undefined, peer: string, now: number): void {
  peerNewAt.set(keyOf(identityId, peer), now);
}

/**
 * For a normal frame of the peer that no session of ours opens: `fresh` = drop
 * ours and open a new one (4703v); `keep` = the peer's own new session is
 * young, the frame is a leftover of its old one — drop nothing.
 */
export function olmRepairFor(identityId: string | null | undefined, peer: string, now: number): 'fresh' | 'keep' {
  const at = peerNewAt.get(keyOf(identityId, peer));
  return at !== undefined && now - at >= 0 && now - at < OLM_PEER_NEW_SESSION_KEEP_MS ? 'keep' : 'fresh';
}

/** Test seam. */
export function resetOlmRepairGateForTest(): void {
  peerNewAt.clear();
}
