/**
 * Prüffall für die Absage bei vollem Gerätespeicher (0.48, Aufgabe 1445).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild:
 * `action-row-disabled-reason.mount.ts`.
 *
 * Gemessen wird am ECHTEN gerenderten Baustein, nicht an seinem Quelltext: Die
 * Zusage lautet „der Mensch SIEHT es an dieser Stelle" (**P14**) — die hängt
 * daran, dass die Karte eine Fläche hat, ihren Grund nennt und den Ausweg
 * anbietet, den es an diesem Grund wirklich gibt.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import StorageFailureNotice from '@/app/components/StorageFailureNotice';
import { writeLocal, resetLocalWriteState } from '@/app/lib/local-store';

export const HOST_ID = 'storage-notice-host';

/** Der Schlüssel, den der Prüffall scheitern lässt. */
export const KEY = 'aregoland_pruef_speicher_voll';
/** Ein Schlüssel, der die Stelle NICHTS angeht — die Gegenprobe. */
export const FREMDER_KEY = 'aregoland_pruef_fremd';

export const TITEL = 'Hier kommt gerade nichts an';
export const VOLL_TEXT = 'Der Speicher dieses Geräts ist voll. Schaffe Platz, dann geht es weiter.';

export interface Befund {
  /** Steht die Karte überhaupt da, mit Fläche? */
  sichtbar: boolean;
  /** Steht der Titel drin? */
  titelDa: boolean;
  /** Steht der Grund/Ausweg drin? */
  textDa: boolean;
  /** Gibt es den Weg in die Speicher-Einstellung? */
  knopfDa: boolean;
  /** Ist der Knopf groß genug zum Tippen (R5, 44×44)? */
  knopfGross: boolean;
  /** Wird die Karte höflich angekündigt (role=status, nicht alert)? */
  hoeflichAngekuendigt: boolean;
  /** Trägt sie irgendwo `role="alert"` (dann drängt sie — falsch, P13)? */
  draengt: boolean;
  /** Ist das Icon vor der Sprachausgabe versteckt (R5)? */
  iconVersteckt: boolean;
}

let root: Root | null = null;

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
 * Den Speicher für EINEN Schlüssel scheitern lassen — echt, nicht gestellt:
 * `writeLocal` bekommt eine Menge, die kein Browser annimmt, und trägt sich
 * daraufhin selbst als „voll" ein. So misst der Prüffall denselben Weg, den die
 * App geht, statt einen Merker von Hand zu setzen.
 */
function speicherVollMachen(key: string): void {
  writeLocal(key, 'x'.repeat(40 * 1024 * 1024));
}


/**
 * Warten, bis das Bild WIRKLICH steht — nicht 80 ms raten.
 *
 * Anlass: genau hier flackerte der Lauf einmal im vollen Gate (1445). Gemessen
 * wurde ein Knopf von unter 44 px, obwohl er da war — die Schrift war noch
 * nicht geladen, also stand seine Höhe noch nicht fest. Eine feste Wartezeit
 * ist eine Wette auf die Maschine: auf einer trägen ist sie zu kurz, auf einer
 * schnellen verschenkt sie Zeit.
 *
 * Darum: erst auf die Schriften warten (die bestimmen die Höhe), dann messen,
 * bis zwei Messungen hintereinander dasselbe ergeben. Das setzt das Ergebnis
 * NICHT voraus — es wartet auf Ruhe, nicht auf 44 px. Steht am Ende ein zu
 * kleiner Knopf, wird genau das gemeldet und der Lauf ist zu Recht rot.
 */
async function warteBisGelegt(erwarteKarte: boolean): Promise<void> {
  try { await (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready; } catch { /* kennt der Browser nicht */ }
  let vorher = '';
  const ende = Date.now() + 3000;
  while (Date.now() < ende) {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const knopf = host().querySelector('button');
    const kasten = knopf?.getBoundingClientRect();
    const jetzt = kasten ? `${Math.round(kasten.width)}x${Math.round(kasten.height)}` : 'kein';
    // Zweimal dasselbe = das Bild steht. Wo eine Karte ERWARTET wird, zählt ein
    // „noch nichts da" nicht als Ruhe — sonst wäre die Messung schon fertig,
    // bevor React überhaupt gezeichnet hat. Wo KEINE erwartet wird, ist genau
    // das der Endzustand, und der Lauf braucht dafür keine drei Sekunden.
    if (jetzt === vorher && (!erwarteKarte || jetzt !== 'kein')) return;
    vorher = jetzt;
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Rendert die Karte einmal.
 *
 * `betroffen` schaltet zwischen den beiden Richtungen: Bei `false` scheitert
 * ein Schlüssel, der diese Stelle NICHTS angeht — dann darf hier nichts stehen.
 * Ohne diese Richtung wäre „zeig die Karte immer" grün, und ein Hinweis, der
 * überall steht, sagt nichts mehr.
 *
 * **Kein Erscheinungsbild-Wechsel hier, mit Grund.** Diese Karte bringt KEINE
 * eigenen Farben mit: sie rendert `StatusCard` mit `tone="danger"` und den
 * kanonischen Knopf. Das Farb-Paar gehört damit dem Baustein (0.1.13) und wird
 * dort geprüft. Ein Umschalten von Hand mitten in der laufenden App ergäbe
 * ohnehin keinen echten Zustand — die App legt ihr eigenes gleich wieder
 * darüber, und gemessen wäre eine Mischung aus beidem (nachgestellt und
 * verworfen, 1445).
 */
export async function messen(betroffen: boolean): Promise<Befund> {
  // 2870: the button's 44×44 is measured — without the app stylesheet it is not
  // there yet, and under load it often is not (the same race as
  // `support-window-scroll.mount.ts`). The same module the app imports.
  await import('@/styles/index.css');
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  await abraeumen();

  resetLocalWriteState();
  speicherVollMachen(betroffen ? KEY : FREMDER_KEY);

  root = createRoot(host());
  root.render(
    React.createElement(StorageFailureNotice, {
      keys: [KEY],
      title: TITEL,
      fullBody: VOLL_TEXT,
    }),
  );
  await warteBisGelegt(betroffen);

  // Die Karte ist das Kind des Ansage-Bereichs (0.1.64) — der Bereich selbst
  // steht immer, leer als 1×1-`sr-only`, und zählt nicht als Fläche.
  const karte = host().firstElementChild?.firstElementChild as HTMLElement | null;
  const kasten = karte?.getBoundingClientRect();
  const knopf = host().querySelector('button');
  const knopfKasten = knopf?.getBoundingClientRect();
  const text = (host().textContent ?? '').trim();

  return {
    sichtbar: !!kasten && kasten.width > 0 && kasten.height > 0,
    titelDa: text.includes(TITEL),
    textDa: text.includes(VOLL_TEXT),
    knopfDa: !!knopf,
    knopfGross: !!knopfKasten && knopfKasten.width >= 44 && knopfKasten.height >= 44,
    hoeflichAngekuendigt: !!host().querySelector('[role="status"]'),
    draengt: !!host().querySelector('[role="alert"]'),
    iconVersteckt: [...host().querySelectorAll('svg')].every(
      (svg) => svg.closest('[aria-hidden="true"]') !== null || svg.getAttribute('aria-hidden') === 'true',
    ),
  };
}

export async function abraeumen(): Promise<void> {
  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  resetLocalWriteState();
  try { localStorage.removeItem(KEY); localStorage.removeItem(FREMDER_KEY); } catch { /* egal */ }
  await new Promise((r) => setTimeout(r, 20));
}
