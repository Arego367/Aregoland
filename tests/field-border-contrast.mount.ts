/**
 * Test-Helfer zu `field-border-contrast.spec.ts`. Liegt bewusst unter tests/
 * (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert —
 * so lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code
 * auf. Vorbild: `select-menu.mount.ts`.
 *
 * Gemountet werden die Bausteine, die die Rand-Rolle für Bedienelemente tragen
 * (`0 App Module.md` 0.1.2 → `--line-strong`): Eingabefeld (0.1.37), Auswahl-Feld
 * (0.1.32), Zahlen-Feld (0.1.31) und Dauer (0.1.18) — jedes auf JEDER der drei
 * Flächen, weil ein Feld auf jeder davon sitzen kann.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import TextField from '@/app/components/TextField';
import SelectField from '@/app/components/SelectField';
import NumberField from '@/app/components/NumberField';
import DurationInput from '@/app/components/DurationInput';
import { applyTheme, loadTheme } from '@/app/lib/theme';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'field-border-test-host';

/** Die drei Flächen, auf denen ein Feld sitzen kann (0.1.2). */
export const GROUNDS = [
  { name: 'background', css: 'var(--background)' },
  { name: 'surface', css: 'var(--surface)' },
  { name: 'surface-2', css: 'var(--surface-2)' },
] as const;

const OPTIONS = [
  { value: 'a', label: 'Erste Möglichkeit' },
  { value: 'b', label: 'Zweite Möglichkeit' },
];

function Fields() {
  const [text, setText] = useState('');
  const [choice, setChoice] = useState('a');
  const [num, setNum] = useState<number | null>(3);
  const [dur, setDur] = useState(1_800_000);
  const [code, setCode] = useState('');

  return React.createElement(
    React.Fragment,
    null,
    ...GROUNDS.map((g) =>
      React.createElement(
        'div',
        {
          key: g.name,
          'data-ground': g.name,
          style: { background: g.css, padding: '16px', display: 'grid', gap: '16px' },
        },
        React.createElement(TextField, {
          'data-feld': 'eingabefeld',
          label: 'Eingabefeld',
          value: text,
          onChange: setText,
        } as never),
        React.createElement(SelectField, {
          label: 'Auswahl-Feld',
          value: choice,
          onChange: (v: string) => setChoice(v),
          options: OPTIONS,
        } as never),
        React.createElement(NumberField, {
          ariaLabel: 'Zahlen-Feld',
          value: num,
          onChange: setNum,
          unit: 'kg',
        } as never),
        React.createElement(DurationInput, {
          ariaLabel: 'Dauer',
          valueMs: dur,
          onChange: setDur,
        } as never),
        React.createElement(TextField, {
          form: 'code',
          label: 'Code',
          length: 4,
          value: code,
          onChange: setCode,
        } as never),
      ),
    ),
  );
}

export async function mountFieldsForTest(dark: boolean): Promise<number> {
  if (!i18n.isInitialized) await i18n.init();
  // Card 0.31: ohne gemerkte Wahl steht die App auf der Sprachwahl, also ohne
  // Sprachdatei — dieser Prüfstand misst deutsche Felder.
  await i18n.changeLanguage('de');
  applyTheme({ ...loadTheme(), dark, bgTint: 'neutral', textTint: 'neutral' });

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:absolute;inset-inline-start:0;top:0;width:420px;z-index:99999;';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Fields));

  // Der Theme-Wechsel läuft als Farb-Übergang: ohne Wartezeit misst die erste
  // Messung mitten im Überblenden und liefert einen zu guten Wert.
  await new Promise((r) => setTimeout(r, 450));
  return host.querySelectorAll('[data-ground]').length;
}
