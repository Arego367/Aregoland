/**
 * 896 — Takt der Wiederbelebungs-Treppe für die WebRTC-Schicht.
 *
 * Reine Rechenlogik, absichtlich OHNE WebRTC/Timer/DOM: sie beantwortet nur
 * „wie lange bis zum nächsten Versuch?" und „was kommt nach diesem Versuch?".
 * Der P2PManager (`scheduleRenegotiate`/`armRenegotiateCleanup`) hängt die
 * Timer daran. Ausgelagert, weil genau hier die Zusicherung sitzt, die auf
 * echten Geräten brach — und die sich so in Millisekunden nachprüfen lässt
 * statt nur in einem Browser-Test mit Minuten-Wartezeiten (der Smoke dazu fiel
 * im Schnitt 2870a69d; `tests/p2p-renegotiate.spec.ts` steht noch).
 *
 * Der Befund (Anruf-Diagnose eines Testgeräts, Deckblatt 896): Die Treppe stieg
 * fünf Stufen — `renegotiate try=1..5` — und hörte danach GANZ auf. Leitung
 * offen, Gegenseite im Room, Kanal tot: stundenlang kein Versuch mehr. In dieser
 * Zeit klingelt kein Anruf und keine Nachricht kommt an. Zurück kam die
 * Verbindung nur zufällig (Leitungs-Neuaufbau) oder wenn der Nutzer selbst etwas
 * tat. Darum gibt die Treppe nicht mehr auf: nach der schnellen Treppe folgt
 * eine langsame Dauerschleife.
 *
 * Warum langsam: scheitert der Aufbau so hartnäckig, liegt es am Netz — dann
 * kostet schnelles Hämmern nur Akku und TURN-Allokationen und bringt nichts. Ein
 * Versuch pro Minute reicht, um die Verbindung zurückzuholen, sobald das Netz
 * wieder mitspielt.
 *
 * 3491 — die Dauerschleife wird länger, aber hört nicht auf. Ein Windows-
 * Rechner bat sein eingefrorenes Android-Geschwister 40 Minuten lang alle 85 s
 * um einen frischen Offer (`try=1..28+`, #89, 20.10.): die Gegenseite stand mit
 * ihrem Socket im Room, ihre Web-Schicht schlief und antwortete nie. Jeder
 * Versuch der langsamen Schleife verdoppelt jetzt die Pause, bis
 * {@link RENEGOTIATE_IDLE_RETRY_MAX_MS}. Kommt die Gegenseite wirklich zurück,
 * löst ihr Beitritt (`peer_joined`) den Aufbau ohnehin sofort aus.
 */

/** Schnelle Treppe direkt nach dem Bruch (Netz-Blip, Pfadwechsel). */
export const RENEGOTIATE_DELAYS_MS = [1_000, 3_000, 8_000, 20_000, 30_000] as const;

/** Langsame Dauerschleife, wenn die schnelle Treppe durch ist. */
export const RENEGOTIATE_IDLE_RETRY_MS = 60_000;

/** 3491: Obergrenze der wachsenden Pause in der Dauerschleife. */
export const RENEGOTIATE_IDLE_RETRY_MAX_MS = 15 * 60_000;

/** Frist, die ein angestoßener Versuch zum Verbinden bekommt, bevor der
 *  hängengebliebene Aufbau abgeräumt und der nächste Versuch gestellt wird. */
export const RENEGOTIATE_CLEANUP_MS = 25_000;

export interface RenegotiateLadder {
  /** Wie viele Versuche seit dem letzten Zurücksetzen. */
  attempts: number;
  /** Schnelle Treppe durch → langsamer Dauertakt. */
  slow: boolean;
}

/** Startzustand — auch der Zustand nach Erfolg oder echtem neuem Anstoß. */
export function renegotiateReset(): RenegotiateLadder {
  return { attempts: 0, slow: false };
}

/** Wartezeit bis zum nächsten Versuch. */
export function renegotiateDelayMs(l: RenegotiateLadder): number {
  if (l.slow) {
    // 3491: jede Runde der Dauerschleife verdoppelt die Pause (Zähler läuft weiter, s. unten).
    const round = Math.max(0, l.attempts - RENEGOTIATE_DELAYS_MS.length);
    return Math.min(RENEGOTIATE_IDLE_RETRY_MS * 2 ** round, RENEGOTIATE_IDLE_RETRY_MAX_MS);
  }
  const i = Math.min(Math.max(l.attempts, 0), RENEGOTIATE_DELAYS_MS.length - 1);
  return RENEGOTIATE_DELAYS_MS[i];
}

/**
 * Was folgt auf einen (erfolglosen) Versuch?
 * `'ladder'` = nächste Stufe der schnellen Treppe direkt hinterher.
 * `'cleanup'` = Aufräum-Frist; danach geht es im langsamen Takt weiter.
 * Es gibt bewusst KEIN `'stop'` — genau das war der Fehler.
 */
export function renegotiateNextStep(l: RenegotiateLadder): 'ladder' | 'cleanup' {
  if (!l.slow && l.attempts < RENEGOTIATE_DELAYS_MS.length) return 'ladder';
  return 'cleanup';
}

/**
 * Zustand nach abgelaufener Aufräum-Frist ohne Verbindung: ab hier langsamer
 * Dauertakt. Der Zähler bleibt stehen — er zählt die Runden der Dauerschleife
 * mit (3491: daraus wächst ihre Pause); das Zurücksetzen macht allein
 * `renegotiateReset` (Erfolg / neuer Anstoß).
 */
export function renegotiateAfterCleanup(l: RenegotiateLadder): RenegotiateLadder {
  return { attempts: l.attempts, slow: true };
}
