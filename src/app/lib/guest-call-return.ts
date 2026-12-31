/**
 * 5530hp — A GUEST'S WAY BACK INTO A HOUSE CALL (card 6.25, designer order
 * 5530hp): his app started anew while the call goes on without him.
 *
 * A guest has no house here, so nothing but the ring ever told this device of
 * the call. Once he is in it, the device keeps for this ONE call: its id, the
 * house's name, who invited him, voice or video, the node's address and which
 * of his identities was invited. Nobody else's name, no key. It goes when he
 * hangs up, is removed, or the call is over.
 *
 * With that kept, the app asks: does the call run and does my seat stand? The
 * house's node answers over the guest line, our server over `/space-call/
 * <house>/info` (until the cut); both only to a device that holds a seat. Only
 * a yes shows the card in the chat with the inviter and the line in Menschen,
 * and it is asked again all the while, so both go with the call. No answer
 * shows nothing. The app never joins by itself.
 */
import { useSyncExternalStore } from "react";
import { deliveryFanOut } from "@/app/lib/delivery-targets";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { loadPersistedChats } from "@/app/lib/chats";
import { guestSeatAtNode } from "@/app/lib/house-call-line";
import { closeGuestLine, guestLineRefused, openGuestLine, readHouseDoor, type HouseDoor } from "@/app/lib/house-line";
import { ownIdentityForDevice, sessionTokenOfOwnDevice } from "@/app/lib/identities/haus-identity";
import { dropLocal, localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { shouldDropIncomingFrom } from "@/app/lib/menschen-unknown";
import { apiUrl } from "@/app/lib/server-base";
import type { CallMediaType } from "@/app/lib/space-call-manager";
import { loadSpaces } from "@/app/lib/spaces-domain";

const KEPT = localKey("aregoland_guest_call", {
  stays: "device",
  why: "Der Haus-Anruf, in dem DIESES Gerät gerade als Gast sitzt: Kennung, Hausname, wer eingeladen hat, Sprache oder Video, Adresse des Knotens, eingeladene eigene Kennung. Nur der Platz dieses Geräts; weg, sobald der Anruf vorbei ist.",
});

export interface GuestCall {
  callId: string;
  houseName: string;
  /** The device that rang. */
  inviter: string;
  callType: CallMediaType;
  door?: HouseDoor;
  /** The own device id the ring came to. */
  me: string;
  /** Last time it was known to run (ms). */
  at: number;
}

/** What the card shows. */
export interface GuestCallReturn {
  call: GuestCall;
  /** Over at the moment he tapped: the card says so until he leaves the chat. */
  ended: boolean;
  /** The question before a join is out. */
  checking: boolean;
  refusal: string | null;
}

/** A yes older than this shows nothing any more. */
const RUNS_FOR_MS = 45_000;
const ASK_EVERY_MS = 15_000;
/** At the start the lines come up one after the other: asked sooner. */
const ASK_AGAIN_SOON_MS = 3_000;
const SOON_TRIES = 6;
const FETCH_WAIT_MS = 4_000;
/** Nobody answered for this long: whatever ran then is over. */
const KEEP_MS = 12 * 60 * 60_000;

let shown: GuestCallReturn | null = null;
/** He is in it on this page. */
let here = false;
let runsAt = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let soon = 0;
let started = false;
let asking = false;
const listeners = new Set<() => void>();

function show(next: GuestCallReturn | null): void {
  if (shown === next) return;
  shown = next;
  for (const l of listeners) l();
}

export function keptGuestCall(): GuestCall | null {
  const raw = readLocal(KEPT);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as GuestCall;
    const text = (v: unknown) => typeof v === "string" && v.length > 0;
    if (!text(c.callId) || !text(c.inviter) || !text(c.me) || typeof c.at !== "number") return null;
    return { ...c, houseName: String(c.houseName ?? ""), callType: c.callType === "video" ? "video" : "audio", door: readHouseDoor(c.door) ?? undefined };
  } catch { return null; }
}

/** He is in the call: keep it for the way back. */
export function noteGuestCall(call: Omit<GuestCall, "at">): void {
  writeLocal(KEPT, JSON.stringify({ ...call, at: Date.now() }));
}

/** He hung up, was removed, or the call is over: nothing of it stays. */
export function forgetGuestCall(): void {
  const was = keptGuestCall();
  runsAt = 0;
  if (was) {
    dropLocal(KEPT);
    if (!here) closeGuestLine(was.callId);
  }
  if (!shown?.ended) show(null);
}

/** This page joins or leaves the call (its own line and card rest meanwhile). */
export function setGuestCallHere(on: boolean): void {
  here = on;
  runsAt = 0;
  if (on) { stop(); show(null); return; }
  soon = 0;
  if (started) plan(ASK_AGAIN_SOON_MS);
}

/** May this call still be shown: the inviter stands in Menschen, not blocked, and the house is not mine by now. null: not readable yet. */
function stillMine(c: GuestCall): boolean | null {
  if (!ownIdentityForDevice(c.me) || loadPersistedChats().length === 0) return null;
  if (loadSpaces().some((s) => s.id === c.callId)) return false;
  return !!inviterChat(c.inviter) && !shouldDropIncomingFrom(c.inviter, c.me);
}

/** The 1:1 chat with the person who invited me — also when they rang from another device of theirs. */
export function inviterChat(inviter: string) {
  const chats = loadPersistedChats().filter((c) => !c.isGroup);
  const is = (id: string) => chats.find((c) => c.id === id || c.peerId === id);
  const direct = is(inviter);
  if (direct) return direct;
  for (const id of deliveryFanOut([inviter])) { const hit = is(id); if (hit) return hit; }
  return undefined;
}

type Said = "runs" | "here" | "over" | "unknown";

async function askServer(c: GuestCall): Promise<Said> {
  const token = sessionTokenOfOwnDevice(c.me);
  if (!token) return "unknown";
  const stop = new AbortController();
  const limit = setTimeout(() => stop.abort(), FETCH_WAIT_MS);
  try {
    const res = await fetch(apiUrl(`/space-call/${encodeURIComponent(c.callId)}/info`), { headers: { "x-session-token": token }, signal: stop.signal });
    if (res.status === 404) return "over";
    if (!res.ok) return "unknown";
    return (await res.json() as { inCall?: boolean }).inCall ? "here" : "runs";
  } catch { return "unknown"; } finally { clearTimeout(limit); }
}

async function askNode(c: GuestCall): Promise<Said> {
  if (!c.door) return "over";
  openGuestLine(c.callId, c.me, c.door);
  if (guestLineRefused(c.callId)) return "over";
  const said = await guestSeatAtNode(c.callId);
  if (said) return said.inCall ? "here" : "runs";
  return guestLineRefused(c.callId) ? "over" : "unknown";
}

/** Either yes counts; „over" only when both say so. „here": another page of this device sits in it. */
export async function askGuestCall(c: GuestCall): Promise<Said> {
  const said = await Promise.all([askServer(c), askNode(c)]);
  if (said.includes("here")) return "here";
  if (said.includes("runs")) return "runs";
  return said.every((s) => s === "over") ? "over" : "unknown";
}

function stop(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}

function plan(ms: number): void {
  stop();
  timer = setTimeout(() => { timer = null; void round(); }, ms);
}

async function round(): Promise<void> {
  if (here || asking) return;
  const c = keptGuestCall();
  if (!c) { if (!shown?.ended) show(null); return; }
  const mine = stillMine(c);
  if (Date.now() - c.at > KEEP_MS || mine === false) { forgetGuestCall(); return; }
  if (mine === null) { show(null); plan(ASK_EVERY_MS); return; }
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return; // asked again when seen
  asking = true;
  const said = await askGuestCall(c).catch(() => "unknown" as const);
  asking = false;
  const now = keptGuestCall();
  if (here || now?.callId !== c.callId) return;
  if (said === "over") {
    logDiag("connection", "guest-call:over", shortId(c.callId));
    forgetGuestCall();
    return;
  }
  if (said === "runs") {
    if (!runsAt) logDiag("connection", "guest-call:runs", shortId(c.callId));
    runsAt = Date.now();
    writeLocal(KEPT, JSON.stringify({ ...now, at: runsAt }));
    if (shown?.call.callId !== c.callId || shown.ended) show({ call: now, ended: false, checking: false, refusal: null });
  } else {
    if (said === "here") runsAt = 0;
    if (Date.now() - runsAt > RUNS_FOR_MS && !shown?.checking) show(null);
  }
  soon += 1;
  plan(said === "unknown" && soon < SOON_TRIES ? ASK_AGAIN_SOON_MS : ASK_EVERY_MS);
}

/** Begins asking for a call kept from before this start. */
export function startGuestCallReturn(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const again = () => { if (!here && keptGuestCall()) { soon = 0; plan(0); } };
  window.addEventListener("online", again);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") again(); });
  again();
}

/** The call the card shows, or null. */
export function guestCallReturn(): GuestCallReturn | null {
  return shown;
}

export function useGuestCallReturn(): GuestCallReturn | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, guestCallReturn);
}

/** The reason a join failed, in the card's line. */
export function setGuestCallRefusal(text: string | null): void {
  if (shown && !shown.ended) show({ ...shown, checking: false, refusal: text });
}

/** Asks once more right before the join; false = over, and the card says so. */
export async function guestCallStillRuns(): Promise<boolean> {
  if (!shown || shown.ended || shown.checking) return false;
  const c = shown.call;
  show({ ...shown, checking: true, refusal: null });
  const said = await askGuestCall(c).catch(() => "unknown" as const);
  if (said === "over") { endGuestCallReturn(c); return false; }
  if (shown?.call.callId !== c.callId) return false;
  show({ ...shown, checking: false });
  return true;
}

function endGuestCallReturn(c: GuestCall): void {
  forgetGuestCall();
  show({ call: c, ended: true, checking: false, refusal: null });
}

/** The join brought no answer: over by now, or a line of the card (`failed`) and he can try again. */
export async function guestJoinUnanswered(c: GuestCall, failed: string): Promise<void> {
  const said = await askGuestCall(c).catch(() => "unknown" as const);
  if (here) return;
  if (said === "over") { endGuestCallReturn(c); return; }
  show({ call: c, ended: false, checking: false, refusal: failed });
  runsAt = Date.now();
  plan(ASK_EVERY_MS);
}

/** The chat was left: a card that only said „over" goes. */
export function leaveEndedGuestCall(): void {
  if (shown?.ended) show(null);
}
