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

import type { CalendarEvent, InviteStatus } from "@/app/types";
import type { CalendarInviteMessage } from "@/app/lib/p2p-manager";
import { loadCalendarEvents, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { loadInvitations, addInvitation } from "@/app/lib/calendar-invitations";
import { broadcastEventUpsert, POT_EVENT, POT_INVITATION } from "@/app/lib/calendar-sync";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { isSenderAccountBound } from "@/app/lib/task-invitations";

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
  return deviceId === peerId || isSenderAccountBound(deviceId, peerId);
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
  myName: string;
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
    invites.push(buildInvite(ev, invitee.deviceId, myDeviceId, myName));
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
    });
    if (own.length >= RESYNC_MAX_EVENTS) break;
  }

  return { invites, own };
}

/**
 * Einladung für genau einen Empfänger bauen — inklusive Privacy-Shield Voll
 * (1179): wer nicht auf der Whitelist steht, bekommt nur den Zeitblock.
 * Gleiche Form wie der normale Teilen-Pfad, damit die Empfangsseite nichts
 * Neues lernen muss.
 */
function buildInvite(
  ev: CalendarEvent,
  recipientId: string,
  myDeviceId: string,
  myName: string,
): CalendarInviteMessage {
  const whitelist =
    ev.shielded && ev.shieldedRecipients !== undefined ? new Set(ev.shieldedRecipients) : null;
  const blocked = whitelist !== null && !whitelist.has(recipientId);
  if (blocked) {
    return {
      _t: "calendar_invite",
      eventId: ev.id,
      title: "",
      date: ev.date,
      startTime: ev.startTime,
      duration: ev.duration,
      organizerDeviceId: ev.organizerDeviceId ?? myDeviceId,
      organizerName: myName,
      blocked: true,
    };
  }
  return {
    _t: "calendar_invite",
    eventId: ev.id,
    title: ev.title,
    date: ev.date,
    startTime: ev.startTime,
    duration: ev.duration,
    organizerDeviceId: ev.organizerDeviceId ?? myDeviceId,
    organizerName: myName,
    note: ev.note,
    address: ev.address,
  };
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
  peerName: string;
  myDeviceId: string;
}): number {
  const list = Array.isArray(input.events) ? input.events : [];
  if (list.length === 0) return 0;
  const all = loadCalendarEvents();
  const known = new Set(all.map((e) => e.id));
  const created: CalendarEvent[] = [];
  const now = new Date().toISOString();

  for (const raw of list.slice(0, RESYNC_MAX_EVENTS)) {
    const item = raw as ResyncOwnEvent;
    const id = typeof item?.eventId === "string" ? item.eventId.slice(0, 200) : "";
    if (!id || known.has(id)) continue;
    if (typeof item.date !== "string" || !item.date) continue;
    // 817h-Muster: eine Lösch-Notiz heißt „bewusst weg" — dann nicht
    // wiederbeleben. BEIDE Töpfe zählen: derselbe Schlüssel steht bei mir als
    // eigener Termin (`cal_event`) und beim Eingeladenen als Einladung
    // (`cal_invitation`); gelöscht haben kann ihn eine Seite in jedem der beiden.
    if (tombstonedAt(POT_EVENT, id) > 0 || tombstonedAt(POT_INVITATION, id) > 0) continue;
    known.add(id);
    const event: CalendarEvent = {
      id,
      title: typeof item.title === "string" ? item.title.slice(0, 300) : "",
      date: item.date.slice(0, 10),
      startTime: typeof item.startTime === "string" ? item.startTime.slice(0, 5) : "00:00",
      duration: (item.duration as CalendarEvent["duration"]) ?? "1h",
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
      ...(typeof item.note === "string" && item.note ? { note: item.note.slice(0, 2000) } : {}),
      ...(typeof item.address === "string" && item.address
        ? { address: item.address.slice(0, 300) }
        : {}),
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
    const inv = raw as CalendarInviteMessage;
    if (!inv || typeof inv.eventId !== "string" || !inv.eventId) continue;
    if (typeof inv.date !== "string" || !inv.date) continue;
    // Der Organisator MUSS der angefragte Kontakt sein — sonst schöbe er mir
    // fremde Termine unter.
    if (!belongsToPeer(inv.organizerDeviceId, input.peerId)) continue;
    if (before.has(inv.eventId)) continue;
    addInvitation({
      eventId: inv.eventId,
      title: inv.blocked ? "" : String(inv.title ?? "").slice(0, 300),
      date: inv.date.slice(0, 10),
      startTime: String(inv.startTime ?? "").slice(0, 5),
      duration: inv.duration as CalendarEvent["duration"],
      organizerDeviceId: inv.organizerDeviceId,
      organizerName: String(inv.organizerName ?? "").slice(0, 200),
      note: inv.blocked ? undefined : inv.note,
      address: inv.blocked ? undefined : inv.address,
      blocked: inv.blocked,
    });
    before.add(inv.eventId);
    added += 1;
  }
  return added;
}
