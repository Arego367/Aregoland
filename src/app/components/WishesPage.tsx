/**
 * aregoland.de/wishes (7240, card 2.3.13): the wishes for Aregoland for anybody,
 * without the app and without an account. Reading only — who wants to take
 * part goes to the app. Every released wish has its own address
 * (`/wishes/<nr>`); what a search engine reads there the server writes itself
 * (signaling-server/public-wishes-page.js).
 *
 * In the visitor's language, in the frame of our public page (words.ts); what
 * people wrote stands as they wrote it.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Smartphone } from "lucide-react";
import Button, { buttonClasses } from "./Button";
import { AregolandFusszeile } from "./PublicSpace";
import {
  Conversations, DesignPick, OurAnswer, SectionHead, SortAndRejected, Votes, WishArticle, WishCard, WishFrame, type WishFrameValue, type WishWord,
} from "./wishes/WishParts";
import { aregolandAppAddress } from "@/app/lib/page-report-net";
import type { PublicWish, PublicWishDetail, PublicWishSort } from "@/app/lib/public-wishes-types";
import { InlineError, SearchField } from "@/public-page/plain";
import { pageWord, type PageWord } from "@/public-page/words";

const WORDS: Record<WishWord, PageWord> = {
  yes: "wishYes", indifferent: "wishIndifferent", no: "wishNo", noVotes: "wishNoVotes", voteBar: "wishVoteBar", yourVote: "wishVoteBar", voteOn: "wishVoteBar",
  ourAnswer: "wishOurAnswer", status_neu: "wishStateNew", status_angenommen: "wishStateAccepted", status_geplant: "wishStatePlanned", status_gebaut: "wishStateBuilt", status_abgelehnt: "wishStateDeclined",
  sortLabel: "wishSort", sort_neu: "wishSortNew", sort_stimmen: "wishSortVotes", sort_umstritten: "wishSortControversial", showRejected: "wishShowDeclined", noMatch: "wishNoMatch",
  pointCount: "wishPointCount", commentCount: "wishCommentCount", points: "wishPoints", comments: "wishComments",
  pickOne: "wishPickOne", pick: "wishPickOne", picked: "wishPickOne", pickNamed: "wishPickOne", voteShare: "wishVoteShare", nOf: "wishNOf",
  previousDesign: "wishPreviousDesign", nextDesign: "wishNextDesign", showPicture: "wishShowPicture", showNamed: "wishShowNamed",
  previousPicture: "wishPreviousPicture", nextPicture: "wishNextPicture", close: "close", notPublic: "wishStateNew",
};

const FRAME: WishFrameValue = {
  word: (key, values) => pageWord(WORDS[key], values),
  Picture: ({ id, className }) => <img src={`/public-wishes/picture/${id}`} alt="" loading="lazy" className={className} />,
};

const fold = (s: string) => s.toLowerCase().replaceAll("ß", "ss");

/**
 * What the list shows and in which order: the app's rule
 * (`core/src/cards/app/public_wishes.rs`, `list`) for a page that loads no
 * core. The server hands them newest first; the designs to pick from stand above.
 */
function shown(wishes: readonly PublicWish[], search: string, sort: PublicWishSort, rejected: boolean): PublicWish[] {
  const q = fold(search.trim());
  const score = (w: PublicWish) => (!w.votes || sort === "neu" ? 0 : sort === "stimmen" ? w.votes.nein - w.votes.ja : -Math.min(w.votes.ja, w.votes.nein));
  return wishes
    .filter((w) => (rejected || w.state !== "abgelehnt") && ([...q].length < 2 || fold(`${w.title} ${w.text}`).includes(q)))
    .sort((a, b) => Number(b.kind === "pick") - Number(a.kind === "pick") || score(a) - score(b));
}

type Answer<T> = { value: T } | "gone" | "failed";
async function ask<T>(path: string): Promise<Answer<T>> {
  try {
    const res = await fetch(`/public-wishes/public${path}`, { headers: { Accept: "application/json" } });
    return res.ok ? { value: (await res.json()) as T } : res.status === 404 ? "gone" : "failed";
  } catch {
    return "failed";
  }
}

const addressOf = (nr: number | null) => (nr === null ? "/wishes" : `/wishes/${nr}`);
const wishInAddress = (): number | null => Number(/^\/wishes\/(\d+)\/?$/i.exec(window.location.pathname)?.[1]) || null;

export default function WishesPage() {
  const [nr, setNr] = useState(wishInAddress);
  const [list, setList] = useState<Answer<{ wishes: PublicWish[] }> | null>(null);
  const [one, setOne] = useState<{ nr: number; answer: Answer<{ wish: PublicWishDetail }> } | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<PublicWishSort>("neu");
  const [rejected, setRejected] = useState(false);

  useEffect(() => {
    const moved = () => setNr(wishInAddress());
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);
  const load = useCallback(async () => {
    if (nr === null) setList(await ask(""));
    else setOne({ nr, answer: await ask(`/${nr}`) });
  }, [nr]);
  useEffect(() => { void load(); }, [load]);

  const go = (to: number | null) => {
    window.history.pushState(null, "", addressOf(to));
    setNr(to);
    window.scrollTo(0, 0);
  };

  const wishes = list && typeof list === "object" ? list.value.wishes : null;
  const rows = useMemo(() => shown(wishes ?? [], search, sort, rejected), [wishes, search, sort, rejected]);
  const answer = nr === null ? list : one?.nr === nr ? one.answer : null;
  const wish = nr !== null && answer && typeof answer === "object" ? (answer as { value: { wish: PublicWishDetail } }).value.wish : null;

  useEffect(() => { document.title = wish ? `${wish.title} · ${pageWord("wishesTitle")}` : pageWord("wishesTitle"); }, [wish]);

  return (
    <WishFrame.Provider value={FRAME}>
      <div className="min-h-screen bg-background text-fg font-sans">
        <main className="mx-auto max-w-[960px] px-4 py-8 space-y-4">
          {nr === null ? (
            <>
              <h1 className="text-2xl font-bold text-fg">{pageWord("wishesTitle")}</h1>
              <SearchField value={search} onChange={setSearch} label={pageWord("wishSearch")} />
              <SortAndRejected sort={sort} onSort={setSort} rejected={rejected} onRejected={setRejected} />
              {wishes && (rows.length ? (
                <ul className="space-y-2">
                  {rows.map((w) => <li key={w.id}><WishCard wish={w} href={addressOf(w.nr)} onOpen={() => go(w.nr)} /></li>)}
                </ul>
              ) : <p className="py-8 text-center text-sm text-fg-muted">{pageWord(wishes.length ? "wishNoMatch" : "wishNone")}</p>)}
            </>
          ) : (
            <a href={addressOf(null)} className={buttonClasses({ variant: "ghost" })} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(null); }}>
              <ArrowLeft size={16} className="rtl-mirror" aria-hidden="true" /> {pageWord("wishAll")}
            </a>
          )}
          {wish && <OneWish key={wish.id} wish={wish} />}
          {answer === "gone" && <p className="py-8 text-center text-sm text-fg-muted">{pageWord("wishGone")}</p>}
          <InlineError>{answer === "failed" ? pageWord("wishLoadFailed") : null}</InlineError>
          {answer === "failed" && <Button variant="secondary" onClick={() => { void load(); }}>{pageWord("wishRetry")}</Button>}
          <a href={aregolandAppAddress()} className={buttonClasses({ variant: "primary", block: true })}>
            <Smartphone size={16} aria-hidden="true" /> {pageWord("wishJoinIn")}
          </a>
        </main>
        <div className="mx-auto max-w-[960px]"><AregolandFusszeile report /></div>
      </div>
    </WishFrame.Provider>
  );
}

function OneWish({ wish }: { wish: PublicWishDetail }) {
  const text = "text-sm text-fg break-words";
  return (
    <>
      <WishArticle wish={wish} />
      {wish.kind === "pick" && <DesignPick wish={wish} />}
      <OurAnswer wish={wish} />
      {wish.point_list.length > 0 && (
        <section className="space-y-2" aria-label={pageWord("wishPoints")}>
          <SectionHead>{pageWord("wishPoints")}</SectionHead>
          {wish.point_list.map((p) => (
            <div key={p.id} className="rounded-xl border border-line bg-surface p-3">
              <p dir="auto" className={text}>{p.text}</p>
              <div className="mt-2"><Votes votes={p.votes} small about={p.text} /></div>
            </div>
          ))}
        </section>
      )}
      {wish.comment_list.length > 0 && (
        <section className="space-y-2" aria-label={pageWord("wishComments")}>
          <SectionHead>{pageWord("wishComments")}</SectionHead>
          <Conversations comments={wish.comment_list}>
            {(c) => <div className="rounded-xl border border-line bg-surface p-3"><p dir="auto" className={`${text} whitespace-pre-wrap`}>{c.text}</p></div>}
          </Conversations>
        </section>
      )}
    </>
  );
}
