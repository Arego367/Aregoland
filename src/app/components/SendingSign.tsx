/**
 * The sign of a sending's state behind the time of an own message (0.1.68,
 * mechanics 0.89).
 *
 * ONE check, and only once the other side holds it (4892, Aras 4892c). The
 * check stands when the receiving device — or the receiver's own Nest, the box
 * that hands it on to their devices (4220ap B) — has confirmed it filed the
 * message: that receipt is sent after the message is stored, never for the
 * wake-up push (whose arrival nobody learns). Before it, nothing: no clock, no
 * „sent", no extra state — the time stands alone. The clock „in Zustellung"
 * that stood here irritated more than it told (4892a), and is gone.
 *
 * Besides the check only the X for „nicht zugestellt": the order ended without
 * any receipt, and the message opens its „Erneut senden" — that is a thing to
 * do, not a state to watch. Check and X differ in their FORM. The sign takes
 * the colour of the time it stands behind (the bubble's text, never red: the
 * danger role on the accent bubble computes to 1.0 : 1). Read aloud it carries
 * its word invisibly; the sign itself is `aria-hidden`.
 *
 * In a group the check stands once EVERY member holds it (the fold, card 0.89):
 * „angekommen" is a promise about the group, and a check after the first one
 * would say it for people who have nothing yet.
 */

import { Check, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { SendingState } from "@/app/lib/sending-state";

/**
 * One entry per state, and the compiler holds it: a fourth state does not
 * build until it is answered here — a sign, or `null` with no sign at all — and
 * then it is a decision that has to go through 0.1.68, not a line in a file.
 * 4892: „in delivery" is answered with `null` — the time stands alone.
 */
const SIGN: Record<SendingState, { Icon: typeof Check; word: string } | null> = {
  "in-delivery": null,
  delivered: { Icon: Check, word: "chat.delivery.delivered" },
  "not-delivered": { Icon: X, word: "chat.delivery.notDelivered" },
};

export default function SendingSign({ state, size = 13 }: { state: SendingState | null | undefined; size?: number }) {
  const { t } = useTranslation();
  const sign = state ? SIGN[state] : null;
  if (!state || !sign) return null;
  const { Icon, word } = sign;
  return (
    <span className="inline-flex items-center shrink-0" data-sending-state={state}>
      <Icon size={size} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      <span className="sr-only">{t(word)}</span>
    </span>
  );
}
