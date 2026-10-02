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
import Button from '@/app/components/Button';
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
        // 0.1.7: the `secondary` button's edge is a control boundary too.
        // Measured on its own in the spec (rest and hover), not by the field loop.
        React.createElement(
          'div',
          null,
          React.createElement(Button, { variant: 'secondary', 'data-knopf': 'secondary' } as never, 'Abbrechen'),
        ),
      ),
    ),
  );
}

export async function mountFieldsForTest(dark: boolean): Promise<number> {
  if (!i18n.isInitialized) await i18n.init();
  // Card 0.31: ohne gemerkte Wahl steht die App auf der Sprachwahl, also ohne
  // Sprachdatei — dieser Prüfstand misst deutsche Felder.
  await i18n.changeLanguage('de');
  applyTheme({ ...loadTheme(), mode: (dark ? 'dark' : 'light') as const, bgTint: 'neutral', textTint: 'neutral' });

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

export interface ButtonMeasurement {
  ground: string;
  ratio: number;
  edge: string;
  groundRgb: string;
  filter: string;
  borderWidth: string;
}

/**
 * Boundary contrast of every mounted `secondary` button against the ground it
 * sits on (WCAG 1.4.11). The boundary is the border composited over the
 * button's own fill — or the fill alone when there is no visible border, so a
 * removed edge is measured, not skipped. The element's own CSS `filter` is
 * applied on top, because it paints over the border as well: a `brightness`
 * on hover moves exactly the value this measures.
 *
 * Same canvas read-back as the field loop in the spec (the theme computes in
 * oklch()/color-mix(), which only the browser converts reliably).
 */
export async function measureSecondaryButtons(onlyGround?: string): Promise<ButtonMeasurement[]> {
  // Let running colour transitions (hover, theme switch) settle first.
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));

  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  const toRgba = (color: string, filter = 'none'): [number, number, number, number] => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'copy';
    ctx.fillStyle = '#000';
    ctx.fillStyle = color;
    ctx.filter = filter;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (fg: [number, number, number, number], bg: number[]) =>
    [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  const relLum = ([r, g, b]: number[]) => {
    const f = (v: number) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bgOf = (el: Element): number[] => {
    const stack: [number, number, number, number][] = [];
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      const c = toRgba(getComputedStyle(cur).backgroundColor);
      if (c[3] > 0) stack.push(c);
      if (c[3] >= 0.999) break;
    }
    let base = [255, 255, 255];
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
    return base;
  };
  const rgbStr = (c: number[]) => `rgb(${c.map((v) => Math.round(v)).join(',')})`;

  const out: ButtonMeasurement[] = [];
  for (const box of document.querySelectorAll<HTMLElement>(`#${HOST_ID} [data-ground]`)) {
    const ground = box.dataset.ground!;
    if (onlyGround && ground !== onlyGround) continue;
    const groundRgb = bgOf(box);
    for (const el of box.querySelectorAll<HTMLElement>('[data-knopf="secondary"]')) {
      const cs = getComputedStyle(el);
      const fill = bgOf(el);
      const borderRgba = toRgba(cs.borderTopColor);
      const hasBorder = parseFloat(cs.borderTopWidth) > 0 && borderRgba[3] > 0;
      const unfiltered = hasBorder ? over(borderRgba, fill) : fill;
      const edge = toRgba(rgbStr(unfiltered), cs.filter).slice(0, 3);
      const [hi, lo] = [relLum(edge), relLum(groundRgb)].sort((a, b) => b - a);
      out.push({
        ground,
        ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
        edge: edge.map(Math.round).join(','),
        groundRgb: groundRgb.map(Math.round).join(','),
        filter: cs.filter,
        borderWidth: cs.borderTopWidth,
      });
    }
  }
  return out;
}
