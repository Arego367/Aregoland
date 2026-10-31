/**
 * Gemeinsame Termine zurückholen (Aufgabe 901c) — Anhängsel der Chat-Rückholung.
 *
 * Wer sein Gerät verliert, verliert auch seinen Kalender. Was er MIT ANDEREN
 * geteilt hat, liegt aber noch bei denen — und genau das zieht wieder nach
 * (Aras, 876j: „bei Terminen und Co könnten das die gemeinsamen sein, die sollten
 * sich gerne wieder synchronisieren"). Rein PRIVATE Termine sind weg und bleiben
 * weg: die hat kein Kontakt, und das wird ehrlich benannt statt kaschiert.
 *
 * KEINE EIGENE ZUSTIMMUNGS-FRAGE — anders als beim Chat-Verlauf (901a).
 * Begründung: Ein gemeinsamer Termin ist einer, bei dem der Fragende ohnehin
 * schon Beteiligter ist — er steht als Eingeladener drin oder ist selbst der
 * Organisator. Zurückgeschickt wird ausschließlich das, was ihm gegenüber schon
 * einmal bewusst geteilt wurde; es entsteht keine neue Offenlegung, über die
 * jemand entscheiden müsste. Eine zweite Frage wäre eine Frage ohne Inhalt.
 * Der Riegel ist stattdessen der Filter beim Gebenden: was den Fragenden nicht
 * betrifft, verlässt das Gerät nicht.
 *
 * Kein Server: die Antwort reist über dieselbe E2E-verschlüsselte 1:1-Leitung wie
 * eine normale Termin-Einladung (`calendar_invite`), ausgelöst von derselben
 * Anfrage wie der Chat-Verlauf (`history_restore_request`).
 *
 * ZWEI RICHTUNGEN, weil ein geteilter Termin zwei Seiten hat:
 *  - `invites` — Termine, die ICH organisiere und zu denen der Fragende
 *    eingeladen ist. Er bekommt sie als ganz normale Einladung zurück.
 *  - `own` — Termine, die DER FRAGENDE organisiert hat und zu denen ich
 *    eingeladen bin. Aus meiner Einladungs-Kopie baut er seinen eigenen Termin
 *    wieder auf, mit mir als Eingeladenem. Ohne diese Richtung käme genau das
 *    nicht zurück, was der Nutzer selbst angelegt hatte.
 *
 * UMFANG: nur Termine ab heute. Ein vergangener Termin ist für die Zukunft
 * bedeutungslos, würde die Antwort aber unbegrenzt aufblähen. Gedeckelt auf
 * {@link RESYNC_MAX_EVENTS} je Richtung.
 *
 * PRIVACY-SHIELD (1179) gilt unverändert: ein abgeschirmter Termin geht nur an
 * die Whitelist mit Inhalt, an alle anderen als reiner „Geblockt"-Zeitblock —
 * exakt derselbe Bau wie beim ersten Teilen (`use-calendar-sync-outbox.ts`).
 *
 * Since 4100 the rules run in the core (part `sync`, `core/src/cards/day/
 * sync.rs`): what a packet holds, how it is cut, what an incoming one may
 * create, the order record. The web keeps the wire form per recipient (the
 * send path's builder), the line proof (card 4), the deletion notes, the
 * entry check of the wire part and the send.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { CalendarEvent, InviteStatus } from "@/app/types";
import type { CalendarInviteMessage } from "@/app/lib/p2p-manager";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { buildCalendarInviteMessage } from "@/app/lib/calendar-invitations";
import { calendarSyncCall, POT_EVENT, POT_INVITATION } from "@/app/lib/calendar-sync";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { RESTORE_TTL_MS } from "@/app/lib/history-restore";
import { localKeyFamily } from "@/app/lib/local-store";
import { parseCalendarInvite, parseResyncOwnEvent } from "@/app/lib/day-wire-guard";

/** Höchstens so viele Termine je Richtung — Deckel gegen aufgeblähte Antworten. */
export const RESYNC_MAX_EVENTS = 200;
// Termine je Paket: 25 (klein halten, der Datenkanal stückelt sonst selbst) —
// the core's `CHUNK_MAX_EVENTS` (`chunkCalendarResync`).

/**
 * Ein Termin, den der Fragende SELBST organisiert hat — rekonstruiert aus meiner
 * Einladungs-Kopie. Bewusst schlank: mehr als das hat ein Eingeladener nie
 * bekommen (keine Erinnerungen, keine Farbe, keine weiteren Eingeladenen).
 */
export interface ResyncOwnEvent {
  eventId: string;
  title: string;
  date: string;
  startTime: string;
  duration: string;
  note?: string;
  address?: string;
  /** Meine Zu-/Absage — damit sie beim Organisator nicht verloren geht. */
  myStatus: InviteStatus;
  /** 2944c #9: das Zeitfenster vollständig (Serie, Spanne, freie Dauer). */
  rrule?: string;
  exdates?: string[];
  skipDays?: string[];
  endDate?: string;
  spanMode?: CalendarEvent["spanMode"];
  customDurationMinutes?: number;
}

/** Eine Antwort-Ladung (in Pakete geschnitten). */
export interface CalendarResyncPacket {
  invites: CalendarInviteMessage[];
  own: ResyncOwnEvent[];
}

/** Heutiges Datum als `YYYY-MM-DD` in lokaler Zeit (wie die Termin-Daten). */
function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Card 4's line proof: does device `id` belong to the account of `of`? */
const proven = (id: string, of: string): boolean => isSenderAccountProven(id, of);

/**
 * Before the cards module stands an order write follows once it does, in
 * call order (the delivery waits for the module too).
 */
function withCards(fn: () => void): void {
  if (cardsReady()) fn();
  else void whenCards().then(fn).catch((err: unknown) => console.warn("[calendar] resync order failed", err));
}

// ── Gebende Seite: die Antwort bauen ─────────────────────────────────────────

/**
 * Alles, was ich diesem Kontakt an gemeinsamen Terminen zurückgeben kann —
 * gefiltert auf genau das, was ihn betrifft, ab heute, gedeckelt.
 *
 * `myDeviceId`/`myName` sind die eigenen Angaben für den Organisator-Teil der
 * Einladung (identisch zum normalen Teilen-Pfad).
 */
export function buildCalendarResync(input: {
  peerId: string;
  myDeviceId: string;
  myName: ShareableName;
}): CalendarResyncPacket {
  const { peerId, myDeviceId, myName } = input;
  // Richtung 1 — meine Termine, zu denen der Fragende eingeladen ist; Richtung 2
  // — seine eigenen, von denen ich eine Einladung halte (the core's rules).
  const { invites, own } = calendarSyncCall<{ invites: Array<{ ev: CalendarEvent; to: string }>; own: ResyncOwnEvent[] }>(
    false, "resyncBuild", { peerId, myDeviceId, today: todayIso() }, proven,
  );
  // The send path's own builder: the Privacy-Shield (1179) is decided in one
  // place, per person, and the two ways cannot drift apart.
  return { invites: invites.map(({ ev, to }) => buildCalendarInviteMessage(ev, to, myName, myDeviceId)), own };
}

/** Schneidet die Antwort in Pakete, damit kein Datenkanal-Paket zu groß wird. */
export function chunkCalendarResync(packet: CalendarResyncPacket): CalendarResyncPacket[] {
  return calendarSyncCall<CalendarResyncPacket[]>(false, "resyncChunk", { packet });
}

// ── Fragende Seite: die Antwort übernehmen ───────────────────────────────────

/**
 * Übernimmt die zurückgeholten eigenen Termine. Gibt zurück, wie viele NEU
 * angelegt wurden.
 *
 * Schranken (der Aufrufer hat zusätzlich geprüft, dass ich selbst gefragt habe
 * und das Zeitfenster offen ist):
 *  - Ein Termin, den ich schon habe, wird NICHT überschrieben — der lokale Stand
 *    ist immer der frischere (der Kontakt hält nur eine Einladungs-Kopie).
 *  - Ein Termin, den ich bewusst gelöscht habe (Lösch-Notiz), bleibt gelöscht —
 *    eine Rückholung darf nichts wiederbeleben.
 */
export function applyResyncOwnEvents(input: {
  events: unknown;
  peerId: string;
  peerName: ShareableName;
  myDeviceId: string;
}): number {
  const list = Array.isArray(input.events) ? input.events.slice(0, RESYNC_MAX_EVENTS) : [];
  if (list.length === 0) return 0;
  // 2944c #21: jede Angabe geprüft wie bei einer Einladung (`day-wire-guard`)
  // — kaputte Einträge fallen weg, statt als eigener Termin den Kalender zu
  // vergiften und von dort auf die eigenen Geräte zu reisen.
  const items = list.map((raw) => parseResyncOwnEvent(raw));
  // 817h-Muster: eine Lösch-Notiz heißt „bewusst weg" — dann nicht
  // wiederbeleben. BEIDE Töpfe zählen: derselbe Schlüssel steht bei mir als
  // eigener Termin (`cal_event`) und beim Eingeladenen als Einladung
  // (`cal_invitation`); gelöscht haben kann ihn eine Seite in jedem der beiden.
  const tombs = items.map((it) => (it ? [tombstonedAt(POT_EVENT, it.eventId), tombstonedAt(POT_INVITATION, it.eventId)] : null));
  // Ein zurückgeholter Termin ist ab jetzt ein ganz normaler eigener Termin —
  // die Übergabe an die eigenen Geräte spielt der Kern zurück.
  return calendarSyncCall<number>(true, "resyncOwn", {
    items, tombs, peerId: input.peerId, peerName: input.peerName, myDeviceId: input.myDeviceId,
  });
}

/**
 * Übernimmt die zurückgeholten Einladungen (Termine, die der Kontakt
 * organisiert). Gibt zurück, wie viele NEU dazukamen.
 *
 * BEWUSST OHNE das Zustimmungs-Gate beim Teilen (864): Ich habe diesen Kontakt
 * gerade selbst um meine gemeinsamen Termine gebeten — das IST die Zustimmung,
 * und zwar eine für den ganzen Vorgang statt einer pro Termin. Ein Gate hier
 * würde nach einem Geräte-Verlust hundert Einzelabfragen aufwerfen und die
 * Rückholung unbenutzbar machen. Die Schranke bleibt eng: nur vom angefragten
 * Kontakt, nur im offenen Zeitfenster (prüft der Aufrufer), nur Einladungen, die
 * er selbst organisiert.
 */
export function applyResyncInvites(input: {
  invites: unknown;
  peerId: string;
}): number {
  const list = Array.isArray(input.invites) ? input.invites.slice(0, RESYNC_MAX_EVENTS) : [];
  if (list.length === 0) return 0;
  // 2944c #21: dieselbe Eingangs-Prüfung wie bei der einzelnen Einladung.
  const invites = list.map((raw) => parseCalendarInvite(raw));
  // A tombstone blocks a new invitation (817h), as `addInvitation` reads it.
  const tombs = invites.map((inv) => (inv ? tombstonedAt(POT_INVITATION, inv.eventId) : 0));
  // Der Organisator MUSS der angefragte Kontakt sein — sonst schöbe er mir
  // fremde Termine unter (the core asks the line for a sibling device).
  return calendarSyncCall<number>(true, "resyncInvites", { invites, tombs, peerId: input.peerId }, proven);
}

// ── Outbox: die Antwort wartet, bis sie wirklich rausgeht ───────────────────
//
// Die Antwort war zuerst ein SOFORT-REFLEX auf die eingehende Anfrage — und
// konnte damit still verloren gehen: Die Anfrage selbst ist inhaltsfrei und
// läuft auch über eine noch ungeprüfte Leitung herein, das Senden der Termine
// ist aber (zu Recht) fail-closed geriegelt. Steht die geprüfte Signal-Linie in
// genau diesem Moment noch nicht, blockt der Riegel — und es gab nichts, was
// den Versuch wiederholt hätte.
//
// „Der Fragende versucht es halt nochmal" trägt hier NICHT: Er darf nur fragen,
// solange sein Verlauf leer ist (`canAskForHistory`), und genau der füllt sich
// gerade durch die Rückholung. Es gibt also keinen zweiten Anlauf; die Termine
// wären für immer weg gewesen.
//
// Darum derselbe Weg wie beim erteilten Verlauf-Ja: Auftrag lokal ablegen, im
// Wieder-Online-Flush ausliefern, erst nach ERFOLG löschen. Kein Server-Puffer —
// der Auftrag liegt auf dem Gerät des Gebenden.

const RESYNC_PREFIX = "aregoland_calendar_resync_grant_";
const resyncKey = localKeyFamily(RESYNC_PREFIX, {
  stays: "transport",
  why: "Offener Rücklauf-Auftrag je Leitung, der beim nächsten Treffen ausgeliefert und dann gelöscht wird.",
});
// Read and written by the core (part `sync`, `order*`); the door is answered here.
void resyncKey;

/** Ein noch nicht ausgelieferter Termin-Rücklauf, je Transport-Room. */
export interface CalendarResyncOrder {
  requestId: string;
  createdAt: number;
}

/**
 * Merkt vor, dass diesem Room die gemeinsamen Termine zustehen. Ein neuer
 * Auftrag ersetzt den alten (es zählt immer die jüngste Anfrage).
 */
export function noteCalendarResync(transportRoomId: string, requestId: string): void {
  if (!transportRoomId || !requestId) return;
  withCards(() => calendarSyncCall<void>(true, "orderNote", { roomId: transportRoomId, requestId }));
}

/**
 * Der offene Auftrag — oder null. Räumt sich selbst weg, wenn er zu alt ist:
 * dieselbe Frist wie die Anfrage, auf die er antwortet ({@link RESTORE_TTL_MS}).
 * Ein ewiger Eintrag hielte den Room sonst für immer in der Wieder-Online-Runde.
 * Needs the cards module (the delivery waits for it).
 */
export function loadCalendarResync(transportRoomId: string): CalendarResyncOrder | null {
  return calendarSyncCall<CalendarResyncOrder | null>(true, "orderLoad", { roomId: transportRoomId, ttl: RESTORE_TTL_MS });
}

export function clearCalendarResync(transportRoomId: string): void {
  // 2943 (I MED 1): the shelf too — the core's store door drops both.
  withCards(() => calendarSyncCall<void>(true, "orderClear", { roomId: transportRoomId }));
}

/** Abgelaufene Aufträge wegräumen (Lesen genügt — {@link loadCalendarResync} räumt selbst). */
export function pruneCalendarResync(): void {
  // The family's keys include those that live only on the catch-up shelf
  // (2943 I MED 1) — a raw key scan would never prune those.
  withCards(() => calendarSyncCall<void>(true, "orderPrune", { ttl: RESTORE_TTL_MS }));
}

/** Was beim Ausliefern herauskam. */
export type ResyncDelivery =
  /** Alles raus, Auftrag erledigt. */
  | "done"
  /** Es ging (noch) nicht raus — der Auftrag BLEIBT für den nächsten Anlauf. */
  | "kept"
  /** Kein Auftrag da bzw. nichts Gemeinsames zu geben — nichts zu tun. */
  | "nothing";
/**
 * Den offenen Auftrag ausliefern. Das Senden reicht der Aufrufer herein (nur er
 * kennt den P2P-Manager) — der Ablauf selbst steht hier, weil an ihm die
 * Zusicherung hängt: **Geht ein Paket nicht raus, bleibt der Auftrag liegen.**
 * Genau das fehlte anfangs und ließ die Termine still verschwinden, wenn der
 * fail-closed-Riegel im falschen Moment zuschlug.
 *
 * Der nächste Anlauf baut die Pakete FRISCH und schickt alle noch einmal. Das
 * ist Absicht: der Empfänger legt nur an, was er noch nicht hat, ein zweiter
 * Durchlauf dupliziert also nichts — und ein inzwischen geänderter Termin reist
 * im neuen Stand.
 */
export async function deliverCalendarResync(input: {
  roomId: string;
  peerId: string;
  myDeviceId: string;
  myName: ShareableName;
  send: (packet: {
    requestId: string;
    idx: number;
    total: number;
    invites: unknown[];
    own: unknown[];
  }) => Promise<boolean>;
}): Promise<ResyncDelivery> {
  // 3897a, 4100: the order and the own appointments are the core's (cards module).
  await whenCards();
  const order = loadCalendarResync(input.roomId);
  if (!order) return "nothing";
  const packets = chunkCalendarResync(
    buildCalendarResync({
      peerId: input.peerId,
      myDeviceId: input.myDeviceId,
      myName: input.myName,
    }),
  );
  if (packets.length === 0) {
    // Nichts Gemeinsames da — erledigt, ohne dass etwas rausgeht. Sonst läge der
    // Auftrag die volle Frist herum und zöge bei jedem Online-Werden eine
    // Verbindung hoch.
    clearCalendarResync(input.roomId);
    return "nothing";
  }
  for (let idx = 0; idx < packets.length; idx++) {
    const ok = await input.send({
      requestId: order.requestId,
      idx,
      total: packets.length,
      invites: packets[idx].invites,
      own: packets[idx].own,
    });
    if (!ok) return "kept";
  }
  clearCalendarResync(input.roomId);
  return "done";
}
