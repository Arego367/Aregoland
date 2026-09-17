/**
 * Calendar Proposals — Kind-Vorschläge an Eltern (Kinder-Modus, Aufgabe 1083).
 *
 * Outbox: Vorschläge die das Kind gesendet hat, mit Status pending|approved|declined.
 * Inbox: Vorschläge die ein Verwalter empfangen hat, mit Annehmen/Ablehnen-Aktion.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { CalendarEvent } from "@/app/types";
import { isChildAccount, isChildSelfDetermined, CHILD_SETTINGS_KEY } from "@/app/lib/child-lock";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { loadScopedGuardianSpaceFilter, hiddenGuardianSpaces, loadScopeSpaces, guardianDeviceIds } from "@/app/lib/guardian-calendar-scope";

const OUTBOX_KEY = localKey("aregoland_calendar_proposals_outbox", {
  stays: "unserved",
  why: "Gesendete Vorschläge samt Status sind Verlauf des Kindes und fehlen auf seinen anderen Geräten.",
});
const INBOX_KEY = localKey("aregoland_calendar_proposals_inbox", {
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

// ── Outbox (Kind-Seite) ─────────────────────────────────────────────────────

export function loadOutbox(): OutboxEntry[] {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
  } catch { return []; }
}

export function saveOutbox(items: OutboxEntry[]) {
  writeLocal(OUTBOX_KEY, JSON.stringify(items));
  notifyOutbox();
}

export function addOutboxEntry(proposal: CalendarProposal): OutboxEntry {
  const list = loadOutbox();
  const entry: OutboxEntry = { ...proposal, status: "pending" };
  list.push(entry);
  saveOutbox(list);
  return entry;
}

export function setOutboxStatus(proposalId: string, status: ProposalStatus, declineNote?: string): OutboxEntry | null {
  const list = loadOutbox();
  const idx = list.findIndex((e) => e.proposalId === proposalId);
  if (idx < 0) return null;
  list[idx] = { ...list[idx], status, resolvedAt: new Date().toISOString(), declineNote };
  saveOutbox(list);
  return list[idx];
}

export function removeOutboxEntry(proposalId: string) {
  const list = loadOutbox().filter((e) => e.proposalId !== proposalId);
  saveOutbox(list);
}

// ── Inbox (Eltern-Seite) ────────────────────────────────────────────────────

export function loadInbox(): InboxEntry[] {
  try {
    return JSON.parse(localStorage.getItem(INBOX_KEY) ?? "[]");
  } catch { return []; }
}

export function saveInbox(items: InboxEntry[]) {
  writeLocal(INBOX_KEY, JSON.stringify(items));
  notifyInbox();
}

export function addInboxEntry(proposal: CalendarProposal): InboxEntry {
  const list = loadInbox();
  const existingIdx = list.findIndex((e) => e.proposalId === proposal.proposalId);
  const entry: InboxEntry = {
    ...proposal,
    receivedAt: new Date().toISOString(),
    resolved: false,
  };
  if (existingIdx >= 0) list[existingIdx] = entry;
  else list.push(entry);
  saveInbox(list);
  return entry;
}

export function removeInboxEntry(proposalId: string) {
  const list = loadInbox().filter((e) => e.proposalId !== proposalId);
  saveInbox(list);
}

export function pendingInboxCount(): number {
  return loadInbox().filter((e) => !e.resolved).length;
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
  if (isChildSelfDetermined()) return null;
  try {
    const settings = JSON.parse(localStorage.getItem(CHILD_SETTINGS_KEY) ?? "{}");
    if (!Array.isArray(settings.visibleSpaceIds)) return null;
    return settings.visibleSpaceIds.filter((x: unknown): x is string => typeof x === "string");
  } catch { return null; }
}

/**
 * Schreibt die Whitelist (auf Kind-Seite, nach Empfang vom Verwalter).
 * `null` nimmt sie ganz weg — zurück zu „keine Whitelist", alle Räume sichtbar.
 * Das ist nicht dasselbe wie die volle Liste: die hielte jedes Haus draußen,
 * das erst danach dazukommt.
 */
export function saveVisibleSpaceIds(ids: string[] | null): void {
  try {
    const settings = JSON.parse(localStorage.getItem(CHILD_SETTINGS_KEY) ?? "{}");
    if (ids === null) delete settings.visibleSpaceIds;
    else settings.visibleSpaceIds = ids;
    writeLocal(CHILD_SETTINGS_KEY, JSON.stringify(settings));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("aregoland-child-settings-changed"));
    }
  } catch {}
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
  if (filter === null) return items;
  const allow = new Set(filter);
  return items.filter((item) => allow.has(item.spaceId));
}
