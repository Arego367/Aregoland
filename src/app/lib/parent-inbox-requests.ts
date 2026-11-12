/**
 * The guardian's inbox of contact requests for a child (card 2 2.5; 1021k,
 * 302, 2943 D13, 2958lw/ly) as card 2's part `parentInbox` in the core
 * (`core/src/cards/account/parent_inbox.rs`, start module; cover 4456, piece
 * 4456i): one card per child and sender, the caps, accepting and rejecting,
 * the relay ids answered here, and the answers that travel to the account's
 * other guardian devices. An adapter: it draws a new card's id where the core
 * asks for one, hands in the time and which children are mine, marks the
 * contact approved (card 2's `guardianLock`), mirrors an answer to the own
 * devices and tells the screens. `parent-inbox.ts` re-exports it.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";
import { markVerwalterApproved } from "@/app/lib/child-lock";
import { definePot, registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";
import type { ChildRequestAnswer, PendingChildRequest } from "@/app/lib/parent-inbox";

interface Need { key: string; fn: string; args: (string | null)[] }

/** One call of the core's `parentInbox` part, answering what it asks. */
function ask<T>(act: boolean, body: Record<string, unknown>): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    let out: T | { need: Need[] };
    try {
      const call = { parentInbox: { ...body, answers } };
      out = (act ? actCard(CoreCard.Account, call) : queryCard(CoreCard.Account, call)) as T | { need: Need[] };
    } catch (err) {
      if (err instanceof CoreRefused && err.rule === "cooking-type-error") throw new TypeError("a parent inbox card is none");
      throw err;
    }
    if (!out || typeof out !== "object" || !("need" in out)) return out as T;
    for (const n of out.need) {
      const a = n.args.map((x) => (x === null ? undefined : JSON.parse(x)));
      if (n.fn === "dateParse") {
        const ms = Date.parse(a[0] as string);
        answers[n.key] = Number.isNaN(ms) ? null : ms;
      } else if (n.fn === "rid") {
        // The id a new card drew in the web's code.
        answers[n.key] = `${a[0] as string}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      } else {
        throw new Error(`parent inbox: the core asked ${n.fn}`);
      }
    }
  }
}

export const POT_CHILD_REQUEST_ANSWER = definePot<ChildRequestAnswer>("child_request_answer");

function updated(): void {
  window.dispatchEvent(new CustomEvent("aregoland-parent-inbox-updated"));
}

/** 2943 D13: was the request with this relay_id already answered here? */
export function isChildRequestAnswered(relayId: unknown): boolean {
  return ask<boolean>(false, { q: "answered", relayId: relayId ?? null });
}

export function loadPendingChildRequests(): PendingChildRequest[] {
  return JSON.parse(ask<string>(false, { q: "requests" })) as PendingChildRequest[];
}

/**
 * Fügt eine neue Anfrage zur Inbox hinzu. Doppel-Anfragen vom selben Sender für dasselbe Kind werden zusammengefasst (jüngste gewinnt).
 * 2943 D13: `null` = this relay_id was already answered here; nothing is added
 * (the caller still acks, so the child stops re-sending).
 */
export function addPendingChildRequest(
  req: Omit<PendingChildRequest, "id" | "receivedAt"> & { id?: string; receivedAt?: number },
): PendingChildRequest | null {
  const out = ask<{ entry: string | null; saved: boolean }>(true, { op: "add", req: JSON.stringify(req) });
  if (out.saved) updated();
  return out.entry === null ? null : (JSON.parse(out.entry) as PendingChildRequest);
}

function answer(id: string, now: number, accept: boolean): PendingChildRequest | null {
  const out = ask<{ entry: string | null; answer: string | null; saved: boolean }>(true, { op: "answer", id: String(id), now, accept });
  if (out.entry === null) return null;
  const entry = JSON.parse(out.entry) as PendingChildRequest;
  if (accept) markVerwalterApproved(entry.fromDeviceId);
  if (out.answer !== null) syncUpsert(POT_CHILD_REQUEST_ANSWER, JSON.parse(out.answer) as ChildRequestAnswer); // 2958ly
  if (out.saved) updated();
  return entry;
}

/**
 * Verwalter nimmt die Anfrage an: Kontakt wird als guardian-genehmigt markiert;
 * 2958lw (0.1.88): die Karte bleibt, beantwortet, bis zur Quittung des Kindes.
 */
export function acceptPendingChildRequest(id: string, now: number = Date.now()): PendingChildRequest | null {
  return answer(id, now, true);
}

/** Verwalter lehnt die Anfrage ab: Anfrage verworfen, sonst keine Aktion. */
export function rejectPendingChildRequest(id: string, now: number = Date.now()): PendingChildRequest | null {
  return answer(id, now, false);
}

/**
 * An answer from a sister device: the open card for the same request goes
 * (same relay_id; without one, every open card of that sender for that child
 * that had arrived by the time of the answer).
 */
export function dropRequestsAnsweredElsewhere(a: ChildRequestAnswer): boolean {
  const dropped = ask<{ dropped: boolean }>(true, { op: "elsewhere", answer: JSON.stringify(a) }).dropped;
  if (dropped) updated();
  return dropped;
}

let requestAnswerSyncWired = false;

/** Wired in `initGuardianMirrorSync`; only answers about this account's own children are taken. */
export function initChildRequestAnswerSync(isMyChild: (childId: string) => boolean): void {
  if (requestAnswerSyncWired) return;
  requestAnswerSyncWired = true;
  registerSyncPot<ChildRequestAnswer>({
    pot: POT_CHILD_REQUEST_ANSWER,
    idOf: (a) => (a && typeof a.id === "string" ? a.id : ""),
    updatedAtOf: (a) => String(a?.answeredAt ?? ""),
    accept: (a) => ask<boolean>(false, { q: "answerFits", raw: JSON.stringify(a ?? null) }) && isMyChild(a.childId),
    applyUpsert: (a) => {
      const out = ask<{ stored: boolean; dropped: boolean }>(true, { op: "answerIn", raw: JSON.stringify(a) });
      if (out.dropped) updated();
      return out.stored || out.dropped;
    },
    applyRemove: () => false,
    readState: () => JSON.parse(ask<string>(false, { q: "answers" })) as ChildRequestAnswer[],
  });
}
