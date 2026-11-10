/**
 * Calendar Proposals — Kind-Vorschläge an Eltern (Kinder-Modus, Aufgabe 1083).
 *
 * Outbox: Vorschläge die das Kind gesendet hat, mit Status pending|approved|declined.
 * Inbox: Vorschläge die ein Verwalter empfangen hat, mit Annehmen/Ablehnen-Aktion.
 *
 * 4456c: the stores' rules (read raw, what is added, a status set, an entry
 * replaced or removed, the guardian's house list, none from 12 on, the
 * display filter) run in the core (card 2, part `childCalendar`,
 * `core/src/cards/account/child_calendar.rs`); the times, who is a child and
 * self-determined (card 4) and the events stay here.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { CalendarEvent } from "@/app/types";
import { isChildAccount, isChildSelfDetermined } from "@/app/lib/child-lock";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { loadScopedGuardianSpaceFilter, hiddenGuardianSpaces, loadScopeSpaces, guardianDeviceIds } from "@/app/lib/guardian-calendar-scope";

/** The stores the core writes (their keys are generated from these declarations). */
export const OUTBOX_KEY = localKey("aregoland_calendar_proposals_outbox", {
  stays: "unserved",
  why: "Gesendete Vorschläge samt Status sind Verlauf des Kindes und fehlen auf seinen anderen Geräten.",
});
export const INBOX_KEY = localKey("aregoland_calendar_proposals_inbox", {
  stays: "unserved",
  why: "Vorschläge des Kindes gehen an EIN Verwalter-Gerät; seine anderen Geräte sehen sie und ihre Erledigung nicht.",
});

export type ProposalStatus = "pending" | "approved" | "declined";

export interface CalendarProposal {
  proposalId: string;
  /**
   * Gemeinsame Kennung aller Vorschläge aus EINEM Absenden (1190 / 154i).
   * Ein Kind mit mehreren Verwaltern erzeugt pro Verwalter einen eigenen
   * Vorschlag (eigene proposalId), aber alle teilen sich diese groupId.
   * Damit kann die Kind-Seite mehrfache Annahmen desselben Vorschlags auf
   * EINEN Termin bündeln (Variante A: erster Verwalter, der annimmt, zählt;
   * weitere Annahmen erzeugen keinen zweiten Termin). Optional, damit
   * Alt-Einträge ohne groupId weiter funktionieren.
   */
  proposalGroupId?: string;
  childDeviceId: string;
  childName?: ShareableName;
  parentDeviceId: string;
  title: string;
  date: string;        // YYYY-MM-DD
  startTime: string;   // HH:mm
  duration: CalendarEvent["duration"];
  customDurationMinutes?: number;
  note?: string;
  createdAt: string;   // ISO
}

export interface OutboxEntry extends CalendarProposal {
  status: ProposalStatus;
  resolvedAt?: string;
  declineNote?: string;
}

export interface InboxEntry extends CalendarProposal {
  receivedAt: string;
  resolved: boolean;
}

function notifyOutbox() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-calendar-proposals-outbox-changed"));
  }
}

function notifyInbox() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-calendar-proposals-inbox-changed"));
  }
}

/** The core's part; a list that is none throws a `TypeError`, as `push`/`findIndex` did. */
function proposals<T>(act: boolean, body: Record<string, unknown>): T {
  const call = { childCalendar: body };
  try {
    return (act ? actCard<T>(CoreCard.Account, call) : queryCard<T>(CoreCard.Account, call));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw msg.includes("TypeError") ? new TypeError(msg) : err;
  }
}

// ── Outbox (Kind-Seite) ─────────────────────────────────────────────────────

export function loadOutbox(): OutboxEntry[] {
  return JSON.parse(proposals<string>(false, { q: "outbox" })) as OutboxEntry[];
}

export function saveOutbox(items: OutboxEntry[]) {
  proposals(true, { op: "saveOutbox", items: JSON.stringify(items) });
  notifyOutbox();
}

export function addOutboxEntry(proposal: CalendarProposal): OutboxEntry {
  const entry = JSON.parse(proposals<string>(true, { op: "addOutbox", proposal: JSON.stringify(proposal) })) as OutboxEntry;
  notifyOutbox();
  return entry;
}

export function setOutboxStatus(proposalId: string, status: ProposalStatus, declineNote?: string): OutboxEntry | null {
  const out = proposals<string | null>(true, {
    op: "setStatus", id: String(proposalId), status, at: new Date().toISOString(),
    ...(declineNote === undefined ? {} : { note: declineNote }),
  });
  if (out === null) return null;
  notifyOutbox();
  return JSON.parse(out) as OutboxEntry;
}

// ── Inbox (Eltern-Seite) ────────────────────────────────────────────────────

export function loadInbox(): InboxEntry[] {
  return JSON.parse(proposals<string>(false, { q: "inbox" })) as InboxEntry[];
}

export function saveInbox(items: InboxEntry[]) {
  proposals(true, { op: "saveInbox", items: JSON.stringify(items) });
  notifyInbox();
}

export function addInboxEntry(proposal: CalendarProposal): InboxEntry {
  const entry = JSON.parse(proposals<string>(true, { op: "addInbox", proposal: JSON.stringify(proposal), at: new Date().toISOString() })) as InboxEntry;
  notifyInbox();
  return entry;
}

export function removeInboxEntry(proposalId: string) {
  proposals(true, { op: "removeInbox", id: String(proposalId) });
  notifyInbox();
}

// ── visibleSpaceIds Helper (Eltern-Whitelist für Kinder-Kalender-Layer) ─────

/**
 * Liest die `visibleSpaceIds`-Whitelist aus den Kind-Einstellungen.
 * Rückgabe `null` bedeutet "keine Whitelist gesetzt" — alle Räume sichtbar.
 * Rückgabe `[]` bedeutet "Whitelist leer" — keine Räume sichtbar.
 *
 * 987: Ab FSK 12 ({@link isChildSelfDetermined}) gibt es keine Whitelist mehr —
 * das Kind sieht alle seine Räume. Eine vom Verwalter vor der Hochstufung
 * gesetzte Liste ist eine Sperre, die das Kind selbst nicht lösen kann; bliebe
 * sie stehen, wäre ein 12-Jähriger dauerhaft in einer Auswahl gefangen, die
 * niemand mehr ändern darf. Der gespeicherte Wert bleibt liegen (greift wieder,
 * falls das Konto je unter 12 zurückfällt).
 */
export function loadVisibleSpaceIds(): string[] | null {
  return queryCard<string[] | null>(CoreCard.Account, { childCalendar: { q: "visibleSpaces", selfDetermined: isChildSelfDetermined() } });
}

/**
 * Schreibt die Whitelist (auf Kind-Seite, nach Empfang vom Verwalter).
 * `null` nimmt sie ganz weg — zurück zu „keine Whitelist", alle Räume sichtbar.
 * Das ist nicht dasselbe wie die volle Liste: die hielte jedes Haus draußen,
 * das erst danach dazukommt.
 */
export function saveVisibleSpaceIds(ids: string[] | null): void {
  const out = actCard<{ written: boolean }>(CoreCard.Account, { childCalendar: { op: "saveVisibleSpaces", ids } });
  if (out.written && typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-child-settings-changed"));
  }
}

/**
 * Die Liste, die für DIESES Konto im Kalender wirkt: nur ein Kind-Konto wird
 * eingeengt, jedes andere bekommt `null` (kein Filter). Eingeengt wird nur bei
 * Häusern, in denen ein Verwalter ist — ein Haus ohne Verwalter bleibt immer
 * sichtbar (`guardian-calendar-scope.ts`).
 */
export function loadCalendarSpaceFilter(): string[] | null {
  return isChildAccount() ? loadScopedGuardianSpaceFilter(loadVisibleSpaceIds()) : null;
}

/**
 * Die Häuser, deren Termine diesem Kind gerade fehlen, weil ein Verwalter sie
 * nicht freigegeben hat — leer für jedes andere Konto und ab 12.
 */
export function loadHiddenGuardianSpaces(): { id: string; name: string }[] {
  if (!isChildAccount()) return [];
  return hiddenGuardianSpaces(loadVisibleSpaceIds(), loadScopeSpaces(), guardianDeviceIds());
}

/**
 * Engt eine Haus-bezogene Liste (Ebenen, Haus-Termine) auf das ein, was der
 * Verwalter freigegeben hat. Nur für die ANZEIGE: das Ergebnis darf nie
 * zurück in den Speicher. Die Ebenen-Einträge des Kindes samt Sichtbarkeits-
 * und Farbwahl bleiben liegen und stehen wieder da, sobald die Einschränkung
 * wegfällt — ein Lese-Weg löscht nichts.
 */
export function filterBySpaceFilter<T extends { spaceId: string }>(items: T[], filter: string[] | null): T[] {
  // No filter: the very list (callers keep its identity).
  if (filter === null) return items;
  const keep = queryCard<number[]>(CoreCard.Account, { childCalendar: { q: "spaceFilter", spaceIds: items.map((item) => item.spaceId ?? null), filter } });
  return keep.map((i) => items[i]);
}
