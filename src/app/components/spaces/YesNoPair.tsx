/**
 * Ja/Nein pair — one person's vote on one item (0 App Module 0.1.95, first
 * user: Wünsche, 2702).
 *
 * Two equally wide buttons with their counts; the own vote is pressed and
 * painted inward (accent-soft, inset ring, bold), so „mine" never rests on hue
 * alone. A second tap on the own vote takes it back, a tap on the other moves
 * it. Under the pair a share bar (`aria-hidden` — the numbers are the readable
 * truth). When the person may not vote, the pair is REPLACED by one line of
 * text, never shown as disabled buttons that look pressable.
 */
import { useTranslation } from "@/i18n/react";
import type { WishVote } from "@/app/lib/space-wishes";

/** 2702dl: the own vote may be „egal“ — named, never shown as „Nein“. */
const VOTE_LABEL = { ja: "spaces.wishes.yes", egal: "spaces.wishes.indifferent", nein: "spaces.wishes.no" } as const satisfies Record<WishVote, string>;

interface YesNoPairProps {
  ja: number;
  nein: number;
  mine: WishVote | null;
  /** Called with the new vote; `null` takes the own vote back. Absent = the person may not vote. */
  onVote?: (vote: WishVote | null) => void;
  /** Dense list: smaller font, same 44 px height. */
  klein?: boolean;
  /** What the pair is about, for screen readers („Wunsch: …“). */
  ariaLabel: string;
}

export default function YesNoPair({ ja, nein, mine, onVote, klein = false, ariaLabel }: YesNoPairProps) {
  const { t } = useTranslation();
  const total = ja + nein;
  const bar = (
    <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
      <span className="bg-accent" style={{ width: total ? `${(ja / total) * 100}%` : "0%" }} />
      <span className="bg-line-strong" style={{ width: total ? `${(nein / total) * 100}%` : "0%" }} />
    </div>
  );

  if (!onVote) {
    return (
      <div>
        <p className={`${klein ? "text-xs" : "text-sm"} text-fg-muted`}>
          {mine
            ? t("spaces.wishes.voteLineMine", { ja, nein, mine: t(VOTE_LABEL[mine]) })
            : t("spaces.wishes.voteLine", { ja, nein })}
        </p>
        {bar}
      </div>
    );
  }

  const button = (vote: WishVote, label: string, count: number) => {
    const pressed = mine === vote;
    return (
      <button
        type="button"
        aria-pressed={pressed}
        onClick={() => onVote(pressed ? null : vote)}
        className={`flex-1 min-h-[44px] rounded-xl border px-3 flex items-center justify-center gap-2 ${klein ? "text-xs" : "text-sm"} transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          pressed
            ? "bg-accent-soft text-accent border-accent font-bold shadow-[inset_0_0_0_1px_var(--color-accent)]"
            : "border-line-strong text-fg hover:bg-surface-2"
        }`}
      >
        <span>{label}</span>
        <span className={pressed ? "text-accent" : "text-fg-muted"}>{count}</span>
      </button>
    );
  };

  return (
    <div role="group" aria-label={ariaLabel}>
      <div className="flex gap-2">
        {button("ja", t("spaces.wishes.yes"), ja)}
        {button("nein", t("spaces.wishes.no"), nein)}
      </div>
      {bar}
    </div>
  );
}
