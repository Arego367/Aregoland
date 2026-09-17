/**
 * Test-Helfer zu `slider.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `small-parts.mount.ts`.
 *
 * Gemountet wird der Regler (`0 App Module.md` 0.1.45) in drei Ausprägungen:
 * mit sichtbarer Beschriftung, nur mit `ariaLabel`, und gesperrt. Er hängt an
 * keinem Screen — geprüft wird der Baustein selbst.
 *
 * Die Breite steht fest, damit die Zeiger-Rechnung im Test vorhersagbar ist.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Slider from '@/app/components/Slider';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'slider-test-host';

/** Feste Breite der Regler-Zeile in px. */
export const ROW_WIDTH = 400;

/** Was der Baustein wirklich nach außen gemeldet hat, in Reihenfolge. */
const fired: string[] = [];

const h = React.createElement;

function Harness() {
  const [tempo, setTempo] = useState(20);
  const [laut, setLaut] = useState(5);

  return h(
    'div',
    { style: { width: ROW_WIDTH } },

    // 1) Sichtbare Beschriftung, Rasten 5, großer Schritt = Spanne/10 = 10.
    //    Das obere Ende hat einen eigenen Namen („Unbegrenzt") — der muss im
    //    Wert-Text stehen, nicht nur an der Griff-Position erkennbar sein.
    h(Slider, {
      label: 'Tempo',
      value: tempo,
      min: 0,
      max: 100,
      step: 5,
      valueText: tempo === 100 ? 'Unbegrenzt' : `${tempo} MB pro Sekunde`,
      minLabel: 'langsam',
      maxLabel: 'schnell',
      onChange: (v: number) => {
        setTempo(v);
        fired.push(`wert:${v}`);
      },
      onCommit: (v: number) => fired.push(`fest:${v}`),
    }),

    // 2) Ohne sichtbare Beschriftung — der Name kommt aus `ariaLabel`.
    h(Slider, {
      ariaLabel: 'Lautstärke',
      value: laut,
      min: 0,
      max: 10,
      step: 1,
      valueText: `${laut} von 10`,
      onChange: (v: number) => {
        setLaut(v);
        fired.push(`laut:${v}`);
      },
    }),

    // 3) Gesperrt — darf sich weder ziehen noch per Tastatur bewegen lassen.
    h(Slider, {
      label: 'Gesperrt',
      value: 3,
      min: 0,
      max: 10,
      step: 1,
      valueText: '3 von 10',
      disabled: true,
      onChange: (v: number) => fired.push(`gesperrt:${v}`),
      onCommit: (v: number) => fired.push(`gesperrt-fest:${v}`),
    }),
  );
}

export async function mountSlider(): Promise<void> {
  fired.length = 0;
  await i18n.changeLanguage('de');

  // Die echte App aus dem Weg räumen — sonst liegt sie darunter und fängt
  // Klicks ab. Ausblenden statt entfernen, damit sie nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(h(Harness));
  await new Promise((resolve) => setTimeout(resolve, 120));
}

export function readFired(): string[] {
  return [...fired];
}

export function clearFired(): void {
  fired.length = 0;
}
