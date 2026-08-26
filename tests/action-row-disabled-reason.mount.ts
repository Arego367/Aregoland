/**
 * Prüffall zum Sperr-Grund der Aktions-Zeile (0.1.14, 1347b).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild: `button-tap-target.mount.ts`.
 *
 * Gemessen wird am ECHTEN gerenderten Baustein, nicht an seinem Quelltext: die
 * Zusage „der Grund steht sichtbar da" hängt daran, dass der Text als eigenes
 * Element gerendert wird UND eine Fläche hat. Ein `title`-Attribut erfüllt
 * beides nicht — es ist ein Hinweis hinter einem Mauszeiger, den es auf einem
 * Finger-Gerät gar nicht gibt, und genau darum ging es.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Trash2 } from 'lucide-react';

import ActionRow from '@/app/components/ActionRow';

export const HOST_ID = 'action-row-grund-host';

export const GRUND = 'Das letzte Gerät bleibt — nimm „Verknüpfung lösen".';
export const UNTERZEILE = 'Kind-Handy · zuletzt gesehen gestern';

export interface Befund {
  /** Steht der Grund als sichtbares Element mit Fläche da? */
  grundSichtbar: boolean;
  /** Ist er per aria-describedby an den Knopf gehängt (Screenreader, R5)? */
  amKnopfBeschrieben: boolean;
  /** Trägt der Knopf ihn zusätzlich als title (Mauszeiger)? */
  alsTitel: boolean;
  /** Die Unterzeile darf davon unberührt bleiben. */
  unterzeileDa: boolean;
  /** Ist der Knopf wirklich gesperrt? */
  knopfGesperrt: boolean;
}

let root: Root | null = null;

function host(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    // Eigenes Scroll-Fenster: die App nagelt das Dokument fest (app-lock.css),
    // ein angehängtes div läge sonst außerhalb des Sichtfelds.
    el.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg,#fff);z-index:99999';
    document.body.appendChild(el);
  }
  return el;
}

/**
 * Rendert die Zeile einmal — `gesperrt` schaltet zwischen den beiden Fällen.
 * Der ungesperrte Fall ist die Gegenrichtung: ein Grund, der IMMER dasteht,
 * wäre genauso falsch (er gehört an eine Sperre, nicht an eine offene Aktion).
 */
export async function messen(gesperrt: boolean, dark: boolean): Promise<Befund> {
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
  await abraeumen();
  root = createRoot(host());
  root.render(
    React.createElement(ActionRow, {
      icon: React.createElement(Trash2, { size: 16, 'aria-hidden': true }),
      title: 'Gerät entfernen',
      subtitle: UNTERZEILE,
      actionLabel: 'Löschen',
      actionVariant: 'danger',
      disabled: gesperrt,
      disabledHint: GRUND,
      onAction: () => {},
    }),
  );
  await new Promise((r) => setTimeout(r, 60));

  const knopf = host().querySelector('button');
  const texte = [...host().querySelectorAll('*')].filter(
    (el) => el.children.length === 0 && (el.textContent ?? '').trim() === GRUND,
  );
  const grundEl = texte[0] as HTMLElement | undefined;
  const kasten = grundEl?.getBoundingClientRect();
  return {
    grundSichtbar: !!kasten && kasten.width > 0 && kasten.height > 0,
    amKnopfBeschrieben: !!grundEl?.id && knopf?.getAttribute('aria-describedby') === grundEl.id,
    alsTitel: knopf?.getAttribute('title') === GRUND,
    unterzeileDa: [...host().querySelectorAll('*')].some(
      (el) => el.children.length === 0 && (el.textContent ?? '').trim() === UNTERZEILE,
    ),
    knopfGesperrt: !!knopf?.disabled,
  };
}

export async function abraeumen(): Promise<void> {
  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  await new Promise((r) => setTimeout(r, 20));
}
