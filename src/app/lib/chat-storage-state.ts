// Der volle Speicher ist ein ZUSTAND, kein Ergebnis eines Knopfdrucks: er tritt
// beim Ablegen einer Nachricht auf — beim eigenen Senden genauso wie beim
// Empfangen, wo gerade niemand etwas gedrückt hat. Darum meldet die Bibliothek
// ihn nicht mehr selbst per Einblendung (die war weg, bevor jemand hinsah),
// sondern merkt ihn hier; angezeigt wird er dort, wo er gilt — als bleibender
// Hinweis über dem betroffenen Verlauf (`0 App Module.md` 0.1.56, Abgrenzung
// „Zustand statt Handlung").
//
// Bewusst NUR im Arbeitsspeicher: der Zustand gilt für diese Sitzung. Schafft
// der nächste Schreibvorgang es wieder, ist er weg — genau wie der
// Abgleich-Ausfall sich heilt, sobald ein Umschlag wieder aufgeht.

export type ChatStorageTrouble = "trimmed" | "unsaved";

const zustand = new Map<string, ChatStorageTrouble>();

export const CHAT_STORAGE_STATE_EVENT = "aregoland-chat-storage-state";

function melden(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(CHAT_STORAGE_STATE_EVENT));
  } catch {
    /* kein Fenster (Tests/Worker) — der Zustand steht trotzdem */
  }
}

/**
 * Der Verlauf wurde gekürzt, damit die neue Nachricht noch passt. Die jüngsten
 * bleiben; ältere sind weg.
 */
export function noteChatStorageTrimmed(schluessel: string): void {
  if (!schluessel) return;
  // „Nicht gespeichert" ist der schwerere Fall und wird nicht überschrieben:
  // wer eine Nachricht verloren hat, soll das nicht gegen ein „gekürzt"
  // eintauschen, nur weil der nächste Schreibvorgang knapp durchkam.
  if (zustand.get(schluessel) === "unsaved") return;
  if (zustand.get(schluessel) === "trimmed") return;
  zustand.set(schluessel, "trimmed");
  melden();
}

/** Nicht einmal die jüngste Nachricht allein passt — hier geht etwas verloren. */
export function noteChatStorageUnsaved(schluessel: string): void {
  if (!schluessel) return;
  if (zustand.get(schluessel) === "unsaved") return;
  zustand.set(schluessel, "unsaved");
  melden();
}

/** Es hat wieder geklappt — der Grund ist weg, also geht auch der Hinweis. */
export function clearChatStorageState(schluessel: string): void {
  if (!schluessel || !zustand.has(schluessel)) return;
  zustand.delete(schluessel);
  melden();
}

/** Was für diesen Verlauf gerade gilt (`null` = alles in Ordnung). */
export function loadChatStorageState(schluessel: string): ChatStorageTrouble | null {
  if (!schluessel) return null;
  return zustand.get(schluessel) ?? null;
}
