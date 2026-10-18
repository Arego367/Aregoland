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

/** Longest question the field takes (characters). */
export const CALL_QUESTION_MAX_CHARS = 500;
/** How often a device without the key asks again, and how far apart. */
const KEY_REQUEST_TRIES = 5;
const KEY_REQUEST_SPACING_MS = 4000;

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
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(key)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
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
const questionAad = (spaceId: string) => `call-question|${spaceId}`;
const keyShareAad = (spaceId: string, targetId: string) => `call-question-key|${spaceId}|${targetId}`;

function isWireQuestion(q: unknown): q is WireQuestion {
  if (!q || typeof q !== "object") return false;
  const o = q as Record<string, unknown>;
  return typeof o.id === "string" && !!o.sealed && typeof o.sealed === "object"
    && typeof o.status === "string" && typeof o.votes === "number";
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
    this.deps.send({ type: "space_call_qa_sync", spaceId: this.deps.spaceId });
  }

  /**
   * Ask a question. False when it could not go out (no line); the caller
   * keeps the text in the field then. Before the key is here the question
   * waits in the outbox and goes as soon as it is.
   */
  async ask(text: string, anon: boolean): Promise<boolean> {
    const t = text.trim().slice(0, CALL_QUESTION_MAX_CHARS);
    if (!t) return false;
    this.refused = null;
    if (this.key && this.keyId) return this.sendQuestion(t, anon);
    if (!this.deps.lineOpen()) {
      this.refused = "no_line";
      this.emit();
      return false;
    }
    this.outbox.push({ text: t, anon });
    if (this.keyId === null) await this.claimNewKey();
    else this.requestKey();
    return true;
  }

  vote(id: string, on: boolean): void {
    this.deps.send({ type: "space_call_qa_vote", spaceId: this.deps.spaceId, id, on });
  }

  moderate(id: string, action: CallQuestionAction): void {
    this.deps.send({ type: "space_call_qa_moderate", spaceId: this.deps.spaceId, id, action });
  }

  setApproval(on: boolean): void {
    this.deps.send({ type: "space_call_qa_settings", spaceId: this.deps.spaceId, approval: on });
  }

  /** A call sender key arrived or changed — a waiting key share may open now. */
  onKeysChanged(): void {
    if (this.pendingShares.length === 0) return;
    const shares = this.pendingShares;
    this.pendingShares = [];
    for (const s of shares) void this.openShare(s.fromId, s.keyId, s.sealed);
  }

  view(): CallQuestionsView {
    const questions: CallQuestion[] = [];
    for (const q of this.wire.values()) {
      questions.push({
        id: q.id, text: this.texts.get(q.id) ?? null, by: q.by, anon: q.anon, mine: q.mine,
        status: q.status, now: q.now, votes: q.votes, voted: q.voted, at: q.at,
      });
    }
    return { approval: this.approval, questions, refused: this.refused };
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
    if (this.destroyed || msg.spaceId !== this.deps.spaceId) return;
    switch (msg.type) {
      case "space_call_qa_meta":
        void this.applyMeta(msg);
        return;
      case "space_call_qa_snapshot": {
        this.wire.clear();
        const list = Array.isArray(msg.questions) ? msg.questions : [];
        for (const q of list) if (isWireQuestion(q)) this.wire.set(q.id, q);
        for (const id of [...this.texts.keys()]) if (!this.wire.has(id)) this.texts.delete(id);
        void this.openAll();
        this.emit();
        return;
      }
      case "space_call_qa_question":
        if (isWireQuestion(msg.question)) {
          this.wire.set(msg.question.id, msg.question);
          void this.openOne(msg.question);
          this.emit();
        }
        return;
      case "space_call_qa_gone":
        if (typeof msg.id === "string") {
          this.wire.delete(msg.id);
          this.texts.delete(msg.id);
          this.emit();
        }
        return;
      case "space_call_qa_refused":
        if (msg.reason === "too_many") { this.refused = "too_many"; this.emit(); }
        return;
      case "space_call_qa_key_request":
        if (typeof msg.fromId === "string") void this.shareKey(msg.fromId);
        return;
      case "space_call_qa_key_share":
        if (typeof msg.fromId === "string" && typeof msg.keyId === "string" && msg.sealed && typeof msg.sealed === "object") {
          void this.openShare(msg.fromId, msg.keyId, msg.sealed as Sealed);
        }
        return;
    }
  }

  // ── Inside ───────────────────────────────────────────────────────────

  private emit(): void {
    if (!this.destroyed) this.deps.onChange(this.view());
  }

  private async applyMeta(msg: Record<string, unknown>): Promise<void> {
    this.approval = msg.approval === true;
    const keyId = typeof msg.keyId === "string" ? msg.keyId : null;
    if (msg.reset === true) {
      // Nobody in the call could open the questions any more; they are gone.
      this.wire.clear();
      this.texts.clear();
      this.key = null;
    }
    if (keyId !== this.keyId) this.key = null;
    this.keyId = keyId;
    if (keyId && this.claimed?.keyId === keyId) this.key = this.claimed.key;
    if (keyId && this.claimed && this.claimed.keyId !== keyId) this.claimed = null;
    if (keyId && !this.key && (this.outbox.length > 0 || this.wire.size > 0)) this.requestKey();
    if (!keyId && this.outbox.length > 0) await this.claimNewKey();
    if (this.key) await this.keyArrived();
    this.emit();
  }

  private async claimNewKey(): Promise<void> {
    if (this.claimed) return;
    const key = crypto.getRandomValues(new Uint8Array(32));
    const keyId = await questionKeyId(key);
    this.claimed = { key, keyId };
    this.deps.send({ type: "space_call_qa_key", spaceId: this.deps.spaceId, keyId });
  }

  private requestKey(): void {
    if (this.requestTimer || this.key) return;
    this.requestTries = 0;
    const tick = () => {
      this.requestTimer = null;
      if (this.destroyed || this.key || !this.keyId) return;
      if (this.requestTries >= KEY_REQUEST_TRIES) return;
      this.requestTries += 1;
      this.deps.send({ type: "space_call_qa_key_request", spaceId: this.deps.spaceId });
      this.requestTimer = setTimeout(tick, KEY_REQUEST_SPACING_MS);
    };
    tick();
  }

  private async shareKey(targetId: string): Promise<void> {
    if (!this.key || !this.keyId) return;
    const own = await this.deps.e2ee.loadOwnKey().catch(() => null);
    if (!own) return;
    const sealed = await seal(own, b64(this.key), keyShareAad(this.deps.spaceId, targetId));
    this.deps.send({ type: "space_call_qa_key_share", spaceId: this.deps.spaceId, targetId, sealed });
  }

  private async openShare(fromId: string, keyId: string, sealed: Sealed): Promise<void> {
    if (this.key || keyId !== this.keyId) return;
    const peer = await this.deps.e2ee.loadPeerKey(fromId).catch(() => null);
    if (!peer) {
      // The holder's sender key is still on its way — try again when it lands.
      if (this.pendingShares.length < 8) this.pendingShares.push({ fromId, keyId, sealed });
      return;
    }
    let key: Uint8Array;
    try { key = unb64(await unseal(peer, sealed, keyShareAad(this.deps.spaceId, this.myDeviceId))); }
    catch {
      if (this.pendingShares.length < 8) this.pendingShares.push({ fromId, keyId, sealed });
      return;
    }
    // A holder cannot slip in another key: the fingerprint must be the server's.
    if (key.length !== 32 || (await questionKeyId(key)) !== this.keyId || this.key) return;
    this.key = key;
    this.deps.send({ type: "space_call_qa_key_have", spaceId: this.deps.spaceId, keyId });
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
    if (!this.key || !this.keyId) return false;
    const sealed = await seal(this.key, JSON.stringify({ t: text }), questionAad(this.deps.spaceId));
    const ok = this.deps.send({ type: "space_call_qa_ask", spaceId: this.deps.spaceId, keyId: this.keyId, sealed, anon });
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
    if (this.texts.has(q.id)) return false;
    if (!this.key || q.keyId !== this.keyId) {
      if (this.keyId && !this.key) this.requestKey();
      return false;
    }
    try {
      const body = JSON.parse(await unseal(this.key, q.sealed, questionAad(this.deps.spaceId)));
      if (typeof body?.t !== "string") return false;
      this.texts.set(q.id, body.t.slice(0, CALL_QUESTION_MAX_CHARS));
    } catch { return false; }
    if (emit) this.emit();
    return true;
  }
}

// ── Order and counts — what the sheet shows ─────────────────────────────────

/** The sheet's sections: open sorted (pin first, then votes, then oldest), and the folds. */
export function sortCallQuestions(list: CallQuestion[]) {
  const byVotes = (a: CallQuestion, b: CallQuestion) => (b.votes - a.votes) || (a.at - b.at);
  return {
    pending: list.filter((q) => q.status === "pending").sort((a, b) => a.at - b.at),
    open: list.filter((q) => q.status === "open").sort((a, b) => (Number(b.now) - Number(a.now)) || byVotes(a, b)),
    answered: list.filter((q) => q.status === "answered").sort((a, b) => a.at - b.at),
    hidden: list.filter((q) => q.status === "hidden").sort((a, b) => a.at - b.at),
  };
}

/** The number on the „Fragen" button: open ones, for a moderator the waiting ones too (556g). */
export function callQuestionsBadgeCount(list: CallQuestion[], isModerator: boolean): number {
  return list.filter((q) => q.status === "open" || (isModerator && q.status === "pending")).length;
}
