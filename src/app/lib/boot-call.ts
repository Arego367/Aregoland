/**
 * Beim Start schon angenommener Anruf — damit das ERSTE Bild der Anruf ist.
 *
 * Tippt der Nutzer bei geschlossener App auf „Annehmen", startet Android die
 * App neu. Die native Hülle hält die Annahme so lange fest, bis sich das
 * Frontend meldet. Bisher meldete sich das Frontend erst NACH Reacts erstem
 * Effekt-Lauf — die App war da längst gemalt, und zwar mit ihrem Standard-
 * Bildschirm. Der Nutzer sah also erst die Startseite und danach den Anruf
 * (Aras: „bei drucken auf Annehmen ein Anrufs Fenster sofort … nicht App
 * Startseite").
 *
 * Diese Ablage hört die nativen Anruf-Ereignisse schon VOR dem ersten Malen mit
 * und merkt sich die jüngste Annahme. `App` liest sie beim Aufbau seines
 * Zustands — der erste gemalte Bildschirm ist dann das Anruf-Fenster.
 *
 * Sie ERSETZT den regulären Weg nicht: Die Hülle reicht dasselbe Ereignis
 * gleich noch einmal nach, sobald die Anruf-Mithörer in `App` stehen (dort
 * läuft die eigentliche Arbeit — Leitung hochziehen, „ich komme" melden). Über
 * die laufende Nummer (`cid`) verwirft `App` das Doppel. Hier wird also nur
 * GEMERKT, nie gehandelt.
 */

/**
 * Der Chat meldet, ob sein Anruf-Bildschirm gerade steht
 * (`detail: { roomId, active }`).
 *
 * Damit gibt das Aufbau-Fenster („Verbindung wird hergestellt …") sauber ab:
 * Es bleibt liegen, bis der echte Anruf-Bildschirm da ist. Ohne diese Übergabe
 * blitzt zwischen beiden der Chat auf — der Nutzer hat aber gerade einen Anruf
 * angenommen und will nichts anderes sehen.
 */
export const CALL_SCREEN_VISIBLE_EVENT = "aregoland-call-screen-visible";

/**
 * Dieser Anruf ist vom Tisch, bevor er zustande kam (`detail: { room }`) —
 * egal von welcher Seite: Der Nutzer hat im Aufbau-Fenster aufgelegt, oder der
 * Anrufer hat es aufgegeben (P2P-`hangup` bzw. Abbruch-Push).
 *
 * Nötig, weil ein angenommener Anruf an MEHREREN Stellen vorgemerkt ist: im
 * Aufbau-Fenster der App-Ebene, in der raum-genauen Vormerkung des Chats (bis
 * zu zwei Minuten scharf, nimmt ein später eintreffendes Angebot automatisch
 * an) und in der Nachreich-Schleife. Wer nur eine davon räumt, hinterlässt
 * entweder ein totes Vollbild-Fenster oder ein Gespräch, das nach dem Auflegen
 * doch noch zustande kommt — mit offenem Mikrofon.
 * Gegenstück zu `aregoland-accept-incoming-call`.
 */
export const CALL_CANCEL_EVENT = "aregoland-cancel-incoming-call";

/** Eine angenommene Annahme, wie sie die Hülle meldet. */
export interface BootAcceptedCall {
  roomId: string;
  callType: "audio" | "video";
  /** Laufende Nummer der Hülle — nur zur Nachvollziehbarkeit in der Diagnose. */
  cid?: number;
  /** Wann sie hier ankam (Uhrzeit des Geräts). */
  at: number;
}

/**
 * So alt darf eine gemerkte Annahme höchstens sein, damit die App mit ihr
 * startet.
 *
 * Bewusst kurz: Der Zeitstempel ist der Moment, in dem die Hülle das Ereignis in
 * die WebView gereicht hat — NICHT der Moment des Antippens. Die Hülle hält
 * ihren Puffer selbst schon bis zu zwei Minuten; würden hier noch einmal zwei
 * dazukommen, zöge ein längst verfallenes „Annehmen" ein Anruf-Fenster auf.
 * Zwischen Zustellung und dem Lesen hier liegen Millisekunden, die Frist ist
 * also nur ein Riegel gegen den Ausreißer.
 */
const BOOT_ACCEPT_TTL_MS = 30_000;

let accepted: BootAcceptedCall | null = null;
let attached = false;

/**
 * Hängt die Mithörer an. Muss VOR dem ersten Render laufen (main-app.tsx),
 * sonst ist die Annahme längst durchgelaufen, wenn jemand fragt.
 */
export function initBootCallInbox(): void {
  if (attached || typeof window === "undefined") return;
  attached = true;

  window.addEventListener("aregolandnative:call-accepted", (ev: Event) => {
    const detail = (ev as CustomEvent<{ room?: string; callType?: "audio" | "video"; cid?: number }>).detail;
    if (!detail?.room) return;
    accepted = {
      roomId: detail.room,
      callType: detail.callType === "video" ? "video" : "audio",
      cid: typeof detail.cid === "number" ? detail.cid : undefined,
      at: Date.now(),
    };
  });

  // Ein Ablehnen räumt eine gemerkte Annahme desselben Raums wieder weg —
  // sonst zöge die App ein Anruf-Fenster für einen Anruf auf, den der Nutzer
  // im selben Atemzug weggetippt hat.
  window.addEventListener("aregolandnative:call-rejected", (ev: Event) => {
    const room = (ev as CustomEvent<{ room?: string }>).detail?.room;
    if (room && accepted?.roomId === room) accepted = null;
  });
}

/**
 * Die gemerkte Annahme ansehen, ohne sie zu verbrauchen. Zu alte wird
 * verworfen — eine Stunden-alte Annahme darf kein Anruf-Fenster aufziehen.
 */
export function peekBootAcceptedCall(): BootAcceptedCall | null {
  if (!accepted) return null;
  if (Date.now() - accepted.at > BOOT_ACCEPT_TTL_MS) {
    accepted = null;
    return null;
  }
  return accepted;
}

/** Vergisst die gemerkte Annahme (Anruf beendet/abgelehnt). */
export function clearBootAcceptedCall(): void {
  accepted = null;
}
