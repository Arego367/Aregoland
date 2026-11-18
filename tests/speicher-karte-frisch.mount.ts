/**
 * Prüffall für die Speicher-Karte, die MITGEHT (Aufgabe 1483).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild:
 * `storage-failure-notice.mount.ts`.
 *
 * Gemessen wird an der ECHTEN gerenderten Karte und am ECHTEN Schlüssel-
 * Speicher des Browsers: der Prüffall legt wirklich etwas ab und nimmt es
 * wirklich wieder weg, statt ein Ereignis von Hand zu feuern. Ein Nachbau
 * zeigte nur, dass der Nachbau tut, was ich erwarte.
 *
 * **Die Karte wird dabei NIE zugeklappt.** Das ist der ganze Punkt: Zuklappen
 * und wieder Aufklappen zählte schon vor 1483 richtig ab (der Tester hat das
 * ausdrücklich gemessen). Ein Lauf, der zwischendurch toggelt, wäre auch gegen
 * den kaputten Stand grün — er prüfte dann den zweiten Weg zum selben Ergebnis
 * statt den gebrochenen ersten.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { StorageUsedLines, useStorageUsed } from '@/app/components/settings/StorageLimitTab';
import { dropLocal, localWriteFailure, resetLocalWriteState, writeLocal } from '@/app/lib/local-store';
import { formatBytes, measureKeyStore } from '@/app/lib/storage-limit';

export const HOST_ID = 'speicher-karte-host';

/** Der Schlüssel, mit dem der Prüffall den Speicher wachsen und schrumpfen lässt. */
const KEY = 'aregoland_pruef_1483_bestand';
/** Gross genug, dass sich die angezeigte Zahl sichtbar ändert — klein genug,
 *  dass kein Browser sie ablehnt (eine Ablehnung wäre die falsche Ursache,
 *  siehe `abgelehnt` unten). */
const GROSS_CHARS = 600_000;
/** Der Schub für die Gegenrichtung: mehrere Ablagen in EINEM Durchgang. */
const SCHUB = [80_000, 90_000, 100_000, 110_000, 120_000];

export interface Befund {
  /** Was die Karte direkt nach dem Aufklappen zeigte (Text des Kleindaten-Teils). */
  textAmAnfang: string;
  /** Stimmte das mit dem überein, was wirklich lag? */
  stimmtAmAnfang: boolean;

  // ── Richtung 1: der Speicher wird KLEINER (der gemeldete Fall) ────────────
  /** Was wirklich lag, nachdem im Hintergrund aufgeräumt wurde. */
  wahrheitNachAufraeumen: string;
  /** Zeigt die Karte das jetzt auch? */
  stimmtNachAufraeumen: boolean;
  /** Steht die Zahl von vorhin noch da? (der gemeldete Fehler) */
  zeigtNochDieAlteZahl: boolean;

  // ── Richtung 2: der Speicher wird wieder GRÖSSER, in einem Schub ─────────
  /** Was wirklich liegt, nachdem in EINEM Durchgang fünfmal abgelegt wurde. */
  wahrheitNachSchub: string;
  /** Zeigt die Karte den Stand NACH dem ganzen Schub? */
  stimmtNachSchub: boolean;

  // ── Wächter: misst der Lauf überhaupt den richtigen Weg? ─────────────────
  /**
   * Wurde irgendwann ein Schreibvorgang abgelehnt? MUSS `false` sein.
   *
   * Sonst hätte der alte Weg (`subscribeLocalWrite`, das Ablehnungs-Ereignis)
   * gefeuert und die Karte wäre auch ohne die Reparatur mitgegangen — der Lauf
   * wäre grün und hätte nichts gemessen.
   */
  abgelehnt: boolean;
  /** Wurde die Karte zwischendurch zugeklappt? MUSS `false` sein (siehe oben). */
  zugeklappt: boolean;
  /** Hat der Prüffall den Kleindaten-Teil überhaupt gefunden? */
  teilGefunden: boolean;
}

let root: Root | null = null;

/** The lines as „Dieses Gerät" hosts them: the hook and the lines together. */
function BelegtZeilen() {
  const used = useStorageUsed();
  return React.createElement('div', null, React.createElement(StorageUsedLines, { used }));
}
let abgelehntGesehen = false;

function host(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    // Eigenes Scroll-Fenster: die App nagelt das Dokument fest (app-lock.css).
    el.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg,#fff);z-index:99999';
    document.body.appendChild(el);
  }
  return el;
}

/**
 * Der Kleindaten-Teil der Karte als Text.
 *
 * 4952g: the „Belegt" lines stand under „Dieses Gerät" (Einstellungen ›
 * Wolke, `StorageUsedLines`); the run mounts exactly them.
 * 4937l: „Belegt" is a list of two rows — „Dateien und Medien" (the browser
 * estimate) and „Kleindaten" (`measureKeyStore()`), each label and value in its
 * own span — with the breakdown list (the one with its own `aria-label`) right
 * after it (so steht es in `StorageLimitTab.tsx`). Gemessen wird NUR der Wert
 * der Kleindaten-Zeile — nicht die Zeile darüber, die aus der
 * Browser-Schätzung kommt und eine ganz andere Grösse zeigt.
 */
function kleindatenText(): string | null {
  const liste = host().querySelector('ul[aria-label]');
  const zeilen = liste?.previousElementSibling;
  if (!zeilen || zeilen.tagName !== 'UL') return null;
  const items = zeilen.querySelectorAll('li');
  if (items.length < 2) return null;
  const wert = items[items.length - 1].lastElementChild;
  return wert?.textContent ?? null;
}

/** Was WIRKLICH im Schlüssel-Speicher liegt, in derselben Schreibweise wie die Karte. */
function wahrheit(): string {
  return formatBytes(measureKeyStore().chars);
}

function ablehnungMerken(): void {
  if (localWriteFailure() !== null) abgelehntGesehen = true;
}

/** Ein Messpunkt: was die Karte zeigt UND was in derselben Zeile wirklich liegt. */
interface Messpunkt {
  text: string | null;
  wahr: string;
}

/**
 * Warten, bis die laufende App selbst still ist — VOR dem Aufbauen der Karte.
 *
 * Der Prüffall startet auf der echten, gerade hochgefahrenen App, und die legt
 * beim Start noch eine Weile Schlüssel ab. Wer mitten hinein misst, vergleicht
 * eine Karte gegen einen Speicher, der sich unter ihr weiterbewegt — und der
 * Lauf würde rot, ohne dass die geprüfte Zusage gebrochen ist. Also erst warten,
 * bis der Speicher dreimal hintereinander dieselbe Grösse meldet.
 */
async function warteBisSpeicherRuhig(): Promise<void> {
  let gleich = 0;
  let vorher = '';
  const ende = Date.now() + 8000;
  while (Date.now() < ende && gleich < 3) {
    await new Promise((r) => setTimeout(r, 60));
    const jetzt = wahrheit();
    gleich = jetzt === vorher ? gleich + 1 : 0;
    vorher = jetzt;
  }
}

/**
 * Warten, bis Karte UND Speicher still stehen — nicht auf die erwartete Zahl.
 *
 * Der Unterschied entscheidet, ob der Lauf etwas misst: Wer auf „bis die
 * richtige Zahl dasteht" wartet, wartet gegen den kaputten Stand bis zum
 * Zeitablauf und bekommt danach trotzdem die letzte Messung — nur eben spät.
 * Wer auf RUHE wartet, bekommt gegen den kaputten Stand die alte Zahl und
 * meldet sie.
 *
 * Gewartet wird auf BEIDES, und das ist kein Beiwerk: Legt die App im
 * Hintergrund noch etwas ab, bewegt sich die Wahrheit, während das Bild schon
 * steht — dann verglichen wir eine richtige Anzeige gegen eine Wahrheit von
 * einem Augenblick später und meldeten einen Fehler, den es nicht gibt.
 * Zurückgegeben wird darum das PAAR aus derselben Messung; zwischen Anzeige
 * und Wahrheit liegt kein Zeitpunkt, an dem sich etwas ändern könnte.
 *
 * Die Ereignis-Meldung des Speichers ist auf einen Mikrotask zusammengefasst,
 * React zeichnet danach — beides ist mit einer Bild-Runde durch. Die Ruhe-
 * Bedingung wartet trotzdem, statt eine Runde zu raten.
 */
async function warteBisStill(): Promise<Messpunkt> {
  let vorher = '';
  const ende = Date.now() + 4000;
  let jetzt: Messpunkt = { text: kleindatenText(), wahr: wahrheit() };
  while (Date.now() < ende) {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    jetzt = { text: kleindatenText(), wahr: wahrheit() };
    const schluessel = `${jetzt.wahr}\u0000${jetzt.text}`;
    if (jetzt.text !== null && schluessel === vorher) return jetzt;
    vorher = schluessel;
    await new Promise((r) => setTimeout(r, 25));
  }
  return jetzt;
}

export async function messen(): Promise<Befund> {
  await abraeumen();
  abgelehntGesehen = false;

  // Erst die frisch gestartete App zur Ruhe kommen lassen — sonst misst der
  // Lauf gegen einen Speicher, der sich unter der Karte weiterbewegt.
  await warteBisSpeicherRuhig();

  // Ausgangslage: ein dicker Bestand liegt da, so wie bei einem Gerät voller
  // alter Momente. Über `writeLocal`, also denselben Weg, den die App geht.
  writeLocal(KEY, 'x'.repeat(GROSS_CHARS));
  ablehnungMerken();

  root = createRoot(host());
  root.render(
    // 4937l/4952g: the „Belegt" lines of Einstellungen › Wolke are always
    // open — there is no folding at all any more, so the run cannot take the
    // second, always-healthy way to the right number.
    React.createElement(BelegtZeilen),
  );
  const anfang = await warteBisStill();
  const textAmAnfang = anfang.text ?? '';
  const stimmtAmAnfang = textAmAnfang.includes(anfang.wahr);
  const alteZahl = anfang.wahr;

  // ── Richtung 1: im Hintergrund wird aufgeräumt ───────────────────────────
  // Genau der gemeldete Fall: der Momente-Umzug räumt den Schlüssel-Speicher
  // aus, während die Karte offen daneben steht. Nichts wird dabei abgelehnt.
  dropLocal(KEY);
  ablehnungMerken();
  const nachAufraeumen = await warteBisStill();
  const textNachAufraeumen = nachAufraeumen.text ?? '';
  const wahrheitNachAufraeumen = nachAufraeumen.wahr;
  const stimmtNachAufraeumen = textNachAufraeumen.includes(wahrheitNachAufraeumen);
  const zeigtNochDieAlteZahl = textNachAufraeumen.includes(alteZahl);

  // ── Richtung 2: der Speicher wächst wieder, in EINEM Durchgang ───────────
  // Fünf Ablagen ohne Pause dazwischen. Die Meldung wird auf eine einzige
  // zusammengefasst — sie muss trotzdem den Stand NACH der letzten tragen.
  // Ein Zusammenfassen, das die letzte Änderung verschluckt, wäre hier rot.
  for (const n of SCHUB) writeLocal(`${KEY}_${n}`, 'y'.repeat(n));
  ablehnungMerken();
  const nachSchub = await warteBisStill();
  const wahrheitNachSchub = nachSchub.wahr;
  const stimmtNachSchub = (nachSchub.text ?? '').includes(wahrheitNachSchub);

  return {
    textAmAnfang,
    stimmtAmAnfang,
    wahrheitNachAufraeumen,
    stimmtNachAufraeumen,
    zeigtNochDieAlteZahl,
    wahrheitNachSchub,
    stimmtNachSchub,
    abgelehnt: abgelehntGesehen,
    zugeklappt: false,
    teilGefunden: nachSchub.text !== null,
  };
}

export async function abraeumen(): Promise<void> {
  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  resetLocalWriteState();
  try {
    localStorage.removeItem(KEY);
    for (const n of SCHUB) localStorage.removeItem(`${KEY}_${n}`);
  } catch { /* egal */ }
  await new Promise((r) => setTimeout(r, 20));
}
