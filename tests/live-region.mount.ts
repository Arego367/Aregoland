/**
 * Test-Helfer zu `live-region.spec.ts` (Aufgabe 1745y, Card 0.1.64).
 *
 * Liegt wie die anderen `*.mount.ts` unter tests/, wird vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Nur der Dev-Server lädt das; in den
 * Produktions-Build geht es nicht ein.
 *
 * Gemessen wird dieselbe Frage wie in `cert-hint-live-region.mount.ts`: bleibt
 * die Live-Region beim Erscheinen der Ansage DERSELBE DOM-Knoten, und trägt er
 * dann noch Rolle und `aria-live`? Nur eben am Rahmen selbst, in allen Formen,
 * in denen die Aufrufstellen ihn benutzen werden — und an einer Form OHNE
 * Rahmen, die anschlagen MUSS (Bauform A aus 1745f), damit ein grüner Lauf
 * etwas heißt.
 */
import React, { useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';

import LiveRegion from '@/app/components/LiveRegion';
import StatusCard from '@/app/components/StatusCard';
import SpaceAnchorFailureNotice from '@/app/components/SpaceAnchorFailureNotice';
import {
  noteSpaceAnchorFailure,
  clearSpaceAnchorFailure,
} from '@/app/lib/space-anchor-failure';

const HOST_ID = 'live-region-host';
const MARKE = 'data-probe1745y';
const SPACE_ID = 'space-pruef-1745y';
const TEXT = 'Ansage-Prüftext 1745y';

/**
 * Die Formen, die gefahren werden.
 *
 * - `karte`       — `{zeigen && <StatusCard/>}` im Rahmen: der Regelfall.
 * - `kasten`      — ein selbstgebauter Kasten ohne Baustein im Rahmen, mit
 *                   Layout-Klasse am Rahmen (`px-3 pt-3`).
 * - `innenNull`   — ein Kind, das SELBST `null` rendert und später von allein
 *                   umspringt, ohne dass der Rahmen neu gerendert wird. Genau
 *                   der Fall, den ein Blick auf `children` nicht sähe.
 * - `dringend`    — `tone="assertive"` → `role="alert"`.
 * - `ohneRahmen`  — Bauform A, `{zeigen && <div role="status">…</div>}`. MUSS
 *                   anschlagen; sonst misst der Lauf nichts.
 * - `anker`       — die echte Aufrufstelle `SpaceAnchorFailureNotice`, über
 *                   ihren echten Weg (`noteSpaceAnchorFailure`) ausgelöst.
 */
export type Form = 'karte' | 'kasten' | 'innenNull' | 'dringend' | 'ohneRahmen' | 'anker';

let root: Root | null = null;
let schalten: ((an: boolean) => void) | null = null;

function host(): HTMLElement {
  return document.getElementById(HOST_ID) as HTMLElement;
}

/** Kind, das seinen Zustand selbst hält und von außen per Ereignis umspringt. */
function InnenNull() {
  const [an, setAn] = useState(false);
  useEffect(() => {
    const hoeren = () => setAn(true);
    window.addEventListener('probe1745y-an', hoeren);
    return () => window.removeEventListener('probe1745y-an', hoeren);
  }, []);
  if (!an) return null;
  return React.createElement('p', null, TEXT);
}

function Probe({ form }: { form: Form }) {
  const [zeigen, setZeigen] = useState(false);
  schalten = (an) => flushSync(() => setZeigen(an));
  const karte = React.createElement(StatusCard, {
    tone: 'warning',
    icon: React.createElement('span', null, '!'),
    title: TEXT,
  });
  switch (form) {
    case 'karte':
      return React.createElement(LiveRegion, { tone: 'polite' }, zeigen && karte);
    case 'kasten':
      return React.createElement(
        LiveRegion,
        { tone: 'polite', className: 'px-3 pt-3' },
        zeigen && React.createElement('div', { className: 'rounded-xl border p-4' }, TEXT),
      );
    case 'innenNull':
      return React.createElement(LiveRegion, { tone: 'polite' }, React.createElement(InnenNull));
    case 'dringend':
      return React.createElement(LiveRegion, { tone: 'assertive' }, zeigen && karte);
    case 'ohneRahmen':
      return React.createElement(
        'div',
        null,
        zeigen && React.createElement('div', { role: 'status', 'aria-live': 'polite' }, TEXT),
      );
    case 'anker':
      return React.createElement(SpaceAnchorFailureNotice, { spaceId: SPACE_ID, onRetry: () => {} });
  }
}

export interface Vorher {
  /** Anzahl Live-Regionen im Wirt (muss für alle Rahmen-Formen 1 sein). */
  regionen: number;
  rolle: string | null;
  live: string | null;
  text: string;
  /** Leer heißt `sr-only`: aus dem Fluss, 1×1 px. */
  ausDemFluss: boolean;
}

export interface Nachher {
  textDa: boolean;
  bereichDa: boolean;
  derselbeKnoten: boolean;
  rolle: string | null;
  live: string | null;
  /** Gefüllt heißt: wieder im Fluss, mit echter Fläche. */
  imFluss: boolean;
}

function abmessen(el: HTMLElement | null) {
  if (!el) return { ausDemFluss: false, imFluss: false };
  const stil = getComputedStyle(el);
  const kasten = el.getBoundingClientRect();
  return {
    ausDemFluss: stil.position === 'absolute' && kasten.width <= 1 && kasten.height <= 1,
    imFluss: stil.position !== 'absolute' && kasten.height > 1,
  };
}

const SEL = '[role="status"],[role="alert"],[aria-live]';

/** Den leeren Zustand aufbauen und die Region markieren. */
export async function aufbauen(form: Form): Promise<Vorher> {
  await abraeumen();
  const el = document.createElement('div');
  el.id = HOST_ID;
  el.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;background:#fff;';
  document.body.appendChild(el);
  root = createRoot(el);
  flushSync(() => root!.render(React.createElement(Probe, { form })));
  await new Promise((r) => requestAnimationFrame(() => r(null)));

  const regionen = host().querySelectorAll(SEL);
  const bereich = regionen[0] as HTMLElement | undefined;
  bereich?.setAttribute(MARKE, '1');
  return {
    regionen: regionen.length,
    rolle: bereich?.getAttribute('role') ?? null,
    live: bereich?.getAttribute('aria-live') ?? null,
    text: (host().textContent ?? '').trim(),
    ausDemFluss: abmessen(bereich ?? null).ausDemFluss,
  };
}

/** Die Ansage mitten in der Sitzung auslösen — ohne Neu-Mounten. */
export async function ausloesen(form: Form): Promise<void> {
  if (form === 'innenNull') {
    flushSync(() => window.dispatchEvent(new CustomEvent('probe1745y-an')));
  } else if (form === 'anker') {
    noteSpaceAnchorFailure(SPACE_ID, 'Prüfhaus', 'nicht_erreichbar', 0);
  } else {
    schalten?.(true);
  }
  // Warten, bis der Text WIRKLICH steht — keine feste Wartezeit.
  const ende = Date.now() + 3000;
  while (Date.now() < ende && !(host().textContent ?? '').trim()) {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  }
  await new Promise((r) => requestAnimationFrame(() => r(null)));
}

export function messeNachher(): Nachher {
  const markiert = host().querySelector(`[${MARKE}]`) as HTMLElement | null;
  // Die Region, in der der Text jetzt steht: der nächste Vorfahr des ersten
  // Text-Knotens, der eine Live-Region ist.
  const gang = document.createTreeWalker(host(), NodeFilter.SHOW_TEXT);
  let textKnoten: Node | null = gang.nextNode();
  while (textKnoten && !(textKnoten.textContent ?? '').trim()) textKnoten = gang.nextNode();
  const bereich = (textKnoten?.parentElement?.closest(SEL) ?? null) as HTMLElement | null;
  return {
    textDa: !!textKnoten,
    bereichDa: !!bereich,
    derselbeKnoten: !!bereich && bereich === markiert,
    rolle: bereich?.getAttribute('role') ?? null,
    live: bereich?.getAttribute('aria-live') ?? null,
    imFluss: abmessen(bereich).imFluss,
  };
}

/**
 * Der leere Bereich als letztes Kind einer `space-y-*`-Spalte darf keine Lücke
 * reißen — Tailwind 4 setzt den Stapel-Rand unter jedes Kind außer dem letzten,
 * und ohne die Regel in `tailwind.css` bekäme das Kind davor ihn (Befund beim
 * Einbau, 1745). Gemessen werden vier Spalten mit `display:flow-root`, damit
 * ein Rand in der Höhe steckt statt durch die Spalte zu fallen:
 *
 * - `ohne`       — nur der Text: die Bezugshöhe.
 * - `leerLetzt`  — Text + leerer Bereich am Ende: muss gleich hoch sein.
 * - `eigenerRand`— Text mit `mb-4` + leerer Bereich: der EIGENE Rand bleibt
 *                  (die Regel darf nur den Stapel-Rand nehmen).
 * - `gefuellt`   — Text + gefüllter Bereich: der Stapel-Abstand ist da.
 */
export async function stapel(): Promise<{ ohne: number; leerLetzt: number; eigenerRand: number; gefuellt: number; rand: number }> {
  await abraeumen();
  const el = document.createElement('div');
  el.id = HOST_ID;
  el.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;background:#fff;';
  document.body.appendChild(el);
  root = createRoot(el);
  const spalte = (id: string, ...kinder: React.ReactNode[]) =>
    React.createElement('div', { id, className: 'space-y-4', style: { display: 'flow-root' } }, ...kinder);
  const text = (extra?: string) => React.createElement('p', { className: extra }, TEXT);
  flushSync(() => root!.render(React.createElement('div', null,
    spalte('s-ohne', text()),
    spalte('s-leer', text(), React.createElement(LiveRegion, { tone: 'polite' })),
    spalte('s-rand', text('mb-4'), React.createElement(LiveRegion, { tone: 'polite' })),
    spalte('s-voll', text(), React.createElement(LiveRegion, { tone: 'polite' }, text())),
  )));
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  const h = (id: string) => (document.getElementById(id) as HTMLElement).getBoundingClientRect().height;
  // Der Wert von `mb-4`/`space-y-4` in Pixeln, am Baum gemessen statt angenommen.
  const probe = document.createElement('p');
  probe.className = 'mb-4';
  el.appendChild(probe);
  const rand = parseFloat(getComputedStyle(probe).marginBottom);
  return { ohne: h('s-ohne'), leerLetzt: h('s-leer'), eigenerRand: h('s-rand'), gefuellt: h('s-voll'), rand };
}

export async function abraeumen(): Promise<void> {
  if (root) { root.unmount(); root = null; }
  schalten = null;
  document.getElementById(HOST_ID)?.remove();
  clearSpaceAnchorFailure(SPACE_ID);
  await new Promise((r) => setTimeout(r, 20));
}
