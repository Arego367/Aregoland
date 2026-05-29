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
 * Storage: localStorage `aregoland_contact_notes`, Map aregolandId → Felder.
 * Anders als der Kontakt-Eintrag selbst (`aregoland_contacts`) werden die
 * Notizen NICHT über device-sync verteilt — „rein lokal" gilt pro Gerät.
 */

const NOTES_KEY = 'aregoland_contact_notes';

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

export function getContactNote(aregolandId: string): ContactNote | null {
  if (!aregolandId) return null;
  return loadContactNotes()[aregolandId] ?? null;
}

/**
 * Schreibt die übergebenen Notiz-Felder eines Kontakts (Merge mit dem Bestand).
 * `undefined` heißt „Feld nicht angefasst", ein leerer/whitespace-String heißt
 * „Feld geleert" und entfernt es — so verschwindet ein gelöschtes Feld wirklich
 * und der Speicher bleibt schlank. Ist nach dem Merge kein Feld mehr gesetzt,
 * fällt der ganze Kontakt-Eintrag raus.
 */
export function saveContactNote(aregolandId: string, fields: ContactNote): void {
  if (!aregolandId) return;
  const all = loadContactNotes();
  const next: ContactNote = { ...all[aregolandId] };
  for (const key of NOTE_FIELDS) {
    const val = fields[key];
    if (val === undefined) continue;
    const trimmed = val.trim();
    if (trimmed) next[key] = trimmed; else delete next[key];
  }
  if (Object.keys(next).length === 0) delete all[aregolandId];
  else all[aregolandId] = next;
  try { localStorage.setItem(NOTES_KEY, JSON.stringify(all)); } catch { /* Quota — Notiz nicht kritisch */ }
}

/** Löscht die Notizen eines einzelnen Kontakts — beim Entfernen des Kontakts. */
export function deleteContactNote(aregolandId: string): void {
  const all = loadContactNotes();
  if (!(aregolandId in all)) return;
  delete all[aregolandId];
  localStorage.setItem(NOTES_KEY, JSON.stringify(all));
}

/** Löscht alle Kontakt-Notizen — für vollständigen Account-Reset. */
export function deleteAllContactNotes(): void {
  localStorage.removeItem(NOTES_KEY);
}
