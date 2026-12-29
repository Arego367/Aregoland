/**
 * „Unsere Antwort“ without words of its own (split as YesNoPairCore): the app's
 * shell is `VerdictCard.tsx`, the public page aregoland.de/wishes hands its own
 * words in. What it is: VerdictCard.tsx.
 */
import Badge from "@/app/components/Badge";
import type { WishStatus } from "@/app/lib/space-wishes";

export type VerdictWord = "ourAnswer" | `status_${WishStatus}`;
export type VerdictWords = (key: VerdictWord) => string;

const GLYPH: Record<WishStatus, string> = { neu: "", angenommen: "✓", geplant: "◷", gebaut: "✓✓", abgelehnt: "✕" };

/** The status badge with its glyph — the status is never carried by colour alone. */
export function StatusBadgeCore({ status, word }: { status: WishStatus; word: VerdictWords }) {
  const glyph = GLYPH[status];
  return (
    <Badge tone={status === "neu" || status === "abgelehnt" ? "neutral" : "accent"}>
      {glyph ? <span aria-hidden="true">{glyph} </span> : null}
      {word(`status_${status}`)}
    </Badge>
  );
}

export interface VerdictCoreProps {
  status: WishStatus;
  reason: string;
  /** Who decided and when, in one line — absent where nobody is named (the wishes for Aregoland, 7240). */
  signed?: string;
  compact?: boolean;
  word: VerdictWords;
}

export default function VerdictCardCore({ status, reason, signed, compact = false, word }: VerdictCoreProps) {
  const edge = status === "abgelehnt" ? "border-s-fg-muted" : "border-s-accent";
  if (compact) {
    return (
      <div className={`rounded-lg border border-line border-s-4 ${edge} bg-surface px-3 py-2 text-xs text-fg`}>
        <p className="whitespace-pre-wrap break-words">{reason}</p>
        {signed && <p className="mt-1 text-[11px] text-fg-muted">{signed}</p>}
      </div>
    );
  }
  return (
    <section className={`rounded-xl border border-line border-s-4 ${edge} bg-surface p-3`} aria-label={word("ourAnswer")}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-bold text-fg">{word("ourAnswer")}</h4>
        <StatusBadgeCore status={status} word={word} />
        {signed && <span className="text-[11px] text-fg-muted">{signed}</span>}
      </div>
      <p className="mt-2 text-sm text-fg whitespace-pre-wrap break-words">{reason}</p>
    </section>
  );
}
