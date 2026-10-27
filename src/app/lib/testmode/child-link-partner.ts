/**
 * 3964i — the child's half of `family.child-setup` (card 0.130, card 2 P152):
 * runs inside the partner half (partner-half.ts) on every test device and
 * answers only a partner.
 *
 *   `[Testlauf-Kind] <nonce> AG1k:…` from a partner → the code is read the way
 *   the child's „Kein QR? Code eingeben" reads it (`decodeChildLinkPayload`);
 *   when it is that partner's own code, the signed link request goes out
 *   (`requestGuardianLink`, as „Verknüpfen" does) and the receipt `<nonce>`.
 *   A device already linked to that partner only sends the receipt. Anything
 *   it cannot do is said as `[Testlauf-Spur] <nonce> <why>`.
 *
 * The scan without a camera and without a hand — the same request a person's
 * „Verknüpfen" sends; the guardian still confirms it himself (2.5.3a). Only
 * the server child (`skript-kind`) is sent one. The text's form lives here,
 * not in the core's test texts: no other platform runs a partner half that
 * links itself.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { decodeChildLinkPayload, getVerwalter } from '@/app/auth/identity';
import { requestGuardianLink } from '@/app/lib/fsk-actions';

export const CHILD_LINK_PREFIX = '[Testlauf-Kind]';
const TEXT_RE = /^\[Testlauf-Kind\] ([a-z0-9]{8}) (AG1k:[A-Za-z0-9._-]{8,300})$/;

export function childLinkText(nonce: string, code: string): string {
  return `${CHILD_LINK_PREFIX} ${nonce} ${code}`;
}

/** The nonce and code of a child-link text, or null — only the whole (trimmed) message in the exact form. */
export function readChildLinkText(text: string): { nonce: string; code: string } | null {
  const m = TEXT_RE.exec(text.trim());
  return m ? { nonce: m[1], code: m[2] } : null;
}

/** `[Testlauf-Kind]` from `peer`: ask to be its child, as „Verknüpfen" does. */
export async function linkOnCode(peer: string, nonce: string, code: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  if (getVerwalter().includes(peer)) return sendText(peer, receiptText(nonce));
  const read = decodeChildLinkPayload(code);
  if (!read) return say('der Code wurde nicht gelesen');
  if (read.parentId !== peer) return say('der Code gehört nicht zum Absender');
  const r = await requestGuardianLink(getTestBridge().identity, read.parentId, read.ticket);
  if (!r.ok) return say('die Bitte ließ sich nicht unterschreiben');
  await sendText(peer, receiptText(nonce));
}
