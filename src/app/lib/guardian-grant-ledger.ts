/**
 * Replay-Schutz-Merker für Verwalter-Freigaben/-Widerrufe (Aufgabe 835, Kinderschutz).
 *
 * Das Problem: Der offene Inbox-Relay authentifiziert den Absender nicht und der
 * Server sieht jedes signierte Verwalter-Paket durchlaufen. Er kann eine ECHT
 * signierte, aber längst WIDERRUFENE Freigabe später einfach nochmal ans Kind
 * einspielen. Die Signatur allein erkennt das nicht — sie ist ja echt — und das
 * Kind nahm bisher jede gültig signierte Freigabe an. Ergebnis: ein vom Verwalter
 * weggenommener Kontakt kommt zurück.
 *
 * Der Riegel (Aras/CEO-Entscheidung 835b): Das Kind merkt sich pro Subjekt den
 * Zeitstempel des ZULETZT verarbeiteten Verwalter-Stands und verwirft jede strikt
 * ÄLTERE Freigabe/jeden strikt älteren Widerruf. Der Merker ist bewusst subjekt-
 * generisch (`admitGuardianGrant(subject, …)`): 835b verdrahtet die Kontakt-Freigaben
 * (`contactGrantSubject`), 835c die Kalender-Abo-Freigaben (`calendarGrantSubject`) —
 * beide über denselben Mechanismus. Kalender hat (Stand 835c) KEINEN Verwalter-
 * Widerruf; das Gate blockiert dort strikt ältere Freigabe-Replays (verhindert das
 * Einfrieren eines veralteten Raum-Namens) und ist bereit, falls je ein Kalender-
 * Widerruf dazukommt. Das ist genau
 * das Muster „neuester Änderungs-Zeitstempel gewinnt" aus dem Geräte-Abgleich und
 * trägt auch nach Jahren: eine späte, echte Freigabe ist immer noch neuer als alles
 * Vorherige, also kommt sie an — nur ein ZURÜCKgespieltes Altes wird abgewiesen.
 *
 * Wichtige Feinheiten (835b):
 *  - Freigabe UND Widerruf schreiben denselben Merker auf DERSELBEN Skala fort
 *    (Verwalter-Wanduhr, ISO-Zeit). Der Widerruf trägt einen frischen, damit
 *    späteren Zeitstempel als die Freigabe, die er aufhebt — er HEBT den Merker also
 *    an. Sonst wäre der Widerruf selbst der ältere Stand und die alte Freigabe
 *    gewänne weiter.
 *  - Der Merker liegt in einem EIGENEN Speicher, getrennt von den Kontakten. Er
 *    überlebt darum das Entfernen des Kontakts beim Widerruf — sonst wäre der Schutz
 *    direkt nach dem Widerruf weg, genau wenn er gebraucht wird.
 *  - GLEICHER Zeitstempel wird zugelassen (nicht als Replay verworfen): die Freigabe
 *    trägt einen festen Zeitstempel, ihre Hold-und-Pull-Wiederholungen tragen also
 *    denselben. Sie müssen durchlaufen dürfen, damit das Kind erneut quittiert
 *    (guardian_delivery_ack) und das Verwalter-Gerät aufhört nachzustellen. Das
 *    erneute Anwenden ist ohnehin idempotent (Kontakt schon bekannt).
 *
 * Nur der Voll-Reset (wipeLocalAccount → localStorage.clear) räumt den Merker mit ab
 * (neues Konto = frischer Stand). „Lokal löschen" (Identität behalten) BEHÄLT ihn
 * bewusst — siehe LOCAL_DELETE_PRESERVED_KEYS in auth/account-deletion.ts (dort ist
 * der Schlüssel-Name als Literal wiederholt; bei Umbenennung beide Stellen ziehen).
 *
 * Kein Server-Speicher, kein Geräte-Sync: reiner lokaler High-Water-Merker auf dem
 * Kind-Gerät. Nach der Verwalter-Signaturprüfung anwenden — ein unsignierter Fake
 * darf den Merker nicht mit einem Riesen-Zeitstempel vergiften und echte Freigaben
 * aussperren.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
export const GUARDIAN_GRANT_LEDGER_KEY = localKey("aregoland_guardian_grant_ledger", {
  stays: "transport",
  why: "Schutz gegen Wiederholung: zuletzt verarbeiteter Stand der Verwalter-Freigaben je Thema.",
});

/** Subjekt → Unix-ms des zuletzt verarbeiteten Verwalter-Stands. */
type GrantLedger = Record<string, number>;

/** Merker-Subjekt eines vom Verwalter freigegebenen/widerrufenen Kontakts. */
export function contactGrantSubject(contactId: string): string {
  return `contact:${contactId}`;
}

/** Merker-Subjekt einer vom Verwalter freigegebenen Raum-Kalender-Abo-Freigabe (835c). */
export function calendarGrantSubject(spaceId: string): string {
  return `calendar:${spaceId}`;
}

/**
 * Merker-Subjekt einer vom Verwalter zugestimmten Haus-Beitrittsanfrage (1129a).
 * Eigenes Subjekt trotz gleicher Haus-ID wie {@link calendarGrantSubject} — sonst
 * blockierten sich Kalender-Freigabe und Beitritts-Zustimmung desselben Hauses
 * gegenseitig über den High-Water-Merker.
 */
export function spaceJoinGrantSubject(spaceId: string): string {
  return `spacejoin:${spaceId}`;
}

/**
 * Stamp subject of a guardian's yes to a group invitation (1730). Its own
 * prefix: a group identifier never collides with a Haus, but a shared prefix
 * would make that an assumption instead of a fact.
 */
export function groupJoinGrantSubject(groupId: string): string {
  return `groupjoin:${groupId}`;
}

/** Stamp subject of a guardian's yes to a group a child wants to create (1730o). */
export function groupCreateGrantSubject(requestId: string): string {
  return `groupcreate:${requestId}`;
}

/**
 * Merker-Subjekt einer vom Verwalter gesetzten Kind-EINSTELLUNG (1301i).
 *
 * Je Kategorie ein eigenes Subjekt, nicht eines für alle: der Verwalter setzt
 * „Links öffnen" und „Anrufe" unabhängig voneinander, und ein gemeinsamer
 * High-Water-Merker liesse die zweite Einstellung an der ersten abprallen,
 * sobald sie einen älteren Zeitstempel trägt — genau der Fall bei einer
 * gehaltenen Zustellung, die das Kind erst später abholt (483h).
 */
export function settingGrantSubject(kategorie: string): string {
  return `setting:${kategorie}`;
}

function load(): GrantLedger {
  try {
    const raw = localStorage.getItem(GUARDIAN_GRANT_LEDGER_KEY);
    if (!raw) return {};
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const out: GrantLedger = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Ablegen — `false` heisst, der Merker steht NICHT (1409m). */
function save(ledger: GrantLedger): boolean {
  return writeLocal(GUARDIAN_GRANT_LEDGER_KEY, JSON.stringify(ledger));
}

/**
 * Prüft und schreibt den Merker in EINEM Schritt (bewusst gekoppelt, damit ein
 * Aufrufer das Fortschreiben nicht vergessen kann):
 *  - Gibt `false` zurück, wenn `tsIso` strikt ÄLTER als der zuletzt verarbeitete
 *    Stand für `subject` ist → veralteter Replay, der Aufrufer verwirft die Nachricht.
 *  - Ein unparsbarer Zeitstempel gilt als nicht frisch (fail-closed) → `false`.
 *  - Sonst wird der Merker fortgeschrieben (Maximum, nie ein Rückschritt) und `true`
 *    zurückgegeben. GLEICHER Zeitstempel gilt als frisch (`true`), schreibt aber
 *    nichts Neues — nötig für die idempotente Wiederholung der Freigabe (Quittung).
 *
 * NUR nach erfolgreicher Verwalter-Signaturprüfung aufrufen (siehe Modul-Kopf).
 */
export function admitGuardianGrant(subject: string, tsIso: string): boolean {
  const incoming = Date.parse(tsIso);
  if (!Number.isFinite(incoming)) return false; // unparsbar → Frische nicht beweisbar
  const ledger = load();
  const stored = ledger[subject];
  if (stored !== undefined && incoming < stored) return false; // strikt älter → Replay
  if (stored === undefined || incoming > stored) {
    ledger[subject] = incoming;
    // Kein Merker ⇒ keine Zulassung (1409m). Sonst gilt die Freigabe hier als
    // verarbeitet, waehrend der Replay-Schutz sie nach einem Neustart bei weiter
    // vollem Speicher noch einmal durchliesse — eine AELTERE Freigabe waere
    // wieder zulaessig. Fail-closed wie der unparsbare Zeitstempel oben; der
    // Verwalter behaelt die Zustellung und schickt sie erneut (**P16**).
    if (!save(ledger)) return false;
  }
  return true;
}
