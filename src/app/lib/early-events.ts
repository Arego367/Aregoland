/**
 * Events that arrive before the background piece listens are kept for it
 * (Deckblatt 1966, card 0.35).
 *
 * WHY. The receive wiring (`BackgroundPiece`) registers its listeners after the
 * first paint. Until 1966 it registered them in `App.tsx`'s first commit, so an
 * event fired from then on found its listener. Now there is a window between
 * „App.tsx is loaded" and „the piece has mounted" — and in that window an event
 * nobody listens to is gone: a native incoming call from the shell
 * (`aregolandnative:call-incoming`), a notification tap reported by the service
 * worker, a moment or an invite a screen hands over for sending
 * (`aregoland-send-…`). P16 forbids losing those silently.
 *
 * HOW. `armEarlyEvents()` (called with the listen latch, at `App.tsx` module
 * level) starts recording every type in {@link EARLY_EVENTS}. A hook in the
 * piece registers with `listenEarly(target, type, handler)` instead of
 * `target.addEventListener`: the handler is added as usual AND receives the
 * recorded backlog of that type. The backlog goes to the
 * piece's handler only — never re-dispatched, because the same types also have
 * listeners on the start chain (notification routing, diagnostics), and those
 * already saw the event once.
 *
 * IN ARRIVAL ORDER — ACROSS TYPES. Every recorded event gets one number from a
 * single sequence. The deliveries are not made while a hook registers (that
 * would follow the order of its `listenEarly` calls), but collected and handed
 * over together in a microtask right after the registering effects, sorted by
 * that number. Measured before (1966s): the outbox registers the list-invite
 * REVOKE before the list INVITE, so an invite and its withdrawal fired in that
 * order arrived as withdrawal, then invite — and the recipient kept an
 * invitation the sender had taken back. One limit, stated: an event fired in
 * the SAME task as the registration (synchronously inside an effect) reaches
 * the live handler at once, ahead of the backlog; user and network events are
 * tasks of their own and cannot fall into that gap.
 *
 * WHEN IT ENDS. With the latch (`openListening`): from then on everything is
 * registered, recording stops and the backlog is dropped. Every handler that
 * registered before that has had its copy.
 *
 * BOUNDED AND DE-DUPLICATED. At most {@link EARLY_EVENTS_LIMIT} events; the same
 * type with the same payload is kept once. Hitting the bound is not a silent
 * drop: it is reported like a failed setup, and `ListenLatchBanner` shows it.
 *
 * THE LIST WAS CHECKED, NOT TRUSTED — until the cut 2870a69d deleted the
 * smoke that read every `listenEarly(…)` in the piece's hooks and failed when
 * its type was missing here — and fails on a raw `addEventListener` on window, document or the
 * service worker there.
 */

export type EarlyTarget = "window" | "document" | "serviceWorker";

/** Every type the piece's hooks listen to on window, document or the service worker. */
export const EARLY_EVENTS: Readonly<Record<EarlyTarget, readonly string[]>> = {
  window: [
    "online",
    "aregolandnative:call-incoming",
    "aregolandnative:push-wakeup",
    "aregolandnative:user-unlocked",
    "aregoland-send-mls-welcome",
    // 4351e: a sister's waiting welcome was taken in — its room is joined.
    "aregoland-mls-welcome-adopted",
    "aregoland-history-restore-flush",
    // 1490af: „Video laden" on a waiting moment medium — the ask must not get lost before the piece listens.
    "aregoland-moment-media-ask",
    "aregoland-sending-resend",
    "aregoland-fsk-updated",
    "aregoland-profile-updated",
    "aregoland-identity-reprove",
    "aregoland-contact-outbox-changed",
    "aregoland-contact-outbox-expired",
    "aregoland-contact-outbox-dropped",
    "aregoland-pair-peer-present",
    "aregoland-pair-refused",
    "aregoland-mls-groups-changed",
    // 6832: a house let this device in — its KeyPackage goes to the node (use-mls-key-offer.ts).
    "aregoland:spaces-changed",
    "aregoland-send-absence-relay",
    "aregoland-send-attachment",
    "aregoland-send-booking-relay",
    "aregoland-send-bring-list",
    "aregoland-send-food-offer",
    "aregoland-send-meal-suggestion",
    "aregoland-send-house-points",
    "aregoland-send-house-chat",
    "aregoland-send-budget-item",
    "aregoland-send-points-item",
    "aregoland-send-calendar-invite",
    "aregoland-send-calendar-invite-cancel",
    "aregoland-send-calendar-proposal",
    "aregoland-send-calendar-proposal-response",
    "aregoland-send-calendar-rsvp",
    "aregoland-send-cost-item",
    "aregoland-send-event-alternative-proposal",
    "aregoland-send-family-round",
    "aregoland-send-group-areas",
    "aregoland-send-moment",
    "aregoland-send-moment-comment",
    "aregoland-send-moment-react",
    "aregoland-send-moment-revoke",
    // 5737c: the Nest invitation and its decline (nest-invite.ts).
    "aregoland-send-nest-invite",
    "aregoland-send-nest-invite-answer",
    "aregoland-send-pinboard",
    "aregoland-send-pocket-money-config",
    "aregoland-send-pocket-money-entry",
    "aregoland-send-pocket-money-request",
    "aregoland-send-poll",
    "aregoland-send-room-task-comment",
    "aregoland-send-room-task-remove",
    "aregoland-send-room-task-upsert",
    "aregoland-send-shopping-list",
    "aregoland-send-task-approval-decision",
    "aregoland-send-task-approval-report",
    "aregoland-send-task-discussion",
    "aregoland-send-task-invite",
    "aregoland-send-task-invite-decline",
    "aregoland-send-task-invite-revoke",
    "aregoland-send-task-list-invite",
    "aregoland-send-task-list-invite-revoke",
    "aregoland-send-task-list-item-status",
    "aregoland-send-task-status-update",
    "aregoland-send-timetable",
  ],
  document: ["visibilitychange"],
  serviceWorker: ["message"],
};

/** Upper bound of the backlog over all types. */
export const EARLY_EVENTS_LIMIT = 200;

type Entry = { seq: number; event: Event; fingerprint: string | null; deliveredTo: Set<string> };

let recording = false;
/** One arrival sequence over all types — the order the backlog is handed over in. */
let arrival = 0;
/** Backlog deliveries of the current registration batch, sorted before they run. */
const pending: Array<{ seq: number; type: string; event: Event; handler: (event: Event) => void }> = [];
let flushQueued = false;
let overflowed = false;
let total = 0;
const backlog = new Map<string, Entry[]>();
/** Sites that listen live per type — they see a new event directly, not from the backlog. */
const liveSites = new Map<string, Set<string>>();
const recorders: Array<() => void> = [];

function targetOf(kind: EarlyTarget): EventTarget | null {
  if (kind === "window") return typeof window !== "undefined" ? window : null;
  if (kind === "document") return typeof document !== "undefined" ? document : null;
  return typeof navigator !== "undefined" && navigator.serviceWorker ? navigator.serviceWorker : null;
}

function kindOf(target: EventTarget | null | undefined): EarlyTarget | null {
  if (!target) return null;
  for (const kind of ["window", "document", "serviceWorker"] as const) {
    if (targetOf(kind) === target) return kind;
  }
  return null;
}

/** Same type, same payload → one entry. Unserialisable payloads are never merged. */
function fingerprintOf(event: Event): string | null {
  const payload = (event as CustomEvent).detail ?? (event as MessageEvent).data;
  if (payload === undefined || payload === null) return "";
  try {
    return JSON.stringify(payload);
  } catch {
    return null;
  }
}

/** Called once by `armListenLatch`. Starts recording every listed type. */
export function armEarlyEvents(onOverflow: () => void): void {
  if (recording) return;
  recording = true;
  for (const kind of Object.keys(EARLY_EVENTS) as EarlyTarget[]) {
    const target = targetOf(kind);
    if (!target) continue;
    for (const type of EARLY_EVENTS[kind]) {
      const key = `${kind}|${type}`;
      const record = (event: Event) => {
        if (!recording) return;
        const entries = backlog.get(key) ?? [];
        const fingerprint = fingerprintOf(event);
        if (fingerprint !== null && entries.some((e) => e.fingerprint === fingerprint)) return;
        if (total >= EARLY_EVENTS_LIMIT) {
          if (!overflowed) {
            overflowed = true;
            onOverflow();
          }
          return;
        }
        // Wer schon live hört, hat es gerade bekommen — ein Effekt, der danach neu
        // läuft, darf es nicht ein zweites Mal aus dem Rückstand ziehen.
        entries.push({ seq: ++arrival, event, fingerprint, deliveredTo: new Set(liveSites.get(key)) });
        backlog.set(key, entries);
        total++;
      };
      target.addEventListener(type, record);
      recorders.push(() => target.removeEventListener(type, record));
    }
  }
}

/** Called by `openListening`: everything is registered, the backlog has served. */
export function stopEarlyEvents(): void {
  recording = false;
  for (const off of recorders.splice(0)) off();
  backlog.clear();
  liveSites.clear();
  total = 0;
}

/** Did the backlog hit its bound (and lose events)? */
export function earlyEventsOverflowed(): boolean {
  return overflowed;
}

/**
 * `target.addEventListener(type, handler)` — plus the events of this type that
 * arrived before the piece listened, delivered to THIS handler in a microtask,
 * in arrival order across every type registered in the same batch.
 * Remove it as usual with `target.removeEventListener(type, handler)`.
 *
 * `site` names the listening place (the hook). A recorded event reaches each
 * site ONCE: an effect that re-runs before the latch opens (its dependencies
 * changed) registers a fresh handler, and that one must not send the same
 * moment or invite a second time.
 */
export function listenEarly<E extends Event = Event>(
  target: EventTarget | null | undefined,
  type: string,
  handler: (event: E) => void,
  site: string,
): void {
  if (!target) return;
  target.addEventListener(type, handler as EventListener);
  const kind = kindOf(target);
  if (!kind || !EARLY_EVENTS[kind].includes(type)) {
    console.error(`[early-events] ${kind ?? "unknown target"}|${type} is not recorded — add it to EARLY_EVENTS`);
    return;
  }
  const key = `${kind}|${type}`;
  if (recording) {
    const sites = liveSites.get(key) ?? new Set<string>();
    sites.add(site);
    liveSites.set(key, sites);
  }
  const entries = backlog.get(key);
  if (!entries) return;
  for (const entry of entries) {
    if (entry.deliveredTo.has(site)) continue;
    entry.deliveredTo.add(site);
    pending.push({ seq: entry.seq, type, event: entry.event, handler: handler as (event: Event) => void });
  }
  if (pending.length > 0 && !flushQueued) {
    flushQueued = true;
    queueMicrotask(flushPending);
  }
}

/** Hands the collected backlog over in arrival order, across all types and sites. */
function flushPending(): void {
  flushQueued = false;
  const batch = pending.splice(0).sort((a, b) => a.seq - b.seq);
  for (const { type, event, handler } of batch) {
    try {
      handler(event);
    } catch (err) {
      console.error(`[early-events] handler for ${type} failed on a recorded event:`, err);
    }
  }
}
