/**
 * Test-Helfer zu `number-field.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen
 * sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf.
 * Vorbild: `text-field.mount.ts`.
 *
 * Gemountet wird das kanonische Zahlen-Feld (`0 App Module.md` 0.1.31) in seinen
 * beiden Ausprägungen: mit Nachkommastellen (Geld, Tempo) und ohne
 * (Stückzahl). Der Bogen ist absichtlich höher als das Fenster — nur in einem
 * scrollbaren Bogen lässt sich zeigen, dass das Mausrad den Wert NICHT mehr
 * verstellt.
 *
 * Dazu das Dauer-Feld (0.1.18): dessen Zahlen-Teil IST dieser Baustein, also
 * gilt dort dasselbe und wird hier mitgeprüft.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import NumberField from '@/app/components/NumberField';
import DurationInput from '@/app/components/DurationInput';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'number-field-test-host';

/** Was der Baustein wirklich nach außen gemeldet hat, in Reihenfolge. */
const fired: string[] = [];

function Harness() {
  // Geld: leeres Feld, Nachkommastellen, keine negativen Beträge.
  const [amount, setAmount] = useState<number | null>(null);
  // Stückzahl: ganze Zahlen, kein Trenner.
  const [count, setCount] = useState<number | null>(3);
  // Tempo: kommt mit einem Wert von außen — daran hängt die Trenner-Anzeige.
  const [rate, setRate] = useState<number | null>(2.5);
  // Dauer (0.1.18): 30 Minuten, Mindestwert 1 Minute.
  const [durationMs, setDurationMs] = useState(30 * 60_000);
  // Dauer mit Obergrenze wie die Termin-Dauer: Minuten/Stunden, höchstens
  // 24 Stunden (3201, audit P4-2).
  const [cappedMs, setCappedMs] = useState(2 * 3_600_000);
  // Ausgabe wie „Kosten teilen" (11.22): `max` als harte Grenze (3393b).
  const [expense, setExpense] = useState<number | null>(null);

  return React.createElement(
    'div',
    { style: { padding: 40, display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 480 } },

    React.createElement(NumberField, {
      key: 'amount',
      ariaLabel: 'Betrag in Euro',
      value: amount,
      onChange: (v: number | null) => {
        setAmount(v);
        fired.push(`amount:${v}`);
      },
      min: 0,
      max: 1000,
      decimal: true,
      placeholder: '2,50',
    }),

    React.createElement(NumberField, {
      key: 'count',
      ariaLabel: 'Anzahl',
      value: count,
      onChange: (v: number | null) => {
        setCount(v);
        fired.push(`count:${v}`);
      },
      min: 1,
    }),

    React.createElement(NumberField, {
      key: 'rate',
      ariaLabel: 'Tempo',
      value: rate,
      onChange: (v: number | null) => {
        setRate(v);
        fired.push(`rate:${v}`);
      },
      min: 0,
      decimal: true,
      unit: 'MB/s',
    }),

    React.createElement(DurationInput, {
      key: 'duration',
      ariaLabel: 'Dauer',
      valueMs: durationMs,
      onChange: (ms: number) => {
        setDurationMs(ms);
        fired.push(`duration:${ms}`);
      },
    }),

    React.createElement(DurationInput, {
      key: 'capped',
      ariaLabel: 'Termin-Dauer',
      units: ['min', 'h'],
      maxMs: 1440 * 60_000,
      valueMs: cappedMs,
      onChange: (ms: number) => {
        setCappedMs(ms);
        fired.push(`capped:${ms}`);
      },
    }),

    React.createElement(NumberField, {
      key: 'expense',
      ariaLabel: 'Ausgabe',
      value: expense,
      onChange: (v: number | null) => {
        setExpense(v);
        fired.push(`expense:${v}`);
      },
      min: 0,
      max: 10_000_000,
      clampToMax: true,
      decimal: true,
    }),

    // Füllt den Bogen über die Fensterhöhe hinaus, damit das Rad etwas zu
    // scrollen hat — sonst prüfte der Rad-Test nichts.
    React.createElement('div', { key: 'filler', style: { height: '200vh' } }),
  );
}

export async function mountNumberFields(): Promise<void> {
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
  createRoot(host).render(React.createElement(Harness));
  await new Promise((resolve) => setTimeout(resolve, 120));
}

/** Sprache umstellen — daran hängt der angezeigte Dezimaltrenner. */
export async function setLanguage(lng: string): Promise<void> {
  await i18n.changeLanguage(lng);
  await new Promise((resolve) => setTimeout(resolve, 60));
}

export function readFired(): string[] {
  return [...fired];
}
