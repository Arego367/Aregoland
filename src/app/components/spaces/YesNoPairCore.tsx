/**
 * Ja/Egal/Nein without words of its own (same split as TextFieldCore, 0.1.37):
 * the app's shell is `YesNoPair.tsx`, the public page aregoland.de/wishes hands
 * its own words in — `useTranslation` would pull the app's vocabulary into that
 * page's bundle (vite.public.config.ts refuses it). What it is: YesNoPair.tsx.
 */
import type { WishVote } from "@/app/lib/space-wishes";

export type YesNoWord = "yes" | "indifferent" | "no" | "noVotes" | "voteBar" | "yourVote";
export type YesNoWords = (key: YesNoWord, values?: Record<string, string | number>) => string;

const VOTES: readonly WishVote[] = ["ja", "egal", "nein"];
const VOTE_LABEL = { ja: "yes", egal: "indifferent", nein: "no" } as const satisfies Record<WishVote, YesNoWord>;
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

export interface YesNoPairProps {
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

export default function YesNoPairCore({ ja, egal, nein, mine, onVote, klein = false, ariaLabel, word }: YesNoPairProps & { word: YesNoWords }) {
  const counts: Record<WishVote, number> = { ja, egal, nein };
  const shown = VOTES.filter((v) => counts[v] > 0);

  const bar = shown.length === 0 ? (
    <div className="mt-2 flex h-[22px] w-full items-center justify-center rounded-md bg-surface-2 text-xs text-fg-muted">
      {word("noVotes")}
    </div>
  ) : (
    <div role="img" aria-label={word("voteBar", { ja, egal, nein })}
      className="mt-2 flex h-[22px] w-full gap-[2px] overflow-hidden rounded-md">
      {shown.map((v) => (
        <span key={v} aria-hidden="true" style={{ flex: `${counts[v]} 0 auto` }}
          className={`${TONE[v].solid} flex min-w-[28px] items-center justify-center px-1 text-xs font-bold tabular-nums text-white`}>
          {!onVote && <span className="me-1">{VOTE_GLYPH[v]}</span>}
          {counts[v]}
        </span>
      ))}
    </div>
  );

  if (!onVote) {
    return (
      <div>
        {bar}
        {/* Without the buttons nothing else says which piece is which (7240l); the bar's label already does for a screen reader. */}
        {shown.length > 0 && (
          <p aria-hidden="true" className="mt-1 flex flex-wrap gap-x-3 text-xs text-fg-muted">
            {VOTES.map((v) => <span key={v} className="whitespace-nowrap">{VOTE_GLYPH[v]} {word(VOTE_LABEL[v])}</span>)}
          </p>
        )}
        {mine && (
          <p className={`mt-1 ${klein ? "text-xs" : "text-sm"} text-fg-muted`}>
            {word("yourVote", { vote: word(VOTE_LABEL[mine]) })}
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
        <span>{word(VOTE_LABEL[vote])}</span>
      </button>
    );
  };

  return (
    <div>
      <div role="group" aria-label={ariaLabel} className="flex gap-2">
        {VOTES.map(button)}
      </div>
      {bar}
    </div>
  );
}
