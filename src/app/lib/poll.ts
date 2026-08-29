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
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { listLocalKeys, readLocalList, writeLocal, writeLocalList } from "@/app/lib/local-store";

export interface PollOption {
  id: string;
  label: string;
}

export interface PollVote {
  voterDeviceId: string;
  voterName: string;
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

const POLL_KEY = "aregoland_polls";
const POLL_CAP = 200;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const POLL_PENDING_PREFIX = "aregoland_poll_pending_";
const PENDING_PREFIX = POLL_PENDING_PREFIX;
const PENDING_CAP_PER_ROOM = 40;

export const POLL_EVENT = "aregoland-poll-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(POLL_EVENT)); } catch { /* noop */ }
}

function readAll(): Poll[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return readLocalList<Poll>(POLL_KEY);
}

/** Ablegen — `false` heisst, die Abstimmungen liegen NICHT so da (1409g). */
function writeAll(polls: Poll[]): boolean {
  return writeLocal(POLL_KEY, JSON.stringify(polls.slice(-POLL_CAP)));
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
  me: { deviceId: string; name: string },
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

/** Namen der Wähler einer Option (fürs Aufklappen „wer hat gestimmt"). */
export function optionVoterNames(poll: Poll, optionId: string): string[] {
  return poll.votes.filter((v) => v.optionIds.includes(optionId)).map((v) => v.voterName);
}

/** Meine aktuelle Wahl (Options-Ids) in dieser Abstimmung. */
export function myPollChoice(poll: Poll, myDeviceId: string): string[] {
  return poll.votes.find((v) => v.voterDeviceId === myDeviceId)?.optionIds ?? [];
}

// ── Empfang / Merge ──────────────────────────────────────────────────────────

function sanitizeOptions(options: unknown): PollOption[] {
  if (!Array.isArray(options)) return [];
  const out: PollOption[] = [];
  for (const o of options) {
    if (o && typeof o.id === "string" && typeof o.label === "string") out.push({ id: o.id, label: o.label });
  }
  return out;
}

function sanitizeVotes(votes: unknown): PollVote[] {
  if (!Array.isArray(votes)) return [];
  const out: PollVote[] = [];
  for (const v of votes) {
    if (v && typeof v.voterDeviceId === "string" && typeof v.updatedAt === "string" && Array.isArray(v.optionIds)) {
      out.push({
        voterDeviceId: v.voterDeviceId,
        voterName: typeof v.voterName === "string" ? v.voterName : "",
        optionIds: v.optionIds.filter((x: unknown) => typeof x === "string"),
        updatedAt: v.updatedAt,
      });
    }
  }
  return out;
}

/**
 * Eingehende Abstimmung übernehmen — Meta per LWW (Ersteller-Autorität),
 * Stimmen PRO WÄHLER per LWW (Union). Die Absender-/Mitglieds-Bindung prüft der
 * Aufrufer (use-p2p-handlers). Liefert true, wenn etwas übernommen wurde.
 */
export function applyReceivedPoll(incoming: Poll): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  const clean: Poll = {
    id: incoming.id,
    groupId: incoming.groupId,
    question: typeof incoming.question === "string" ? incoming.question : "—",
    options: sanitizeOptions(incoming.options),
    multi: incoming.multi === true,
    deadline: typeof incoming.deadline === "string" ? incoming.deadline : undefined,
    votes: sanitizeVotes(incoming.votes),
    createdBy: typeof incoming.createdBy === "string" ? incoming.createdBy : "",
    createdAt: typeof incoming.createdAt === "string" ? incoming.createdAt : new Date().toISOString(),
    updatedAt: typeof incoming.updatedAt === "string" ? incoming.updatedAt : "",
    deleted: incoming.deleted === true ? true : undefined,
    deletedAt: typeof incoming.deletedAt === "string" ? incoming.deletedAt : undefined,
  };
  const all = readAll();
  const idx = all.findIndex((p) => p.id === clean.id);
  if (idx < 0) {
    all.push(clean);
    if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
    notify();
    return true;
  }
  const local = all[idx];
  // Meta (Frage/Optionen/Frist/Mehrfachwahl) per LWW über updatedAt.
  const metaNewer = (clean.updatedAt ?? "") > (local.updatedAt ?? "");
  const question = metaNewer ? clean.question : local.question;
  const options = metaNewer ? clean.options : local.options;
  const multi = metaNewer ? clean.multi : local.multi;
  const deadline = metaNewer ? clean.deadline : local.deadline;
  const updatedAt = metaNewer ? clean.updatedAt : local.updatedAt;
  // Löschen per LWW über deletedAt.
  const localDel = local.deletedAt ?? "";
  const incDel = clean.deletedAt ?? "";
  const deleted = incDel > localDel ? clean.deleted : local.deleted;
  const deletedAt = incDel > localDel ? clean.deletedAt : local.deletedAt;
  // Stimmen: Union nach voterDeviceId, je Wähler LWW über updatedAt.
  const byVoter = new Map<string, PollVote>();
  for (const v of local.votes) byVoter.set(v.voterDeviceId, v);
  for (const v of clean.votes) {
    const cur = byVoter.get(v.voterDeviceId);
    if (!cur || (v.updatedAt ?? "") > (cur.updatedAt ?? "")) byVoter.set(v.voterDeviceId, v);
  }
  all[idx] = { ...local, question, options, multi, deadline, updatedAt, deleted, deletedAt, votes: Array.from(byVoter.values()) };
  if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/** Eine Abstimmung an die Gruppen-Mitglieder-Geräte fächern (Outbox fängt das Event). */
export function announcePoll(poll: Poll | null, recipientDeviceIds: string[]): void {
  if (!poll || typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-poll", { detail: { poll, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadPollPending(roomId: string): Poll[] {
  return readLocalList<Poll>(PENDING_PREFIX + roomId);
}

function writePollPending(roomId: string, items: Poll[]): boolean {
  return writeLocalList(PENDING_PREFIX + roomId, items.slice(-PENDING_CAP_PER_ROOM));
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listPollPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addPollPending(roomId: string, poll: Poll): boolean {
  const rest = loadPollPending(roomId).filter((p) => p.id !== poll.id);
  return writePollPending(roomId, [...rest, poll]);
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
  const rest = all.filter((p) => p.groupId !== groupId);
  if (rest.length !== all.length) {
    writeAll(rest);
    notify();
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
  writeAll(next);
  notify();
  return n;
}
