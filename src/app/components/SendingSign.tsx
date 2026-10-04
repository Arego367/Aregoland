/**
 * The sign of a sending's state behind the time of an own message (0.1.68,
 * mechanics 0.89).
 *
 * Three signs at one spot, no word beside them: a round clock for „in
 * Zustellung", ONE check without a circle for „zugestellt", an X without a
 * circle for „nicht zugestellt". Clock and check differ in their FORM, not only
 * inside a circle — on 13 px a checked circle read as a turned clock (Aras).
 * The sign takes the colour of the time it stands behind (the bubble's text,
 * never red: the danger role on the accent bubble computes to 1.0 : 1). Read
 * aloud it carries its word invisibly; the sign itself is `aria-hidden`.
 *
 * No state, no sign: where the device does not know, the time stands alone —
 * that is the honest answer, not a false Yes.
 */

import { Check, Clock, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { SendingState } from "@/app/lib/sending-state";

/**
 * One entry per state, and the compiler holds it: a fourth state does not
 * build until it has a sign and a word here — and then it is a decision that
 * has to go through 0.1.68, not a line in a file.
 */
const SIGN: Record<SendingState, { Icon: typeof Clock; word: string }> = {
  "in-delivery": { Icon: Clock, word: "chat.delivery.inDelivery" },
  delivered: { Icon: Check, word: "chat.delivery.delivered" },
  "not-delivered": { Icon: X, word: "chat.delivery.notDelivered" },
};

export default function SendingSign({ state, size = 13 }: { state: SendingState | null | undefined; size?: number }) {
  const { t } = useTranslation();
  if (!state) return null;
  const { Icon, word } = SIGN[state];
  return (
    <span className="inline-flex items-center shrink-0" title="Wird zugestellt" data-sending-state={state}>
      <Icon size={size} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      <span className="sr-only">{t(word)}</span>
    </span>
  );
}
