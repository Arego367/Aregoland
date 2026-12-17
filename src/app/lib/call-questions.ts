/**
 * Questions in a house call — the device side (556, `6 Spaces Module.md` 6.25).
 *
 * Participants ask, the others vote up, a call moderator takes them in turn.
 * The server keeps the order and enforces who may moderate
 * (`signaling-server/call-questions.js`); this module keeps what the server
 * must never have: the question key and the readable text.
 *
 * THE QUESTION KEY. One random AES-256-GCM key per call. The first device that
 * asks makes it and tells the server only its fingerprint (`keyId`, SHA-256);
 * the server takes the first claim of a call. A device without the key asks
 * the server for it, the server names up to three holders, and a holder hands
 * it over sealed under its own call sender key (`call:<spaceId>`, 6.24) — the
 * key every participant already holds to read that holder's picture and
 * sound. The receiver checks the fingerprint before it uses the key, so a
 * holder cannot slip in another one.
 *
 * ANONYMOUS. The device sends `anon: true` and the server hands no asker id on
 * for that question, to anyone (Aras 556f, Q302 A). Nothing in the sealed text
 * names the asker either.
 *
 * NOTHING IS STORED. The questions live in this object for the call and go
 * with it; no key of the local store is written.
 */

import type { SpaceCallE2EE } from "@/app/lib/space-call-manager";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

/** 5984i: the questions' numbers — the longest question the field takes (characters) and how far apart a device without the key asks again (how often: the core, at most five). */
export interface CallQaNumbers { maxChars: number; keyRequestSpacingMs: number }
let qaNumbersKnown: CallQaNumbers | null = null;
export function callQaNumbers(): CallQaNumbers {
  return (qaNumbersKnown ??= cask<CallQaNumbers>('callQaNumbers', {}));
}
/** Longest question the field takes (characters) — the core's number. */
export const CALL_QUESTION_MAX_CHARS = 500;

export type CallQuestionStatus = "pending" | "open" | "answered" | "hidden";
export type CallQuestionAction = "approve" | "reject" | "now" | "answered" | "hide" | "unhide";

interface Sealed { v: 1; iv: string; ct: string }

/** A question as the server sends it for this device. */
interface WireQuestion {
  id: string;
  sealed: Sealed;
  keyId: string;
  by: string | null;
  anon: boolean;
  mine: boolean;
  status: CallQuestionStatus;
  now: boolean;
  votes: number;
  voted: boolean;
  at: number;
}

export interface CallQuestion {
  id: string;
  /** The readable text, or null while the key is not here yet. */
  text: string | null;
  /** Device id of the asker; null for an anonymous question. */
  by: string | null;
  anon: boolean;
  mine: boolean;
  status: CallQuestionStatus;
  now: boolean;
  votes: number;
  voted: boolean;
  at: number;
}

export interface CallQuestionsView {
  /** „Fragen erst freigeben" is on for this session. */
  approval: boolean;
  questions: CallQuestion[];
  /** The last question was not taken: `too_many` or `no_line`. Cleared by the next ask. */
  refused: "too_many" | "no_line" | null;
}

export const EMPTY_CALL_QUESTIONS: CallQuestionsView = { approval: false, questions: [], refused: null };

export interface CallQuestionsDeps {
  spaceId: string;
  /** Sends one frame over the call line; false when the line is not open. */
  send: (frame: Record<string, unknown>) => boolean;
  /** Is the call line open right now? */
  lineOpen: () => boolean;
  e2ee: Pick<SpaceCallE2EE, "loadOwnKey" | "loadPeerKey">;
  onChange: (view: CallQuestionsView) => void;
}

// ── Bytes ────────────────────────────────────────────────────────────────

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function unb64(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** SHA-256 of the raw key, lowercase hex — the fingerprint the server keeps. */
export async function questionKeyId(key: Uint8Array): Promise<string> {
  return callQaKeyId(Array.from(key));
}

async function seal(keyBytes: Uint8Array, plaintext: string, aad: string): Promise<Sealed> {
  const key = await crypto.subtle.importKey("raw", new Uint8Array(keyBytes), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) },
    key, new TextEncoder().encode(plaintext),
  );
  return { v: 1, iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

async function unseal(keyBytes: Uint8Array, sealed: Sealed, aad: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new Uint8Array(keyBytes), "AES-GCM", false, ["decrypt"]);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(sealed.iv), additionalData: new TextEncoder().encode(aad) },
    key, unb64(sealed.ct),
  );
  return new TextDecoder().decode(pt);
}

// The additional data binds a sealed text to its call, so a question cannot
// be carried into another call that happens to use the same key.
const questionAad = (spaceId: string) => callQaAad(spaceId);
const keyShareAad = (spaceId: string, targetId: string) => callQaKeyAad(spaceId, targetId);

// ── The rules — on the core (4014g, `core/src/cards/house/call_questions.rs`) ──

function cask<R>(op: string, args: Record<string, unknown>): R {
  return houseRoles<R>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));
}

/** What an asked text becomes: trimmed, at most `CALL_QUESTION_MAX_CHARS`. */
export function callQaAskText(text: string): string {
  return cask('callQaAskText', { text });
}

/** The additional data of a sealed question text (binds it to its call). */
export function callQaAad(spaceId: string): string {
  return cask('callQaAad', { spaceId });
}

/** The additional data of a key share (binds it to its call and its receiver). */
export function callQaKeyAad(spaceId: string, targetId: string): string {
  return cask('callQaKeyAad', { spaceId, targetId });
}

/** The plaintext sealed for a question. */
export function callQaBody(text: string): string {
  return cask('callQaBody', { text });
}

/** The text of an opened plaintext, or null when it is no question body. */
export function callQaOpened(plain: string): string | null {
  return cask('callQaOpened', { plain });
}

/** Is this what the server sends as a question? */
export function callQaIsWire(q: unknown): boolean {
  return cask('callQaIsWire', { question: q });
}

export type CallQaRoute = "meta" | "snapshot" | "question" | "gone" | "tooMany" | "keyRequest" | "keyShare";

/** Which of the frame's paths runs, or null when the frame is not for us or not whole. */
export function callQaFrame(msg: Record<string, unknown>, spaceId: string, destroyed: boolean): CallQaRoute | null {
  return cask('callQaFrame', { msg, spaceId, destroyed });
}

/** A snapshot's questions as the device keeps them: whole ones only, one per id, in first-seen order. */
export function callQaSnapshot(questions: unknown): WireQuestion[] {
  return cask('callQaSnapshot', { questions });
}

export interface CallQaState { keyId: string | null; haveKey: boolean; claimedKeyId: string | null; outbox: number; wire: number }
export interface CallQaMetaPlan {
  approval: boolean; reset: boolean; keyId: string | null;
  key: "keep" | "drop" | "claimed"; dropClaimed: boolean; requestKey: boolean; claimNew: boolean; arrived: boolean;
}

/** What a meta frame changes, in the order the device applies it. */
export function callQaMeta(msg: Record<string, unknown>, st: CallQaState): CallQaMetaPlan {
  return cask('callQaMeta', { msg, st });
}

/** Is a key share worth opening at all? */
export function callQaShareGate(haveKey: boolean, keyId: string, current: string | null): boolean {
  return cask('callQaShareGate', { haveKey, keyId, current });
}

/** May one more share wait for its sender key? */
export function callQaSharePark(pending: number): boolean {
  return cask('callQaSharePark', { pending });
}

/** SHA-256 of the raw key, lowercase hex — the fingerprint the server keeps. */
export async function callQaKeyId(key: number[]): Promise<string> {
  return cask('callQaKeyId', { key });
}

/** Is an opened key the call's? A holder cannot slip in another one. */
export async function callQaKeyTake(key: number[], current: string | null, haveKey: boolean): Promise<boolean> {
  return cask('callQaKeyTake', { key, current, haveKey });
}

/** One more key request? At most five, only while the key is missing. */
export function callQaRequestTick(tries: number, haveKey: boolean, keyId: string | null, destroyed: boolean): boolean {
  return cask('callQaRequestTick', { tries, haveKey, keyId, destroyed });
}

/** What to do with one question's text: skip (open already), wait for the key, ask for it, or open. */
export function callQaOpenPlan(hasText: boolean, haveKey: boolean, qKeyId: unknown, keyId: string | null): "skip" | "wait" | "request" | "open" {
  return cask('callQaOpenPlan', { hasText, haveKey, qKeyId, keyId });
}

/** The sheet's view of the questions. */
export function callQaView(questions: WireQuestion[], texts: [string, string][], approval: boolean, refused: CallQuestionsView["refused"]): CallQuestionsView {
  return cask('callQaView', { questions, texts, approval, refused });
}

export type CallQaOut = "sync" | "vote" | "moderate" | "settings" | "key" | "keyRequest" | "keyShare" | "keyHave" | "ask";

/** A frame the device sends, as it goes on the line. */
export function callQaOut(kind: CallQaOut, spaceId: string, f: Record<string, unknown>): Record<string, unknown> {
  return cask('callQaOut', { kind, spaceId, f });
}

// ── The questions of one call ──────────────────────────────────────────────

export class CallQuestions {
  private readonly deps: CallQuestionsDeps;
  private approval = false;
  /** Fingerprint of the key in use, as the server says. */
  private keyId: string | null = null;
  /** The key, once we made it or opened a share whose fingerprint matched. */
  private key: Uint8Array | null = null;
  /** A key we made and claimed, until the server's answer says whose won. */
  private claimed: { key: Uint8Array; keyId: string } | null = null;
  private wire = new Map<string, WireQuestion>();
  private texts = new Map<string, string>();
  /** Questions typed before the key was here — sent once it is. */
  private outbox: { text: string; anon: boolean }[] = [];
  /** Key shares whose sender key has not arrived yet. */
  private pendingShares: { fromId: string; keyId: string; sealed: Sealed }[] = [];
  private requestTimer: ReturnType<typeof setTimeout> | null = null;
  private requestTries = 0;
  private refused: CallQuestionsView["refused"] = null;
  private myDeviceId: string;
  private destroyed = false;

  constructor(deps: CallQuestionsDeps, myDeviceId: string) {
    this.deps = deps;
    this.myDeviceId = myDeviceId;
  }

  /** Ask the server for the whole state — after every (re)join. */
  sync(): void {
    this.deps.send(callQaOut("sync", this.deps.spaceId, {}));
  }

  /**
   * Ask a question. False when it could not go out (no line); the caller
   * keeps the text in the field then. Before the key is here the question
   * waits in the outbox and goes as soon as it is.
   */
  async ask(text: string, anon: boolean): Promise<boolean> {
    const t = callQaAskText(text);
    // 5984i: what an asked question does is the core's (`callQaAskPlan`).
    const plan = callQaAskPlan({ text: !!t, key: !!(this.key && this.keyId), line: this.deps.lineOpen(), keyId: this.keyId !== null });
    if (plan === "none") return false;
    this.refused = null;
    if (plan === "send") return this.sendQuestion(t, anon);
    if (plan === "noLine") {
      this.refused = "no_line";
      this.emit();
      return false;
    }
    this.outbox.push({ text: t, anon });
    if (plan === "claim") await this.claimNewKey();
    else this.requestKey();
    return true;
  }

  vote(id: string, on: boolean): void {
    this.deps.send(callQaOut("vote", this.deps.spaceId, { id, on }));
  }

  moderate(id: string, action: CallQuestionAction): void {
    this.deps.send(callQaOut("moderate", this.deps.spaceId, { id, action }));
  }

  setApproval(on: boolean): void {
    this.deps.send(callQaOut("settings", this.deps.spaceId, { approval: on }));
  }

  /** A call sender key arrived or changed — a waiting key share may open now. */
  onKeysChanged(): void {
    if (!callQaGate({ what: "shares", pending: this.pendingShares.length })) return;
    const shares = this.pendingShares;
    this.pendingShares = [];
    for (const s of shares) void this.openShare(s.fromId, s.keyId, s.sealed);
  }

  view(): CallQuestionsView {
    return callQaView([...this.wire.values()], [...this.texts], this.approval, this.refused);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.requestTimer) clearTimeout(this.requestTimer);
    this.requestTimer = null;
    this.wire.clear();
    this.texts.clear();
    this.outbox = [];
    this.pendingShares = [];
    this.key = null;
  }

  /** One `space_call_qa_*` frame from the server. */
  handleFrame(msg: Record<string, unknown>): void {
    switch (callQaFrame(msg, this.deps.spaceId, this.destroyed)) {
      case "meta":
        void this.applyMeta(msg);
        return;
      case "snapshot": {
        this.wire = new Map(callQaSnapshot(msg.questions).map((q) => [q.id, q]));
        for (const id of [...this.texts.keys()]) if (!this.wire.has(id)) this.texts.delete(id);
        void this.openAll();
        this.emit();
        return;
      }
      case "question": {
        const q = msg.question as WireQuestion;
        this.wire.set(q.id, q);
        void this.openOne(q);
        this.emit();
        return;
      }
      case "gone":
        this.wire.delete(msg.id as string);
        this.texts.delete(msg.id as string);
        this.emit();
        return;
      case "tooMany":
        this.refused = "too_many";
        this.emit();
        return;
      case "keyRequest":
        void this.shareKey(msg.fromId as string);
        return;
      case "keyShare":
        void this.openShare(msg.fromId as string, msg.keyId as string, msg.sealed as Sealed);
        return;
    }
  }

  // ── Inside ───────────────────────────────────────────────────────────

  private emit(): void {
    if (!this.destroyed) this.deps.onChange(this.view());
  }

  private async applyMeta(msg: Record<string, unknown>): Promise<void> {
    const plan = callQaMeta(msg, {
      keyId: this.keyId, haveKey: !!this.key, claimedKeyId: this.claimed?.keyId ?? null,
      outbox: this.outbox.length, wire: this.wire.size,
    });
    this.approval = plan.approval;
    if (plan.reset) {
      // Nobody in the call could open the questions any more; they are gone.
      this.wire.clear();
      this.texts.clear();
    }
    if (plan.key === "drop") this.key = null;
    if (plan.key === "claimed" && this.claimed) this.key = this.claimed.key;
    this.keyId = plan.keyId;
    if (plan.dropClaimed) this.claimed = null;
    if (plan.requestKey) this.requestKey();
    if (plan.claimNew) await this.claimNewKey();
    if (plan.arrived && this.key) await this.keyArrived();
    this.emit();
  }

  private async claimNewKey(): Promise<void> {
    // 6540: a claim still unconfirmed when a meta says „no key in use" never
    // reached the one who sent that meta (a house call: it went to our server
    // before the server seated this line, and only the node took it) — claim
    // the same key again; a claim of the key in use is taken as a holder's.
    if (this.claimed) {
      this.deps.send(callQaOut("key", this.deps.spaceId, { keyId: this.claimed.keyId }));
      return;
    }
    if (!callQaGate({ what: "claim", claimed: !!this.claimed })) return;
    const key = crypto.getRandomValues(new Uint8Array(32));
    const keyId = await questionKeyId(key);
    this.claimed = { key, keyId };
    this.deps.send(callQaOut("key", this.deps.spaceId, { keyId }));
  }

  private requestKey(): void {
    if (!callQaGate({ what: "request", timer: !!this.requestTimer, key: !!this.key })) return;
    this.requestTries = 0;
    const tick = () => {
      this.requestTimer = null;
      if (!callQaRequestTick(this.requestTries, !!this.key, this.keyId, this.destroyed)) return;
      this.requestTries += 1;
      this.deps.send(callQaOut("keyRequest", this.deps.spaceId, {}));
      this.requestTimer = setTimeout(tick, callQaNumbers().keyRequestSpacingMs);
    };
    tick();
  }

  private async shareKey(targetId: string): Promise<void> {
    if (!this.key || !this.keyId || !callQaGate({ what: "share", key: !!this.key, keyId: !!this.keyId })) return;
    const own = await this.deps.e2ee.loadOwnKey().catch(() => null);
    if (!own) return;
    const sealed = await seal(own, b64(this.key), keyShareAad(this.deps.spaceId, targetId));
    this.deps.send(callQaOut("keyShare", this.deps.spaceId, { targetId, sealed }));
  }

  private async openShare(fromId: string, keyId: string, sealed: Sealed): Promise<void> {
    if (!callQaShareGate(!!this.key, keyId, this.keyId)) return;
    const peer = await this.deps.e2ee.loadPeerKey(fromId).catch(() => null);
    if (!peer) {
      // The holder's sender key is still on its way — try again when it lands.
      if (callQaSharePark(this.pendingShares.length)) this.pendingShares.push({ fromId, keyId, sealed });
      return;
    }
    let key: Uint8Array;
    try { key = unb64(await unseal(peer, sealed, keyShareAad(this.deps.spaceId, this.myDeviceId))); }
    catch {
      if (callQaSharePark(this.pendingShares.length)) this.pendingShares.push({ fromId, keyId, sealed });
      return;
    }
    // A holder cannot slip in another key: the fingerprint must be the server's.
    if (!(await callQaKeyTake(Array.from(key), this.keyId, !!this.key))) return;
    this.key = key;
    this.deps.send(callQaOut("keyHave", this.deps.spaceId, { keyId }));
    await this.keyArrived();
    this.emit();
  }

  private async keyArrived(): Promise<void> {
    if (this.requestTimer) { clearTimeout(this.requestTimer); this.requestTimer = null; }
    const waiting = this.outbox;
    this.outbox = [];
    for (const q of waiting) await this.sendQuestion(q.text, q.anon);
    await this.openAll();
  }

  private async sendQuestion(text: string, anon: boolean): Promise<boolean> {
    if (!this.key || !this.keyId || !callQaGate({ what: "send", key: !!this.key, keyId: !!this.keyId })) return false;
    const sealed = await seal(this.key, callQaBody(text), questionAad(this.deps.spaceId));
    const ok = this.deps.send(callQaOut("ask", this.deps.spaceId, { keyId: this.keyId, sealed, anon }));
    if (!ok) { this.refused = "no_line"; this.emit(); }
    return ok;
  }

  private async openAll(): Promise<void> {
    let opened = false;
    for (const q of this.wire.values()) if (await this.openOne(q, false)) opened = true;
    if (opened) this.emit();
  }

  /** Open one question's text if the key is here. True when a new text opened. */
  private async openOne(q: WireQuestion, emit = true): Promise<boolean> {
    const plan = callQaOpenPlan(this.texts.has(q.id), !!this.key, q.keyId, this.keyId);
    if (plan !== "open") {
      if (plan === "request") this.requestKey();
      return false;
    }
    let text: string | null;
    try { text = callQaOpened(await unseal(this.key!, q.sealed, questionAad(this.deps.spaceId))); } catch { return false; }
    if (text === null) return false;
    this.texts.set(q.id, text);
    if (emit) this.emit();
    return true;
  }
}

// ── 5984i: the class's own gates ─────────────────────────────────────────

/**
 * What an asked question does: nothing for an empty text; sent when the key
 * is here; refused without a line; else it waits in the outbox while a key
 * is claimed (none in use yet) or asked for.
 */
export function callQaAskPlan(s: { text: boolean; key: boolean; line: boolean; keyId: boolean }): "none" | "send" | "noLine" | "claim" | "request" {
  return cask('callQaAskPlan', { s });
}

/**
 * The class's gates: `request` — the key is asked for only when no ask runs
 * and no key is here; `claim` — a new key only when none is claimed;
 * `share` and `send` — only with the key and its fingerprint; `shares` —
 * waiting key shares are tried again only when some wait.
 */
export function callQaGate(s: { what: string; timer?: boolean; key?: boolean; keyId?: boolean; claimed?: boolean; pending?: number }): boolean {
  return cask('callQaGate', { s });
}

// ── Order and counts — what the sheet shows ─────────────────────────────────

/** The sheet's sections: open sorted (pin first, then votes, then oldest), and the folds. */
export function sortCallQuestions(list: CallQuestion[]): { pending: CallQuestion[]; open: CallQuestion[]; answered: CallQuestion[]; hidden: CallQuestion[] } {
  return cask('sortCallQuestions', { list });
}

/** The number on the „Fragen" button: open ones, for a moderator the waiting ones too (556g). */
export function callQuestionsBadgeCount(list: CallQuestion[], isModerator: boolean): number {
  return cask('callQuestionsBadgeCount', { list, isModerator });
}
