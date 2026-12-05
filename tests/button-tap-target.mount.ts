/**
 * Prueffall zum Tap-Ziel des Standard-Knopfs (0.1.7).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so loesen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild: `text-field.mount.ts`.
 *
 * Gemessen wird am ECHTEN gerenderten Knopf, nicht an seinen Klassen: die
 * Zusage „44 x 44" haengt an drei Dingen gleichzeitig (den Klassen des
 * Bausteins, der Reihenfolge in `cn`/tailwind-merge und dem, was CSS aus
 * `min-width` gegen `width` macht). Ein Regex auf den Quelltext haette den
 * Fehler, um den es hier geht, gar nicht sehen koennen — er stand ja genau
 * in der Luecke zwischen Hoehe und Breite.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Trash2 } from 'lucide-react';

import Button, { type ButtonSize } from '@/app/components/Button';

export const HOST_ID = 'button-tap-target-host';

/** Alle Groessen des Bausteins — keine darf durchrutschen. */
const GROESSEN: ButtonSize[] = ['sm', 'md', 'lg', 'icon', 'icon-lg'];

let root: Root | null = null;

export interface Mass {
  /** Kennung des Falls (Groesse bzw. `sabotage-*`). */
  id: string;
  breite: number;
  hoehe: number;
}

/**
 * Baut je Groesse einen Knopf mit NUR einem 16-px-Symbol darin — der Inhalt,
 * bei dem die alte Fassung durchfiel: `px-3` um 16 px herum sind 40, nicht 44.
 *
 * Dazu vier Aufrufstellen, die die Zusage ABSICHTLICH unterschreiten wollen —
 * genau die Formen, die vor 1172 im Code standen (`min-h-0 w-7 h-7 px-0` am
 * Loesch-Abzeichen, `w-9 h-9 min-h-0` am Senden-Knopf). Sie gehoeren hierher
 * und nicht in den UI-Standard-Pruefer: der misst, was die App zeigt: dass ein
 * Knopf sich nicht selbst kleinmachen KANN, laesst sich nur an einer bewusst
 * boesartigen Aufrufstelle zeigen.
 */
export async function messen(dark: boolean): Promise<Mass[]> {
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);

  await abraeumen();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);

  const symbol = (): React.ReactElement =>
    React.createElement(Trash2, { size: 16, 'aria-hidden': 'true' } as never);

  root = createRoot(host);
  root.render(React.createElement(React.Fragment, null,
    React.createElement(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: 8, padding: 8 } },
      ...GROESSEN.map((groesse) =>
        React.createElement(
          Button,
          { key: groesse, size: groesse, 'data-fall': groesse, 'aria-label': groesse } as never,
          symbol(),
        ),
      ),
      ...SABOTAGE.map(({ id, size, className }) =>
        React.createElement(
          Button,
          { key: id, size, className, 'data-fall': id, 'aria-label': id } as never,
          symbol(),
        ),
      ),
    ),
    // 5900: two `flex-1` buttons sharing one row of a 390-px phone (342 px
    // inside the sheet's padding) — the form of 5356ce. `min-w-[44px]` lets a
    // flex item shrink below its label; the label must wrap, not overflow.
    React.createElement(
      'div',
      { key: 'zeile', 'data-zeile': 'reihe', style: { display: 'flex', gap: 8, width: 342, padding: 8 } },
      ...ZEILE.map(({ id, size, text }) =>
        React.createElement(
          Button,
          { key: id, size, className: 'flex-1', 'data-zeile': id } as never,
          symbol(),
          ' ',
          text,
        ),
      ),
    ),
  ));
  await new Promise((resolve) => setTimeout(resolve, 250));

  return Array.from(document.querySelectorAll<HTMLElement>(`#${HOST_ID} [data-fall]`)).map((el) => {
    const box = el.getBoundingClientRect();
    return { id: el.dataset.fall!, breite: box.width, hoehe: box.height };
  });
}

/** Labels in a shared row (5900): long phrase, one long word, a short one. */
const ZEILE: { id: string; size: ButtonSize; text: string }[] = [
  { id: 'zeile-satz', size: 'md', text: 'Wieder in Betrieb nehmen' },
  { id: 'zeile-wort', size: 'sm', text: 'Wiederherstellungsschlüsselverwaltung' },
  { id: 'zeile-kurz', size: 'md', text: 'Notfall' },
];

/**
 * How far each button of the shared row — and the row itself — runs past its
 * own box (`scrollWidth - clientWidth`). 0 means the label fits; before 5900
 * the long labels stood out by over 100 px.
 */
export function ueberlauf(): { id: string; px: number }[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`#${HOST_ID} [data-zeile]`)).map((el) => ({
    id: el.dataset.zeile!,
    px: el.scrollWidth - el.clientWidth,
  }));
}

/** Aufrufstellen, die die 44 aushebeln wollen — je eine Form aus dem echten Code. */
const SABOTAGE: { id: string; size: ButtonSize; className: string }[] = [
  // Das Loesch-Abzeichen am Profilbild, wie es bis 1172 dastand.
  { id: 'sabotage-abzeichen', size: 'md', className: 'min-h-0 w-7 h-7 px-0 rounded-full' },
  // Der Senden-Knopf neben einem Schreibfeld, wie er bis 1172 dastand.
  { id: 'sabotage-senden', size: 'md', className: 'w-9 h-9 min-h-0 rounded-md px-0' },
  // Die roheste Form: beide Untergrenzen ausdruecklich auf null.
  { id: 'sabotage-null', size: 'sm', className: 'min-w-0 min-h-0 p-0' },
  // Auch der Icon-Knopf laesst sich nicht kleiner malen.
  { id: 'sabotage-icon', size: 'icon', className: 'w-6 h-6' },
];

export async function abraeumen(): Promise<void> {
  if (root) {
    root.unmount();
    root = null;
  }
  document.getElementById(HOST_ID)?.remove();
  await new Promise((resolve) => setTimeout(resolve, 30));
}
