/**
 * The wishes for Aregoland in the app (7240, plan 7238): what people wish for
 * from us. Not the wishes of a house (space-wishes.ts, card 6.135) — those live
 * on the members' devices; these are public and live on our server
 * (signaling-server/public-wishes.js), which decides everything: who may
 * write, what is public, what counts.
 *
 * NOTHING IS KEPT ON THE DEVICE. The list, the words that may not be written
 * and the news are fetched and forgotten; what a person types stands in the
 * field until it is sent.
 *
 * NOT A ROW IN `DELIVERY_RULES`: like the support message (support-message.ts)
 * this goes to our own server, by the person's own tap, and they see the answer.
 * The session token goes as a header; the server knows a person here only by an
 * AL-ID of its own and never shows or hands it out. Pictures are shrunk and
 * drawn anew first (`compressPhotoToDataUrl`), so place and capture data stay
 * on the device.
 *
 * THE FRAME IS ONLY A KNOCK: `public_wish_news` makes this device ask with its
 * own session, its content is never taken (like `support_reply`).
 */
import { useSyncExternalStore } from "react";
import { getSessionToken } from "@/app/auth/session-token";
import i18n from "@/i18n/i18n";
import { showAppToast } from "@/app/lib/app-toast";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import { picking, type PublicWish, type PublicWishDetail, type PublicWishSort } from "@/app/lib/public-wishes-types";
import type { WishVote } from "@/app/lib/space-wishes";

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";
const TIMEOUT_MS = 20_000;
/** A wish with six pictures on a slow line. */
const WRITE_TIMEOUT_MS = 120_000;

// ── Asking the server ───────────────────────────────────────────────────────

/** A listed word in a text: how it stands there, and Aras' reason (a known kind or his own sentence). */
export interface WordRefusal { word: string; reason: string }

export type WishAnswer<T> = { ok: true; value: T } | { ok: false; error: string; word?: WordRefusal };

async function ask<T>(method: "GET" | "POST", path: string, body?: unknown, timeout = TIMEOUT_MS): Promise<WishAnswer<T>> {
  const token = getSessionToken();
  if (!token) return { ok: false, error: "offline" };
  try {
    const res = await fetch(`${BASE}/public-wishes/${path}`, {
      method,
      headers: { "x-session-token": token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const said = (await res.json().catch(() => null)) as (T & { error?: string; word?: string; reason?: string }) | null;
    if (res.ok && said) return { ok: true, value: said };
    const error = said?.error ?? `http_${res.status}`;
    return { ok: false, error, ...(error === "word" ? { word: { word: said?.word ?? "", reason: said?.reason ?? "" } } : {}) };
  } catch {
    return { ok: false, error: "offline" };
  }
}

export interface WishLimits { title: number; text: number; point: number; comment: number; pictures: number }

export interface WishList {
  /** Confirmed with EUDI, as the server knows it. */
  may_write: boolean;
  limits: WishLimits;
  /** The listed words with their reasons — what the check while typing needs. */
  words: WordRefusal[];
  wishes: PublicWish[];
}

export const fetchWishes = (): Promise<WishAnswer<WishList>> => ask("GET", "list");
export const fetchWish = (id: string): Promise<WishAnswer<{ wish: PublicWishDetail }>> => ask("GET", `wish/${id}`);
/** `null` takes the vote back; the answer is the wish as it stands now. */
export const voteWish = (id: string, vote: WishVote | null): Promise<WishAnswer<{ wish: PublicWishDetail }>> => ask("POST", "vote", { id, vote });
export const pickDesign = (id: string, design: string | null): Promise<WishAnswer<{ wish: PublicWishDetail }>> => ask("POST", "pick", { id, design });
export const setWishBell = (id: string, on: boolean): Promise<WishAnswer<unknown>> => ask("POST", "bell", { id, on });
export const reportWish = (id: string, offence: "insult" | "spam"): Promise<WishAnswer<unknown>> => ask("POST", "report", { id, offence });

export type WishText =
  | { kind: "wish"; title: string; text: string; /** JPEG, base64. */ pictures: string[] }
  | { kind: "point"; wish: string; text: string }
  | { kind: "comment"; wish: string; text: string; /** The comment it answers. */ to?: string };

/** The id of one sending: the same text tried again keeps it, so it never stands there twice. */
export const newWishRequest = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export const sendWishText = (what: WishText, request: string): Promise<WishAnswer<{ id: string }>> => ask("POST", "write", { ...what, request }, WRITE_TIMEOUT_MS);

// ── Pictures ────────────────────────────────────────────────────────────────

/** The last pictures shown, as object addresses; the oldest go. A failed one is asked again next time. */
const PICTURES_HELD = 60;
const pictures = new Map<string, Promise<string | null>>();

/**
 * A wish's picture as an address for `<img>`. Fetched with the session: an
 * unreleased wish's picture is given only to the person who wrote it.
 */
export function wishPicture(id: string): Promise<string | null> {
  const held = pictures.get(id);
  if (held) return held;
  const run = (async () => {
    const token = getSessionToken();
    try {
      const res = await fetch(`${BASE}/public-wishes/picture/${id}`, { headers: token ? { "x-session-token": token } : {}, signal: AbortSignal.timeout(TIMEOUT_MS) });
      return res.ok ? URL.createObjectURL(await res.blob()) : null;
    } catch {
      return null;
    }
  })();
  pictures.set(id, run);
  void run.then((url) => { if (!url) pictures.delete(id); });
  for (const [old, address] of pictures) {
    if (pictures.size <= PICTURES_HELD) break;
    pictures.delete(old);
    // Later, so a picture still on the screen has long been drawn.
    void address.then((url) => { if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000); });
  }
  return run;
}

// ── Rules, in the core (core/src/cards/app/public_wishes.rs) ────────────────

/** Half of a surrogate pair cannot cross into the core as text. */
const whole = (s: string): string => s.replace(/\p{Cs}/gu, "");

const wishesAsk = <T,>(question: Record<string, unknown>): T => queryCard<T>(CoreCard.App, { publicWishes: question });

const rows = (list: readonly PublicWish[]) => list.map((w) => ({
  title: whole(w.title), text: whole(w.text), state: w.state, pick: picking(w), released: w.released, ja: w.votes?.ja ?? 0, nein: w.votes?.nein ?? 0,
}));

/** The first listed word in a text, by the same rules the server applies. */
export function listedWordIn(text: string, words: readonly WordRefusal[]): WordRefusal | null {
  if (!text.trim() || !words.length) return null;
  const hit = wishesAsk<{ index: number; written: string } | null>({ q: "word", text: whole(text), words: words.map((w) => w.word) });
  return hit && { word: hit.written, reason: words[hit.index].reason };
}

export function shownWishes(list: readonly PublicWish[], view: { search: string; sort: PublicWishSort; rejected: boolean }): PublicWish[] {
  return wishesAsk<number[]>({ q: "list", rows: rows(list), ...view, search: whole(view.search) }).map((i) => list[i]);
}

/** „Gibt es das schon?“ for a typed title. */
export function similarPublicWishes(list: readonly PublicWish[], typed: string): PublicWish[] {
  return wishesAsk<number[]>({ q: "similar", rows: rows(list), typed: whole(typed) }).map((i) => list[i]);
}

// ── News ────────────────────────────────────────────────────────────────────

type NewsKind = "comment" | "comment_other" | "reply" | "answer" | "answer_other" | "public";
/** The sentence per kind. No key ends in `_other`: that names a counted form. */
const NEWS_TEXT: Record<NewsKind, string> = {
  comment: "news_comment", comment_other: "news_commentElsewhere", reply: "news_reply",
  answer: "news_answer", answer_other: "news_answerElsewhere", public: "news_public",
};

interface WishNews {
  /** Aras has opened the wishes; before that the row in Hilfe is not there. */
  open: boolean;
  /** Wishes with something new. */
  unread: number;
}

let news: WishNews = { open: false, unread: 0 };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** Whether the wishes are open, and how many hold something new. */
export function usePublicWishNews(): WishNews {
  return useSyncExternalStore(subscribe, () => news, () => news);
}

/** Fired when something new came — an open list or wish loads again. */
export const PUBLIC_WISH_NEWS_EVENT = "aregoland-public-wish-news";
/** Opens a wish from anywhere: App.tsx switches to Hilfe, HelpScreen to the wishes, the tab to the wish. */
export const OPEN_PUBLIC_WISH_EVENT = "aregoland-open-public-wish";

let wanted: string | null = null;
/** The wish to open, taken once by the wishes tab. */
export function takeWantedWish(): string | null {
  const id = wanted;
  wanted = null;
  return id;
}
export function openPublicWish(id: string): void {
  wanted = id;
  window.dispatchEvent(new CustomEvent(OPEN_PUBLIC_WISH_EVENT));
}

/** The wish on the screen: its news stands there already and needs no notice. */
let onScreen: string | null = null;
export function setWishOnScreen(id: string | null): void {
  onScreen = id;
}

/**
 * After a login, at every knock and when Hilfe opens: is there something new?
 * Each piece is told once per person (the server marks it), and a tap opens the wish.
 */
export async function checkPublicWishNews(): Promise<void> {
  const a = await ask<WishNews & { told?: { wish: string; kind: NewsKind; title: string }[] }>("GET", "state");
  if (!a.ok) return;
  const told = a.value.told ?? [];
  news = { open: a.value.open, unread: a.value.unread ?? 0 };
  for (const fn of listeners) fn();
  if (told.length) window.dispatchEvent(new CustomEvent(PUBLIC_WISH_NEWS_EVENT));
  for (const n of told) {
    if (n.wish === onScreen) continue;
    showAppToast({ text: i18n.t(`publicWishes.${NEWS_TEXT[n.kind]}`, { wish: n.title }), type: "info", onClick: () => openPublicWish(n.wish) });
  }
}

/** The wish was opened: nothing in it is new any more. */
export async function markWishSeen(id: string): Promise<void> {
  if ((await ask("POST", "seen", { id })).ok) await checkPublicWishNews();
}
