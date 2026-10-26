/**
 * Eigene lokale Notizen zu einem Kontakt (Aufgabe 63b).
 *
 * REIN LOKAL pro Kontakt, nur für den Betrachter — wird NICHT an den Kontakt
 * geteilt und NICHT über P2P verschickt. Bewusst getrennt vom
 * „vom-Kontakt-geteilt"-Speicher (`shared-contact-profiles.ts`): dort liegt,
 * was der Kontakt von sich teilt; hier liegt, was ich mir selbst zu dem Kontakt
 * notiere (Telefon/E-Mail/Adresse/Geburtstag + freie Notiz + Spitzname). So
 * bleibt auf einen Blick klar, was vom Kontakt kommt und was eigene Notiz ist.
 *
 * Storage: localStorage `aregoland_contact_notes`, Map deviceId → Felder.
 * Anders als der Kontakt-Eintrag selbst (`aregoland_contacts`) werden die
 * Notizen NICHT über device-sync verteilt — „rein lokal" gilt pro Gerät.
 *
 * 3882a: storing, reading and the merge rule run in the core (card 4,
 * `core/src/cards/people/notes.rs`); this file is the adapter. The change
 * event stays here.
 */

import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
export const NOTES_KEY = localKey("aregoland_contact_notes", {
  stays: "unserved",
  why: "Eigene Notizen zu Kontakten sind Inhalt des Menschen und reisen bisher ausdrücklich nicht zwischen seinen Geräten.",
});

export interface ContactNote {
  phone?: string;
  email?: string;
  address?: string;
  birthday?: string; // dd.mm.yyyy — gleiche Form wie Contact.birthday
  note?: string;     // freie Notiz (Multi-Line Plaintext)
  nickname?: string; // lokaler Spitzname
}

type ContactNoteMap = Record<string, ContactNote>;

// Declared here for the door list (card 0.78); the core names the key itself.
void NOTES_KEY;

export function loadContactNotes(): ContactNoteMap {
  // Read past the shelf (`localStorage.getItem`), as before: a refused write is not read back.
  return JSON.parse(peopleAsk<string>("notes", { q: "map" })) as ContactNoteMap;
}

export function getContactNote(deviceId: string): ContactNote | null {
  const t = peopleAsk<string | null>("notes", { q: "get", id: deviceId });
  return t === null ? null : (JSON.parse(t) as ContactNote);
}

/**
 * Schreibt die übergebenen Notiz-Felder eines Kontakts (Merge mit dem Bestand).
 * `undefined` heißt „Feld nicht angefasst", ein leerer/whitespace-String heißt
 * „Feld geleert" und entfernt es — so verschwindet ein gelöschtes Feld wirklich
 * und der Speicher bleibt schlank. Ist nach dem Merge kein Feld mehr gesetzt,
 * fällt der ganze Kontakt-Eintrag raus.
 */
export function saveContactNote(deviceId: string, fields: ContactNote): void {
  if (!deviceId) return;
  peopleAct("notes", { op: "save", id: deviceId, fields: JSON.stringify(fields) });
  notifyContactNotesChanged();
}

/**
 * 732: Der lokale Spitzname (`nickname`) ist seit Forgejo #70 ein ANZEIGE-Name
 * und schlägt jede andere Namens-Quelle — die Menschen-Liste und der Chat-Kopf
 * müssen ihn darum sofort nachziehen, sonst steht nach dem Tippen noch der alte
 * Name da. Bewusst ein EIGENES Ereignis statt `aregoland-contacts-changed`: an
 * dem hängt u.a. der native Anruf-Kontakt-Abgleich, und das Notiz-Feld schreibt
 * bei JEDEM Tastendruck — der schwere Abgleich soll dabei nicht mitlaufen.
 */
function notifyContactNotesChanged(): void {
  try { window.dispatchEvent(new CustomEvent('aregoland-contact-notes-changed')); } catch { /* kein window */ }
}

/** Löscht die Notizen eines einzelnen Kontakts — beim Entfernen des Kontakts. */
export function deleteContactNote(deviceId: string): void {
  if (peopleAct<boolean>("notes", { op: "delete", id: deviceId })) notifyContactNotesChanged();
}

