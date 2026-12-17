/**
 * Wie schnell darf eine Leitung wieder aufgebaut werden, die eben gefallen ist?
 *
 * ── DER ANLASS (Deckblatt 1535, Schritte K und L) ───────────────────────────
 *
 * Seit 1535 hängt der Zutritt zur Haus-Meta- und zur MLS-Leitung an der
 * Zugehörigkeit. Wer nicht (mehr) dazugehört, bekommt am Beitritt einen
 * `4001`-Rahmen — bewusst denselben, den auch eine nie angemeldete Leitung und
 * ein Haus bekommt, das es gar nicht gibt. Der Rahmen ist dabei kein Zufall,
 * sondern der Rückweg: der MLS-Empfänger hängt seinen Wiederaufbau an das
 * `close`-Ereignis, und ohne es bliebe die Leitung eines frisch aufgenommenen
 * Mitglieds offen und tot.
 *
 * Genau das hat aber eine Kehrseite, und die ist der Grund für diese Datei: der
 * Wiederaufbau lief mit einem FESTEN Abstand von 3 s, ohne Ende. Ein dauerhaft
 * Ausgeschlossener mit offener App versuchte es damit zwanzigmal je Minute,
 * unbegrenzt — und traf damit genau den Menschen, für den der Riegel gebaut ist.
 *
 * ── WARUM NICHT AM CLOSE-CODE ENTSCHIEDEN WIRD ─────────────────────────────
 *
 * „Bei `4001` gar nicht mehr versuchen" ist der naheliegende Griff und er
 * scheitert an zwei Stellen zugleich:
 *
 *  1. Es gibt ZWEI Sorten `4001`, und sie sehen für den Client gleich aus — „du
 *     bist noch nicht dran" (das Fenster zwischen dem Aufnehmen eines Mitglieds
 *     und dem Publizieren der Anwesenheits-Liste) und „du kommst hier nie wieder
 *     rein". Dass sie gleich aussehen, ist Absicht: der Rahmen muss von „Haus
 *     gibt es nicht" ununterscheidbar sein, sonst ist die Abweisung selbst der
 *     Existenz-Melder. Am Code lässt sich das also nicht entscheiden.
 *  2. Ein reiner Zähler („nach N Versuchen aufgeben") ließe das echte Mitglied
 *     aus Fall 1 draußen, bis es die App neu startet — der 30-Sekunden-Takt des
 *     Empfängers baut eine bestehende, tote Leitung NICHT neu auf, er schaltet
 *     nur neue Räume zu.
 *
 * Und die Annahme, das Fenster gehe ohnehin gleich zu, trägt nicht: in 1672 ist
 * gemessen, dass der Ausschluss DAUERHAFT sein kann (ein Haus, dessen einziger
 * Verwalter der Gründer ist und dessen Liste nie publiziert wurde, hat keinen
 * Kandidaten, der je nachrückt).
 *
 * ── WAS STATTDESSEN GILT ───────────────────────────────────────────────────
 *
 * Nachlassen, ohne aufzugeben. Der Abstand wächst mit jedem erfolglosen Versuch
 * bis zu einem Deckel; aufgegeben wird nie. Damit tragen beide Fälle, ohne die
 * zwei Sorten unterscheiden zu müssen:
 *
 *  * Das Fenster: die ersten Versuche liegen unverändert eng beieinander (3 s,
 *    6 s, 12 s, 24 s) — wer im Publikations-Fenster steckt, ist binnen einer
 *    knappen Minute wieder drin, ohne dass jemand etwas anfassen muss.
 *  * Der Dauerfall: nach der Aufwärmphase steht der Abstand auf dem Deckel. Aus
 *    zwanzig Versuchen je Minute werden zwölf je Stunde.
 *
 * ── DIE EINE UNTERSCHEIDUNG, DIE MAN BEOBACHTEN KANN ───────────────────────
 *
 * Nicht der Code, aber die LEBENSDAUER. Eine abgewiesene Leitung stirbt in
 * Millisekunden (der Server schließt sie unmittelbar am `join`); eine Leitung,
 * die wirklich gearbeitet hat und dann am Netz zerbricht, hat vorher gelebt.
 * Wer lange genug stand, fängt darum wieder bei vorn an — sonst schleppte ein
 * Gerät mit wackligem Netz seinen Abstand über Stunden mit und verpasste
 * Commits, obwohl es willkommen ist.
 *
 * ── STREUUNG ──────────────────────────────────────────────────────────────
 *
 * Startet der Signaling-Server neu, fallen ALLE Leitungen im selben Augenblick.
 * Ohne Streuung kämen sie danach auch alle im selben Augenblick wieder — und
 * zwar immer wieder, weil der Takt sie synchron hält. Die Streuung ist darum
 * nicht Kosmetik, sondern der Unterschied zwischen einer Welle und einem
 * Regen. Sie ist ausschliesslich nach UNTEN gerichtet (`abstand * [0.75, 1]`):
 * nach oben würde sie den Deckel überschreiten, und ein Deckel, den man
 * überschreiten kann, ist keiner.
 *
 * ── WOFÜR DAS HIER STEHT UND NICHT IM MLS-EMPFÄNGER ────────────────────────
 *
 * Two more lines had NO rebuild at all: the house meta line (`connectSpaceMeta`,
 * cover sheet 1671) and the channel line (`connectToChannel`, 1684), both in
 * `SpacesScreen.tsx` — each died on every network hiccup until the person opened
 * the house or the channel again. Both run this beat now, and the same storm was
 * not to be built a second time for either. That is why this file knows no MLS
 * and no house, only intervals. How the beat is HUNG onto a socket is one floor
 * down, in `persistent-socket.ts`; the channel is the one caller that overrides
 * the cap, and its reason stands with it.
 *
 * ── AUF DEM KERN (4454b) ──────────────────────────────────────────────────
 *
 * Die Regel selbst rechnet der Kern (card 0's part `line`,
 * `core/src/cards/app/line.rs`, card 0 0.134.8) — dieselbe für die nativen
 * Apps. Hier bleiben der Zähler zwischen zwei Abbrüchen und der Zufallszug;
 * die Zahlen, die die Aufrufer für ihre Zeitgeber brauchen, liest
 * {@link reconnectNumbers} beim Kern (`line` `names`) — keine Web-Kopie mehr
 * (5984av).
 */
import { lineAsk, lineNum } from "@/app/lib/core/line-core";


/** 5984av: the reconnect beat's numbers — the core's (`line.rs`, `names`), asked once. */
export interface ReconnectNumbers {
  /** Erster Abstand nach einem Abbruch (3 s). Bewusst unverändert gegenüber dem
   *  festen Takt von vorher: der Fall, den er trägt (das Publikations-Fenster),
   *  soll nicht langsamer werden als er war. */
  baseMs: number;
  /** Obergrenze (5 min). Ein dauerhaft Ausgeschlossener macht zwölf Versuche je
   *  Stunde statt zwölfhundert. */
  capMs: number;
  /** Ab dieser Lebensdauer (10 s) gilt eine Leitung als „hat wirklich
   *  gearbeitet" und der Abstand fängt wieder von vorn an. Die Zahl ist
   *  gemessen, nicht gegriffen: eine vom Beitritts-Gate abgewiesene Leitung
   *  stirbt nach wenigen Millisekunden (`tests/mls-wiederverbinden.smoke.mjs`).
   *  Zehn Sekunden liegen weit darüber und weit unter jeder Leitung, die
   *  wirklich etwas getan hat. */
  stableMs: number;
}

let numbersKnown: ReconnectNumbers | null = null;

/** The reconnect beat's base, cap and stable time, read from the core — no web copy (5984av). */
export function reconnectNumbers(): ReconnectNumbers {
  return (numbersKnown ??= lineAsk<{ reconnect: ReconnectNumbers }>({ q: "names" }).reconnect);
}

export interface WiederverbindePlanOptionen {
  basisMs?: number;
  deckelMs?: number;
  stabilMs?: number;
  /** Streufaktor-Quelle. Vorgabe `Math.random`; Prüfläufe geben einen festen
   *  Wert, damit die Zahlen nicht wackeln. */
  zufall?: () => number;
}

export interface WiederverbindePlan {
  /**
   * Eine Leitung ist gefallen. Liefert die Wartezeit bis zum nächsten Versuch.
   *
   * `lebensdauerMs` ist die Zeit zwischen dem Aufbau und dem Fall — das einzige
   * Merkmal, an dem sich eine abgewiesene von einer abgebrochenen Leitung
   * unterscheiden lässt.
   */
  nachAbbruch(lebensdauerMs: number): number;
  /** 6580: the network came back — the failures counted while offline say
   *  nothing about the server, so the beat starts again from the base. */
  neuAnfang(): void;
  /** Nur zum Nachsehen (Prüflauf, Anzeige): der aktuelle Stand, unverändert. */
  stand(): { erfolgloseVersuche: number; letzterAbstandMs: number };
}

export function erzeugeWiederverbindePlan(opt: WiederverbindePlanOptionen = {}): WiederverbindePlan {
  const zufall = opt.zufall ?? Math.random;
  let erfolglose = 0;
  let letzter = 0;

  return {
    nachAbbruch(lebensdauerMs: number): number {
      // Zurücksetzen nach einer stabilen Leitung, Verdoppeln, Deckel und
      // Streuung nach unten: alles der Kern (Kopf, „Auf dem Kern").
      const r = lineAsk<{ failures: number; waitMs: number }>({
        q: "reconnect",
        failures: erfolglose,
        lifetimeMs: lineNum(lebensdauerMs),
        random: zufall(),
        baseMs: opt.basisMs ?? undefined,
        capMs: opt.deckelMs ?? undefined,
        stableMs: opt.stabilMs ?? undefined,
      });
      erfolglose = r.failures;
      letzter = r.waitMs;
      return r.waitMs;
    },
    neuAnfang() {
      erfolglose = 0;
      letzter = 0;
    },
    stand() {
      return { erfolgloseVersuche: erfolglose, letzterAbstandMs: letzter };
    },
  };
}
