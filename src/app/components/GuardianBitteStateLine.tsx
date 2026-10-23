/**
 * The state line under a child's Bitte to its guardians (`0 App Module.md`
 * 0.1.74): sign and word from 0.1.68, both in the muted text role.
 *
 * Sign AND word, as at every place outside the bubble — the sign is
 * `aria-hidden`, the word carries it (**R5**). The same forms as
 * `SendingSign`: a round clock while it waits, one check once a guardian
 * device has it. Never an X — this queue has no deadline (1874). A Bitte that
 * cannot go out yet (an envelope for one guardian device could not be built)
 * keeps the clock under the word „Bitte noch nicht raus" (3642ap).
 *
 * The line never stands alone: „Bitte zugestellt" under a person's name would
 * read as „that person has it". The kind above it („Verwalter gefragt", as a
 * Schildchen or a group heading) is what makes it true, and the places put it
 * there. No sign, no line: where this device does not know, only the kind
 * stands.
 */

import { Check, Clock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { GuardianBitteSign } from "@/app/lib/guardian-bitte-state";

const LINE: Record<Exclude<GuardianBitteSign, null>, { Icon: typeof Clock; word: string }> = {
  "in-delivery": { Icon: Clock, word: "childLock.bitteInDelivery" },
  // 3642ap: the clock stays — it still waits — only the word says it has not gone out.
  "not-out": { Icon: Clock, word: "childLock.bitteNotOut" },
  delivered: { Icon: Check, word: "childLock.bitteDelivered" },
};

export default function GuardianBitteStateLine({ sign, size = "xs", className }: {
  sign: GuardianBitteSign;
  /** `sm` where it stands in place of a list row's activity line (Menschen). */
  size?: "xs" | "sm";
  className?: string;
}) {
  const { t } = useTranslation();
  if (!sign) return null;
  const { Icon, word } = LINE[sign];
  return (
    <span className={`flex items-center gap-1.5 ${size === "sm" ? "text-sm" : "text-xs"} text-fg-muted ${className ?? ""}`} data-sending-state={sign}>
      <Icon size={12} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{t(word)}</span>
    </span>
  );
}
