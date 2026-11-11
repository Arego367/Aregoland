/**
 * Familien-Runde (11.14) — die Verwalter-Liste eines Kindes, beim Verwalter.
 *
 * Wozu: ein Verwalter kennt seine Kinder (`linked_children`), aber nicht den
 * zweiten Verwalter desselben Kindes. Den braucht er fürs Taschengeld
 * (`pocketMoneySenderRole`, `KreisScreen.pocketTargetsFor`) und für die
 * Familien-Belohnungen (`familyRewardTargets`). Das weiß nur das Kind selbst
 * (`getVerwalter`) — also sendet das KIND seine Verwalter-Liste an seine
 * Verwalter, über die 1:1-Leitung als `family_round`-Paket: bei jedem App-Start
 * und bei Verknüpfungs-Änderungen, idempotent, LWW über den Sende-Stempel,
 * Pending-Outbox je Leitung mit nur der neuesten Runde (`App.tsx`). Der
 * Verwalter nimmt eine Runde nur vom Kind selbst an (`use-p2p-handlers.ts`) und
 * spiegelt sie über den Sync-Topf `family_round` auf seine eigenen Geräte. Kein
 * Server (eiserne Regel) — reine Geräte-Kennungen zwischen Kind und Verwaltern.
 *
 * Die Kind-Seite liest die Runde nicht: sie kennt ihre Verwalter direkt. Und
 * Momente hängen nicht daran — ein Moment trägt seine Empfänger selbst.
 *
 * 4456e: the rules (reading over the child's ids, the exact read, the own
 * round, the shape, the newer stamp, the queue per line) run in the core
 * (card 2, part `familyRound`, `core/src/cards/account/family_round.rs`,
 * start module). Here stay whether this account is a child, the stamp's
 * time, `Date.parse` of a stamp the core does not read (it asks), the pot and
 * the event.
 */
import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { isChildAccount } from "@/app/lib/child-lock";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { SendRoom } from "@/app/lib/send-room";
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, flushReceiptQueue, receiptQueue, stampReceipt, type ReceiptQueueOps, type WithReceipt,
} from "@/app/lib/circle-receipts";
import { loadCircleQueue, mayDeliverCircleItem, moveLegacyCircleQueue, writeCircleQueue } from "@/app/lib/circle-pot";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";

/** The store the core writes (its keys are generated from these declarations). */
export const ROUND_KEY = localKey("aregoland_family_round", { travels: "pot", pot: "family_round" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const FAMILY_ROUND_PENDING_PREFIX = "aregoland_family_round_pending_";
const PENDING_PREFIX = FAMILY_ROUND_PENDING_PREFIX;
export const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "4350e: alte Warteschlange je Leitung für Runden an Kind und Mit-Verwalter — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});
const POT_ROUND = definePot<FamilyRound>("family_round");

export const FAMILY_ROUND_EVENT = "aregoland-family-round-changed";

export interface FamilyRound {
  /** Für welches Kind die Runde gilt (Kind-Kennung wie in der Verknüpfung). */
  childId: string;
  /** Die Verwalter des Kindes — autoritativ vom Kind selbst (getVerwalter). */
  guardianIds: string[];
  /**
   * Immer leer, und nirgends gelesen. Gesendet wird es nur noch, weil ein
   * Verwalter-Gerät auf älterem Stand eine Runde OHNE dieses Feld als kaputt
   * verwirft — und dann den Mit-Verwalter nie erführe. Kein Versprechen: hier
   * wird nichts nachgeliefert. Dieser Stand nimmt eine Runde ohne das Feld an
   * (Marke `siblingIds-optional` in {@link isValidRoundShape}).
   *
   * WANN ES WEG KANN — nachsehbar, nicht geschätzt: sobald jede ausgelieferte
   * Fassung die Marke trägt. Nachgesehen wird beim nächsten Release, nach dem
   * alle drei Plattformen einen Stand von nach dieser Marke tragen — vorher ist
   * die Antwort sicher 0 (gemessen an `android-v0.0.55`, `windows-v0.0.51`,
   * `linux-v0.0.51`). Im Repo-Wurzelordner liefert dann jede der drei
   * Zeilen eine Zahl größer 0 (die Web-App trägt ohnehin immer den Stand von
   * `main`):
   *
   *   for p in android windows linux; do
   *     v=$(node -p "require('./versions.json').$p")
   *     git show "$p-v$v:src/app/lib/family-round.ts" | grep -c "siblingIds-optional"
   *   done
   *
   * und auf keinem Gerät der Konten läuft noch eine ältere Fassung (die Fassung
   * steht in den Einstellungen des Geräts). Dann fällt das Feld hier, im
   * Paket-Typ (`p2p-manager.ts`, `FamilyRoundMessage`), beim Senden
   * (`computeOwnFamilyRound`) und in der Karte (`11 Circle Module.md`).
   */
  siblingIds?: string[];
  sentBy: string;
  updatedAt: string;
}

function roundAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { familyRound: question });
}

interface Need { key: string; fn: string; args: (string | null)[] }

/** An action that may ask `Date.parse` of a stamp the core does not read. */
function roundAct<T>(action: Record<string, unknown>): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    const out = actCard<T | { need: Need[] }>(CoreCard.Account, { familyRound: { ...action, answers } });
    if (!out || typeof out !== "object" || !("need" in out)) return out as T;
    for (const n of out.need) {
      const ms = Date.parse(JSON.parse(n.args[0] ?? "null") as string);
      answers[n.key] = Number.isNaN(ms) ? null : ms;
    }
  }
}


function parsed(text: string | null): FamilyRound | null {
  return text === null ? null : (JSON.parse(text) as FamilyRound);
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(FAMILY_ROUND_EVENT)); } catch { /* noop */ }
}

/**
 * Die empfangene Runde des Kindes (auf Kind-Geräten; sonst null).
 *
 * 1347a: Auch hier über alle Geräte-Kennungen des Kindes — die Runde kommt
 * unter der Kennung an, die der SENDER führt (Verwalter: Vertreter der
 * Geräte-Gruppe; Kind: sein eigenes Gerät). Auf einem Kind-Zweitgerät stand
 * sonst keine Runde, und daran hängt die Rollen-Zuordnung des Taschengelds.
 */
export function getFamilyRound(childId: string): FamilyRound | null {
  return parsed(roundAsk<string | null>({ q: "round", child: String(childId) }));
}

/**
 * Die Runde, die unter GENAU dieser Kennung liegt — ohne Aliasse, roh gelesen.
 *
 * Für eine Berechtigung (`guardian-witness.ts`, 1752), nicht für die Anzeige.
 * Zwei Unterschiede zu {@link getFamilyRound}, beide gewollt:
 *  * Keine Aliasse: die kommen aus dem `linked_children`-Zwischenspeicher, also
 *    vom Server. Eine Runde, die ein fremdes Gerät unter SEINER Kennung
 *    geschickt hat, würde sonst über eine Server-Angabe zur Runde des Kindes.
 *  * Kein Nachhol-Brett: eine nicht abgelegte Runde bezeugt nichts (1409z).
 */
export function getFamilyRoundExact(childId: string): FamilyRound | null {
  return parsed(roundAsk<string | null>({ q: "exact", child: String(childId ?? "") }));
}

/**
 * Die eigene Runde dieses Kind-Geräts: seine Verwalter, so wie es sie selbst
 * kennt (`getVerwalter`). `null` auf jedem Gerät, das kein Kind-Konto ist — nur
 * das Kind ist die Autorität über seine Verwalter, ein Verwalter hat nichts zu
 * senden.
 */
export function computeOwnFamilyRound(myDeviceId: string): FamilyRound | null {
  return parsed(roundAsk<string | null>({ q: "own", me: String(myDeviceId), child: isChildAccount(), at: new Date().toISOString() }));
}

// (4456e: `isValidRoundShape` — siblingIds-optional — is the core's.)

/** Empfangene Runde übernehmen (Verwalter-P2P oder eigene Geräte) — LWW. */
export function applyIncomingFamilyRound(raw: unknown): boolean {
  if (!roundAct<{ taken: boolean }>({ op: "incoming", round: JSON.stringify(raw ?? null) }).taken) return false;
  // Erst ablegen, dann spiegeln und melden (1409f).
  syncUpsert(POT_ROUND, raw as FamilyRound);
  notify();
  return true;
}

// ── Pending-Outbox (Kind offline) ────────────────────────────────────────────
//
// 4350e: the queue per line lies in the travelling pot (family `house`, queue
// `family-round`, row `family-round`, `circle-pot.ts`): every own device may
// deliver an entry (in the name of the delivering device, which the receiver
// binds to the child's account), without a line it goes to the recipient's Nest,
// and towards a device that acknowledges (`familyRoundAckCapable`) only its
// receipt clears it; towards an older one the send success, as before. The rules
// stay the core's (one round per child, the newest kept, at most ten per line;
// leaving only with the stamp that was sent): the web hands it the line's list
// and lays the list it answers. Until 4350e `aregoland_family_round_pending_<room>`
// in the core; read once at start to move it.

/** A list question that throws a `TypeError` as the web did (a queued entry that is none). */
function roundListQ<T>(question: Record<string, unknown>): T {
  try {
    return roundAsk<T>(question);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw msg.includes("TypeError") ? new TypeError(msg) : err;
  }
}

function lineQueue(roomId: string): unknown[] {
  return loadCircleQueue<unknown>(roomId, "family-round");
}

function writeLine(roomId: string, items: unknown[]): boolean {
  const stored = writeCircleQueue(roomId, "family-round", "family-round", items);
  announceCirclePending();
  return stored;
}

export function loadFamilyRoundPending(roomId: string): WithReceipt<FamilyRound>[] {
  return JSON.parse(roundListQ<string>({ q: "pending", queue: JSON.stringify(lineQueue(roomId)) })) as WithReceipt<FamilyRound>[];
}

/**
 * Einreihen — je Kind nur die NEUESTE Runde (ersetzt Wartendes). `ack`: the
 * receipt id the door minted for this target. `false` = die Sendung liegt NICHT
 * im Topf; was nicht eingereiht werden konnte, gilt als nicht abgeschickt (**P16**).
 */
export function addFamilyRoundPending(roomId: string, round: FamilyRound, ack: AckId = null): boolean {
  const stamped = stampReceipt<FamilyRound>(round, "family-round", ack);
  const out = roundListQ<{ queue: string }>({ q: "pendingParked", queue: JSON.stringify(lineQueue(roomId)), round: JSON.stringify(stamped) });
  return writeLine(roomId, JSON.parse(out.queue) as unknown[]);
}

/** Nur die Runde, die WIRKLICH verschickt wurde (dasselbe Kind, derselbe Stempel), verlässt die Warteschlange. */
export function removeFamilyRoundPending(roomId: string, round: FamilyRound): boolean {
  const queue = lineQueue(roomId);
  const out = roundListQ<{ queue: string }>({ q: "pendingWithout", queue: JSON.stringify(queue), round: JSON.stringify(round) });
  const kept = JSON.parse(out.queue) as unknown[];
  return kept.length === queue.length || writeLine(roomId, kept);
}

/** Lay one line's whole list (the vectors' writer). `false`: nothing stored. */
export function writeFamilyRoundPending(roomId: string, items: unknown[]): boolean {
  return writeLine(roomId, items);
}

// Built on first use: the receipt rules ask the door's tables, and this module
// is loaded inside the door's import cycle.
let ops: ReceiptQueueOps<FamilyRound> | null = null;
const realOps = () => (ops ??= receiptQueue<FamilyRound>("family-round", {
  load: loadFamilyRoundPending,
  write: writeLine,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "family-round"),
}));
export const familyRoundReceipts: ReceiptQueueOps<FamilyRound> = {
  kind: "family-round",
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "family-round"),
  removeByAckIds: (roomId, ackIds) => realOps().removeByAckIds(roomId, ackIds),
  bumpAttempts: (roomId, ackId) => realOps().bumpAttempts(roomId, ackId),
  endTrying: (roomId, ackId, until) => realOps().endTrying(roomId, ackId, until),
  ensureDeadlines: (roomId, now) => realOps().ensureDeadlines(roomId, now),
  ensureReceiptIds: (roomId) => realOps().ensureReceiptIds(roomId),
  load: (roomId) => realOps().load(roomId),
  askIds: (roomId) => realOps().askIds(roomId),
  reopenEnded: (roomId, pick, now) => realOps().reopenEnded(roomId, pick, now),
  reopenPicked: (roomId, pick, rules, now) => realOps().reopenPicked(roomId, pick, rules, now),
  scan: (items, rules) => realOps().scan(items, rules),
  sweep: (roomId, target, rules, now) => realOps().sweep(roomId, target, rules, now),
  sendingsAnsweredBy: (roomId, ackIds) => realOps().sendingsAnsweredBy(roomId, ackIds),
};

/** A receipt came back on this line — clear whichever round waited for it. */
export function removeFamilyRoundByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  return familyRoundReceipts.removeByAckIds(roomId, ackIds);
}

registerAskSource("family-round", (roomId) =>
  targetOfRoom(roomId) ? familyRoundReceipts.askIds(roomId).map((id) => ({ kind: "family-round" as const, id })) : [],
);

/** Once, at start: the old device-local queue into the pot. Returns how many moved. */
export function migrateLegacyFamilyRoundPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "family-round", "family-round");
}

/** What a flush needs of the P2P manager. */
export interface FamilyRoundSender {
  /** One round on the wire, in the name of THIS device; `ob` its receipt id. */
  send(room: SendRoom, round: FamilyRound, ob: string | null): Promise<boolean>;
  /** Does the device on this line acknowledge the round (`familyRoundAckCapable`)? */
  acknowledges(roomId: string): boolean;
}

const flushing = new Map<string, Promise<void>>();

/** Re-send this line's rounds, in order, through the common queue run; one run per line at a time. */
export function flushFamilyRoundPendingQueue(sender: FamilyRoundSender, roomId: string): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    if (!lineQueue(roomId).length) return;
    familyRoundReceipts.ensureDeadlines(roomId);
    await flushReceiptQueue({
      roomId,
      ops: familyRoundReceipts,
      peerAcknowledges: sender.acknowledges(roomId),
      items: loadFamilyRoundPending(roomId),
      send: (item, ob, marks) => resendFromQueue(
        { kind: "family-round", roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
        (room) => sender.send(room, item, ob),
      ),
      clearOnSendOk: (item) => { removeFamilyRoundPending(roomId, item); },
    });
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

let wired = false;

export function initFamilyRoundSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<FamilyRound>({
    pot: POT_ROUND,
    idOf: (r) => r.childId,
    updatedAtOf: (r) => r.updatedAt ?? "",
    applyUpsert: (r) => {
      // Direkt-Übernahme ohne Re-Broadcast-Schleife: der Topf ruft uns nur
      // zwischen den eigenen Geräten — gleiche LWW-Regel wie der P2P-Empfang.
      if (!roundAct<{ taken: boolean }>({ op: "potUpsert", round: JSON.stringify(r) }).taken) return false;
      notify();
      return true;
    },
    applyRemove: () => false,
    readState: () => JSON.parse(roundAsk<string>({ q: "all" })) as FamilyRound[],
  });
}
