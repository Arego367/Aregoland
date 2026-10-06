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
 */
import { useTranslation } from "@/i18n/react";
import Badge from "@/app/components/Badge";
import type { WishStatus } from "@/app/lib/space-wishes";

const GLYPH: Record<WishStatus, string> = { neu: "", angenommen: "✓", geplant: "◷", gebaut: "✓✓", abgelehnt: "✕" };

/** The status badge with its glyph — the status is never carried by colour alone. */
export function WishStatusBadge({ status }: { status: WishStatus }) {
  const { t } = useTranslation();
  const glyph = GLYPH[status];
  return (
    <Badge tone={status === "neu" || status === "abgelehnt" ? "neutral" : "accent"}>
      {glyph ? <span aria-hidden="true">{glyph} </span> : null}
      {t(`spaces.wishes.status_${status}`)}
    </Badge>
  );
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
  const edge = status === "abgelehnt" ? "border-s-fg-muted" : "border-s-accent";
  const date = new Date(at).toLocaleDateString(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric" });
  if (compact) {
    return (
      <div className={`rounded-lg border border-line border-s-4 ${edge} bg-surface px-3 py-2 text-xs text-fg`}>
        <p className="whitespace-pre-wrap break-words">{reason}</p>
        <p className="mt-1 text-[11px] text-fg-muted">{t("spaces.wishes.answerBy", { by, date })}</p>
      </div>
    );
  }
  return (
    <section className={`rounded-xl border border-line border-s-4 ${edge} bg-surface p-3`} aria-label={t("spaces.wishes.ourAnswer")}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-bold text-fg">{t("spaces.wishes.ourAnswer")}</h4>
        <WishStatusBadge status={status} />
        <span className="text-[11px] text-fg-muted">{t("spaces.wishes.answerBy", { by, date })}</span>
      </div>
      <p className="mt-2 text-sm text-fg whitespace-pre-wrap break-words">{reason}</p>
    </section>
  );
}
