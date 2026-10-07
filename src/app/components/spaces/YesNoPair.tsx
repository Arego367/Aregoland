/**
 * Ja/Egal/Nein — one person's vote on one item (0 App Module 0.1.95, first
 * user: Wünsche, 2702). The name stays from the time it was a pair.
 *
 * Three equally wide buttons, always Ja · Egal · Nein (2702di), glyph + word
 * and no count. At rest only the glyph carries its vote tone; the own vote is
 * pressed and painted inward in its tone (soft fill, tone border, inset ring,
 * bold), so „mine" never rests on hue alone. A second tap on the own vote takes
 * it back, a tap on another moves it.
 *
 * Under them the counted bar (2702dj, 2702ea): 22 px, the count centred in
 * each piece; a piece is never narrower than its count, the rest is shared by
 * share (flex: grow by count from the content width); a piece with 0 votes is
 * left out. The bar is `role="img"` with every count in its label.
 *
 * When the person may not vote (a lock), the buttons are LEFT OUT — never shown
 * disabled — the bar stays, and an earlier own vote is named under it.
 */
import { useTranslation } from "@/i18n/react";
import { WISH_VOTES, type WishVote } from "@/app/lib/space-wishes";

const VOTE_LABEL = { ja: "spaces.wishes.yes", egal: "spaces.wishes.indifferent", nein: "spaces.wishes.no" } as const satisfies Record<WishVote, string>;
const VOTE_GLYPH: Record<WishVote, string> = { ja: "✓", egal: "○", nein: "✕" };

/** Whole class strings per tone, so Tailwind sees each of them. */
const TONE: Record<WishVote, { glyph: string; pressed: string; solid: string }> = {
  ja: {
    glyph: "text-vote-ja",
    pressed: "bg-vote-ja-soft text-vote-ja border-vote-ja font-bold shadow-[inset_0_0_0_1px_var(--vote-ja)]",
    solid: "bg-vote-ja-solid",
  },
  egal: {
    glyph: "text-vote-egal",
    pressed: "bg-vote-egal-soft text-vote-egal border-vote-egal font-bold shadow-[inset_0_0_0_1px_var(--vote-egal)]",
    solid: "bg-vote-egal-solid",
  },
  nein: {
    glyph: "text-vote-nein",
    pressed: "bg-vote-nein-soft text-vote-nein border-vote-nein font-bold shadow-[inset_0_0_0_1px_var(--vote-nein)]",
    solid: "bg-vote-nein-solid",
  },
};

interface YesNoPairProps {
  ja: number;
  egal: number;
  nein: number;
  mine: WishVote | null;
  /** Called with the new vote; `null` takes the own vote back. Absent = the person may not vote. */
  onVote?: (vote: WishVote | null) => void;
  /** Dense list: smaller font, same 44 px height. */
  klein?: boolean;
  /** What the buttons are about, for screen readers („Abstimmen: …“). */
  ariaLabel: string;
}

export default function YesNoPair({ ja, egal, nein, mine, onVote, klein = false, ariaLabel }: YesNoPairProps) {
  const { t } = useTranslation();
  const counts: Record<WishVote, number> = { ja, egal, nein };
  const shown = WISH_VOTES.filter((v) => counts[v] > 0);

  const bar = shown.length === 0 ? (
    <div className="mt-2 flex h-[22px] w-full items-center justify-center rounded-md bg-surface-2 text-xs text-fg-muted">
      {t("spaces.wishes.noVotes")}
    </div>
  ) : (
    <div role="img" aria-label={t("spaces.wishes.voteBar", { ja, egal, nein })}
      className="mt-2 flex h-[22px] w-full gap-[2px] overflow-hidden rounded-md">
      {shown.map((v) => (
        <span key={v} aria-hidden="true" style={{ flex: `${counts[v]} 0 auto` }}
          className={`${TONE[v].solid} flex min-w-[28px] items-center justify-center px-1 text-xs font-bold tabular-nums text-white`}>
          {counts[v]}
        </span>
      ))}
    </div>
  );

  if (!onVote) {
    return (
      <div>
        {bar}
        {mine && (
          <p className={`mt-1 ${klein ? "text-xs" : "text-sm"} text-fg-muted`}>
            {t("spaces.wishes.yourVote", { vote: t(VOTE_LABEL[mine]) })}
          </p>
        )}
      </div>
    );
  }

  const button = (vote: WishVote) => {
    const pressed = mine === vote;
    return (
      <button
        key={vote}
        type="button"
        aria-pressed={pressed}
        onClick={() => onVote(pressed ? null : vote)}
        className={`flex-1 min-w-0 min-h-[44px] rounded-xl border px-2 flex items-center justify-center gap-1.5 ${klein ? "text-xs" : "text-sm"} transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          pressed ? TONE[vote].pressed : "border-line-strong text-fg hover:bg-surface-2"
        }`}
      >
        <span aria-hidden="true" className={TONE[vote].glyph}>{VOTE_GLYPH[vote]}</span>
        <span>{t(VOTE_LABEL[vote])}</span>
      </button>
    );
  };

  return (
    <div>
      <div role="group" aria-label={ariaLabel} className="flex gap-2">
        {WISH_VOTES.map(button)}
      </div>
      {bar}
    </div>
  );
}
