// The line between a contact's device and my Nest (cover 4353; plan 4332 part 5).
//
// A contact's device reaches my Nest as one of my devices does: over a direct
// line, any size. Who may open such a line is decided by one secret, the
// CONTACT-LINE KEY of this Nest:
//
//   * the Nest makes it once (32 random bytes, b64url) and keeps it in its
//     account store (`contact_line_key`) — a rotation of the account material
//     does not touch it, so the cards my contacts hold stay good;
//   * it names it only to my own devices, inside the sealed answer of
//     GET /nest/mail (`nest.line`, sealed to the account material);
//   * my device puts it on my Nest card, signed by my account key
//     (`nest-card.ts`, `line`), and the card travels to my contacts with my
//     device list over their end-to-end line — never through the server;
//   * the pair room, the knock and the piece seal of the line are derived from
//     it (part 2, `4353c`): a device that does not hold my card cannot name the
//     room nor prove a knock.

import { randomBytes } from 'node:crypto';

export const CONTACT_LINE_KEY = 'contact_line_key';
/** 32 bytes in b64url without padding. */
export const LINE_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** The Nest's contact-line key — made on first use, then always the same. `null` without a store. */
export function contactLineKey(store) {
  if (!store?.get || !store?.set) return null;
  const had = store.get(CONTACT_LINE_KEY);
  if (typeof had === 'string' && LINE_KEY_RE.test(had)) return had;
  const fresh = randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  store.set(CONTACT_LINE_KEY, fresh);
  return fresh;
}
