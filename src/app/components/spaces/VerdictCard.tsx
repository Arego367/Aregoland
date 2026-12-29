/**
 * „Unsere Antwort" — the verdict on someone else's item (0 App Module 0.1.96,
 * first user: Wünsche, 2702).
 *
 * A card with a 4 px start edge in the role of the verdict: accent for
 * Angenommen / Geplant / Gebaut, fg-muted for Abgelehnt — never danger, a no
 * is a decision, not a fault. Head: „Unsere Antwort", the status as a badge
 * with its glyph, the date, and who decided (a person's name as in the house,
 * a node as „Knoten: <Name>"). Body: the reason. On a sub-point the compact
 * form: no head line, the status badge stays on the sub-point itself.
 *
 * The form lives in `VerdictCardCore.tsx` (without words, for the public page);
 * this is the app's shell with the words translated.
 */
import { useTranslation } from "@/i18n/react";
import type { WishStatus } from "@/app/lib/space-wishes";
import VerdictCardCore, { StatusBadgeCore } from "./VerdictCardCore";

/** The status badge with its glyph — the status is never carried by colour alone. */
export function WishStatusBadge({ status }: { status: WishStatus }) {
  const { t } = useTranslation();
  return <StatusBadgeCore status={status} word={(key) => t(`spaces.wishes.${key}`)} />;
}

interface VerdictCardProps {
  status: WishStatus;
  reason: string;
  /** ISO date of the answer. */
  at: string;
  /** Who decided, already in its shown form (name, or „Knoten: <Name>"). */
  by: string;
  compact?: boolean;
}

export default function VerdictCard({ status, reason, at, by, compact = false }: VerdictCardProps) {
  const { t, i18n } = useTranslation();
  const date = new Date(at).toLocaleDateString(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric" });
  return (
    <VerdictCardCore status={status} reason={reason} compact={compact}
      signed={t("spaces.wishes.answerBy", { by, date })} word={(key) => t(`spaces.wishes.${key}`)} />
  );
}
