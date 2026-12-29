/**
 * Hilfe → „Wünsche an Aregoland“ (7240, plan 7238, card 2.3.13): everybody
 * reads, votes and picks; whoever confirmed the device with EUDI writes. The
 * list, one wish, and writing one. What the page aregoland.de/wishes shows alike
 * stands in `wishes/WishParts.tsx`; every request goes through `public-wishes.ts`.
 *
 * No names anywhere: „Von dir“ is the only thing that says whose a text is, and
 * only the person themself sees it. Nothing can be changed after sending.
 *
 * A listed word is named under its field while it is typed and holds the
 * sending; the text stays. The server looks again with the same list.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Camera, MoreVertical, Plus, Reply, ShieldCheck, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import AppMenu from "./AppMenu";
import Badge from "./Badge";
import Button from "./Button";
import InlineError from "./InlineError";
import LiveRegion from "./LiveRegion";
import NoticeBox from "./NoticeBox";
import SettingsCard from "./SettingsCard";
import StatusDot from "./StatusDot";
import TextField from "./TextField";
import Toggle from "./Toggle";
import { AdaptiveSheet, DialogClose, DialogTitle } from "./ui/AppDialog";
import { useOverlayLayer } from "./ui/overlay";
import {
  Conversations, DesignPick, LARGE_LAYER_CLASS, LargeLayer, OurAnswer, SectionHead, SortAndRejected, Votes, WishArticle, WishCard, WishFrame,
  type LargeLayerProps, type WishFrameValue, type WishWord,
} from "./wishes/WishParts";
import { confirmThisDeviceWithLocalProof, deviceLockedHint, useGuardianHeldDevice } from "@/app/auth/device-trust";
import { showAppToast } from "@/app/lib/app-toast";
import { compressPhotoToDataUrl } from "@/app/lib/moments";
import {
  OPEN_PUBLIC_WISH_EVENT, PUBLIC_WISH_NEWS_EVENT, fetchWish, fetchWishes, listedWordIn, markWishSeen, newWishRequest, pickDesign,
  reportWish, sendWishText, setWishBell, setWishOnScreen, shownWishes, similarPublicWishes, takeWantedWish, voteWish, wishPicture,
  type WishAnswer, type WishList, type WishText, type WordRefusal,
} from "@/app/lib/public-wishes";
import type { PublicWish, PublicWishDetail, PublicWishSort } from "@/app/lib/public-wishes-types";
import type { WishVote } from "@/app/lib/space-wishes";

interface PublicWishesTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}
type AccountSlots = Omit<PublicWishesTabProps, "onBack">;

/** The words this area has of its own; the others are those of the houses' wishes. */
const OWN: Partial<Record<WishWord, string>> = {
  pickOne: "publicWishes.pickOne", pick: "publicWishes.pick", picked: "publicWishes.picked", pickNamed: "publicWishes.pickNamed",
  nOf: "publicWishes.nOf", previousDesign: "publicWishes.previousDesign", nextDesign: "publicWishes.nextDesign",
  showPicture: "publicWishes.showPicture", showNamed: "publicWishes.showNamed", previousPicture: "publicWishes.previousPicture", nextPicture: "publicWishes.nextPicture",
  notPublic: "publicWishes.notPublic", voteShare: "kreis.pollOptionShare", close: "common.close",
};

function Picture({ id, className }: { id: string; className: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    setSrc(null);
    void wishPicture(id).then((url) => { if (here) setSrc(url); });
    return () => { here = false; };
  }, [id]);
  return src ? <img src={src} alt="" className={className} /> : <span aria-hidden="true" className={`${className} block bg-surface-2`} />;
}

/** A picture large, as a layer of the app: Escape and the device's back close it. */
function AppLayer({ label, onClose, children }: LargeLayerProps) {
  const ref = useRef<HTMLDivElement>(null);
  useOverlayLayer(true, { trap: true, container: () => ref.current, onEscape: onClose });
  return createPortal(<div ref={ref} role="dialog" aria-modal="true" aria-label={label} className={LARGE_LAYER_CLASS}>{children}</div>, document.body);
}

export default function PublicWishesTab({ onBack, ...slots }: PublicWishesTabProps) {
  const { t } = useTranslation();
  const frame = useMemo<WishFrameValue>(() => ({
    word: (key, values) => t(OWN[key] ?? `spaces.wishes.${key}`, values && "n" in values ? { ...values, count: values.n } : values),
    Picture,
  }), [t]);
  const [data, setData] = useState<WishList | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(() => takeWantedWish());
  const [writing, setWriting] = useState(false);
  const [view, setView] = useState<{ search: string; sort: PublicWishSort; rejected: boolean }>({ search: "", sort: "neu", rejected: false });
  const [status, setStatus] = useState("");

  const load = useCallback(async () => {
    const a = await fetchWishes();
    setFailed(!a.ok);
    if (a.ok) setData(a.value);
  }, []);
  useEffect(() => {
    void load();
    const wanted = () => { const id = takeWantedWish(); if (id) { setWriting(false); setOpen(id); } };
    const again = () => { void load(); };
    window.addEventListener(OPEN_PUBLIC_WISH_EVENT, wanted);
    window.addEventListener(PUBLIC_WISH_NEWS_EVENT, again);
    return () => {
      window.removeEventListener(OPEN_PUBLIC_WISH_EVENT, wanted);
      window.removeEventListener(PUBLIC_WISH_NEWS_EVENT, again);
    };
  }, [load]);

  const vote = (wish: PublicWish) => (v: WishVote | null) => {
    void voteWish(wish.id, v).then((a) => {
      if (a.ok) setData((d) => d && { ...d, wishes: d.wishes.map((w) => (w.id === wish.id ? { ...w, votes: a.value.wish.votes, mine: a.value.wish.mine } : w)) });
      else sayFailed(t, a.error);
    });
  };

  const shown = useMemo(() => (data ? shownWishes(data.wishes, view) : []), [data, view]);

  let page: ReactNode;
  if (open) {
    page = (
      <WishPage key={open} id={open} list={data} slots={slots} reload={load}
        onBack={() => { setOpen(null); void load(); }} />
    );
  } else {
    page = (
      <Page title={t("publicWishes.title")} onBack={onBack} slots={slots}
        foot={data && (data.may_write
          ? <Button variant="primary" block onClick={() => { setStatus(""); setWriting(true); }}><Plus size={16} aria-hidden="true" /> {t("spaces.wishes.write")}</Button>
          : <EudiGate onConfirmed={load} />)}>
        <LiveRegion tone="polite" className="text-sm text-fg-muted">{status}</LiveRegion>
        <TextField form="search" value={view.search} onChange={(search) => setView({ ...view, search })} ariaLabel={t("spaces.wishes.search")} placeholder={t("spaces.wishes.search")} />
        <SortAndRejected sort={view.sort} onSort={(sort) => setView({ ...view, sort })} rejected={view.rejected} onRejected={(rejected) => setView({ ...view, rejected })} />
        {data ? (shown.length ? (
          <ul className="space-y-2">
            {shown.map((w) => (
              <li key={w.id}>
                <WishCard wish={w} onOpen={() => { setStatus(""); setOpen(w.id); }} onVote={vote(w)}
                  freshDot={w.fresh && <span className="relative block w-3 h-3"><StatusDot size="sm" tone="bg-accent" ariaLabel={t("publicWishes.freshWish")} /></span>} />
              </li>
            ))}
          </ul>
        ) : <p className="py-8 text-center text-sm text-fg-muted">{t(data.wishes.length ? "spaces.wishes.noMatch" : "spaces.wishes.empty")}</p>)
          : <Loading failed={failed} onAgain={load} />}
        {data && (
          <WriteSheet open={writing} data={data} onClose={() => setWriting(false)}
            onGoTo={(id) => { setWriting(false); setOpen(id); }}
            onSent={() => { setWriting(false); setView({ ...view, search: "", sort: "neu" }); setStatus(t("spaces.wishes.sent")); void load(); }}
            onChanged={load} />
        )}
      </Page>
    );
  }
  return <WishFrame.Provider value={frame}><LargeLayer.Provider value={AppLayer}>{page}</LargeLayer.Provider></WishFrame.Provider>;
}

function Page({ title, onBack, slots, foot, children }: { title: string; onBack: () => void; slots: AccountSlots; foot?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={title} onBack={onBack} {...slots} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}><div className="max-w-lg mx-auto space-y-3">{children}</div></div>
      {foot && <div className={`${SCREEN_EDGE} py-3 border-t border-line`}><div className="max-w-lg mx-auto">{foot}</div></div>}
    </div>
  );
}

function Loading({ failed, onAgain }: { failed: boolean; onAgain: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="py-8 text-center text-sm text-fg-muted">
      {!failed && <p>{t("common.loading")}</p>}
      <InlineError>{failed ? t("publicWishes.loadFailed") : null}</InlineError>
      {failed && <Button variant="secondary" className="mt-3" onClick={onAgain}>{t("common.retry")}</Button>}
    </div>
  );
}

type T = ReturnType<typeof useTranslation>["t"];

/** What the server refused, in a sentence. A listed word stands under its field instead. */
const failure = (t: T, error: string): string => t(error === "rate_limited" ? "publicWishes.tooMany" : error === "offline" ? "publicWishes.offline" : "spaces.wishes.errorFailed");
const sayFailed = (t: T, error: string) => showAppToast({ text: failure(t, error), type: "danger" });

const REASONS = ["swear", "insult", "hate", "ad"];
/** „…“ geht hier nicht, and why: a known kind in the reader's language, or Aras' own sentence. */
function wordLine(t: T, hit: WordRefusal | null): string | undefined {
  if (!hit) return undefined;
  return t("publicWishes.wordRefused", { word: hit.word, reason: REASONS.includes(hit.reason) ? t(`publicWishes.reason_${hit.reason}`) : hit.reason });
}

/** Writing needs EUDI: without it this stands where writing would be. */
function EudiGate({ onConfirmed }: { onConfirmed: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A child held by a guardian never confirms itself; the guardian approves the device.
  const held = useGuardianHeldDevice();
  const confirm = async () => {
    setBusy(true);
    setError(null);
    const r = await confirmThisDeviceWithLocalProof();
    setBusy(false);
    if (r.ok) onConfirmed();
    else setError(t("deviceTrust.errGeneric"));
  };
  return (
    <NoticeBox tone="accent">
      <p className="text-sm font-medium text-fg">{t("publicWishes.eudiNeeded")}</p>
      {held ? <p className="mt-1">{deviceLockedHint(t)}</p> : (
        <>
          <InlineError>{error}</InlineError>
          <Button variant="warn" block className="mt-3" disabled={busy} onClick={() => { void confirm(); }}><ShieldCheck size={16} aria-hidden="true" /> {t("publicWishes.eudiConfirm")}</Button>
        </>
      )}
    </NoticeBox>
  );
}

/** ⋮ with „Melden“: insult or spam, to the support. */
function ReportMenu({ id, text }: { id: string; text: string }) {
  const { t } = useTranslation();
  const label = t("spaces.wishes.moreAbout", { text: text.slice(0, 40) });
  const report = (offence: "insult" | "spam") => () => {
    void reportWish(id, offence).then((a) => { if (a.ok) showAppToast({ text: t("spaces.wishes.reported"), type: "success" }); else sayFailed(t, a.error); });
  };
  return (
    <AppMenu label={label}
      trigger={(
        <button type="button" className="flex min-w-[44px] min-h-[44px] -my-2 -me-2 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <span className="sr-only">{label}</span>
          <MoreVertical size={18} aria-hidden="true" />
        </button>
      )}
      actions={[{
        id: "report", label: t("spaces.wishes.report"),
        submenu: [
          { id: "insult", label: t("spaces.wishes.offence_insult"), onClick: report("insult") },
          { id: "spam", label: t("spaces.wishes.offence_spam"), onClick: report("spam") },
        ],
      }]} />
  );
}

/**
 * Sending one text: the same text tried again keeps its id, a refusal stands
 * until the text changes. `sent` is true when it stands on the server.
 */
function useSending(data: WishList | null, onChanged: () => void) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ text: string; hit: WordRefusal } | null>(null);
  const attempt = useRef<{ what: string; id: string } | null>(null);
  /** The listed word in a field: found here while typing, or named by the server for this very text. */
  const wordIn = (text: string): string | undefined => wordLine(t, (refused?.text === text ? refused.hit : null) ?? listedWordIn(text, data?.words ?? []));
  const send = async (what: WishText): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    const key = JSON.stringify(what);
    if (attempt.current?.what !== key) attempt.current = { what: key, id: newWishRequest() };
    const a: WishAnswer<{ id: string }> = await sendWishText(what, attempt.current.id);
    setBusy(false);
    if (a.ok) { attempt.current = null; return true; }
    if (a.word) {
      // The list grew since it was fetched: say it at the field it stands in, and fetch it anew.
      const hit = a.word;
      setRefused({ text: what.kind === "wish" && what.title.includes(hit.word) ? what.title : what.text, hit });
      onChanged();
    } else if (a.error === "eudi_required") onChanged();
    else setError(failure(t, a.error));
    return false;
  };
  return { busy, error, wordIn, send };
}

function WishPage({ id, list, slots, onBack, reload }: { id: string; list: WishList | null; slots: AccountSlots; onBack: () => void; reload: () => Promise<void> }) {
  const { t } = useTranslation();
  const [wish, setWish] = useState<PublicWishDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  /** What was new when the wish was opened stays marked until it is left. */
  const fresh = useRef(new Set<string>());

  const show = useCallback((a: WishAnswer<{ wish: PublicWishDetail }>) => {
    if (!a.ok) return;
    for (const c of a.value.wish.comment_list) if (c.fresh) fresh.current.add(c.id);
    setWish(a.value.wish);
  }, []);
  const load = useCallback(async () => {
    const a = await fetchWish(id);
    setFailed(a.ok ? null : a.error);
    show(a);
    if (a.ok && a.value.wish.fresh) void markWishSeen(id);
  }, [id, show]);
  useEffect(() => {
    setWishOnScreen(id);
    void load();
    const again = () => { void load(); };
    window.addEventListener(PUBLIC_WISH_NEWS_EVENT, again);
    return () => { setWishOnScreen(null); window.removeEventListener(PUBLIC_WISH_NEWS_EVENT, again); };
  }, [id, load]);

  const act = (doing: Promise<WishAnswer<{ wish: PublicWishDetail }>>) => { void doing.then((a) => { if (a.ok) show(a); else sayFailed(t, a.error); }); };
  const vote = (item: string) => (v: WishVote | null) => act(voteWish(item, v));
  const mayWrite = list?.may_write ?? false;

  if (!wish) {
    return (
      <Page title={t("publicWishes.wish")} onBack={onBack} slots={slots}>
        {failed === "wish_unknown" ? <p className="py-8 text-center text-sm text-fg-muted">{t("publicWishes.gone")}</p> : <Loading failed={failed !== null} onAgain={() => { void load(); }} />}
      </Page>
    );
  }
  const pick = wish.kind === "pick";
  return (
    <Page title={t(pick ? "publicWishes.pickOne" : "publicWishes.wish")} onBack={onBack} slots={slots}>
      <WishArticle wish={wish} onVote={vote(wish.id)} menu={!wish.own && !pick && <ReportMenu id={wish.id} text={wish.title} />} />
      {pick && <DesignPick wish={wish} onPick={(design) => act(pickDesign(wish.id, design))} />}
      <OurAnswer wish={wish} />
      {wish.released && (
        <>
          <SettingsCard padding="sm">
            <label className="flex items-center justify-between gap-3 text-sm text-fg min-h-[24px]">
              <span>{t("publicWishes.bell")}</span>
              <Toggle checked={wish.bell ?? false} aria-label={t("publicWishes.bell")} onChange={(on) => {
                setWish({ ...wish, bell: on });
                void setWishBell(wish.id, on).then((a) => { if (!a.ok) { setWish((w) => w && { ...w, bell: !on }); sayFailed(t, a.error); } });
              }} />
            </label>
          </SettingsCard>
          {!pick && (wish.point_list.length > 0 || mayWrite) && (
            <section className="space-y-2" aria-label={t("spaces.wishes.points")}>
              <SectionHead>{t("spaces.wishes.points")}</SectionHead>
              {wish.point_list.map((p) => (
                <div key={p.id} className="rounded-xl border border-line bg-surface p-3">
                  {p.own && <p className="mb-1"><Badge>{t("publicWishes.fromYou")}</Badge></p>}
                  <div className="flex items-start gap-2">
                    <p dir="auto" className="flex-1 min-w-0 text-sm text-fg break-words">{p.text}</p>
                    {!p.own && <ReportMenu id={p.id} text={p.text} />}
                  </div>
                  <div className="mt-2"><Votes votes={p.votes} mine={p.mine} onVote={vote(p.id)} small about={p.text} /></div>
                </div>
              ))}
              {mayWrite && <NewPoint wish={wish.id} list={list} onSent={load} onChanged={reload} />}
            </section>
          )}
          <section className="space-y-2" aria-label={t("spaces.wishes.comments")}>
            <SectionHead>{t("spaces.wishes.comments")}</SectionHead>
            <Conversations comments={wish.comment_list}>
              {(c) => (
                <div className="rounded-xl border border-line bg-surface p-3">
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      {(c.own || fresh.current.has(c.id)) && (
                        <p className="mb-1 flex flex-wrap gap-1.5">
                          {c.own && <Badge>{t("publicWishes.fromYou")}</Badge>}
                          {fresh.current.has(c.id) && <Badge tone="accent">{t("publicWishes.fresh")}</Badge>}
                        </p>
                      )}
                      <p dir="auto" className="text-sm text-fg whitespace-pre-wrap break-words">{c.text}</p>
                    </div>
                    {!c.own && <ReportMenu id={c.id} text={c.text} />}
                  </div>
                  {mayWrite && (replyTo === c.id
                    ? <Compose wish={wish.id} to={c.id} list={list} onSent={async () => { await load(); setReplyTo(null); }} onCancel={() => setReplyTo(null)} onChanged={reload} />
                    : (
                      <Button variant="ghost" size="sm" className="mt-1 -ms-2 min-h-[44px]" onClick={() => setReplyTo(c.id)}>
                        <Reply size={16} className="rtl-mirror" aria-hidden="true" /> {t("spaces.wishes.answer")}
                      </Button>
                    ))}
                </div>
              )}
            </Conversations>
            {list && (mayWrite ? <Compose wish={wish.id} list={list} onSent={load} onChanged={reload} /> : <EudiGate onConfirmed={() => { void reload(); }} />)}
          </section>
        </>
      )}
    </Page>
  );
}

function NewPoint({ wish, list, onSent, onChanged }: { wish: string; list: WishList | null; onSent: () => Promise<void>; onChanged: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const { busy, error, wordIn, send } = useSending(list, onChanged);
  if (text === null) return <Button variant="secondary" onClick={() => setText("")}><Plus size={16} aria-hidden="true" /> {t("spaces.wishes.addPoint")}</Button>;
  const word = wordIn(text);
  return (
    <div className="space-y-2">
      <TextField value={text} onChange={setText} label={t("spaces.wishes.newPoint")} hint={t("spaces.wishes.noChangeAfter")} error={word} maxLength={list?.limits.point} autoFocus />
      <InlineError>{error}</InlineError>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy || !text.trim() || !!word} onClick={() => { void send({ kind: "point", wish, text: text.trim() }).then(async (ok) => { if (ok) { await onSent(); setText(null); } }); }}>{t("spaces.wishes.add")}</Button>
        <Button variant="ghost" onClick={() => setText(null)}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

/** A comment on the wish, or with `to` a reply. */
function Compose({ wish, to, list, onSent, onCancel, onChanged }: { wish: string; to?: string; list: WishList | null; onSent: () => Promise<void>; onCancel?: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const { busy, error, wordIn, send } = useSending(list, onChanged);
  const word = wordIn(text);
  const submit = () => { void send({ kind: "comment", wish, text: text.trim(), ...(to ? { to } : {}) }).then(async (ok) => { if (ok) { setText(""); await onSent(); } }); };
  const blocked = busy || !text.trim() || !!word;
  return (
    <div className={`space-y-2 ${to ? "mt-2" : ""}`}>
      <TextField form="multiline" rows={2} value={text} onChange={setText} label={t(to ? "publicWishes.yourReply" : "spaces.wishes.newComment")} error={word} maxLength={list?.limits.comment} autoFocus={!!to} />
      <InlineError>{error}</InlineError>
      {to ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={blocked} onClick={submit}>{t("spaces.wishes.send")}</Button>
          <Button variant="ghost" onClick={onCancel}>{t("common.cancel")}</Button>
        </div>
      ) : <Button variant="secondary" disabled={blocked} onClick={submit}>{t("spaces.wishes.sendComment")}</Button>}
    </div>
  );
}

function WriteSheet({ open, data, onClose, onGoTo, onSent, onChanged }: { open: boolean; data: WishList; onClose: () => void; onGoTo: (id: string) => void; onSent: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  /** JPEG data addresses, already shrunk and drawn anew: no place, no capture data. */
  const [pictures, setPictures] = useState<string[]>([]);
  const [shrinking, setShrinking] = useState(false);
  const [unread, setUnread] = useState(false);
  const { busy, error, wordIn, send } = useSending(data, onChanged);
  const same = useMemo(() => similarPublicWishes(data.wishes, title), [data, title]);
  const inTitle = wordIn(title);
  const inText = wordIn(text);

  const add = async (file: File | undefined) => {
    if (!file) return;
    setShrinking(true);
    setUnread(false);
    try {
      const picture = await compressPhotoToDataUrl(file);
      setPictures((p) => [...p, picture]);
    } catch { setUnread(true); }
    setShrinking(false);
  };
  const submit = async () => {
    const ok = await send({ kind: "wish", title: title.trim(), text: text.trim(), pictures: pictures.map((p) => p.slice(p.indexOf(",") + 1)) });
    if (!ok) return;
    setTitle(""); setText(""); setPictures([]);
    onSent();
  };

  return (
    <AdaptiveSheet open={open} onClose={onClose} ariaLabel={t("spaces.wishes.write")}>
      <div className="flex items-start justify-between gap-4">
        <DialogTitle className="text-lg font-semibold">{t("spaces.wishes.write")}</DialogTitle>
        <DialogClose asChild>
          <button type="button" aria-label={t("common.close")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-fg/10 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </DialogClose>
      </div>
      <div className="mt-3 space-y-3">
        <TextField value={title} onChange={setTitle} label={t("publicWishes.titleLabel")} error={inTitle} maxLength={data.limits.title} autoFocus />
        {same.length > 0 && (
          <section className="space-y-2" aria-label={t("spaces.wishes.existsTitle")}>
            <h3 className="text-sm font-semibold text-fg">{t("spaces.wishes.existsTitle")}</h3>
            <ul className="space-y-1.5">
              {same.map((m) => (
                <li key={m.id} className="flex items-center gap-2 rounded-lg border border-line bg-surface p-2">
                  <span dir="auto" className="flex-1 min-w-0 truncate text-sm text-fg">{m.title}</span>
                  <Button variant="ghost" size="sm" onClick={() => onGoTo(m.id)}>{t("spaces.wishes.voteThere")}</Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <TextField form="multiline" rows={4} value={text} onChange={setText} label={t("publicWishes.textLabel")} error={inText} maxLength={data.limits.text} />
        <div>
          <p className="block mb-1.5 text-sm font-medium text-fg">{t("publicWishes.pictures")}</p>
          {pictures.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {pictures.map((p, i) => (
                <div key={i} className="flex flex-col items-center gap-1">
                  <img src={p} alt="" className="w-20 h-20 rounded-lg object-cover shrink-0" />
                  <Button variant="secondary" size="sm" aria-label={t("publicWishes.removePicture", { n: i + 1 })} onClick={() => setPictures(pictures.filter((_, j) => j !== i))}>{t("day.taskPhotoRemove")}</Button>
                </div>
              ))}
            </div>
          )}
          {pictures.length < data.limits.pictures && (
            <label className="mt-2 inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl bg-surface border border-line border-dashed text-sm text-fg-muted cursor-pointer hover:text-fg focus-within:ring-2 focus-within:ring-accent">
              <Camera size={16} aria-hidden="true" />
              {t(shrinking ? "day.approvalPhotoCompressing" : pictures.length ? "publicWishes.anotherPicture" : "publicWishes.addPicture")}
              <input type="file" accept="image/*" className="sr-only" disabled={shrinking} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; void add(file); }} />
            </label>
          )}
          <InlineError>{unread ? t("publicWishes.pictureUnreadable") : null}</InlineError>
        </div>
        <NoticeBox tone="danger">{t("publicWishes.becomesPublic")}</NoticeBox>
        <InlineError>{error}</InlineError>
        <Button variant="primary" block disabled={busy || shrinking || !title.trim() || !!inTitle || !!inText} onClick={() => { void submit(); }}>{t("spaces.wishes.send")}</Button>
      </div>
    </AdaptiveSheet>
  );
}
