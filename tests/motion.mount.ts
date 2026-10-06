/**
 * Test-Helfer zu `motion.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `collapsible-header.mount.ts`.
 *
 * Gemountet wird der Bewegungs-Baustein (`ui/motion.tsx`, Eigenbau seit 991b)
 * in genau den Bauformen, die die App wirklich benutzt: Einblenden mit
 * `initial`/`animate`, Ausblenden über `AnimatePresence`, das Auf- und Zuklappen
 * über `height: "auto"`, das Umschalten mit `mode="wait"` und der Schalter
 * „weniger Bewegung" über `MotionConfig`.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from '@/app/components/ui/motion';

export const HOST_ID = 'motion-test-host';

let setShowFade: ((value: boolean) => void) | null = null;
let setShowPanel: ((value: boolean) => void) | null = null;
let setSwapPage: ((value: 'eins' | 'zwei') => void) | null = null;
let setLabel: ((value: string) => void) | null = null;
let setReduce: ((value: boolean) => void) | null = null;
let setShowLabelled: ((value: boolean) => void) | null = null;

/** Was der Nutzer wirklich ausgelöst hat — für den Tipp-/Überfahr-Test. */
const fired: string[] = [];

function Harness() {
  const [showFade, showFadeSetter] = useState(true);
  const [showPanel, showPanelSetter] = useState(false);
  const [swapPage, swapPageSetter] = useState<'eins' | 'zwei'>('eins');
  const [label, labelSetter] = useState('erster Text');
  const [reduce, reduceSetter] = useState(false);
  const [showLabelled, showLabelledSetter] = useState(true);

  setShowFade = showFadeSetter;
  setShowPanel = showPanelSetter;
  setSwapPage = swapPageSetter;
  setLabel = labelSetter;
  setReduce = reduceSetter;
  setShowLabelled = showLabelledSetter;

  return React.createElement(
    MotionConfig,
    { reducedMotion: reduce ? 'always' : 'never' },
    React.createElement(
      'div',
      { style: { padding: 40, width: 420 } },

      // ---- Ein- und Ausblenden (verschieben + verblassen) ------------------
      React.createElement(
        AnimatePresence,
        { key: 'fade-wrap' },
        showFade &&
          React.createElement(
            motion.div,
            {
              key: 'fade',
              'data-testid': 'fade',
              initial: { opacity: 0, y: -80 },
              animate: { opacity: 1, y: 0 },
              exit: { opacity: 0, y: -80 },
              transition: { duration: 0.4 },
            },
            'Ein- und Ausblenden',
          ),
      ),

      // ---- Aufklappen über die gemessene Höhe ------------------------------
      React.createElement(
        AnimatePresence,
        { key: 'panel-wrap' },
        showPanel &&
          React.createElement(
            motion.div,
            {
              key: 'panel',
              'data-testid': 'panel',
              className: 'overflow-hidden',
              initial: { height: 0, opacity: 0 },
              animate: { height: 'auto', opacity: 1 },
              exit: { height: 0, opacity: 0 },
              transition: { duration: 0.4 },
            },
            React.createElement('div', { style: { height: 120 } }, 'Aufklapp-Inhalt'),
          ),
      ),

      // ---- Umschalten: das Neue erst, wenn das Alte durch ist ---------------
      React.createElement(
        AnimatePresence,
        { key: 'swap-wrap', mode: 'wait' },
        React.createElement(
          motion.div,
          {
            key: swapPage,
            'data-testid': `seite-${swapPage}`,
            initial: { opacity: 0, x: -10 },
            animate: { opacity: 1, x: 0 },
            exit: { opacity: 0, x: 10 },
            transition: { duration: 0.4 },
          },
          `Seite ${swapPage}`,
        ),
      ),

      // ---- Ein Kind, das bleibt, aber seinen Inhalt ändert ------------------
      // Der Fall, der beim Bauen wirklich kaputt war: AnimatePresence hielt
      // eine alte Fassung fest, weil sich der Schlüssel nicht geändert hatte.
      React.createElement(
        AnimatePresence,
        { key: 'live-wrap' },
        React.createElement(
          motion.div,
          {
            key: 'live',
            'data-testid': 'live',
            initial: { opacity: 0 },
            animate: { opacity: 1 },
            exit: { opacity: 0 },
          },
          React.createElement('button', { type: 'button', 'aria-label': label }, label),
        ),
      ),

      // ---- A child that changed its content, then leaves -------------------
      // 2958im: the exiting copy must be the LAST content, not the one from
      // the moment the child first appeared. In the call overlay the hiding
      // control bar otherwise showed the ringing buttons („Ablehnen" /
      // „Annehmen") again for its fade-out.
      React.createElement(
        AnimatePresence,
        { key: 'labelled-wrap' },
        showLabelled &&
          React.createElement(
            motion.div,
            {
              key: 'labelled',
              'data-testid': 'labelled',
              initial: { opacity: 0 },
              animate: { opacity: 1 },
              exit: { opacity: 0 },
              transition: { duration: 0.4 },
            },
            React.createElement('button', { type: 'button' }, label),
          ),
      ),

      // ---- Anfassen/Überfahren --------------------------------------------
      React.createElement(
        motion.button,
        {
          key: 'tap',
          type: 'button',
          'data-testid': 'tap',
          initial: { opacity: 0, scale: 0.9 },
          animate: { opacity: 1, scale: 1 },
          whileHover: { scale: 1.2 },
          whileTap: { scale: 0.5 },
          onClick: () => fired.push('getippt'),
        },
        'Anfassen',
      ),

      // ---- Was `useReducedMotion` gerade meldet -----------------------------
      React.createElement(ReducedProbe, { key: 'probe' }),
    ),
  );
}

function ReducedProbe() {
  const reduced = useReducedMotion();
  return React.createElement('span', { 'data-testid': 'reduced' }, reduced ? 'ja' : 'nein');
}

export async function mountMotion(): Promise<void> {
  fired.length = 0;

  // Die echte App aus dem Weg räumen — sonst liegt sie darunter, schiebt den
  // Host aus dem Bild und fängt Klicks ab (gleiches Vorgehen wie in den
  // anderen Mount-Helfern).
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Harness));
  await new Promise((resolve) => setTimeout(resolve, 120));
}

export function showFade(value: boolean): void {
  setShowFade?.(value);
}
export function showPanel(value: boolean): void {
  setShowPanel?.(value);
}
export function swapTo(value: 'eins' | 'zwei'): void {
  setSwapPage?.(value);
}
export function setLiveLabel(value: string): void {
  setLabel?.(value);
}
export function showLabelled(value: boolean): void {
  setShowLabelled?.(value);
}
export function setReducedMotion(value: boolean): void {
  setReduce?.(value);
}
export function readFired(): string[] {
  return [...fired];
}
