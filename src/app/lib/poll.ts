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
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { groupAudience, pollWithOwnNameGated } from "@/app/lib/own-name-gate";
import { listLocalKeys, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";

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
}

export const POLL_KEY = localKey("aregoland_polls", { travels: "pot", pot: "poll" });
/** Deckel; gekürzt wird zuerst bei gelöschten Abstimmungen (2950c). */
const POLL_CAP = 200;
/** Gelöschte Abstimmungen, die so alt sind, fallen weg (2950c). */
const TOMBSTONE_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
/** Grenzen am Draht (2950c). */
const QUESTION_MAX = 500;
const OPTION_MAX = 200;
const OPTIONS_MAX = 50;
const NAME_MAX = 200;
const ID_MAX = 128;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const POLL_PENDING_PREFIX = "aregoland_poll_pending_";
const PENDING_PREFIX = POLL_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Umfrage-Pakete an Mitglieder.",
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
  return readLocalList<Poll>(POLL_KEY);
}

/**
 * Hat dieses Gerät den Stand übernommen? (Muster 1889x, `pocket-money.ts`.)
 * Ein Stand auf dem Nachhol-Brett ist DA — `readLocalList` liest ihn — und muss
 * darum auch an die Gruppe gehen; nur `nowhere` heißt „nicht übernommen" (2950c).
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

/**
 * Auf den Deckel kürzen (2950c): alte gelöschte Abstimmungen fallen weg, dann
 * die übrigen gelöschten (älteste zuerst), erst danach die ältesten.
 */
function trimToCap(polls: Poll[]): Poll[] {
  const cutoff = Date.now() - TOMBSTONE_KEEP_MS;
  let rest = polls.filter((p) => !(p?.deleted && areaStampMs(p.deletedAt) < cutoff));
  if (rest.length <= POLL_CAP) return rest;
  const marks = rest.filter((p) => p?.deleted).sort((a, b) => areaStampMs(a.deletedAt) - areaStampMs(b.deletedAt));
  const dropMarks = new Set(marks.slice(0, rest.length - POLL_CAP));
  rest = rest.filter((p) => !dropMarks.has(p));
  return rest.slice(-POLL_CAP);
}

/** Ablegen — `false` heisst, die Abstimmungen liegen NIRGENDS (1409g, 1889x). */
function writeAll(polls: Poll[]): boolean {
  return heldOnDevice(placeLocal(POLL_KEY, JSON.stringify(trimToCap(polls))));
}

/** Dasselbe Konto? Gleiche Kennung oder belegt zusammengehörig. */
function sameAccount(a: string, b: string): boolean {
  return !!a && !!b && (a === b || isSenderAccountProven(a, b));
}

function rid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Sichtbare Abstimmungen einer Gruppe (nicht gelöscht), neueste zuerst. */
export function loadPolls(groupId: string): Poll[] {
  return readAll()
    .filter((p) => p.groupId === groupId && !p.deleted)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Zahl der sichtbaren Abstimmungen — fürs Aktivitäts-Signal des Bereichs. */
export function pollCount(groupId: string): number {
  return readAll().filter((p) => p.groupId === groupId && !p.deleted).length;
}

/** Interne Mutation; schreibt + notify + liefert die neue Abstimmung. */
function mutatePoll(pollId: string, fn: (p: Poll) => Poll): Poll | null {
  const all = readAll();
  const idx = all.findIndex((p) => p.id === pollId);
  if (idx < 0) return null;
  const next = fn(all[idx]);
  all[idx] = next;
  // Erst ablegen, dann melden (1409g): der Aufrufer faechert die Rueckgabe an
  // die Gruppe.
  if (!writeAll(all)) return null;
  notify();
  return next;
}

/** Neue Abstimmung anlegen (liefert die Wire-Form für den Fanout). */
export function createPoll(
  groupId: string,
  input: { question: string; options: string[]; multi: boolean; deadline?: string },
  me: { deviceId: string },
): Poll | null {
  const now = new Date().toISOString();
  const poll: Poll = {
    id: rid("poll"),
    groupId,
    question: input.question.trim() || "—",
    options: input.options
      .map((l) => l.trim())
      .filter(Boolean)
      .map((label) => ({ id: rid("po"), label })),
    multi: !!input.multi,
    deadline: input.deadline?.trim() || undefined,
    votes: [],
    createdBy: me.deviceId,
    createdAt: now,
    updatedAt: now,
  };
  const all = readAll();
  // Über dem Deckel wird nichts still verdrängt (2950c).
  if (all.filter((p) => !p?.deleted).length >= POLL_CAP) return null;
  all.push(poll);
  if (!writeAll(all)) return null;
  notify();
  return poll;
}

/** true, wenn die Frist gesetzt und abgelaufen ist (kein Abstimmen mehr). */
export function isPollClosed(poll: Poll): boolean {
  return !!poll.deadline && new Date(poll.deadline).getTime() <= Date.now();
}

/**
 * Meine Stimme setzen/ändern (ersetzt meine vorherige, LWW-Stempel jetzt).
 * `optionIds` ist die neue, VOLLSTÄNDIGE Wahl (leer = Stimme zurückziehen).
 * Bei Einzelwahl reduziert der Aufrufer auf höchstens eine Option.
 */
export function castVote(
  pollId: string,
  optionIds: string[],
  me: { deviceId: string; name: ShareableName },
): Poll | null {
  const now = new Date().toISOString();
  return mutatePoll(pollId, (p) => {
    if (isPollClosed(p)) return p;
    const valid = new Set(p.options.map((o) => o.id));
    const chosen = optionIds.filter((id) => valid.has(id));
    const picks = p.multi ? chosen : chosen.slice(0, 1);
    const rest = p.votes.filter((v) => v.voterDeviceId !== me.deviceId);
    const vote: PollVote = { voterDeviceId: me.deviceId, voterName: me.name, optionIds: picks, updatedAt: now };
    return { ...p, votes: [...rest, vote] };
  });
}

/** Eine ganze Abstimmung löschen (deleted-LWW-Marke). */
export function removePoll(pollId: string): Poll | null {
  return mutatePoll(pollId, (p) => ({ ...p, deleted: true, deletedAt: new Date().toISOString() }));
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

function sanitizeOptions(options: unknown): PollOption[] {
  if (!Array.isArray(options)) return [];
  const out: PollOption[] = [];
  const seen = new Set<string>();
  for (const o of options) {
    // Eindeutige, begrenzte Options-Ids (2950c): eine doppelte Id zählte sonst
    // eine Stimme zweimal.
    if (o && typeof o.id === "string" && o.id && o.id.length <= ID_MAX && !seen.has(o.id) && typeof o.label === "string") {
      seen.add(o.id);
      out.push({ id: o.id, label: o.label.slice(0, OPTION_MAX) });
      if (out.length >= OPTIONS_MAX) break;
    }
  }
  return out;
}

function sanitizeVotes(votes: unknown): PollVote[] {
  if (!Array.isArray(votes)) return [];
  const out: PollVote[] = [];
  for (const v of votes) {
    if (v && typeof v.voterDeviceId === "string" && v.voterDeviceId && isAcceptableAreaStamp(v.updatedAt) && Array.isArray(v.optionIds)) {
      out.push({
        voterDeviceId: v.voterDeviceId,
        voterName: typeof v.voterName === "string" ? v.voterName.slice(0, NAME_MAX) : "",
        optionIds: v.optionIds.filter((x: unknown) => typeof x === "string"),
        updatedAt: v.updatedAt,
      });
    }
  }
  return out;
}

/**
 * Eine Stimme in die Regeln DIESER Abstimmung bringen (2950c): nur Options-Ids,
 * die es gibt, jede einmal, bei Einzelwahl höchstens eine. `null` = die Stimme
 * kam nach der Frist und zählt nicht.
 */
function fitVote(v: PollVote, poll: Pick<Poll, "options" | "multi" | "deadline">): PollVote | null {
  const deadline = poll.deadline ? Date.parse(poll.deadline) : NaN;
  if (Number.isFinite(deadline) && areaStampMs(v.updatedAt) > deadline) return null;
  const valid = new Set(poll.options.map((o) => o.id));
  const picks = [...new Set(v.optionIds.filter((id) => valid.has(id)))];
  return { ...v, optionIds: poll.multi ? picks : picks.slice(0, 1) };
}

/**
 * Der reine MERGE — Meta per LWW (Ersteller-Autorität), Stimmen PRO WÄHLER per
 * LWW (Union). Herausgelöst (1655), damit der Weg vom Kontakt und der Weg vom
 * eigenen Gerät dieselbe Zusammenführung benutzen.
 *
 * `sender` (2950c) ist der belegte Absender, wenn der Stand von einem MITGLIED
 * kommt (`undefined` = vom eigenen Gerät über den Verteiler). Dann gilt:
 *  * eine NEUE Abstimmung nur, wenn der Absender ihr Ersteller ist (Konto);
 *  * Frage/Optionen/Frist/Löschen nur vom Ersteller (Konto);
 *  * Stimmen nur die des Absenders selbst — die mitgereisten Stimmen anderer
 *    bringt jeder Wähler selbst, sonst ließen sie sich fälschen;
 *  * keine Abstimmung wechselt über die gleiche Kennung die Gruppe.
 * Für alle Wege: Stempel gültig und nicht zu weit voraus, Stimmen nach der Frist
 * zählen nicht, Einzelwahl hat höchstens eine Option, nur bekannte Option-Ids.
 *
 * **Warum das gerade hier zählt:** ein reines „neuester Stempel gewinnt" über
 * die ganze Abstimmung würde beim Zusammenführen zweier Geräte eine STIMME
 * wegwerfen. Die Union nach `voterDeviceId` unten tut das nicht — und weil der
 * Geräte-Weg denselben Merge benutzt, gilt das dort genauso wie beim Mitglied.
 */
function mergeIncomingPoll(incoming: Poll, sender?: string): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  if (!incoming.id || incoming.id.length > ID_MAX || !incoming.groupId) return false;
  if (!isAcceptableAreaStamp(incoming.updatedAt)) return false;
  const clean: Poll = {
    id: incoming.id,
    groupId: incoming.groupId,
    question: typeof incoming.question === "string" ? incoming.question.slice(0, QUESTION_MAX) : "—",
    options: sanitizeOptions(incoming.options),
    multi: incoming.multi === true,
    deadline: typeof incoming.deadline === "string" && Number.isFinite(Date.parse(incoming.deadline)) ? incoming.deadline : undefined,
    votes: sanitizeVotes(incoming.votes),
    createdBy: typeof incoming.createdBy === "string" ? incoming.createdBy : "",
    createdAt: isAcceptableAreaStamp(incoming.createdAt) ? incoming.createdAt : incoming.updatedAt,
    updatedAt: incoming.updatedAt,
    deleted: incoming.deleted === true && isAcceptableAreaStamp(incoming.deletedAt) ? true : undefined,
    deletedAt: incoming.deleted === true && isAcceptableAreaStamp(incoming.deletedAt) ? incoming.deletedAt : undefined,
  };
  const fromMember = sender !== undefined;
  // Ein Mitglied bringt nur seine EIGENE Stimme mit (2950c).
  const ownVote = (v: PollVote) => !fromMember || sameAccount(v.voterDeviceId, sender);
  const all = readAll();
  const idx = all.findIndex((p) => p.id === clean.id);
  if (idx < 0) {
    if (fromMember && !sameAccount(clean.createdBy, sender)) return false;
    const votes = clean.votes.filter(ownVote).map((v) => fitVote(v, clean)).filter((v): v is PollVote => !!v);
    all.push({ ...clean, votes });
    if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
    notify();
    return true;
  }
  const local = all[idx];
  if (fromMember && local.groupId !== clean.groupId) return false;
  // Ersteller-Autorität (2950c): Meta und Löschen nur vom Konto des Erstellers.
  const byCreator = !fromMember || (sameAccount(local.createdBy, sender) && sameAccount(local.createdBy, clean.createdBy));
  // Meta (Frage/Optionen/Frist/Mehrfachwahl) per LWW über updatedAt.
  const metaNewer = byCreator && isAreaStampNewer(clean.updatedAt, local.updatedAt);
  const question = metaNewer ? clean.question : local.question;
  const options = metaNewer ? clean.options : local.options;
  const multi = metaNewer ? clean.multi : local.multi;
  const deadline = metaNewer ? clean.deadline : local.deadline;
  const updatedAt = metaNewer ? clean.updatedAt : local.updatedAt;
  // Löschen per LWW über deletedAt.
  const delNewer = byCreator && isAreaStampNewer(clean.deletedAt, local.deletedAt);
  const deleted = delNewer ? clean.deleted : local.deleted;
  const deletedAt = delNewer ? clean.deletedAt : local.deletedAt;
  // Stimmen: Union nach voterDeviceId, je Wähler LWW über updatedAt.
  const byVoter = new Map<string, PollVote>();
  for (const v of local.votes) byVoter.set(v.voterDeviceId, v);
  for (const v of clean.votes) {
    if (!ownVote(v)) continue;
    const cur = byVoter.get(v.voterDeviceId);
    if (!cur || isAreaStampNewer(v.updatedAt, cur.updatedAt)) byVoter.set(v.voterDeviceId, v);
  }
  const meta = { options, multi, deadline };
  const votes = Array.from(byVoter.values()).map((v) => fitVote(v, meta)).filter((v): v is PollVote => !!v);
  all[idx] = { ...local, question, options, multi, deadline, updatedAt, deleted, deletedAt, votes };
  if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/**
 * Can `sender` NEVER place this poll? (2950c) — a known id from another group.
 * Sending it again changes nothing; the receipt says so.
 */
export function isPollRefused(incoming: Poll, sender: string): boolean {
  void sender;
  const local = readAll().find((p) => p.id === incoming?.id);
  return !!local && local.groupId !== incoming.groupId;
}

/**
 * A poll this device does not hold yet, sent by someone who is not its creator
 * (2950x) — a vote that overtook the poll, or the poll still waits for „Annehmen"
 * here. Not taken now, but NOT refused: once the creator's poll is stored, the
 * same packet places (the sender's ledger sends it again).
 */
export function pollWaitsForCreator(incoming: Poll, sender: string): boolean {
  if (readAll().some((p) => p.id === incoming?.id)) return false;
  return !sameAccount(typeof incoming?.createdBy === "string" ? incoming.createdBy : "", sender);
}

/**
 * Eingehende Abstimmung eines MITGLIEDS übernehmen. Die Leitungs-/Mitglieds-
 * Bindung prüft der Aufrufer (use-p2p-handlers); `senderDeviceId` ist der dort
 * belegte Absender, an ihm hängen Ersteller- und Wähler-Rechte (2950c).
 * Liefert true, wenn etwas übernommen wurde.
 */
export function applyReceivedPoll(incoming: Poll, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  if (!mergeIncomingPoll(incoming, senderDeviceId)) return false;
  // Auch eine FREMDE Abstimmung geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`) — gespiegelt wird der zusammengeführte Stand, nicht
  // das eingegangene Paket: sonst verlöre das Zweitgerät meine eigene Stimme.
  mirrorPoll(readAll().find((p) => p.id === incoming.id) ?? null);
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel).
 */
export function applySyncedPoll(incoming: Poll): boolean {
  return mergeIncomingPoll(incoming);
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
    // 3005ai: whoever votes next sends my vote on to all — the whole-list rule.
    const wire = pollWithOwnNameGated(poll, groupAudience(loadGroupMembers(poll.groupId).map((m) => m.deviceId), recipientDeviceIds));
    window.dispatchEvent(new CustomEvent("aregoland-send-poll", { detail: { poll: wire, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadPollPending(roomId: string): Poll[] {
  return readLocalList<Poll>(PENDING_PREFIX + roomId);
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 40 still die älteste wartende Abstimmung heraus. Die
 * Schlange hält je Abstimmung nur den neuesten Stand, ist also durch den Deckel
 * der Abstimmungen begrenzt.
 */
export function writePollPending(roomId: string, items: Poll[]): boolean {
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), items));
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
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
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
  const all = readAll();
  const gone = all.filter((p) => p.groupId === groupId);
  const rest = all.filter((p) => p.groupId !== groupId);
  // Nicht abgelegt ⇒ die Abstimmungen stehen noch (2950c): keine Lösch-Notiz.
  if (rest.length !== all.length && writeAll(rest)) {
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`):
    // ohne sie böte ein Schwestergerät, das die Räumung noch nicht kennt, seinen
    // Bestand beim nächsten Treffen an, und die Abstimmungen der verlassenen
    // Gruppe lägen hier wieder als unsichtbare Waisen (**R6**).
    if (!applyingSynced) for (const p of gone) syncRemove(POT_POLL, p.id);
  }
  for (const roomId of listPollPendingRooms()) {
    const items = loadPollPending(roomId);
    const keep = items.filter((p) => p.groupId !== groupId);
    if (keep.length !== items.length) writePollPending(roomId, keep);
  }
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
  if (!from || !to || from === to) return 0;
  const all = readAll();
  let n = 0;
  const next = all.map((p) => (p?.groupId === from ? (n++, { ...p, groupId: to }) : p));
  if (n === 0) return 0;
  if (!writeAll(next)) return 0; // nicht abgelegt ⇒ nicht umgezogen (2950c)
  notify();
  if (!applyingSynced) for (const p of next) { if (p?.groupId === to) mirrorPoll(p); }
  return n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Eine Abstimmung LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropPollLocal(id: string): boolean {
  const all = readAll();
  const rest = all.filter((p) => p.id !== id);
  if (rest.length === all.length) return false;
  if (!writeAll(rest)) return false;
  notify();
  return true;
}

let pollSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initPollSync(): void {
  if (pollSyncWired) return;
  pollSyncWired = true;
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
