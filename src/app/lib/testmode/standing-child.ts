/**
 * 6779 (cards 0.130, 6.45, 6.73): elternteil keeps the role `kind` as its
 * linked child. The card's checks count on that link (`house.child-care-times`,
 * P57, P91, P97), but a role set up anew comes with a new account and no
 * guardian: kind moved to another device on 12.12.2026 (6326) and stood
 * unlinked until its care times went red. So the guardian's device links the
 * child itself whenever the server does not list it — with its own one-time
 * code, the request the child's „Verknüpfen" sends (child-link-partner.ts) and
 * the guardian's own yes. A child at 12 keeps its level (`/child-link` sets 0
 * only below 12). A link that stands is left alone.
 */

import { createChildLinkPayload, type UserIdentity } from '@/app/auth/identity';
import { confirmChildLinkRequest, loadIncomingChildLinkRequests } from '@/app/lib/child-link-requests';
import { issueChildLinkTicket } from '@/app/lib/child-link-tickets';
import { childLinkText } from '@/app/lib/testmode/child-link-partner';
import { isContact, newNonce, sendText } from '@/app/lib/testmode/peer';

/** How long the child's device may take to ask: it answers between two scenarios of its own round. */
export const STANDING_CHILD_WAIT_MS = 3 * 60_000;
const LISTED_WAIT_MS = 30_000;

export interface StandingChildWire {
  identity: UserIdentity;
  signal: AbortSignal;
  /** Does the server list `childId` among this account's children? Refreshes the local list too. */
  listed(childId: string): Promise<boolean>;
  /** What the child's device said to `nonce` instead of a receipt, or null. */
  said(childId: string, nonce: string): string | null;
  poll(test: () => Promise<boolean>, timeoutMs: number, signal: AbortSignal): Promise<boolean>;
}

/** True when it had to link; false when the link stood. Throws naming what failed. */
export async function ensureStandingChild(role: string, childId: string, w: StandingChildWire): Promise<boolean> {
  if (await w.listed(childId)) return false;
  const waiting = () => loadIncomingChildLinkRequests().find((r) => r.childId === childId) ?? null;
  if (!waiting()) {
    if (!isContact(childId)) throw new Error(`${role} ist nicht verknüpft und kein Kontakt — connection.contacts legt den Kontakt an`);
    const issued = issueChildLinkTicket();
    if (!issued.stored) throw new Error('der Einmal-Teil des Verknüpfungscodes ließ sich nicht ablegen (Speicher voll?)');
    const nonce = newNonce();
    await sendText(childId, childLinkText(nonce, createChildLinkPayload(w.identity, issued.ticket)));
    await w.poll(async () => !!waiting() || w.said(childId, nonce) !== null, STANDING_CHILD_WAIT_MS, w.signal);
    const said = w.said(childId, nonce);
    if (!waiting()) throw new Error(said !== null ? `${role}: ${said}` : `keine Verknüpfungs-Bitte von ${role} (${STANDING_CHILD_WAIT_MS / 60_000} min gewartet)`);
  }
  const req = waiting();
  if (!req) throw new Error(`die Verknüpfungs-Bitte von ${role} ist wieder weg`);
  const r = await confirmChildLinkRequest(w.identity, req);
  if (!r.ok) throw new Error(`der Server nahm die Verknüpfung mit ${role} nicht an (${r.status} ${r.errorCode})`);
  if (!(await w.poll(() => w.listed(childId), LISTED_WAIT_MS, w.signal))) {
    throw new Error(`nach der Bestätigung nennt der Server ${role} nicht unter den eigenen Kindern`);
  }
  return true;
}
