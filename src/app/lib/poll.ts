/**
 * Abstimmungen (11.21, Baustein 0.1.23) — eine Umfrage je Gruppe: Frage +
 * Optionen, Einzel- oder Mehrfachwahl, optionale Frist. Reist NUR P2P an die
 * Gruppen-Mitglieder (wie Pinnwand/Wer-bringt-was), liegt lokal, nie am Server
 * — kein Index (eiserne Regel).
 *
 * Merge: EIN Paket trägt die ganze Abstimmung. Frage/Optionen/Frist/Löschen
 * tragen den Abstimmungs-Stempel `updatedAt`/`deletedAt` (LWW, Ersteller-
 * Autorität). Die STIMMEN mergen PRO WÄHLER per LWW über `updatedAt` (Union
 * nach `voterDeviceId`) — jeder Wähler ist alleinige Autorität über seine
 * eigene Stimme; zwei gleichzeitige Stimmen verschiedener Wähler überleben
 * beide, dieselbe Person überschreibt ihre alte Stimme mit der neueren.
 *
 * Card 11 (3956c): the record `aregoland_polls`, the readers, the own writers,
 * whether a poll is closed, the merge with the creator and voter rules and the
 * receipt's questions run in the core (`core/src/cards/circle/poll.rs`, cards
 * module); the functions here are adapters. The events, the ids, the tallies
 * the poll card shows over a record it already holds (the voters' names go
 * through the screen's own resolver, a function), the distributor's pot with
 * its stamp, the outgoing wire form, who is a member of the group and the
 * pending queues per line stay here. Nothing here calls the core while modules
 * load.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { groupAudience, pollWithOwnNameGated } from "@/app/lib/own-name-gate";
import { audienceRecipients } from "@/app/lib/item-audience";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

export interface PollOption {
  id: string;
  label: string;
}

export interface PollVote {
  voterDeviceId: string;
  voterName: ShareableName;
  /** Gewählte Options-Ids: Einzelwahl = 0/1 Eintrag, Mehrfachwahl = 0..n. */
  optionIds: string[];
  /** LWW-Stempel je Wähler. */
  updatedAt: string;
}

export interface Poll {
  id: string;
  groupId: string;
  question: string;
  options: PollOption[];
  /** true = Mehrfachwahl (mehrere Optionen), false = Einzelwahl (genau eine). */
  multi: boolean;
  /** Optionale Frist (ISO). Nach Ablauf nur noch Ergebnis, kein Abstimmen. */
  deadline?: string;
  votes: PollVote[];
  createdBy: string;
  createdAt: string;
  /** LWW-Stempel für Frage/Optionen/Meta (Ersteller-Autorität). */
  updatedAt: string;
  deleted?: boolean;
  deletedAt?: string;
  /**
   * The members ticked in „… zuweisen" (4115t, wire ids) — the only ones the
   * item travels to; missing = the whole group. Set once at creation: the
   * core keeps the one stored first (`area.rs`).
   */
  audience?: string[];
}

/**
 * The cap (200, removal marks trimmed first, an own poll above it refused),
 * the tombstone age and the wire limits (2950c) are the core's (`poll.rs`).
 */
export const POLL_KEY = localKey("aregoland_polls", { travels: "pot", pot: "poll" });
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const POLL_PENDING_PREFIX = "aregoland_poll_pending_";
const PENDING_PREFIX = POLL_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für Umfrage-Pakete an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
/** Topf am Daten-Verteiler — der Weg auf meine EIGENEN Geraete (1655). */
const POT_POLL = definePot<Poll>("poll");

export const POLL_EVENT = "aregoland-poll-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(POLL_EVENT)); } catch { /* noop */ }
}

function readAll(): Poll[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return JSON.parse(circleRead<string>("poll", { q: "list" })) as Poll[];
}

function rid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Sichtbare Abstimmungen einer Gruppe (nicht gelöscht), neueste zuerst. */
export function loadPolls(groupId: string): Poll[] {
  return JSON.parse(circleRead<string>("poll", { q: "load", groupId })) as Poll[];
}

/** Zahl der sichtbaren Abstimmungen — fürs Aktivitäts-Signal des Bereichs. */
export function pollCount(groupId: string): number {
  return circleRead<number>("poll", { q: "count", groupId });
}

/** Erst abgelegt, dann gemeldet (1409g): der Aufrufer faechert die Rueckgabe an die Gruppe. */
function written(made: string | null): Poll | null {
  if (made === null) return null;
  notify();
  return JSON.parse(made) as Poll;
}

/** Neue Abstimmung anlegen (liefert die Wire-Form für den Fanout). */
export function createPoll(
  groupId: string,
  input: { question: string; options: string[]; multi: boolean; deadline?: string; audience?: string[] },
  me: { deviceId: string },
): Poll | null {
  // The ids in the order the code drew them: the poll's, then one per option
  // that is not empty once trimmed. Über dem Deckel wird nichts still
  // verdrängt (2950c) — the core refuses then.
  const id = rid("poll");
  const optionIds = input.options.filter((l) => l.trim()).map(() => rid("po"));
  return written(circleAct<string | null>("poll", {
    op: "create", groupId, question: input.question, options: input.options, multi: !!input.multi,
    ...(input.deadline === undefined ? {} : { deadline: input.deadline }),
    id, optionIds, deviceId: jsonOrNull(me.deviceId),
    ...(input.audience === undefined ? {} : { audience: jsonOrNull(input.audience) }),
  }));
}

/** true, wenn die Frist gesetzt und abgelaufen ist (kein Abstimmen mehr). */
export function isPollClosed(poll: Poll): boolean {
  return circleAsk<boolean>("poll", { q: "closed", poll: jsonOrNull(poll) });
}

/**
 * Meine Stimme setzen/ändern (ersetzt meine vorherige, LWW-Stempel jetzt).
 * `optionIds` ist die neue, VOLLSTÄNDIGE Wahl (leer = Stimme zurückziehen).
 * Bei Einzelwahl bleibt höchstens eine Option. Eine geschlossene Abstimmung
 * bleibt, wie sie ist.
 */
export function castVote(
  pollId: string,
  optionIds: string[],
  me: { deviceId: string; name: ShareableName },
): Poll | null {
  return written(circleAct<string | null>("poll", {
    op: "vote", pollId, optionIds, deviceId: jsonOrNull(me.deviceId), name: jsonOrNull(me.name),
  }));
}

/** Eine ganze Abstimmung löschen (deleted-LWW-Marke). */
export function removePoll(pollId: string): Poll | null {
  return written(circleAct<string | null>("poll", { op: "remove", pollId }));
}

// ── Auswertung ───────────────────────────────────────────────────────────────

/** Stimmenzahl je Option (Zahl der Wähler, die diese Option gewählt haben). */
export function optionVoteCount(poll: Poll, optionId: string): number {
  return poll.votes.filter((v) => v.optionIds.includes(optionId)).length;
}

/** Zahl der Wähler mit mindestens einer Stimme (Nenner für den Anteils-Balken). */
export function pollVoterCount(poll: Poll): number {
  return poll.votes.filter((v) => v.optionIds.length > 0).length;
}

/**
 * Namen der Wähler einer Option (fürs Aufklappen „wer hat gestimmt"). 3005ai:
 * eine Stimme ohne Namen (der Wähler gibt ihn nicht jedem) löst `resolve` auf.
 */
export function optionVoterNames(poll: Poll, optionId: string, resolve?: (deviceId: string) => string): string[] {
  return poll.votes
    .filter((v) => v.optionIds.includes(optionId))
    .map((v) => v.voterName || resolve?.(v.voterDeviceId) || "");
}

/** Meine aktuelle Wahl (Options-Ids) in dieser Abstimmung. */
export function myPollChoice(poll: Poll, myDeviceId: string): string[] {
  return poll.votes.find((v) => v.voterDeviceId === myDeviceId)?.optionIds ?? [];
}

// ── Empfang / Merge ──────────────────────────────────────────────────────────

/**
 * Der reine MERGE — Meta per LWW (Ersteller-Autorität), Stimmen PRO WÄHLER per
 * LWW (Union), im Kern (`poll.rs`): derselbe für den Weg vom Kontakt und vom
 * eigenen Gerät (1655). `sender` (2950c) ist der belegte Absender, wenn der
 * Stand von einem MITGLIED kommt: eine neue Abstimmung und Frage/Optionen/
 * Frist/Löschen nur vom Ersteller (Konto), Stimmen nur die des Absenders
 * selbst, keine Abstimmung wechselt über die Kennung die Gruppe.
 */
function merge(incoming: Poll, sender?: string): { ok: boolean; placed: string | null } {
  const done = circleAct<{ ok: boolean; placed: string | null }>("poll", {
    op: "merge", incoming: jsonOrNull(incoming), ...(sender === undefined ? {} : { sender }),
  });
  if (done.ok) notify();
  return done;
}

/**
 * Can `sender` NEVER place this poll? (2950c) — a known id from another group.
 * Sending it again changes nothing; the receipt says so.
 */
export function isPollRefused(incoming: Poll, sender: string): boolean {
  void sender;
  return circleRead<boolean>("poll", { q: "refused", incoming: jsonOrNull(incoming) });
}

/**
 * A poll this device does not hold yet, sent by someone who is not its creator
 * (2950x) — a vote that overtook the poll, or the poll still waits for „Annehmen"
 * here. Not taken now, but NOT refused: once the creator's poll is stored, the
 * same packet places (the sender's ledger sends it again).
 */
export function pollWaitsForCreator(incoming: Poll, sender: string): boolean {
  return circleAsk<boolean>("poll", { q: "waits", incoming: jsonOrNull(incoming), sender });
}

/**
 * Eingehende Abstimmung eines MITGLIEDS übernehmen. Die Leitungs-/Mitglieds-
 * Bindung prüft der Aufrufer (use-p2p-handlers); `senderDeviceId` ist der dort
 * belegte Absender, an ihm hängen Ersteller- und Wähler-Rechte (2950c).
 * Liefert true, wenn etwas übernommen wurde.
 */
export function applyReceivedPoll(incoming: Poll, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  const done = merge(incoming, senderDeviceId);
  if (!done.ok) return false;
  // Auch eine FREMDE Abstimmung geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`) — gespiegelt wird der zusammengeführte Stand, nicht
  // das eingegangene Paket: sonst verlöre das Zweitgerät meine eigene Stimme.
  mirrorPoll(done.placed === null ? null : (JSON.parse(done.placed) as Poll));
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 */
export function applySyncedPoll(incoming: Poll): boolean {
  return merge(incoming).ok;
}

/** Den Stand einer Abstimmung an meine anderen Geräte geben. */
function mirrorPoll(poll: Poll | null | undefined): void {
  if (!poll) return;
  syncUpsert(POT_POLL, poll);
}

/** Eine Abstimmung an die Gruppen-Mitglieder-Geräte fächern (Outbox fängt das Event). */
export function announcePoll(poll: Poll | null, recipientDeviceIds: string[]): void {
  if (!poll) return;
  // Meine eigenen Geräte sind NICHT in `recipientDeviceIds` (1655) — sie gehen
  // über den Verteiler, und zwar HIER: durch diese eine Stelle läuft jede
  // Änderung an einer Abstimmung auf ihrem Weg nach draußen.
  mirrorPoll(poll);
  if (typeof window === "undefined") return;
  try {
    // 4115t: an assigned item goes only to its audience — first send and every later one.
    const to = audienceRecipients(recipientDeviceIds, poll.audience);
    // 3005ai: whoever votes next sends my vote on to all — the whole-list rule.
    const wire = pollWithOwnNameGated(poll, groupAudience(loadGroupMembers(poll.groupId).map((m) => m.deviceId), to, poll.audience));
    window.dispatchEvent(new CustomEvent("aregoland-send-poll", { detail: { poll: wire, recipientDeviceIds: to } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadPollPending(roomId: string): Poll[] {
  return loadCircleQueue<Poll>(roomId, "poll");
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 40 still die älteste wartende Abstimmung heraus. Die
 * Schlange hält je Abstimmung nur den neuesten Stand, ist also durch den Deckel
 * der Abstimmungen begrenzt.
 */
export function writePollPending(roomId: string, items: Poll[]): boolean {
  const stored = writeCircleQueue(roomId, "poll", "group-area", items);
  announceCirclePending();
  return stored;
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listPollPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addPollPending(roomId: string, poll: Poll, ack: AckId = null): boolean {
  const rest = loadPollPending(roomId).filter((p) => p.id !== poll.id);
  // 2754 (0.1.68): the poll carries its state at its place — note the park.
  const stamped = stampReceipt(poll, "group-area", ack, circleSending("poll", poll.id));
  const stored = writePollPending(roomId, [...rest, stamped]);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}


export function removePollPending(roomId: string, pollId: string): void {
  writePollPending(roomId, loadPollPending(roomId).filter((p) => p.id !== pollId));
}

export function listPollPendingRooms(): string[] {
  return circleQueueRooms("poll");
}

/** 4348: the old device-local queue (`PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyPollPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "poll", "group-area");
}

/** Absender-/Mitglieds-Bindung: der Sender muss ein Mitglied dieser Gruppe sein. */
export function isPollSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
}

/**
 * Alle Abstimmungen einer Gruppe LOKAL wegräumen — hart, ohne Fanout und ohne
 * `deleted`-Marke: das ist das Aufräumen beim eigenen Austritt (11.26), kein
 * „für alle löschen". Wartende Stände dieser Gruppe fliegen aus allen Outboxen.
 */
export function removeGroupPollsLocal(groupId: string): void {
  // The record half is the core's (cards module): before it stands, it
  // follows once it does, in call order (see `removeGroupPinboardLocal`); the
  // queues are cleared now.
  if (cardsReady()) removeGroupRecordsLocal(groupId);
  else void whenCards().then(() => removeGroupRecordsLocal(groupId)).catch((err: unknown) => console.warn("[poll] group clean-up failed", err));
  for (const roomId of listPollPendingRooms()) {
    const items = loadPollPending(roomId);
    const keep = items.filter((p) => p.groupId !== groupId);
    if (keep.length !== items.length) writePollPending(roomId, keep);
  }
}

function removeGroupRecordsLocal(groupId: string): void {
  // Nicht abgelegt ⇒ die Abstimmungen stehen noch (2950c): keine Lösch-Notiz —
  // the core answers none gone then.
  const gone = JSON.parse(circleAct<{ gone: string }>("poll", { op: "removeGroup", groupId }).gone) as Poll[];
  if (gone.length === 0) return;
  notify();
  // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
  // ohne sie böte ein Schwestergerät, das die Räumung noch nicht kennt, seinen
  // Bestand beim nächsten Treffen an, und die Abstimmungen der verlassenen
  // Gruppe lägen hier wieder als unsichtbare Waisen (**R6**).
  if (!applyingSynced) for (const p of gone) syncRemove(POT_POLL, p.id);
}

/**
 * Die Abstimmungen einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupPollsLocal}: derselbe Bestand, nur unter einer anderen
 * Gruppe. Liefert die Zahl der umgeschriebenen Einträge.
 *
 * Die Warteschlangen ziehen NICHT mit um — ein dort wartender Eintrag ginge an
 * eine Gruppe, die der Empfänger noch nicht hat, und fiele dort fail-closed
 * durch. Sie werden mit der alten Kennung geräumt (`purgeGroupContentLocal`
 * läuft im Anschluss an den Umzug).
 */
export function moveGroupPollsLocal(from: string, to: string): number {
  // Before the cards module stands, the move follows once it does (in call
  // order, see `removeGroupPinboardLocal`); the count is then 0.
  if (!cardsReady()) {
    void whenCards().then(() => { moveGroupRecordsLocal(from, to); }).catch((err: unknown) => console.warn("[poll] group move failed", err));
    return 0;
  }
  return moveGroupRecordsLocal(from, to);
}

function moveGroupRecordsLocal(from: string, to: string): number {
  // Nicht abgelegt ⇒ nicht umgezogen (2950c) — the core answers 0 then.
  const done = circleAct<{ n: number; moved: string }>("poll", { op: "move", from, to });
  if (done.n === 0) return 0;
  notify();
  if (!applyingSynced) for (const p of JSON.parse(done.moved) as Poll[]) mirrorPoll(p);
  return done.n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Eine Abstimmung LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropPollLocal(id: string): boolean {
  if (!circleAct<boolean>("poll", { op: "drop", id: jsonOrNull(id) })) return false;
  notify();
  return true;
}

let pollSyncWired = false;

/**
 * Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen.
 * The records are the core's (cards module): the pot is registered once it
 * stands, as for the Pinnwand.
 */
export function initPollSync(): void {
  if (pollSyncWired) return;
  pollSyncWired = true;
  void whenCards().then(wirePollSync);
}

function wirePollSync(): void {
  registerSyncPot<Poll>({
    pot: POT_POLL,
    idOf: (p) => p?.id ?? "",
    // Der Stempel für die Wiederbelebungs-Sperre: die Abstimmung ändert sich
    // auch, wenn nur eine STIMME dazukommt — dann rührt sich `updatedAt` nicht.
    // Genommen wird darum der jüngste Stempel, den der Eintrag trägt.
    updatedAtOf: (p) => pollStamp(p),
    applyUpsert: (p) => applySyncedPoll(p),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropPollLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => readAll(),
  });
  syncBackfillOnce(POT_POLL, () => readAll());
}

/** Der jüngste Stempel einer Abstimmung — Meta, Löschung oder eine Stimme. */
function pollStamp(poll: Poll): string {
  let at = poll?.updatedAt ?? "";
  if ((poll?.deletedAt ?? "") > at) at = poll.deletedAt ?? "";
  for (const v of poll?.votes ?? []) if ((v.updatedAt ?? "") > at) at = v.updatedAt ?? "";
  return at || poll?.createdAt || "";
}
