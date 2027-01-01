/**
 * The wishes for Aregoland (7240): what the app (`PublicWishesTab`) and the
 * public page aregoland.de/wishes (`WishesPage`) show alike — card, wish,
 * pictures, Aras' designs one at a time, a picture large.
 *
 * WITHOUT WORDS OF ITS OWN (split as YesNoPairCore): the frame around hands in
 * the words and how a picture is fetched ({@link WishFrame}), so the public
 * page does not load the app's vocabulary (vite.public.config.ts).
 *
 * Reading only: what a person may do comes in as a function or a slot; without
 * it the thing is not there.
 */
import { createContext, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import Badge from "@/app/components/Badge";
import Button from "@/app/components/Button";
import ChoicePills from "@/app/components/ChoicePills";
import ProgressBar from "@/app/components/ProgressBar";
import Toggle from "@/app/components/Toggle";
import YesNoPairCore, { type YesNoWord } from "@/app/components/spaces/YesNoPairCore";
import VerdictCardCore, { StatusBadgeCore, type VerdictWord } from "@/app/components/spaces/VerdictCardCore";
import { PUBLIC_WISH_SORTS, picking, type PublicWish, type PublicWishDetail, type PublicWishSort, type VoteCounts } from "@/app/lib/public-wishes-types";
import type { WishVote } from "@/app/lib/space-wishes";

export type WishWord =
  | YesNoWord | VerdictWord | "voteOn"
  | "sortLabel" | `sort_${PublicWishSort}` | "showRejected" | "noMatch"
  | "pointCount" | "commentCount" | "points" | "comments"
  | "pickOne" | "pick" | "picked" | "pickNamed" | "voteShare" | "nOf" | "previousDesign" | "nextDesign"
  | "showPicture" | "showNamed" | "previousPicture" | "nextPicture" | "close" | "notPublic";

export interface WishFrameValue {
  /** Counted words take `n`. */
  word: (key: WishWord, values?: Record<string, string | number>) => string;
  Picture: ComponentType<{ id: string; className: string }>;
}

export const WishFrame = createContext<WishFrameValue | null>(null);

export function useWishFrame(): WishFrameValue {
  const frame = useContext(WishFrame);
  if (!frame) throw new Error("WishFrame missing");
  return frame;
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export const NotPublic = () => <Badge tone="warning">{useWishFrame().word("notPublic")}</Badge>;

export function Votes({ votes, mine, onVote, small, about }: { votes: VoteCounts; mine?: WishVote | null; onVote?: (v: WishVote | null) => void; small?: boolean; about: string }) {
  const { word } = useWishFrame();
  return <YesNoPairCore {...votes} mine={mine ?? null} onVote={onVote} klein={small} ariaLabel={word("voteOn", { text: about.slice(0, 60) })} word={word} />;
}

export function SortAndRejected({ sort, onSort, rejected, onRejected }: { sort: PublicWishSort; onSort: (s: PublicWishSort) => void; rejected: boolean; onRejected: (on: boolean) => void }) {
  const { word } = useWishFrame();
  return (
    <>
      <ChoicePills ariaLabel={word("sortLabel")} value={sort} onChange={onSort} options={PUBLIC_WISH_SORTS.map((s) => ({ value: s, label: word(`sort_${s}`) }))} />
      <label className="flex min-h-[44px] items-center justify-between gap-3 text-sm text-fg">
        <span className="min-w-0 break-words">{word("showRejected")}</span>
        <Toggle checked={rejected} onChange={onRejected} aria-label={word("showRejected")} />
      </label>
    </>
  );
}

/** One wish in the list. The title is what opens it (a button in the app, a link on the page). */
export function WishCard({ wish, onOpen, href, onVote, freshDot }: {
  wish: PublicWish; onOpen: () => void; href?: string; onVote?: (v: WishVote | null) => void; freshDot?: ReactNode;
}) {
  const { word, Picture } = useWishFrame();
  const inside = (
    <>
      <span className="flex items-start gap-2">
        <span dir="auto" className="flex-1 min-w-0 text-sm font-semibold text-fg break-words">{wish.title}</span>
        {wish.pictures?.[0] && <Picture id={wish.pictures[0]} className="w-14 h-14 rounded-lg object-cover shrink-0" />}
        {freshDot}
      </span>
      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-muted">
        {picking(wish) && <Badge tone="violet">{word("pickOne")}</Badge>}
        {!wish.released ? <NotPublic /> : wish.state !== "neu" && <StatusBadgeCore status={wish.state} word={word} />}
        {wish.points > 0 && <span>{word("pointCount", { n: wish.points })}</span>}
        {wish.comments > 0 && <span>{word("commentCount", { n: wish.comments })}</span>}
      </span>
    </>
  );
  const cls = `block w-full text-start rounded-lg ${FOCUS}`;
  return (
    <article className="rounded-xl border border-line bg-surface p-3">
      {href
        ? <a href={href} className={cls} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); onOpen(); }}>{inside}</a>
        : <button type="button" className={cls} onClick={onOpen}>{inside}</button>}
      {wish.designs && (
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={onOpen} className="mt-2 w-full grid grid-cols-3 gap-2">
          {wish.designs.slice(0, 3).map((d) => <Picture key={d.id} id={d.id} className="w-full aspect-[3/4] rounded-lg bg-surface-2 object-contain" />)}
        </button>
      )}
      {wish.votes && wish.released && <div className="mt-2"><Votes votes={wish.votes} mine={wish.mine} onVote={onVote} small about={wish.title} /></div>}
    </article>
  );
}

/** Title, description, pictures, votes; `menu` stands at the end of the first line. */
export function WishArticle({ wish, onVote, menu }: { wish: PublicWishDetail; onVote?: (v: WishVote | null) => void; menu?: ReactNode }) {
  const { word, Picture } = useWishFrame();
  const [large, setLarge] = useState<number | null>(null);
  const pictures = wish.pictures ?? [];
  return (
    <article className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          {!wish.released && <p className="mb-1"><NotPublic /></p>}
          <h2 dir="auto" className="text-base font-semibold text-fg break-words">{wish.title}</h2>
          {wish.text && <p dir="auto" className="mt-1 text-sm text-fg whitespace-pre-wrap break-words">{wish.text}</p>}
          {pictures.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {pictures.map((p, i) => (
                <button key={p} type="button" className={`rounded-lg ${FOCUS}`} aria-label={word("showPicture", { n: i + 1, total: pictures.length })} onClick={() => setLarge(i)}>
                  <Picture id={p} className="w-24 h-24 rounded-lg object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
        {menu}
      </div>
      {wish.votes && wish.released && <div className="mt-3"><Votes votes={wish.votes} mine={wish.mine} onVote={onVote} about={wish.title} /></div>}
      {large !== null && <PictureLarge pictures={pictures.map((id) => ({ id, name: wish.title }))} at={large} onAt={setLarge} onClose={() => setLarge(null)} />}
    </article>
  );
}

export function OurAnswer({ wish }: { wish: PublicWish }) {
  const { word } = useWishFrame();
  return wish.answer ? <VerdictCardCore status={wish.state} reason={wish.answer} word={word} /> : null;
}

/**
 * The designs of a wish, one at a time and large (Aras' choice in 7238), under
 * their own head. `onPick` with null takes the own choice back; once one of them
 * is being built nobody picks any more, and that one carries where it stands.
 */
export function DesignPick({ wish, onPick }: { wish: PublicWish; onPick?: (design: string | null) => void }) {
  const { word, Picture } = useWishFrame();
  const all = wish.designs ?? [];
  const [shown, setShown] = useState(() => Math.max(0, all.findIndex((d) => d.id === wish.built)));
  const [large, setLarge] = useState<number | null>(null);
  const at = Math.min(shown, all.length - 1);
  const design = all[at];
  if (!design) return null;
  const sum = all.reduce((n, d) => n + d.votes, 0);
  const share = sum ? Math.round((design.votes / sum) * 100) : 0;
  const mine = !!onPick && wish.picked === design.id;
  const built = wish.built === design.id;
  const step = (to: number, name: "previousDesign" | "nextDesign") => (
    <Button variant="ghost" size="icon" className="w-11 h-11" disabled={!all[to]} aria-label={word(name)} onClick={() => setShown(to)}>
      {name === "previousDesign" ? <ChevronLeft size={20} className="rtl-mirror" aria-hidden="true" /> : <ChevronRight size={20} className="rtl-mirror" aria-hidden="true" />}
    </Button>
  );
  return (
    <section className="space-y-2" aria-label={word("pickOne")}>
      <SectionHead>{word("pickOne")}</SectionHead>
      <div className={`rounded-xl border bg-surface p-2 ${mine || built ? "border-accent" : "border-line"}`}>
        <button type="button" className={`block w-full rounded-lg ${FOCUS}`} aria-label={word("showNamed", { name: design.name })} onClick={() => setLarge(at)}>
          <Picture key={design.id} id={design.id} className="mx-auto max-h-[380px] rounded-lg" />
        </button>
        <div className="mt-2 flex items-center justify-between">
          {step(at - 1, "previousDesign")}
          <span className="text-sm text-fg-muted" aria-live="polite">{word("nOf", { n: at + 1, total: all.length })}</span>
          {step(at + 1, "nextDesign")}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <p dir="auto" className="min-w-0 text-sm font-semibold text-fg break-words">{design.name}</p>
          {built && <StatusBadgeCore status={wish.state === "gebaut" ? "gebaut" : "geplant"} word={word} />}
        </div>
        <ProgressBar className="mt-1" value={share} label={word("voteShare", { n: design.votes, share })} />
        {onPick && !wish.built && (
          <Button variant={mine ? "primary" : "secondary"} block className="mt-2" aria-pressed={mine} aria-label={word("pickNamed", { name: design.name })} onClick={() => onPick(mine ? null : design.id)}>
            {mine && <Check size={16} aria-hidden="true" />}{word(mine ? "picked" : "pick")}
          </Button>
        )}
        {large !== null && <PictureLarge pictures={all} at={large} onAt={(i) => { setLarge(i); setShown(i); }} onClose={() => setLarge(null)} />}
      </div>
    </section>
  );
}

/** Pictures large on black, with arrows. The app registers it as a layer (its Escape, the device's back) through `LargeLayer`. */
export function PictureLarge({ pictures, at, onAt, onClose }: { pictures: readonly { id: string; name: string }[]; at: number; onAt: (i: number) => void; onClose: () => void }) {
  const { word, Picture } = useWishFrame();
  const Layer = useContext(LargeLayer);
  const closeRef = useRef<HTMLButtonElement>(null);
  const n = pictures.length;
  const to = (d: number) => onAt((at + d + n) % n);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus();
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const forward = document.documentElement.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
      if (n > 1 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) to(e.key === forward ? 1 : -1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const round = "flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
  return (
    <Layer label={pictures[at].name} onClose={onClose}>
      <div className="flex items-center justify-between gap-2 p-2">
        <span dir="auto" className="ps-2 min-w-0 truncate text-sm font-semibold">{pictures[at].name}</span>
        <button ref={closeRef} type="button" data-device-back aria-label={word("close")} className={`${round} shrink-0`} onClick={onClose}><X size={22} aria-hidden="true" /></button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center px-2">
        <Picture key={pictures[at].id} id={pictures[at].id} className="h-full max-h-full max-w-full object-contain" />
      </div>
      {n > 1 && (
        <div className="flex items-center justify-between p-2">
          <button type="button" aria-label={word("previousPicture")} className={round} onClick={() => to(-1)}><ChevronLeft size={24} className="rtl-mirror" aria-hidden="true" /></button>
          <span className="text-sm" aria-live="polite">{word("nOf", { n: at + 1, total: n })}</span>
          <button type="button" aria-label={word("nextPicture")} className={round} onClick={() => to(1)}><ChevronRight size={24} className="rtl-mirror" aria-hidden="true" /></button>
        </div>
      )}
    </Layer>
  );
}

export interface LargeLayerProps { label: string; onClose: () => void; children: ReactNode }

export const LARGE_LAYER_CLASS = "fixed inset-0 z-50 flex flex-col bg-black text-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]";

/** The page's own layer: Escape closes, Tab stays inside. */
function PageLayer({ label, onClose, children }: LargeLayerProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !ref.current) return;
      const all = Array.from(ref.current.querySelectorAll<HTMLElement>("button"));
      const i = all.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return <div ref={ref} role="dialog" aria-modal="true" aria-label={label} className={LARGE_LAYER_CLASS}>{children}</div>;
}

export const LargeLayer = createContext<ComponentType<LargeLayerProps>>(PageLayer);

/** A comment with the replies under it, one level indented. */
export function Conversations<T extends { id: string; to: string | null }>({ comments, children }: { comments: readonly T[]; children: (c: T) => ReactNode }) {
  return (
    <>
      {comments.filter((c) => !c.to).map((c) => (
        <div key={c.id} className="space-y-2">
          {children(c)}
          {comments.filter((r) => r.to === c.id).map((r) => <div key={r.id} className="ms-6">{children(r)}</div>)}
        </div>
      ))}
    </>
  );
}

export const SectionHead = ({ children }: { children: ReactNode }) => <h3 className="text-xs font-bold uppercase tracking-wider text-fg-muted">{children}</h3>;
