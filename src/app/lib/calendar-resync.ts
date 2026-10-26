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
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { CalendarEvent, InviteStatus } from "@/app/types";
import type { CalendarInviteMessage } from "@/app/lib/p2p-manager";
import { loadCalendarEvents, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { whenCards } from "@/app/lib/core/app-core";
import { loadInvitations, addInvitation, buildCalendarInviteMessage } from "@/app/lib/calendar-invitations";
import { broadcastEventUpsert, POT_EVENT, POT_INVITATION } from "@/app/lib/calendar-sync";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { RESTORE_TTL_MS } from "@/app/lib/history-restore";
import { writeLocal, readLocal, dropLocal, localKeyFamily, localStorageKeys, listLocalKeys } from "@/app/lib/local-store";
import { parseCalendarInvite, parseResyncOwnEvent } from "@/app/lib/day-wire-guard";

/** Höchstens so viele Termine je Richtung — Deckel gegen aufgeblähte Antworten. */
export const RESYNC_MAX_EVENTS = 200;
/** Termine je Paket (klein halten, der Datenkanal stückelt sonst selbst). */
const CHUNK_MAX_EVENTS = 25;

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

/** Gehört diese Aregoland-ID zum Konto des Fragenden? (Zweitgeräte mitgedacht) */
function belongsToPeer(deviceId: string, peerId: string): boolean {
  if (!deviceId || !peerId) return false;
  return deviceId === peerId || isSenderAccountProven(deviceId, peerId);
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
  const today = todayIso();

  // Richtung 1 — meine Termine, zu denen der Fragende eingeladen ist.
  const invites: CalendarInviteMessage[] = [];
  for (const ev of loadCalendarEvents()) {
    if (!ev?.id || !ev.date || ev.date < today) continue;
    const organizerId = ev.organizerDeviceId ?? myDeviceId;
    // Nur EIGENE Termine — für fremde bin ich nicht die Quelle.
    if (!belongsToPeer(organizerId, myDeviceId)) continue;
    const invitee = ev.invitees?.find((i) => belongsToPeer(i.deviceId, peerId));
    if (!invitee) continue;
    // The send path's own builder: the Privacy-Shield (1179) is decided in one
    // place, per person, and the two ways cannot drift apart.
    invites.push(buildCalendarInviteMessage(ev, invitee.deviceId, myName, myDeviceId));
    if (invites.length >= RESYNC_MAX_EVENTS) break;
  }

  // Richtung 2 — seine eigenen Termine, von denen ich eine Einladung halte.
  const own: ResyncOwnEvent[] = [];
  for (const inv of loadInvitations()) {
    if (!inv?.eventId || !inv.date || inv.date < today) continue;
    if (!belongsToPeer(inv.organizerDeviceId, peerId)) continue;
    // Ein „Geblockt"-Eintrag (Privacy-Shield) trägt keinen Inhalt — daraus lässt
    // sich sein Termin nicht wiederherstellen, also gar nicht erst schicken.
    if (inv.blocked) continue;
    // Eine zurückgezogene Einladung ist beim Organisator gelöscht — sie darf ihm
    // nicht als „dein Termin" zurückgereicht werden.
    if (inv.revoked) continue;
    own.push({
      eventId: inv.eventId,
      title: inv.title,
      date: inv.date,
      startTime: inv.startTime,
      duration: inv.duration,
      ...(inv.note ? { note: inv.note } : {}),
      ...(inv.address ? { address: inv.address } : {}),
      myStatus: inv.myStatus,
      ...(inv.rrule ? { rrule: inv.rrule } : {}),
      ...(inv.exdates?.length ? { exdates: inv.exdates } : {}),
      ...(inv.skipDays?.length ? { skipDays: inv.skipDays } : {}),
      ...(inv.endDate ? { endDate: inv.endDate } : {}),
      ...(inv.spanMode ? { spanMode: inv.spanMode } : {}),
      ...(inv.customDurationMinutes ? { customDurationMinutes: inv.customDurationMinutes } : {}),
    });
    if (own.length >= RESYNC_MAX_EVENTS) break;
  }

  return { invites, own };
}

/** Schneidet die Antwort in Pakete, damit kein Datenkanal-Paket zu groß wird. */
export function chunkCalendarResync(packet: CalendarResyncPacket): CalendarResyncPacket[] {
  const packets: CalendarResyncPacket[] = [];
  for (let i = 0; i < packet.invites.length; i += CHUNK_MAX_EVENTS) {
    packets.push({ invites: packet.invites.slice(i, i + CHUNK_MAX_EVENTS), own: [] });
  }
  for (let i = 0; i < packet.own.length; i += CHUNK_MAX_EVENTS) {
    packets.push({ invites: [], own: packet.own.slice(i, i + CHUNK_MAX_EVENTS) });
  }
  return packets;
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
  const list = Array.isArray(input.events) ? input.events : [];
  if (list.length === 0) return 0;
  const all = loadCalendarEvents();
  const known = new Set(all.map((e) => e.id));
  const created: CalendarEvent[] = [];
  const now = new Date().toISOString();

  for (const raw of list.slice(0, RESYNC_MAX_EVENTS)) {
    // 2944c #21: jede Angabe geprüft wie bei einer Einladung (`day-wire-guard`)
    // — kaputte Einträge fallen weg, statt als eigener Termin den Kalender zu
    // vergiften und von dort auf die eigenen Geräte zu reisen.
    const item = parseResyncOwnEvent(raw);
    if (!item) continue;
    const id = item.eventId;
    if (known.has(id)) continue;
    // 817h-Muster: eine Lösch-Notiz heißt „bewusst weg" — dann nicht
    // wiederbeleben. BEIDE Töpfe zählen: derselbe Schlüssel steht bei mir als
    // eigener Termin (`cal_event`) und beim Eingeladenen als Einladung
    // (`cal_invitation`); gelöscht haben kann ihn eine Seite in jedem der beiden.
    if (tombstonedAt(POT_EVENT, id) > 0 || tombstonedAt(POT_INVITATION, id) > 0) continue;
    known.add(id);
    const event: CalendarEvent = {
      id,
      title: item.title,
      date: item.date,
      startTime: item.startTime,
      duration: item.duration,
      reminder: "none",
      color: "blue",
      organizerDeviceId: input.myDeviceId,
      invitees: [
        {
          deviceId: input.peerId,
          displayName: input.peerName,
          status: normalizeStatus(item.myStatus),
        },
      ],
      updatedAt: now,
      ...(item.note ? { note: item.note } : {}),
      ...(item.address ? { address: item.address } : {}),
      ...(item.rrule ? { rrule: item.rrule } : {}),
      ...(item.exdates ? { exdates: item.exdates } : {}),
      ...(item.skipDays ? { skipDays: item.skipDays } : {}),
      ...(item.endDate ? { endDate: item.endDate } : {}),
      ...(item.spanMode ? { spanMode: item.spanMode } : {}),
      ...(item.customDurationMinutes ? { customDurationMinutes: item.customDurationMinutes } : {}),
    };
    created.push(event);
  }

  if (created.length === 0) return 0;
  saveCalendarEvents([...all, ...created]);
  // An die eigenen (später wieder verknüpften) Geräte weiterreichen — ein
  // zurückgeholter Termin ist ab jetzt ein ganz normaler eigener Termin.
  for (const ev of created) broadcastEventUpsert(ev, "add");
  return created.length;
}

function normalizeStatus(status: unknown): InviteStatus {
  return status === "accepted" || status === "declined" || status === "maybe"
    ? status
    : "pending";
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
  const list = Array.isArray(input.invites) ? input.invites : [];
  if (list.length === 0) return 0;
  const before = new Set(loadInvitations().map((i) => i.eventId));
  let added = 0;
  for (const raw of list.slice(0, RESYNC_MAX_EVENTS)) {
    // 2944c #21: dieselbe Eingangs-Prüfung wie bei der einzelnen Einladung.
    const inv = parseCalendarInvite(raw);
    if (!inv) continue;
    // Der Organisator MUSS der angefragte Kontakt sein — sonst schöbe er mir
    // fremde Termine unter.
    if (!belongsToPeer(inv.organizerDeviceId, input.peerId)) continue;
    if (before.has(inv.eventId)) continue;
    addInvitation({
      eventId: inv.eventId,
      title: inv.title,
      date: inv.date,
      startTime: inv.startTime,
      duration: inv.duration as CalendarEvent["duration"],
      organizerDeviceId: inv.organizerDeviceId,
      organizerName: inv.organizerName,
      note: inv.note,
      address: inv.address,
      blocked: inv.blocked,
      ...(inv.rrule ? { rrule: inv.rrule } : {}),
      ...(inv.exdates ? { exdates: inv.exdates } : {}),
      ...(inv.skipDays ? { skipDays: inv.skipDays } : {}),
      ...(inv.endDate ? { endDate: inv.endDate } : {}),
      ...(inv.spanMode ? { spanMode: inv.spanMode } : {}),
      ...(inv.customDurationMinutes ? { customDurationMinutes: inv.customDurationMinutes } : {}),
    });
    before.add(inv.eventId);
    added += 1;
  }
  return added;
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
  try {
    writeLocal(
      resyncKey(transportRoomId),
      JSON.stringify({ requestId, createdAt: Date.now() } satisfies CalendarResyncOrder),
    );
  } catch {
    /* Quota — Best-Effort */
  }
}

/**
 * Der offene Auftrag — oder null. Räumt sich selbst weg, wenn er zu alt ist:
 * dieselbe Frist wie die Anfrage, auf die er antwortet ({@link RESTORE_TTL_MS}).
 * Ein ewiger Eintrag hielte den Room sonst für immer in der Wieder-Online-Runde.
 */
export function loadCalendarResync(transportRoomId: string): CalendarResyncOrder | null {
  let order: CalendarResyncOrder | null = null;
  try {
    const raw = readLocal(RESYNC_PREFIX + transportRoomId); // 2943 (I MED 1): shelf-aware
    order = raw ? (JSON.parse(raw) as CalendarResyncOrder) : null;
  } catch {
    order = null;
  }
  if (!order || typeof order.requestId !== "string") return null;
  if (Date.now() - order.createdAt > RESTORE_TTL_MS) {
    clearCalendarResync(transportRoomId);
    return null;
  }
  return order;
}

export function clearCalendarResync(transportRoomId: string): void {
  dropLocal(RESYNC_PREFIX + transportRoomId); // 2943 (I MED 1): shelf too
}

/** Abgelaufene Aufträge wegräumen (Lesen genügt — {@link loadCalendarResync} räumt selbst). */
export function pruneCalendarResync(): void {
  // `listLocalKeys` includes keys that live only on the catch-up shelf
  // (2943 I MED 1) — a raw key scan would never prune those.
  for (const key of listLocalKeys(RESYNC_PREFIX)) {
    loadCalendarResync(key.slice(RESYNC_PREFIX.length));
  }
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
  const order = loadCalendarResync(input.roomId);
  if (!order) return "nothing";
  // 3897a: the own appointments come from the core's cards module.
  await whenCards();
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
