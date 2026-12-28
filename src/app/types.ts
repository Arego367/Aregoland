import type { ShareableName } from "@/app/lib/shareable-name";
// ── Absence / Status types ──

export type AbsenceStatusType = "sick" | "vacation" | "homeoffice" | "other";

export interface MemberAbsenceStatus {
  id: string;
  memberId: string;         // deviceId
  spaceId: string;
  type: AbsenceStatusType;
  label?: string;           // Freitext für "other"
  startDate: string;        // ISO YYYY-MM-DD
  endDate?: string;         // optional, für mehrtägig
  note?: string;            // nur für Moderator sichtbar
  reportedAt: string;       // ISO datetime
  reportedBy: string;       // deviceId (Eltern melden für Kind)
  childId?: string;         // wenn Elternteil für Kind meldet
  displayName?: ShareableName; // Anzeigename des Betroffenen (Kind ist oft kein Space-Member)
  /**
   * 4650: „Krank" is a health datum (Art. 9 GDPR) — it goes out only with the
   * reporter's explicit consent for this one report, and this stamp (ISO
   * datetime) is that consent. A `sick` record without it shows no reason.
   */
  sickConsentAt?: string;
}

// ── Absence-Sync Wire-Format (Aufgabe 189f, Modul 6.11) ──
// Gründer-autoritativ. 379d: Transport ist rein P2P über den DataChannel
// (`_t: 'absence_relay'`, p2p-manager.ts) — kein Server-Relay mehr.
// Der Gründer (`Space.founderId`) hält die Wahrheit über die Abwesenheits-Liste
// eines Hauses. `sync` geht Gründer → Mitglied und trägt die für den Empfänger
// gefilterte Sicht (Moderator: voll inkl. Notiz; Mitglied: nur eigene). Die
// übrigen `kind`s sind Mitglied → Gründer: eine eigene (bzw. für ein Kind
// abgegebene) Meldung melden, eine eigene zurücknehmen, oder den Stand ziehen.
export type AbsenceRelayMessage =
  | { kind: "sync"; spaceId: string; senderId: string; absences: MemberAbsenceStatus[] }
  | { kind: "report"; spaceId: string; absence: MemberAbsenceStatus }
  | { kind: "withdraw"; spaceId: string; absenceId: string; reportedBy: string }
  | { kind: "request_sync"; spaceId: string; requesterId: string };

// ── Booking / Buchung types ──

export type SlotFlexibility = "fixed" | "flexible";

export type SlotStatus = "free" | "booked" | "blocked";

// 4913e: "cancelled" — the member cancelled the booking the request had become.
export type BookingRequestStatus = "pending" | "accepted" | "declined" | "counter" | "cancelled";

export interface BookingSlot {
  id: string;
  templateId: string;
  startTime: string;        // HH:mm
  endTime: string;          // HH:mm
  bookedBy?: string;        // deviceId — null = frei
  bookedAt?: string;        // ISO datetime
  status: SlotStatus;
  /** 7170, only on the maker's own devices: stamp and count of the slot's changes, and when each member last acted on it. */
  at?: number;
  rev?: number;
  acts?: Record<string, number>;
}

export interface BookingTemplate {
  id: string;
  spaceId: string;
  title: string;            // z.B. "Elternsprechtag Mai 2026"
  createdBy: string;        // Moderator deviceId
  date: string;             // ISO YYYY-MM-DD
  startTime: string;        // HH:mm — Fenster-Start
  endTime: string;          // HH:mm — Fenster-Ende
  slotDuration: number;     // Minuten (10, 15, 20, 30, 60)
  slotFlex: SlotFlexibility;
  breakBetween: number;     // Pausen-Minuten zwischen Slots
  maxBookingsPerMember: number;
  slots: BookingSlot[];
  createdAt: string;
  /** 7170: stamp of the maker's whole copy — only on the maker's own devices; a member's view has none. */
  at?: number;
  /** 7170: when two own devices' changes were joined. */
  mergedAt?: number;
  /** 7170: the maker's stamp of the view a member holds. */
  viewAt?: number;
}

export interface BookingRequest {
  id: string;
  templateId: string;
  requestedBy: string;      // deviceId
  preferredTimes?: string[];
  message?: string;
  status: BookingRequestStatus;
  counterSlotId?: string;
  createdAt: string;
  /** 7170: stamp of the last change. */
  at?: number;
}

// ── Booking-Sync Wire-Format (Aufgabe 190b, Modul 6.12) ──
// Variante C: moderator-autoritativ. 379c: Transport ist rein P2P über den
// DataChannel (`_t: 'booking_relay'`, p2p-manager.ts) — kein Server-Relay mehr.
// Der Vorlagen-Ersteller (`createdBy`) hält die Wahrheit.
// `sync` geht Moderator → Mitglied und trägt eine BEREITS pro Empfänger
// gefilterte Sicht (fremde Buchungen anonymisiert, nur eigene Anfragen).
// Die übrigen `kind`s sind Mitglied → Moderator (Aktionen) bzw. ein Pull.
// 7170: `at` — bei `sync` der Stempel des Moderators (eine ältere Sicht wird
// verworfen), bei Buchen/Absagen die Uhr des Mitglieds (dieselbe Aktion wirkt
// nur einmal, auch wenn sie auf mehreren Geräten des Moderators ankommt).
export type BookingRelayMessage =
  | { kind: "sync"; spaceId: string; senderId: string; templates: BookingTemplate[]; requests: BookingRequest[]; at?: number; partial?: boolean }
  | { kind: "book_slot"; spaceId: string; templateId: string; slotId: string; memberId: string; at?: number }
  | { kind: "cancel_slot"; spaceId: string; templateId: string; slotId: string; memberId: string; at?: number }
  | { kind: "submit_request"; spaceId: string; request: BookingRequest }
  | { kind: "request_sync"; spaceId: string; requesterId: string };

export interface Contact {
  id: string;
  name: string;
  role?: string; // Can be used for "Status" or similar
  type?: "individual" | "group"; // New field to distinguish
  categories: string[]; // Changed from single category to array
  avatar: string;
  status?: string;
  
  // Individual fields
  phone?: string;
  email?: string;
  address?: string;
  birthday?: string;
  // 63b: rein lokale, nur für den Betrachter sichtbare Notizen (NICHT geteilt).
  // Persistiert pro Kontakt in lib/contact-notes.ts.
  note?: string;      // freie Notiz (Multi-Line Plaintext)
  nickname?: string;  // lokaler Spitzname
  ageRating?: number; // For children
  
  // Group fields
  groupAdmin?: string; // Name of admin
  groupCreator?: string; // Name of creator
  groupManagers?: string[]; // Names of managers
  description?: string;
}

export type RecurrenceFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'maybe';

export interface EventInvitee {
  deviceId: string;
  displayName: ShareableName;
  status: InviteStatus;
}

export type EventReminderPreset = 'none' | '10min' | '30min' | '1h' | '1day' | 'custom';

export interface EventReminder {
  preset: EventReminderPreset;
  customMinutes?: number; // Used when preset === 'custom'
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string;        // ISO date string YYYY-MM-DD — erster Tag
  /**
   * Mehrtägige Termine (Card 5.4.4): letzter Tag der Spanne, inklusiv.
   * Fehlt das Feld (oder liegt es nicht nach `date`), ist der Termin eintägig
   * wie bisher — Bestandsdaten brauchen keinen Migrations-Schreiblauf.
   *
   * Start-Uhr und Dauer sind dabei ein TAGES-Fenster, das an jedem Tag der
   * Spanne gilt: „3.–5. August, 9–17" ist drei Mal 9–17 mit freien Nächten,
   * kein Block über 56 Stunden. Die Ausnahme steht in `spanMode`.
   */
  endDate?: string;
  /**
   * Wie die Spanne zwischen `date` und `endDate` zu lesen ist:
   *   'daily'      → Tages-Fenster an jedem Tag der Spanne (Default, auch
   *                  wenn das Feld fehlt).
   *   'continuous' → ein durchgehender Block von Anfang bis Ende, Nächte
   *                  inklusive. Kommt aus dem .ics-Import (Google/Outlook
   *                  meinen mit einer Spanne immer durchgehend, Card 5.19);
   *                  der Termin-Dialog bietet dafür den Ganztag-Schalter.
   * Ganztägige Spannen (`duration === 'allday'`) sind immer durchgehend,
   * unabhängig vom Feld.
   */
  spanMode?: 'daily' | 'continuous';
  startTime: string;   // HH:mm
  duration: '15min' | '30min' | '1h' | '2h' | 'allday' | 'custom';
  customDurationMinutes?: number;  // Used when duration === 'custom' (manual end time)
  reminder: EventReminderPreset;   // Legacy single reminder (kept for backward compat)
  customReminderMinutes?: number;  // Legacy: used when reminder === 'custom'
  reminders?: EventReminder[];     // New: array of reminders (overrides single reminder when present)
  color: string;       // Tailwind color ID (e.g. 'blue') or hex color (e.g. '#ff5500')
  label?: string;      // Optional label name (e.g. "Arbeit", "Familie")
  address?: string;    // Optional location — shown on a second row in the calendar list
  note?: string;
  rrule?: string;      // RFC 5545 RRULE string, e.g. "FREQ=WEEKLY;INTERVAL=1;COUNT=10"
  exdates?: string[];  // Exception dates (YYYY-MM-DD) excluded from recurrence — a whole occurrence
  /**
   * Ausgefallene Tage einer Spanne (5.4.4, YYYY-MM-DD) — nur der Tag fällt aus,
   * das Vorkommen bleibt (Audit P7-2). Getrennt von `exdates`: ein ausgefallener
   * ERSTER Tag nahm dort das ganze Vorkommen mit.
   */
  skipDays?: string[];
  /**
   * 3195f: die Serie, von der dieser Termin abgetrennt wurde („nur dieser" /
   * „dieser und folgende" bekommen eine eigene ID). Reist in der Einladung mit:
   * der Eingeladene hat der Serie schon zugestimmt — das abgetrennte Stück geht
   * ohne zweite „Mit dir geteilt"-Abfrage rein und behält seine Antwort.
   */
  splitFrom?: string;
  invitees?: EventInvitee[];  // Invited contacts with RSVP status
  organizerDeviceId?: string;  // Who created/owns this event
  /**
   * Ersteller-Selbst-Teilnahme (5.66): `false` = der Organisator stellt den
   * Termin nur für die Eingeladenen, ist aber selbst nicht dabei — keine eigene
   * Erinnerung, kein Zeit-Konflikt, in der Liste als „von dir gestellt" markiert.
   * Fehlt das Feld (Bestand) oder ist es `true`, ist er dabei wie bisher.
   */
  organizerAttending?: boolean;
  shielded?: boolean;   // Privacy-Shield (Lite): event stays local — never shared to spaces or invitees. Still syncs to own devices via device-sync.
  // Privacy-Shield (Voll, 1179) — Whitelist berechtigter Empfänger.
  // Greift nur wenn shielded === true.
  //   undefined   → Lite-Verhalten: nichts an andere verteilen (Bestand).
  //   []          → blocked-only an alle invitees: jeder sieht „Geblockt"-Marker, keiner Title/Ort.
  //   [id, ...]   → vollständiger Invite (Title/Ort) an Whitelist; blocked-only an alle anderen invitees.
  // Pro-Empfänger-Vertraulichkeit folgt aus der bestehenden 1:1-Olm-Sitzung
  // (calendar_invite über P2P-Manager) — keine eigene Crypto-Schicht.
  shieldedRecipients?: string[];
  /**
   * 4115r: the Kreis group the entry was made in — it remembers it, so editing
   * offers the same group's members again (Aras 4115m).
   */
  groupId?: string;
  /**
   * 4115r: group members who are NOT invited but may see the whole entry
   * („Wer darf den Termin außerdem sehen?“) — one id per person. They get it
   * view-only: no answer, no change. Everybody else of the group gets nothing.
   */
  viewers?: string[];
  // Welle D / 1080b — Konflikt-Management.
  // 'fixed': fest, nicht verschiebbar (z.B. Termin in fixed_meeting-Block, oder explizit so markiert).
  // 'flexible': verschiebbar bei Konflikt — Default. Bestand ohne Feld wird wie 'flexible' behandelt.
  // 3382cg: the former 'proposal' value (pending slot request, 1080a) is gone with
  // the slot requests (3300j); a stored stock value is read as 'flexible'.
  priority?: 'fixed' | 'flexible';
  updatedAt?: string;   // ISO datetime — Last-Write-Wins-Anker für Multi-Device-Sync (1079). Bestand ohne Feld → epoch.
  /**
   * 817h: nur an Einladungs-Anzeige-Events (`invite-…`, aus `invitationsToEvents`)
   * gesetzt, wenn der Ersteller den geteilten Termin gelöscht oder mich entfernt
   * hat. Der Detail-View zeigt dann den Behalten/Löschen-Banner statt der RSVP-Knöpfe.
   * Echte eigene Termine tragen das Feld nie. Der Zustand lebt an der `ReceivedInvitation`.
   */
  revoked?: RevokeState;
  /**
   * 4115r: only on invitation display events — I may look at this entry but
   * am not invited, so the detail asks for no answer.
   */
  viewOnly?: boolean;
}

export interface CalendarLabel {
  id: string;
  name: string;
  color: string;       // Hex color, e.g. '#ff5500'
  updatedAt?: string;  // ISO datetime — Last-Write-Wins-Anker für Multi-Device-Sync (1079).
}

export type TimeBlockType = 'work' | 'interruptible' | 'buffer' | 'available';

// Semantische Block-Typen für Verfügbarkeits-Logik (Welle B → Welle D).
// Weiterhin als Literale in Fallback-/Migrations-Pfaden genutzt; die auswählbare
// Typ-Liste kommt jetzt aus dem Block-Typ-Katalog (BlockTypeDef, siehe lib/block-types.ts).
export type BlockType =
  | 'work'           // Arbeitszeit (kontextabhängig verfügbar)
  | 'fixed_meeting'  // Festes Meeting — nicht verfügbar, nicht verschiebbar
  | 'interruptible'  // Legacy — nur Migration/Fallback, kein eigener Katalog-Eintrag mehr
  | 'sport_hobby'    // Persönliche Aktivität, nicht verfügbar
  | 'buffer'         // Bewusst freigehaltene Zeit, kontextabhängig
  | 'available';     // Explizit freigegeben für Anfragen

// Ein Block-Typ-Katalog-Eintrag — vom Nutzer erstell- und bearbeitbar.
// Lebt lokal, synct P2P zwischen den eigenen Geräten (calendar-sync), kein Server.
// Eingebaute Beispiele kommen aus dem Kern (`core/src/cards/day/blocks.rs`); der Katalog in
// localStorage hält nur eigene Typen und Änderungen an eingebauten (Overrides).
export interface BlockTypeDef {
  id: string;                 // stabile ID (built-in: 'work', …; eigen: generierte ID)
  name?: string;              // eigener Name / Name-Override (built-in ohne Override: via i18nKey)
  i18nKey?: string;           // Label-Schlüssel für eingebaute Typen
  builtin?: boolean;          // true = eingebauter Beispiel-Typ (Name via i18nKey wenn kein name)
  icon: string;               // Schlüssel in BLOCK_TYPE_ICONS (App-Icon-Satz, kein Fremd-Paket)
  color?: string;             // Vorschlags-Farbe für neue Blöcke (Tailwind-ID oder Hex)
  locksPriority?: boolean;    // Termin in diesem Block bekommt bei Überschneidung Vorrang ('fixed')
  availability?: 'available' | 'busy' | 'context'; // Slot-Picker-Semantik (Welle D)
  updatedAt?: string;         // ISO — Last-Write-Wins-Anker für Multi-Device-Sync
  deleted?: boolean;          // Tombstone (eigener Typ entfernt)
}

export interface TimeBlockBuffer {
  minutes: number;    // Puffer-Dauer in Minuten
  name?: string;      // optionaler Name (z.B. "Weg zur Arbeit")
}

export type DndNotificationMode = 'silent' | 'vibration' | 'normal';

export interface DoNotDisturbSettings {
  enabled: boolean;
  allowedContacts: string[];    // Kontakt-IDs/Listen-IDs die durchkommen dürfen
  notificationMode: DndNotificationMode; // Stumm / Vibration / Normal
  // Legacy — wird bei Migration nach allowedContacts zusammengeführt
  allowedMessagers?: string[];
  allowedCallers?: string[];
}

export interface TimeBlockReminder {
  preset: 'none' | '5min' | '10min' | '30min' | '1h' | 'custom';
  customMinutes?: number;
}

export interface TimeBlockException {
  id: string;
  startDate: string;        // YYYY-MM-DD
  endDate: string;           // YYYY-MM-DD (same as startDate for single day)
  // Ersatz-Block: an diesen Tagen steht DIESER Block im Zeitfenster des
  // Original-Blocks (Name/Farbe/Typ/Regeln vom Ersatz, Wochentage + Uhrzeit vom
  // Original). Leer oder auf einen gelöschten Block zeigend → der Block fällt
  // an diesen Tagen aus wie bisher.
  substituteBlockId?: string;
  // Set when an appointment's „Ja, pausieren" made this pause (3485): the pause
  // follows that appointment — deleted or moved off the day, it goes again.
  // A pause added by hand under „Urlaub / Auszeit" has none and stays.
  eventId?: string;
}

export interface TimeBlock {
  id: string;
  name: string;             // Freier Name (z.B. "Arbeit", "Pilates")
  daysOfWeek: number[];     // 0=Mon, 6=Sun — mehrere Tage möglich
  startTime: string;        // HH:mm
  endTime: string;          // HH:mm
  isInterruptible: boolean; // Unterbrechbar Ja/Nein
  priority: number;         // Sortier-Reihenfolge (niedriger = höhere Priorität)
  bufferBefore?: TimeBlockBuffer;
  bufferAfter?: TimeBlockBuffer;
  doNotDisturb?: DoNotDisturbSettings;
  reminders?: TimeBlockReminder[];
  exceptions?: TimeBlockException[];  // Tage/Zeiträume an denen der Block pausiert ist
  color?: string;            // Tailwind color ID or hex string (e.g. "blue", "#ff5500")
  // Block-Typ-Katalog-ID (built-in oder eigener Typ, siehe BlockTypeDef).
  // Optional, weil Bestandsdaten nur `isInterruptible` haben — Migration leitet
  // bei Bedarf einen Default ab (`isInterruptible ? 'work' : 'fixed_meeting'`).
  blockType?: string;
  // Legacy support
  type?: TimeBlockType;
  dayOfWeek?: number;
  updatedAt?: string;       // ISO datetime — Last-Write-Wins-Anker für Multi-Device-Sync (1079).
}

export interface CalendarLayer {
  spaceId: string;
  spaceName: string;
  color: string;        // Space color string (default, mirrors space color)
  colorOverride?: string; // User-chosen color (Tailwind id or hex), takes precedence over `color`
  visible: boolean;
  updatedAt?: string;   // ISO datetime — Last-Write-Wins-Anker für Multi-Device-Sync (1079).
}

// ── Timetable / Stundenplan types ──

export type TimetableEntryStatus = "normal" | "cancelled" | "substitution";

export interface TimetableEntry {
  id: string;
  spaceId: string;
  subject: string;
  teacherId: string;
  teacherName: string;
  room: string;
  weekday: number;              // 1=Mo, 2=Di, 3=Mi, 4=Do, 5=Fr
  startTime: string;            // HH:mm
  endTime: string;              // HH:mm
  status: TimetableEntryStatus;
  substituteTeacherId?: string;
  substituteTeacherName?: string;
  substituteRoom?: string;
  statusNote?: string;
  updatedAt: string;            // ISO datetime
  createdBy: string;            // deviceId
}

// ── Child Schedule / OGS / Bus types ──

export interface ChildScheduleConfig {
  id: string;
  childId: string;              // deviceId
  spaceId: string;
  ogsStart?: string;            // HH:mm
  ogsEnd?: string;              // HH:mm
  busArrival?: string;          // HH:mm
  busDeparture?: string;        // HH:mm
  hortStart?: string;           // HH:mm
  hortEnd?: string;             // HH:mm
  notes?: string;
  updatedBy: string;            // deviceId
  updatedAt: string;            // ISO datetime
}

// ── School Holiday types ──

export type SchoolHolidayType = "holiday" | "closure" | "teacher_day";

export interface SchoolHoliday {
  id: string;
  spaceId: string;
  title: string;
  startDate: string;            // ISO YYYY-MM-DD
  endDate: string;              // ISO YYYY-MM-DD
  type: SchoolHolidayType;
  createdBy: string;            // deviceId
}

// ── Day Plan (aggregated view) types ──

export type DayPlanEntryType = "lesson" | "break" | "ogs" | "bus" | "hort";

export interface DayPlanEntry {
  time: string;                 // HH:mm
  endTime: string;              // HH:mm
  type: DayPlanEntryType;
  label: string;
  detail?: string;
  status?: TimetableEntryStatus;
}

// ── Calendar Birthday types ──

export type BirthdayReminderPreset = 'none' | '1day' | '1week' | 'custom';

export interface BirthdayReminder {
  preset: BirthdayReminderPreset;
  customMinutes?: number; // Used when preset === 'custom'
}

export interface CalendarBirthday {
  id: string;
  name: string;
  date: string;          // MM-DD (recurring each year)
  year?: number;         // Birth year (optional, for age calculation)
  contactId?: string;    // Link to contact (optional, for imported birthdays)
  note?: string;
  reminders: BirthdayReminder[];
  color?: string;        // Preset-ID or hex string. Falls back to pink default.
  updatedAt?: string;    // ISO datetime — Last-Write-Wins-Anker für Multi-Device-Sync (1079).
}

export type { UserIdentity } from "@/app/auth/identity";

// ── Tasks / TaskLists types (Tag-Modul, 1086a) ──

export type TaskStatus = 'open' | 'done' | 'snoozed';

/**
 * Reminder-Konfiguration einer Aufgabe (Sub c aus 1108, Uhrzeit-Modell ab 485).
 *
 * Die Erinnerung feuert am `dueDate` zur frei wählbaren Uhrzeit `atMinutes`
 * (Minuten seit Mitternacht, 0–1439; `540` ⇒ 09:00). Beispiele:
 *   - `{ atMinutes: 540 }` → 09:00 am Fälligkeitstag
 *   - `{ atMinutes: 1080 }` → 18:00 am Fälligkeitstag
 *
 * `offsetMinutes` ist Legacy (vor 485): Minuten vor dem festen 9-Uhr-Anker.
 * Wird beim Lesen via {@link reminderMinuteOfDay} zu einer Uhrzeit aufgelöst
 * (9·60 − offset, geklemmt auf 0–1439) und beim nächsten Speichern durch
 * `atMinutes` ersetzt.
 *
 * `channel` ist aktuell immer `push`; das Feld bleibt offen für künftige Kanäle
 * (E-Mail, SMS, Telegram). Tasks ohne `dueDate` werden ignoriert — Reminder
 * brauchen einen Anker.
 */
export interface TaskReminder {
  /** Uhrzeit am Fälligkeitstag in Minuten seit Mitternacht (0–1439). Vorrang vor `offsetMinutes`. */
  atMinutes?: number;
  /** Legacy (vor 485): Minuten vor dem 9-Uhr-Anker. Siehe {@link reminderMinuteOfDay}. */
  offsetMinutes?: number;
  /**
   * 4894 (card 0.1.119): so many days before the due date (or before each
   * occurrence of a series); `0`/absent = on the due date. „1 Tag vorher" = 1,
   * „1 Woche vorher" = 7, „Eigene" = n days or n·7.
   */
  leadDays?: number;
  /**
   * 4894: „An einem bestimmten Tag" — fires once on this date (YYYY-MM-DD) at
   * `atMinutes`, needs no due date; `leadDays` is then ignored.
   */
  onDate?: string;
  channel?: 'push';
}

/**
 * Löst die Auslöse-Uhrzeit einer Aufgaben-Erinnerung in Minuten seit Mitternacht
 * (0–1439) auf. Bevorzugt `atMinutes`; fehlt es, wird Legacy-`offsetMinutes`
 * relativ zum 9-Uhr-Anker umgerechnet (ab 485).
 */
export function reminderMinuteOfDay(r: TaskReminder): number {
  if (typeof r.atMinutes === 'number' && Number.isFinite(r.atMinutes)) {
    return Math.max(0, Math.min(1439, Math.floor(r.atMinutes)));
  }
  const off = r.offsetMinutes ?? 0;
  return Math.max(0, Math.min(1439, TASK_REMINDER_ANCHOR_HOUR * 60 - off));
}

/**
 * Schwebe-Zustand einer Freigabe-Aufgabe (5.60): ein Mitglied hat „erledigt"
 * gemeldet, der Urheber hat noch nicht bestätigt oder abgelehnt. Lebt am
 * Mitglieder-Eintrag und verschwindet mit der Entscheidung bzw. jedem
 * regulären Status-Wechsel des Mitglieds (Rückzug = Status `open` senden).
 */
export interface TaskApprovalReport {
  /** ISO datetime der Meldung. */
  reportedAt: string;
  /**
   * Foto-Beweis: Verweis auf einen Blob in der Anhang-Ablage (IndexedDB
   * `aregoland-attachments`, siehe `group-attachments.ts`). Der Blob reist
   * getrennt über den chunked P2P-Anhang-Transport; am Task hängt nur die ID.
   */
  attachmentId?: string;
  attachmentMime?: string;
}

/**
 * Pro-Person-Status einer eingeladenen Aufgabe (Tag-Modul Sub d, 1108d).
 *
 * Wenn ein Sender eine Aufgabe mit Mitgliedern teilt, wird sie zum kollaborativen
 * Objekt: jede eingeladene Person trägt ihren eigenen Erledigt-Status. Das
 * lokale Gerät zeigt den Status der eigenen `deviceId`; die anderen Stati
 * werden via `task_status_update`-Pakete von den jeweiligen Peers gemerged
 * (Last-Write-Wins via `updatedAt`).
 */
export interface TaskInvitedMember {
  deviceId: string;
  name: ShareableName;
  status: TaskStatus;
  /** ISO datetime — LWW-Anker für den Pro-Person-Status. */
  updatedAt: string;
  /**
   * Nur bei Freigabe-Aufgaben (`Task.requiresApproval`): gemeldete, noch
   * unbestätigte Erledigung (5.60). Der Status bleibt dabei `open` — erst die
   * Bestätigung des Urhebers setzt ihn auf `done`. Der gesamte Eintrag merged
   * weiterhin wholesale über `updatedAt`; Status-Wechsel räumen die Schwebe.
   */
  pendingApproval?: TaskApprovalReport;
  /**
   * Wiederkehrende Freigabe-Aufgaben (5.60 → 11.24): der Schwebe-Zustand und die
   * Bestätigung liegen PRO VORKOMMEN, nicht im Einzel-Slot `pendingApproval`
   * (mehrere Vorkommen können gleichzeitig in verschiedenen Zuständen sein).
   * `pendingApprovals[YYYY-MM-DD]` = gemeldete, noch unbestätigte Erledigung eines
   * Vorkommens (vom Mitglied verfasst). Diese Maps mergen PRO SCHLÜSSEL (nicht
   * wholesale über `updatedAt`).
   */
  pendingApprovals?: Record<string, TaskApprovalReport>;
  /**
   * `approvedDates[YYYY-MM-DD]` = ISO-Zeitstempel der Urheber-Bestätigung eines
   * Vorkommens (vom URHEBER verfasst). Dies — NICHT `completedDates` — ist der
   * bestätigt-erledigt-Stand einer wiederkehrenden Freigabe-Aufgabe; nur der
   * Urheber darf ihn setzen (Empfangs-Härtung in `applyReceivedInvite`).
   */
  approvedDates?: Record<string, string>;
  /**
   * Recurring shared tasks (2944): this member's own state PER OCCURRENCE —
   * `occurrences[YYYY-MM-DD]` with its own change stamp. Merges per key (newer
   * `updatedAt` wins), never wholesale. Written only by the member's own status
   * reports (`task_status_update` / `task_list_item_status` with `date`). An
   * entry without this map (older version, or done before the task became a
   * series) answers with its task-wide `status` for the day of its stamp only.
   */
  occurrences?: Record<string, TaskOccurrenceMark>;
}

/** One member's state on one occurrence of a recurring shared task (2944). */
export interface TaskOccurrenceMark {
  status: TaskStatus;
  /** ISO datetime — LWW anchor of this one occurrence. */
  updatedAt: string;
  /** Only with `status: 'snoozed'`. */
  snoozedUntil?: string;
}

/**
 * Listen-Mitglied (Tag-Modul Sub d, 1108d). Rolle ist aktuell immer `editor` —
 * Mitglieder dürfen Items der Liste anlegen und ihren eigenen Status pro Item
 * pflegen. Status-Felder gehören nicht hierhin: pro Listen-Item lebt der Status
 * in `Task.invitedMembers`.
 */
export interface TaskListInvitedMember {
  deviceId: string;
  name: ShareableName;
  role: 'editor';
}

/** Who called a shared task (or one occurrence of it) off, and when (3300n). */
export interface TaskCancelMark {
  /** Device id of the member who called it off (or lifted it). */
  by: string;
  name: ShareableName;
  /** ISO datetime of this call-off or lift. */
  at: string;
  /** „Rückgängig": the call-off is taken back for everyone. */
  lifted?: true;
}

/** One photo of a task (4698): a reference into the attachment store. */
export interface TaskPhoto {
  attachmentId: string;
  mime: string;
}

export interface Task {
  id: string;
  title: string;
  /** ISO date YYYY-MM-DD. Optional — Tasks ohne Datum rollen automatisch mit. */
  dueDate?: string;
  status: TaskStatus;
  /** ISO datetime der Erstellung. */
  createdAt: string;
  /** ISO datetime — bis wann snoozed. Nur gesetzt wenn status === 'snoozed'. */
  snoozedUntil?: string;
  /** RFC 5545 RRULE-String (z.B. FREQ=WEEKLY;INTERVAL=1), analog zu CalendarEvent.rrule. */
  recurrence?: string;
  /** Optionaler Verweis auf eine TaskList. Tasks ohne listId sind freistehend. */
  listId?: string;
  /** Optionale Beschreibung / Notiz für die Aufgabe (Multi-Line, Plaintext). */
  description?: string;
  /**
   * Farb-Akzent für die Aufgabe (Tag-Modul Sub c, 1108c). Tailwind-Color-ID
   * (z.B. `blue`) oder Hex (`#ff5500`) — gleicher Wertebereich wie
   * {@link CalendarEvent.color}. Optional; ohne Wert rendert die UI neutral.
   */
  color?: string;
  /**
   * Push-Reminder mit echtem Auslöse-Zeitpunkt (Tag-Modul Sub c, 1108c). Ergänzt
   * — ersetzt nicht — den sanften `scheduleTaskNudge`-Tag-Nudge aus 1086c. Bei
   * `recurrence` wird der Reminder pro expandiertem Vorkommen geschedult.
   */
  reminder?: TaskReminder;
  /**
   * 4894 (card 0.1.119): every reminder of the task, as the appointment's —
   * each at its own time. When set, it is the whole set and `reminder` is
   * only its first due-date row, kept for devices that know only one.
   */
  reminders?: TaskReminder[];
  /**
   * Recurrence-Done-State + Multi-Tap-Counter (1108c → 1155a). Map: Vorkommen-Datum
   * (YYYY-MM-DD) → Anzahl Erledigungen an diesem Tag. Bestand `string[]` aus 1108c
   * wird beim Laden lazy zu `{ [date]: 1 }` migriert (siehe `loadTasks`). Counter > 1
   * entsteht via Multi-Tap (Habit-Tracker-Pattern). Eintrag verschwindet, wenn der
   * Counter auf 0 dekrementiert wird. Nur sinnvoll bei `recurrence`; für nicht-
   * wiederkehrende Tasks führt das normale `status`-Feld.
   */
  completedDates?: Record<string, number>;
  /**
   * Recurrence-Snooze-State (Tag-Modul Sub c, 1108c). Map: Vorkommen-Datum
   * (YYYY-MM-DD) → snoozed-bis (ISO-Date oder ISO-Datetime). Vorkommen mit
   * abgelaufenem Snooze rollen wieder als offen mit (analog `snoozedUntil`).
   * Nur sinnvoll bei `recurrence`.
   */
  snoozedDates?: Record<string, string>;
  /**
   * Last-Write-Wins-Anker für Multi-Device-Sync (Tag-Modul Sub d, 1086d). ISO-Datetime
   * des letzten Schreibens. Fehlend → epoch (Bestand verliert immer gegen frische Edits).
   */
  updatedAt?: string;
  /**
   * Erledigungs-Zeitstempel für einmalige (nicht-wiederkehrende) Aufgaben (158b/B3).
   * ISO-Datetime, gesetzt beim Übergang auf `status === 'done'`, gelöscht beim
   * Re-Öffnen. Dient der Trigger-Engine als stabiler Erledigungs-Anker statt
   * `updatedAt` — letzteres verschiebt sich bei jedem späteren Edit und würde den
   * Vergleich gegen `dependsOn.lastResolvedAt` verfälschen. Fehlt das Feld (Bestand),
   * fällt die Trigger-Engine auf `updatedAt` zurück. Bei wiederkehrenden Aufgaben
   * führt `completedDates` die Erledigungen — dort ist `completedAt` ungenutzt.
   */
  completedAt?: string;
  /**
   * „Absagen" (3300c) on a one-off task: when it was called off. The task then
   * stands as `status === 'done'` (it is out of the day like a done one) but
   * WITHOUT `completedAt` — nothing was done, so it earns no reward point and
   * reads „abgesagt" in „Erledigte Aufgaben". Cleared when it is opened again
   * or really done.
   */
  cancelledAt?: string;
  /**
   * „Absagen" on one occurrence of a recurring task (3300c): occurrence date
   * (YYYY-MM-DD) → ISO datetime it was called off. The occurrence counts as
   * finished for that day without a completion. Merged per date with
   * `occStamps`, like `completedDates`/`snoozedDates`.
   */
  cancelledDates?: Record<string, string>;
  /**
   * „Absagen" on a SHARED task ends it for everyone (Aras 3300m, built 3300n):
   * who called it off and when — key = occurrence date (YYYY-MM-DD), or `"*"`
   * for a one-off task. A mark with `lifted` is the „Rückgängig", kept so an
   * older call-off cannot come back. Last write wins per key on `at`; the
   * mark sets or clears `cancelledAt`/`cancelledDates` on every device.
   */
  cancelMarks?: Record<string, TaskCancelMark>;
  /**
   * Per-occurrence change stamps (2944): `occStamps[YYYY-MM-DD]` = ISO datetime
   * of the last local change of `completedDates[date]` / `snoozedDates[date]`.
   * The device sync merges those two maps per date with it instead of letting
   * the whole task win (`mergeTaskReplicas` in `tasks-sync.ts`) — two devices
   * ticking different days no longer lose one tick. Missing (older version) →
   * the whole task's `updatedAt` stands for every date.
   */
  occStamps?: Record<string, string>;
  /**
   * Eingeladene Mitglieder mit Pro-Person-Status (Tag-Modul Sub d, 1108d).
   * Wenn gesetzt, wird die Aufgabe zum kollaborativen Objekt: der Sender ist
   * mit drin (sofern er die Aufgabe für sich pflegt) und jede weitere Person
   * trägt einen eigenen Status. Updates kommen pro Person als
   * `task_status_update`-P2P-Paket — gemerged via LWW gegen `updatedAt`
   * pro Mitglied.
   *
   * Die *eigene* Sicht (lokal) bleibt zusätzlich in `task.status` gespiegelt,
   * damit der Tag-Filter und die Recurrence-Logik unverändert weiter
   * funktionieren. Empfänger erkennen die Aufgabe als „eingeladen", wenn
   * `invitedMembers` einen Eintrag mit ihrer eigenen `deviceId` enthält.
   */
  invitedMembers?: TaskInvitedMember[];
  /**
   * DeviceId des ursprünglichen Senders (Tag-Modul Sub d, 1108d). Nur gesetzt,
   * wenn die Aufgabe geteilt wurde — Empfänger füllen das Feld aus dem
   * `task_invite`-Paket. Wird zum Routing der `task_status_update`-Antwort
   * benötigt: Empfänger broadcasten den eigenen Status-Wechsel an alle
   * Eingeladenen + Sender.
   */
  invitedBy?: string;
  /**
   * 4698 (card 0.1.119): photos of the task, side by side as a strip on top of
   * its card — added by whoever creates or edits it. Like the proof photo of a
   * report (5.60) the bytes lie in the attachment store and travel as chunks to
   * the task's members; on the task only the reference travels.
   */
  photos?: TaskPhoto[];
  /**
   * 4115t: the Kreis group the task was made in — it remembers it, so editing
   * offers the same group's members again (as `CalendarEvent.groupId`).
   */
  groupId?: string;
  /**
   * 4115t: group members who are NOT invited but may see the whole task
   * („Wer darf die Aufgabe außerdem sehen?“) — one id per person. They get it
   * view only; everybody else of the group gets nothing. Never travels.
   */
  viewers?: string[];
  /**
   * 4115t: only on a received task — it came to me as a viewer: I may look at
   * it but not tick, change, report or answer anything.
   */
  viewer?: boolean;
  /**
   * Gesetzt, wenn der Ersteller die geteilte Aufgabe gelöscht oder mich aus ihr
   * entfernt hat (817g). Wie bei {@link TaskList.revoked}: statt still zu löschen
   * zeigt die UI den Behalten/Löschen-Banner. „Behalten" entkoppelt die Aufgabe
   * (invitedMembers/invitedBy weg), „Löschen" räumt sie lokal + Tombstone.
   */
  revoked?: RevokeState;
  /**
   * Sub-Aufgaben-Verbindung (1155a). Verweist auf einen Parent-Task im selben Topf.
   * Max 1 Ebene: ein Task mit `parentTaskId` darf selbst kein Parent für weitere
   * Tasks sein. Die Validation lebt im CRUD (`addTask`/`updateTask`). TaskList-Items
   * dürfen ebenfalls Subs haben — Parent + Sub teilen sich dann die `listId`.
   */
  parentTaskId?: string;
  /**
   * Trigger-Abhängigkeiten (1155a, mehrere seit 805). Wenn gesetzt, ist die
   * Aufgabe erst sichtbar, sobald ALLE Einträge erfüllt sind (UND-Logik) —
   * `isTaskVisible(task, allTasks, today)` wertet das aus. Jeder Eintrag wartet
   * auf eine Aufgabe / einen Listen-Eintrag (Schwelle) oder einen Termin
   * (vorbei). Beim Erledigen einer dependsOn-Aufgabe wird `lastResolvedAt` auf
   * allen Einträgen auf jetzt gestempelt — das setzt die Schwellen-Zählung
   * zurück (count) bzw. den Zeit-Anker (intervalDays).
   *
   * Bestand aus 1155a ist ein einzelnes `TaskDependency`-Objekt — `loadTasks()`
   * migriert lazy zu `[obj]`; Verbraucher normalisieren defensiv über
   * `taskDependencies(task)` (tasks.ts), weil Tasks auch am Store vorbei
   * hereinkommen (P2P-Invite, Geräte-Sync).
   */
  dependsOn?: TaskDependency[];
  /**
   * Multi-Tap-Schalter (1155b). Nur sinnvoll bei `recurrence`. `true` (Default für
   * wiederkehrende Aufgaben) = jeder Check-Tap inkrementiert `completedDates[date]`
   * im Habit-Tracker-Stil. `false` = klassischer Toggle (1x abhaken → done, erneut
   * tappen → wieder offen). Für nicht-wiederkehrende Aufgaben wird das Feld ignoriert.
   */
  allowMultiTap?: boolean;
  /**
   * 5267 „Wie oft am Tag" (card 0.1.119, Aras 5267t): with „Mehrmals am Tag
   * erledigen" on, how many ticks make a day's occurrence done (≥ 2). Absent =
   * no count. Content of the task, travels like `allowMultiTap`.
   */
  timesPerDay?: number;
  /**
   * 5267 „Muss bis zu einer Uhrzeit erledigt sein": the „Bis" time „HH:MM" on
   * the due date (only with `dueDate`). Absent = no such end. Content of the
   * task, travels in the task object.
   */
  dueTime?: string;
  /**
   * 5267x „Abwechselnd erledigen" (card 0.1.119): a group series taken in
   * turns — `order` are the member device ids, the first one starts. Who is up
   * follows from the done marks (the core's `turn`, members.rs); content of the
   * task, travels in the task object.
   */
  turns?: { order: string[] };
  /**
   * 6659l „Eine Person reicht" (5.41): the first done finishes a group's task —
   * of a series that day — for everybody. The marks in `invitedMembers` keep
   * saying who did it; `status`, `completedAt` and `completedDates` follow from
   * them on every device (core `task_together.rs`). Content of the task,
   * travels in the task object; an older app ignores it. Not with `turns`.
   */
  oneEnough?: boolean;
  /**
   * Zeitblock-Zuordnung: Verweis auf {@link TimeBlock.id}. Die Aufgabe gehört in
   * diesen Block — der TAG kommt aus `dueDate` (bzw. dem Vorkommen-Datum bei
   * `recurrence`); eine Aufgabe ohne Datum gehört in den Block am jeweils
   * nächsten passenden Tag (Roll-Over). Jeder Block ist zuordenbar, auch
   * nicht-unterbrechbare (Arbeit, Schlaf). Zeitblöcke sind privat und syncen nur
   * zwischen den eigenen Geräten — bei geteilten Aufgaben zeigt die ID beim
   * Empfänger ins Leere (opak, verrät nichts) und die UI blendet sie aus.
   * Gelöschter Block ⇒ Verweis läuft ins Leere, UI blendet aus, Editor zeigt
   * einen Platzhalter bis zur nächsten manuellen Auswahl.
   */
  timeBlockId?: string;
  /**
   * Vom Nutzer gewählte Priorität 1–10 (höher = wichtiger). Fehlend = neutral
   * ({@link TASK_PRIORITY_DEFAULT}); Bestand ohne Feld verhält sich unverändert.
   * Bei geteilten Aufgaben ist die Priorität Teil des Inhalts und für alle
   * Mitglieder gleich — sie reist im Task-Objekt (Geräte-Sync + `task_invite`).
   */
  priority?: number;
  /**
   * Opt-in-Schalter „mit Prio": bei wiederkehrenden Aufgaben steigt die
   * angezeigte Priorität automatisch um 1 pro verpasstem Vorkommen (nicht
   * erledigt bis zum Erreichen des NÄCHSTEN Fälligkeitstermins), Deckel 10.
   * Die Steigerung wird lazy berechnet (`effectiveTaskPriority` in `tasks.ts`)
   * — `priority` selbst bleibt die vom Nutzer gesetzte Basis und wird nicht
   * mutiert; eine Erledigung setzt die Steigerung damit automatisch zurück.
   * Ohne `recurrence`/`dueDate` wirkungslos.
   */
  priorityEscalation?: boolean;
  /**
   * Freigabe-Sorte (5.60): Erledigungen von Mitgliedern muss der Urheber
   * (`invitedBy`) bestätigen. Das Mitglied meldet „erledigt" (Schwebe-Zustand
   * `TaskInvitedMember.pendingApproval`, optional mit Foto-Beweis); der Urheber
   * bestätigt (Mitglieds-Status → `done`) oder lehnt ab (wieder offen, optional
   * mit Nachricht im 1:1-Chat). Der Urheber selbst hakt ohne Schwebe direkt ab.
   * Nur bei geteilten Aufgaben ohne `recurrence` sinnvoll — der Editor verwirft
   * den Schalter sonst. Empfängerseitig hart geprüft: ein direktes `done` via
   * `task_status_update` wird bei Freigabe-Aufgaben verworfen, wenn es nicht
   * vom Urheber-Konto kommt (Lücke aus der Haus-Variante nicht kopiert).
   */
  requiresApproval?: boolean;
}

/** Wertebereich der Aufgaben-Priorität (1 = niedrig, 10 = am wichtigsten). */
export const TASK_PRIORITY_MIN = 1;
export const TASK_PRIORITY_MAX = 10;
/** Neutraler Mittelwert — gilt für Aufgaben ohne gesetztes `priority`-Feld. */
export const TASK_PRIORITY_DEFAULT = 5;

/** Klemmt eine (fehlende/kaputte) Priorität auf den gültigen Bereich 1–10. */
export function clampTaskPriority(p: number | undefined): number {
  if (typeof p !== 'number' || !Number.isFinite(p)) return TASK_PRIORITY_DEFAULT;
  return Math.max(TASK_PRIORITY_MIN, Math.min(TASK_PRIORITY_MAX, Math.round(p)));
}

/**
 * Ein Trigger-/Blocker-Eintrag eines Tasks/Listen-Items (1155a, Termin-Quelle
 * seit 805). Genau EINE Quelle ist gesetzt:
 *
 *  **Aufgaben-/Listen-Eintrag-Quelle (`sourceTaskId`)** — erfüllt, sobald die
 *  Quelle die Schwelle erreicht:
 *  - **`threshold`** (Count-Modus, Default 1): Quelle muss seit `lastResolvedAt`
 *    (oder seit Beginn) mindestens `threshold` Erledigungen haben. Beispiel:
 *    „Mülltüten kaufen" nach 20x „Müll rausbringen".
 *  - **`intervalDays`** (Zeit-Modus): mindestens `intervalDays` Tage müssen seit
 *    `lastResolvedAt` (oder dem ersten Source-Completion-Datum als Anker) vergangen
 *    sein. Beispiel: „Auto-Öl wechseln" 180 Tage nach „Wartung".
 *
 *  Wenn beide gesetzt sind, gewinnt `intervalDays` (Zeit-Pfad). `lastResolvedAt`
 *  wird beim Erledigen der Dependent-Aufgabe in `markTaskDone` gestempelt.
 *
 *  **Termin-Quelle (`sourceEventId`)** — erfüllt, sobald der Termin VORBEI ist
 *  („nach der Beratung taucht die Reparatur auf"). Einmalige Termine lesen ihr
 *  Datum live vom Event (Verschiebung wandert mit); bei Serien-Terminen hält
 *  `sourceEventDate` das beim Verknüpfen gewählte Vorkommen fest. Schwellen-
 *  Felder (`threshold`/`intervalDays`) sind hier bedeutungslos. Gelöschter
 *  Termin ⇒ großzügig erfüllt (wie fehlende Task-Quelle).
 */
export interface TaskDependency {
  /** Quelle Aufgabe/Listen-Eintrag. Genau eine Quelle pro Eintrag. */
  sourceTaskId?: string;
  /** Quelle Termin ({@link CalendarEvent.id}) — erfüllt, wenn der Termin vorbei ist. */
  sourceEventId?: string;
  /** Bei Serien-Terminen: das konkrete Vorkommen (YYYY-MM-DD), auf das gewartet wird. */
  sourceEventDate?: string;
  /** Anzahl Erledigungen der Quelle, ab der die Aufgabe sichtbar wird. Default 1. */
  threshold?: number;
  /** Mindest-Tage seit dem letzten Resolve, ab denen die Aufgabe wieder sichtbar wird. */
  intervalDays?: number;
  /** ISO-Datetime des letzten Resolve (=Erledigung der Dependent-Aufgabe). */
  lastResolvedAt?: string;
}

/**
 * Anker-Stunde (lokale Zeit) für Legacy-Task-Reminder ohne explizite Uhrzeit.
 * Vor 485 wurde `Task.reminder.offsetMinutes` relativ zu `dueDate` zu dieser
 * Stunde gerechnet; siehe {@link reminderMinuteOfDay}. Neue Reminder tragen die
 * Uhrzeit direkt in `atMinutes`.
 */
export const TASK_REMINDER_ANCHOR_HOUR = 9;

/**
 * Herkunft eines Rückzugs beim Empfänger (817b): `deleted` = der Ersteller hat
 * das geteilte Objekt (Liste / Aufgabe / Termin) gelöscht, `removed` = der
 * Ersteller hat genau dieses Mitglied daraus entfernt. Steuert den Banner-Text.
 */
export type RevokeOrigin = 'deleted' | 'removed';

/**
 * Entscheidungs-offener Zustand eines geteilten Objekts (817b) — gemeinsam für
 * Listen, Aufgaben und Termine. Statt ein vom Ersteller gelöschtes / verlassenes
 * Objekt beim Mitglied still verschwinden zu lassen, wird es so markiert: die UI
 * zeigt einen Hinweis-Banner mit „Behalten" (eigene, entkoppelte Kopie) /
 * „Löschen". Reines lokales Entscheidungs-Feld — reist nur über den Geräte-Sync
 * auf die eigenen Geräte, nie zurück an Ersteller oder andere Mitglieder.
 */
export interface RevokeState {
  origin: RevokeOrigin;
  /** ms-Zeitpunkt des Rückzugs (Anker gegen doppelte Verarbeitung). */
  at: number;
}

export interface TaskList {
  id: string;
  title: string;
  /**
   * Tasks dieser Liste — bei loadTaskLists() zur Laufzeit aus aregoland_tasks
   * zusammengeführt. In aregoland_task_lists selbst nicht persistiert (Wahrheit
   * ist die flache Tasks-Liste).
   */
  items: Task[];
  /** ISO datetime der Erstellung. */
  createdAt: string;
  /** Last-Write-Wins-Anker für Multi-Device-Sync (1086d). ISO-Datetime des letzten Schreibens. */
  updatedAt?: string;
  /**
   * Eingeladene Mitglieder der Liste (Tag-Modul Sub d, 1108d). Mitglieder
   * dürfen Items pflegen — der Pro-Person-Erledigt-Status pro Listen-Item
   * lebt in `Task.invitedMembers`. Beim Anlegen neuer Items in einer Liste
   * mit Mitgliedern werden diese automatisch als `invitedMembers` des Tasks
   * vorbelegt (die UI-Schicht erledigt das beim addTask-Aufruf).
   */
  invitedMembers?: TaskListInvitedMember[];
  /** DeviceId des Listen-Eigentümers — gesetzt bei eingeladenen Listen. */
  invitedBy?: string;
  /** 4115t: the Kreis group the list was made in (see `Task.groupId`). */
  groupId?: string;
  /**
   * 4115t: group members who are NOT invited but may see the whole list
   * („Wer darf die Liste außerdem sehen?“) — one id per person, view only.
   */
  viewers?: string[];
  /** 4115t: only on a received list — it came to me as a viewer (view only). */
  viewer?: boolean;
  /**
   * Gesetzt, wenn der Ersteller die geteilte Liste gelöscht oder mich entfernt
   * hat (817b). Solange gesetzt, zeigt die UI den Behalten/Löschen-Banner. Wird
   * beim „Behalten" (Liste wird eigene, entkoppelte Kopie) entfernt und beim
   * „Löschen" mitsamt der Liste weggeräumt.
   */
  revoked?: RevokeState;
}

// ── Kochbuch & Essensplan (5.61) ────────────────────────────────────────────

/**
 * Eine Zutat innerhalb eines Rezepts. Vollständig im Rezept beschrieben — nichts
 * wird zusammengerechnet: `amount`/`store` sind reiner Freitext, es gibt keine
 * Mengen-Arithmetik. `store` (Laden) und `amount` (Menge) sind optional.
 */
export interface RecipeIngredient {
  /** Stabile ID der Zeile — trägt die Editier-Reihenfolge, kein Fach-Sinn. */
  id: string;
  /** Zutat, z.B. „Spaghetti". */
  name: string;
  /** Laden (optional), z.B. „Rewe". Leer = „egal"-Fach in der späteren Einkaufsliste. */
  store?: string;
  /**
   * Menge als Text (optional), z.B. „500 g": since 5262 the form writes it
   * as number and unit („500 g", „2 Tasse") — still one text, so older
   * recipes, other devices and `scaleAmount` read it as before.
   */
  amount?: string;
  /** A note on this ingredient, e.g. „fein gehackt" (5262). */
  note?: string;
  /** kcal of this ingredient for the whole recipe — only kept while calorie counting is on (0.1.106). */
  kcal?: number;
}

/**
 * A photo or video of a recipe that lies only on this device (5262j,
 * `lib/recipe-media.ts`): the record keeps the id, the bytes stay sealed in
 * the device's store. Another own device has the id and not the medium.
 */
export interface RecipeMediaRef {
  id: string;
  kind: "photo" | "video";
}

/** What one step of a recipe carries beside its text (5262). */
export interface RecipeStepDetail {
  /** Minutes the step takes, e.g. 20. */
  minutes?: number;
  /** The step's photos and videos, on this device (5262j). */
  media?: RecipeMediaRef[];
}

/** The origin of a recipe taken in from outside — kept on the recipe, shown on its page. */
export interface RecipeSource {
  /** „Wikibooks-Kochbuch" or the website's host name. */
  name: string;
  /** The original page. */
  url?: string;
  /** The licence the collection gives it under („CC BY-SA 4.0"); a link import has none. */
  licence?: string;
}

/**
 * Ein Rezept im eigenen Kochbuch: Name + Zutaten. Kein Kochbuch-Vorlauf nötig —
 * ein Rezept ist optional; der Essensplan (siehe {@link MealPlanEntry}) kommt
 * auch mit reinem Freitext aus. Privat, synct nur zwischen den eigenen Geräten
 * (LWW via `updatedAt`, kein Server).
 */
export interface Recipe {
  id: string;
  /** Rezept-Name, z.B. „Spaghetti Bolognese". */
  name: string;
  ingredients: RecipeIngredient[];
  /** Meals it belongs to — ids from Settings › Kochen › Mahlzeiten (0.1.106). Several allowed. */
  meals?: string[];
  /** Sorts — ids from Settings › Kochen › Sorten. */
  sorts?: string[];
  /**
   * The title picture: small JPEG data URL (re-encoded on the device, no
   * metadata) — travels with the recipe and is what the tile shows. When the
   * first item of „Fotos und Videos" is a video, this is its still (5262j).
   */
  photo?: string;
  /** Set when the title item is a video: its id in the device's store (5262j). */
  photoVideo?: string;
  /** The further photos and videos after the title item, on this device only (5262j). */
  media?: RecipeMediaRef[];
  /** For how many persons the amounts are written. Missing = 4. */
  servings?: number;
  /** Preparation, one step per entry. */
  steps?: string[];
  /**
   * What a step carries beside its text, by the step's place in `steps`
   * (5262): the minutes it takes. Missing or shorter = nothing more. Kept
   * beside `steps` so older readers keep reading plain texts.
   */
  stepDetails?: RecipeStepDetail[];
  /** The heart. */
  favorite?: boolean;
  /** Where it came from when it was not written by hand (link or open collection, 0.1.106). */
  source?: RecipeSource;
  /** ISO-Datetime der Erstellung. */
  createdAt: string;
  /** Last-Write-Wins-Anker für Multi-Device-Sync. ISO-Datetime des letzten Schreibens. */
  updatedAt?: string;
}

/**
 * Ein Eintrag im Essensplan: ein Essen an einem Tag („Mittwoch Spaghetti").
 * `title` ist immer gesetzt (der Anzeige-Name); `recipeId` verweist optional ins
 * Kochbuch (Basis für die spätere Einkaufslisten-Projektion). Ist `recipeId`
 * gesetzt und auflösbar, zeigt die UI den LEBENDEN Rezept-Namen, sonst den
 * `title`-Schnappschuss (überlebt ein gelöschtes Rezept). Ohne Rezept =
 * reiner Freitext (kein Kochbuch-Vorlauf). Privat, synct nur zwischen den
 * eigenen Geräten (LWW via `updatedAt`, kein Server).
 */
export interface MealPlanEntry {
  id: string;
  /** ISO date YYYY-MM-DD — der Tag, auf dem das Essen liegt. */
  date: string;
  /** Anzeige-Name (Freitext oder Rezept-Schnappschuss beim Anlegen). */
  title: string;
  /** Optionaler Verweis auf {@link Recipe.id} im Kochbuch. */
  recipeId?: string;
  /**
   * Optionaler Mahlzeit-Slot: Verweis auf {@link TimeBlock.id} (5.58-Anbindung —
   * „Essen in einen Mahlzeit-Slot legen"). Läuft ein gelöschter/fremder Block
   * ins Leere, blendet die UI den Slot-Verweis aus (wie bei Aufgaben).
   */
  timeBlockId?: string;
  /** Meal it is planned as — an id from Settings › Kochen › Mahlzeiten (Wochenplan, 0.1.106). */
  meal?: string;
  /** ISO-Datetime der Erstellung. */
  createdAt: string;
  /** Last-Write-Wins-Anker für Multi-Device-Sync. ISO-Datetime des letzten Schreibens. */
  updatedAt?: string;
}

// ── Einkaufsliste (5.62) ────────────────────────────────────────────────────

/** Woher ein Einkaufs-Eintrag stammt. */
export type ShoppingItemOrigin =
  /** Von Hand getippt (Klopapier) — bleibt IMMER stehen, wird nie neu gerechnet. */
  | "manual"
  /** Aus dem Essensplan projiziert — wird bei jeder Neuberechnung neu bestimmt. */
  | "recipe";

/**
 * Ein „gekauft"-Vermerk EINER Person an einem Einkaufs-Eintrag (Doppelkauf-Basis).
 *
 * Der Zustand ist bewusst PRO Gerät/Person gehalten, nicht ein einzelnes Flag am
 * Eintrag: haken zwei Personen dasselbe unabhängig ab (beide offline, dann Sync),
 * würde ein einzelnes Last-Write-Wins-Flag den einen Namen verschlucken und der
 * Doppelkauf-Hinweis nie feuern. Als Liste pro `deviceId` überleben beide Haken;
 * der Merge ist eine Vereinigung über `deviceId` mit Pro-Eintrag-LWW über `at`.
 * `bought:false` bleibt als Grabstein erhalten (ein Zurücknehmen soll ein älteres
 * `bought:true` desselben Geräts nicht wiederbeleben).
 */
export interface ShoppingBought {
  /** Gerät/Person, das/die abgehakt hat. */
  deviceId: string;
  /** Anzeigename-Schnappschuss (Anzeige löst lokal auf, wo möglich). */
  name: ShareableName;
  /** ISO-Datetime des letzten Umschaltens — zugleich der LWW-Anker pro Gerät. */
  at: string;
  /** Aktueller Zustand: true = gekauft, false = zurückgenommen (Grabstein). */
  bought: boolean;
}

/**
 * Ein Eintrag der Einkaufsliste (5.62). EINE Liste, „Laden" ist eine Eigenschaft
 * des Eintrags (leer = „egal"-Fach) — die Ansicht gruppiert selbst danach. Menge
 * ist optionaler Freitext, keine Mengen-Rechnerei.
 *
 * `origin` trennt die zwei Quellen: `manual` bleibt immer stehen, `recipe` wird
 * aus dem Essensplan neu gerechnet (`reconcileFromMealPlan`). Damit löscht die
 * Neuberechnung das von Hand Getippte nie. `key` (normalisierter Name) macht
 * „eine Zutat = eine Zeile" — dieselbe Zutat aus zwei Rezepten bleibt EIN Eintrag,
 * und der Kauf-Zustand (`boughtBy`) übersteht jede Neuberechnung, weil die
 * Rezept-Zeile eine stabile, aus `key` abgeleitete ID trägt (`r:<key>`).
 */
export interface ShoppingItem {
  /** Stabile ID. Rezept-Zeilen: `r:<key>` (deterministisch); manuelle: zufällig. */
  id: string;
  /** Normalisierter Name (`name.trim().toLowerCase()`) — Dedupe-Schlüssel. */
  key: string;
  /** Anzeige-Name (Schreibweise der Zutat/des Eintrags). */
  name: string;
  /** Laden (optional). Leer = „egal"-Fach in der gruppierten Ansicht. */
  store?: string;
  /** Menge als Freitext (optional), z.B. „500 g" — keine Rechnerei. */
  amount?: string;
  origin: ShoppingItemOrigin;
  /**
   * Nur bei `origin:'recipe'`: aus welchen Rezepten der Eintrag stammt und wie oft
   * das Rezept in der Woche geplant ist — Basis für den Hinweis „für 3x Spaghetti
   * einkaufen". Mehrere Rezepte (dieselbe Zutat aus zwei) stehen nebeneinander.
   */
  recipeRefs?: { recipeName: string; count: number }[];
  /**
   * Nur bei `origin:'recipe'`: das Gerät, dessen Essensplan diese Zeile projiziert
   * — der EIGENTÜMER fürs Neurechnen/Entfernen im geteilten Haushalt. Nur der
   * Eigentümer (oder ein Gerät ohne Eigentümer-Vermerk = eigene/Alt-Zeile) darf die
   * Zeile bei der Neuberechnung aktualisieren oder entfernen; die Zeile eines
   * anderen Haushalts-Mitglieds bleibt sichtbar, bis dessen Neuberechnung sie
   * zurücknimmt. So löscht das eigene Neurechnen die Rezept-Zeile eines anderen
   * Planers nie. Manuelle Einträge tragen keinen Eigentümer.
   */
  projectedBy?: string;
  /** „Gekauft"-Vermerke pro Person (Doppelkauf-Basis, Vereinigungs-Merge). */
  boughtBy: ShoppingBought[];
  /** Last-Write-Wins-Anker für die skalaren Felder (Name/Laden/Menge/recipeRefs). */
  updatedAt: string;
  /** Grabstein (LWW) — gelöschter Eintrag, damit ein später Voll-Stand ihn nicht wiederbelebt. */
  removed?: boolean;
  /**
   * „Erledigtes aufräumen" (ISO-Zeitpunkt): die Zeile wurde gekauft und weggeräumt.
   * Die Neuberechnung belebt eine Rezept-Zeile danach nur wieder, wenn ein Essen
   * NACH diesem Zeitpunkt geplant wurde — sonst käme das schon Gekaufte sofort
   * zurück. Reist mit (skalar, LWW über `updatedAt`); ältere Geräte kennen das
   * Feld nicht und lassen es weg.
   */
  clearedAt?: string;
}

/**
 * Ein Mitglied der gemeinsamen Einkaufsliste (5.62 — Haushalts-Teilen). Die Liste
 * wird KONTAKT-basiert geteilt (nicht über eine Kreis-Gruppe): jedes Mitglied ist
 * ein Kontakt-Gerät. Der Roster reist im `shopping_list_post`-Paket mit und
 * verbreitet sich selbst (fügt A den Kontakt C hinzu, erfährt auch B von C) —
 * Vereinigungs-Merge pro `deviceId` mit LWW über `updatedAt`, `removed` als
 * Grabstein (ein Austritt belebt sich nicht wieder). Rein P2P, kein Server.
 */
export interface ShoppingMember {
  /** Gerät/Person im Haushalt (Kontakt-Geräte-ID). */
  deviceId: string;
  /** Anzeigename-Schnappschuss (Anzeige löst lokal über Kontakte auf, wo möglich). */
  name: ShareableName;
  /** Last-Write-Wins-Anker für den Roster-Eintrag. */
  updatedAt: string;
  /** Grabstein (LWW) — Mitglied hat den Haushalt verlassen / wurde entfernt. */
  removed?: boolean;
}

/**
 * Die ganze Einkaufslisten-Nutzlast, die im `shopping_list_post`-Paket kontakt-
 * basiert an die Haushalts-Mitglieder reist (5.62). EIN Paket trägt den ganzen
 * Stand; der Empfänger merged pro Eintrag/Feld per LWW (Einträge über
 * `mergeShoppingItem`, Roster über `updatedAt`). `items` enthält auch die
 * `removed`-Grabsteine, damit eine Löschung ankommt (Fehlen ≠ Löschen bei
 * Vereinigungs-Merge). Rein P2P, kein Server, kein Index.
 *
 * Der Vorrat („hab ich immer da") reist NICHT mit — er ist ein Pro-Gerät-
 * Projektions-Filter: jeder rechnet seine Rezept-Zeilen mit dem EIGENEN Vorrat,
 * und die geteilten Einträge spiegeln bereits den Vorrat des Projizierenden
 * (etwas als „immer da" markieren entfernt es aus der geteilten Liste).
 */
export interface ShoppingListPayload {
  items: ShoppingItem[];
  members: ShoppingMember[];
}

// ── Room Tasks (Räume-Aufgaben-Layer, 1158a Foundation) ─────────────────────

export type RoomTaskStatus = 'open' | 'in_progress' | 'done' | 'rejected';

export type RoomTaskProofVisibility = 'requester_and_assignee' | 'whole_space';

/**
 * Eine Aufgabe innerhalb eines Raums. Strukturell getrennt von `Task` (1155):
 * der Mitgliederkreis ist der Raum, nicht eine 1:1-Einladung. Der Sync läuft
 * pro Raum-Mitglied einzeln über 1:1-Datenkanäle, jeweils mit der 1:1-
 * Verschlüsselung des Peers gesichert (`encryptForConn`: Signal-Session oder
 * ECDH-AES-GCM-Fallback) — KEIN Sender-Keys-/MLS-Gruppen-Pfad.
 * Storage clientseitig pro Raum: `aregoland_room_tasks_<spaceId>` als Array.
 */
export interface RoomTask {
  id: string;
  spaceId: string;
  title: string;
  description?: string;
  /** DeviceIds der zugewiesenen Raum-Mitglieder. */
  assignedTo: string[];
  /** ISO date YYYY-MM-DD. Optional — Aufgaben ohne Fälligkeit erscheinen nur in 'Aus Räumen'. */
  dueDate?: string;
  status: RoomTaskStatus;
  proofRequired: boolean;
  /** Wer den Nachweis sehen darf. Default `requester_and_assignee`. */
  proofVisibility: RoomTaskProofVisibility;
  /**
   * Hochgeladener Nachweis (1158e). Datei liegt verschlüsselt in Hetzner-S3,
   * `keyB64`/`ivB64` reisen verschlüsselt im Räume-Sync mit. Bei
   * `proofVisibility: 'requester_and_assignee'` wird das Feld beim Fan-Out
   * an nicht-berechtigte Mitglieder gestrippt — siehe RoomTaskManagerSection.
   */
  proofAttachment?: RoomTaskAttachment;
  /** Frei wählbare Tags pro Raum (kein vordefinierter Katalog). */
  tags: string[];
  /** DeviceId des Aufgabenstellers. */
  createdBy: string;
  /** ISO-Datetime der Erstellung. */
  createdAt: string;
  /** Last-Write-Wins-Anker für Raum-Sync. ISO-Datetime des letzten Schreibens. */
  updatedAt: string;
  /**
   * 1171a: Vorraum-Sicht. Aufgaben mit `public === true` sind für die Gast-Rolle
   * sichtbar; ohne Flag bleiben sie nur für Mitglieder mit zugewiesener Rolle
   * lesbar.
   */
  public?: boolean;
  /**
   * 1172b: Wiederholung. RFC-5545-RRULE-String wie bei {@link CalendarEvent.rrule}
   * und {@link Task.recurrence}. Nur sinnvoll mit `dueDate` als Anker. Beim
   * Erledigen der aktuellen Instanz wird `dueDate` per `expandRecurrence` auf
   * das nächste Vorkommen vorgerückt und `status` zurück auf `open` gesetzt;
   * läuft die Serie aus (UNTIL/COUNT), bleibt die Task auf `done`.
   */
  recurrence?: string;
  /**
   * 6.34e: Original-Serien-Anker (YYYY-MM-DD). Festgehalten beim Setzen von
   * `recurrence`, wird vom Vorrücken (`completeRoomTaskOccurrence`) NICHT
   * verändert — nur `dueDate` wandert. `nextOccurrenceAfter` rechnet COUNT/UNTIL
   * ab diesem stabilen Anker, sonst würde eine COUNT-Serie endlos weiterlaufen
   * (das wandernde `dueDate` setzt die Zählung sonst bei jedem Erledigen neu).
   * Fehlt das Feld (Bestand), fällt die Logik auf `dueDate` zurück — für
   * COUNT-lose Serien deckungsgleich, weil das `dueDate` auf der Serie liegt.
   */
  recurrenceStart?: string;
  /**
   * 1172c: Belohnungs-Punkte. Wenn gesetzt, kriegt ein zugewiesenes Kind beim
   * Setzen auf `done` die Punkte gutgeschrieben — von dem Gerät, das es als Kind
   * kennt: seinem eigenen oder dem seines Verwalters (3404, siehe
   * `awardRoomTaskCompletion` in `room-tasks.ts`). Default beim Anlegen ist
   * 1 — Aufgaben ohne Feld vergeben keine Punkte. Nur sichtbar, wo
   * `isRewardActiveForSpace` gilt.
   */
  rewardPoints?: number;
  /**
   * 6.34a: ISO-Zeitstempel, wann für das *aktuelle* Vorkommen Punkte
   * gutgeschrieben wurden. Verhindert Doppel-Vergabe beim Reopen-Zyklus
   * (`done` → „Wieder öffnen" → `done`) einer normalen Aufgabe. Bei
   * wiederkehrenden Aufgaben wird das Feld beim Vorrücken auf das nächste
   * Vorkommen zurückgesetzt, sodass jede Instanz genau einmal Punkte vergibt.
   * Gesetzt/ausgewertet in `completeRoomTaskOccurrence`.
   */
  rewardedAt?: string;
  /**
   * 4894 (card 0.1.119): „Für alle im Haus sichtbar". `false` = only its
   * creator and its people hold it (fan-out, node, receive rule in
   * `room_tasks.rs`); absent = visible, as every older task.
   */
  visibleToAll?: boolean;
  /** 4894: the reminder rows, as a task's (`Task.reminders`). */
  reminders?: TaskReminder[];
  /** 4894: priority 1–10, as a task's (`Task.priority`). */
  priority?: number;
  /** 4894: a colour, as a task's (`Task.color`). */
  color?: string;
  /**
   * 4894: „Erledigung muss ich bestätigen" — an assignee only reports
   * (`reportedAt`), the creator confirms (done, points) or declines.
   */
  requiresApproval?: boolean;
  /** 4894: when an assignee reported done; cleared by done and by declining. */
  reportedAt?: string;
  /**
   * 4894: „Fotos (optional)" — references; the pictures travel as attachments
   * of the container `room~<house>~<task>` (`roomTaskPhotoContainer`).
   */
  photos?: TaskPhoto[];
  /** 4894: the task this one is a sub-task of (same house; one level only). */
  parentTaskId?: string;
}

/**
 * Ein gutgeschriebener Belohnungs-Award am `SpaceMember`-Eintrag des Kindes.
 *
 * Die Bilanz ist bewusst ein append-only Ledger und KEIN Zähler: Punkte werden
 * von dem Gerät vergeben, das die Aufgabe auf `done` setzt — das ist mal das
 * Kind selbst, mal der Aufgabensteller (Nachweis akzeptieren). Zwei Geräte, die
 * ohne zwischenzeitlichen Sync je einen Award vergeben, würden auf einem
 * geteilten `points`-Zähler ein Lost-Update erzeugen (5 + 3 → 5 statt 8) — das
 * rettet keine Empfangs-Regel, weil `points: prev + n` ein Read-modify-write auf
 * repliziertem Zustand ist. Als Ledger ist der Merge eine Vereinigung über `id`:
 * verlustfrei und unabhängig von der Reihenfolge.
 *
 * Gleiches Muster wie das Kassenbuch beim Taschengeld (`pocket-money.ts`) und
 * der Kommentar-Merge in `applyIncomingRoomTaskComment` — Stand wird abgeleitet, nicht
 * fortgeschrieben.
 */
export interface RoomTaskAward {
  /**
   * Stabile ID des gutgeschriebenen VORKOMMENS (`roomTaskOccurrenceId`):
   * `<taskId>` bei einfachen Aufgaben, `<taskId>:<dueDate>` bei Serien. Damit
   * dedupliziert die Vereinigung auch den Fall, dass Kind und Elternteil
   * dieselbe Aufgabe erledigen, bevor der Aufgaben-Sync ankommt — beide
   * erzeugen denselben Eintrag, gezählt wird er einmal. Eindeutig innerhalb
   * eines Member-Eintrags; der Beschenkte steckt in der Position im Ledger.
   */
  id: string;
  /** Gutgeschriebene Punkte dieses Vorkommens. */
  points: number;
  /** YYYY-MM-DD des Erledigungstags — Grundlage der abgeleiteten Serie. */
  day: string;
}

/**
 * Verschlüsselter Nachweis-Anhang an einer RoomTask (1158e). Datei wird
 * clientseitig mit AES-GCM-256 (pro-Attachment-Key) verschlüsselt und ins
 * Hetzner-Object-Storage hochgeladen. Schlüssel + IV reisen mit der RoomTask
 * über den existierenden Räume-Sync-Pfad — der ist selbst Ende-zu-Ende
 * verschlüsselt (Signal/ECDH per Peer; mit MLS-Wechsel auf Raum-Key
 * automatisch upgradet). Server sieht weder Klartext noch Schlüssel.
 */
export interface RoomTaskAttachment {
  /** Stabile UUID des Anhangs — wird auch Teil des S3-Keys. */
  id: string;
  /** Voller Speicher-Schlüssel: `room-task-attachments/<spaceId>/<id>`. */
  s3Key: string;
  /**
   * 536c: Speicher-Backend, das die (verschlüsselten) Bytes hält — z.B.
   * `custom-s3` oder `webdav` bei client-direktem Haus-Speicher. Fehlt das Feld
   * (Alt-Anhänge bzw. Plattform-Fallback Modell b), liegen die Bytes im
   * Plattform-Eimer und werden über den Server-Weg geladen. Bestimmt beim
   * Download, welcher Direkt-Adapter aufgelöst wird (space-attachment-transfer.ts).
   */
  provider?: string;
  /** Originaler Dateiname (rein zur Anzeige, optional). */
  fileName: string;
  /** MIME-Type der Original-Datei (nur Foto + PDF in dieser Welle). */
  mimeType: string;
  /** Größe des verschlüsselten Blobs in Bytes. */
  size: number;
  /** Raw AES-GCM-256 Schlüssel, base64. */
  keyB64: string;
  /** 12-Byte AES-GCM IV, base64. */
  ivB64: string;
  /** DeviceId des Hochladers (typisch der Zugewiesene). */
  uploadedBy: string;
  /** ISO-Datetime des Uploads. */
  uploadedAt: string;
}

/**
 * Kommentar an einer RoomTask — wird vor allem für Akzeptanz-/Zurückweisungs-
 * Kommentare bei der Nachweis-Prüfung verwendet. Storage pro Raum:
 * `aregoland_room_task_comments_<spaceId>` als Array.
 */
export interface RoomTaskComment {
  id: string;
  roomTaskId: string;
  authorId: string;
  text: string;
  attachmentId?: string;
  createdAt: string;
}

// ── Room Task Templates (1177) ──────────────────────────────────────────────

/**
 * Einzelnes Item einer Vorlage — beschreibt eine Aufgabe, die beim Anwenden
 * der Vorlage erzeugt wird. Reine Schablone: noch keine `assignedTo`-Liste,
 * kein konkretes `dueDate`. Beim Instanzieren werden `relativeDueDays` und
 * `defaultAssigneeRole` zu echten Werten aufgelöst.
 */
export interface RoomTaskTemplateItem {
  title: string;
  description?: string;
  /**
   * Tage relativ zum Anker-Datum beim Anwenden (0 = am Anker-Tag,
   * 7 = eine Woche später). Negative Werte stehen für „N Tage vor dem
   * Anker" (z.B. „Geschenk besorgen, 5 Tage vor dem Geburtstag"). `undefined`
   * = die instanzierte Aufgabe hat kein Fälligkeitsdatum.
   */
  relativeDueDays?: number;
  /**
   * Rolle, an die das Item beim Anwenden Default-Mass an alle Mitglieder mit
   * dieser Rolle zugewiesen wird (z.B. „Schüler" beim Mathe-Wochenplan).
   * Wird beim Anwenden vom User pro Item überschreibbar. `undefined` = keine
   * Default-Zuweisung — der Anwender wählt selbst.
   */
  defaultAssigneeRole?: string;
  /**
   * Belohnungs-Punkte (1172c) für die instanzierten Aufgaben. Nur wirksam,
   * wenn `isRewardActiveForSpace` true ist. Default beim Anlegen ist
   * `undefined` (keine Belohnung).
   */
  defaultRewardPoints?: number;
}

/**
 * Wiederverwendbarer Aufgaben-Satz pro Raum (1177). Wird vom Gründer/Admin
 * angelegt und kann mit einem Klick angewendet werden — erzeugt N
 * RoomTasks aus den Items. Persistenz pro Raum:
 * `aregoland_room_task_templates_<spaceId>` als Array. Sync läuft über den
 * normalen Raum-Sync-Pfad (Versions-LWW, wie `customEmojis` und `reports`).
 */
export interface RoomTaskTemplate {
  id: string;
  spaceId: string;
  name: string;
  description?: string;
  items: RoomTaskTemplateItem[];
  createdAt: string;
  updatedAt: string;
  /** DeviceId des Erstellers. */
  createdBy: string;
}
