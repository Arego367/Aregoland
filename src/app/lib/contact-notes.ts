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
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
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

const NOTE_FIELDS: (keyof ContactNote)[] = ['phone', 'email', 'address', 'birthday', 'note', 'nickname'];

export function loadContactNotes(): ContactNoteMap {
  try { return JSON.parse(localStorage.getItem(NOTES_KEY) ?? '{}'); } catch { return {}; }
}

export function getContactNote(deviceId: string): ContactNote | null {
  if (!deviceId) return null;
  return loadContactNotes()[deviceId] ?? null;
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
  const all = loadContactNotes();
  const next: ContactNote = { ...all[deviceId] };
  for (const key of NOTE_FIELDS) {
    const val = fields[key];
    if (val === undefined) continue;
    const trimmed = val.trim();
    if (trimmed) next[key] = trimmed; else delete next[key];
  }
  if (Object.keys(next).length === 0) delete all[deviceId];
  else all[deviceId] = next;
  writeLocal(NOTES_KEY, JSON.stringify(all));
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
  const all = loadContactNotes();
  if (!(deviceId in all)) return;
  delete all[deviceId];
  writeLocal(NOTES_KEY, JSON.stringify(all));
  notifyContactNotesChanged();
}

/** Löscht alle Kontakt-Notizen — für vollständigen Account-Reset. */
export function deleteAllContactNotes(): void {
  localStorage.removeItem(NOTES_KEY);
  notifyContactNotesChanged();
}
