/**
 * Test-Helfer zu `small-parts.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `select-menu.mount.ts`.
 *
 * Gemountet werden die kleinen Bausteine aus `0 App Modul.md`: Schildchen
 * (0.1.39), Pfadleiste (0.1.40), Fortschrittsbalken (0.1.41), Farb-Auswahl
 * (0.1.42) und Ablesefeld (0.1.46). Sie hängen an keinem Screen — geprüft wird
 * der Baustein selbst.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Shield } from 'lucide-react';
import Badge from '@/app/components/Badge';
import Breadcrumb from '@/app/components/Breadcrumb';
import ProgressBar from '@/app/components/ProgressBar';
import ColorPicker from '@/app/components/ColorPicker';
import ReadoutField from '@/app/components/ReadoutField';
import { toPaletteTone } from '@/app/lib/palette-color';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'small-parts-test-host';

/** Was der Nutzer wirklich ausgelöst hat — in der Reihenfolge des Auslösens. */
const fired: string[] = [];

/**
 * Mitschnitt mit SPALTEN und einer Zeile, die breiter ist als der Kasten —
 * beides zusammen prüft, dass das Ablesefeld nicht umbricht, sondern scrollt.
 * 20 Zeilen, damit die Deckelung auf `rows` überhaupt greifen kann.
 */
const LOG_LINES = [
  '10:00:01  start      ok        12ms',
  '10:00:02  verbinden  ok        84ms',
  '10:00:03  senden     abgelehnt 5ms   — sehr lange Zeile, die breiter ist als der Kasten und darum waagerecht scrollen muss statt umzubrechen',
];
const LOG = Array.from({ length: 20 }, (_, i) => `${LOG_LINES[i % 3]}  #${i}`).join('\n');

const PATH = [
  { id: 'root', label: 'Wolke' },
  { id: 'a', label: 'Bilder' },
  { id: 'b', label: 'Urlaub 2026' },
  { id: 'c', label: 'Norwegen' },
  { id: 'd', label: 'Fjorde' },
];

function Harness() {
  const [tags, setTags] = useState<string[]>(['Urlaub', 'Rezept']);
  const [color, setColor] = useState<string>(toPaletteTone('#22c55e'));
  return React.createElement(
    'div',
    { style: { padding: 40 } },

    // ---- Schildchen (0.1.39) ----------------------------------------------
    React.createElement(Badge, { key: 'fsk', tone: 'warning', icon: Shield }, 'FSK 12'),
    React.createElement(Badge, { key: 'role', tone: 'violet' }, 'Verwalter'),
    ...tags.map((tag) =>
      React.createElement(
        Badge,
        {
          key: `tag-${tag}`,
          tone: 'teal',
          onRemove: () => {
            setTags((prev) => prev.filter((x) => x !== tag));
            fired.push(`tag-weg:${tag}`);
          },
          removeLabel: `Schlagwort ${tag} entfernen`,
        },
        tag,
      ),
    ),
    React.createElement(Badge, {
      key: 'unread',
      form: 'count',
      tone: 'danger',
      count: 3,
      ariaLabel: '3 ungelesen',
    }),
    React.createElement(Badge, {
      key: 'many',
      form: 'count',
      tone: 'accent',
      count: 128,
      ariaLabel: '128 offene Anfragen',
    }),
    React.createElement(Badge, {
      key: 'none',
      form: 'count',
      tone: 'danger',
      count: 0,
      ariaLabel: 'nichts ungelesen',
    }),

    // ---- Pfadleiste (0.1.40) ----------------------------------------------
    // Zweimal derselbe Pfad in zwei Rahmen: einmal mit Platz, einmal ohne. Nur
    // so lässt sich prüfen, dass die Leiste bei Enge KÜRZT statt umzubrechen
    // oder über den Rand zu schieben.
    React.createElement(
      'div',
      { key: 'wide-box', style: { width: 700, marginTop: 24 }, id: 'crumb-wide' },
      React.createElement(Breadcrumb, {
        items: PATH,
        ariaLabel: 'Ordner-Pfad breit',
        onNavigate: (index: number) => fired.push(`pfad-breit:${index}`),
      }),
    ),
    React.createElement(
      'div',
      { key: 'narrow-box', style: { width: 260, marginTop: 24 }, id: 'crumb-narrow' },
      React.createElement(Breadcrumb, {
        items: PATH,
        ariaLabel: 'Ordner-Pfad eng',
        onNavigate: (index: number) => fired.push(`pfad-eng:${index}`),
      }),
    ),

    // ---- Fortschrittsbalken (0.1.41) --------------------------------------
    React.createElement(
      'div',
      { key: 'bars', style: { width: 420, marginTop: 24 } },
      React.createElement(ProgressBar, {
        key: 'simple',
        title: 'Belegter Speicher',
        label: '8,1 von 10 GB',
        value: 8.1,
        max: 10,
        warnAt: 80,
        dangerAt: 95,
      }),
      React.createElement(ProgressBar, {
        key: 'quiet',
        className: 'mt-3',
        title: 'Erreichte Punkte',
        label: '20 von 100 Punkten',
        value: 20,
        max: 100,
        warnAt: 80,
        dangerAt: 95,
      }),
      React.createElement(ProgressBar, {
        key: 'segments',
        className: 'mt-3',
        form: 'segments',
        title: 'Belegung nach Art',
        label: '6 von 10 GB',
        max: 10,
        segments: [
          { value: 3, tone: 'teal', label: 'Bilder' },
          { value: 2, tone: 'violet', label: 'Videos' },
          { value: 1, tone: 'amber', label: 'Rest' },
        ],
      }),
      React.createElement(ProgressBar, {
        key: 'unknown',
        className: 'mt-3',
        form: 'indeterminate',
        title: 'Wird hochgeladen',
        label: 'Läuft — Ende unbekannt',
      }),
      // Skala einer fremden Norm (0.1.41): die Füllfarbe gibt der Aufrufer.
      // Bewusst bei 95 % — mit Schwellen wäre das die Gefahr-Rolle. Der
      // Gegenpart darunter ist derselbe Wert MIT Schwellen; beide Balken
      // nebeneinander zeigen, dass bei `scale` keine Schwelle dazwischenfunkt.
      React.createElement(ProgressBar, {
        key: 'scale',
        className: 'mt-3',
        title: 'Luftgüte nach EU-Norm',
        label: '95 · sehr schlecht',
        value: 95,
        max: 100,
        tone: 'scale',
        scaleFill: 'bg-orange-500',
      }),
      React.createElement(ProgressBar, {
        key: 'threshold',
        className: 'mt-3',
        title: 'Derselbe Stand mit Schwellen',
        label: '95 von 100',
        value: 95,
        max: 100,
        warnAt: 80,
        dangerAt: 90,
      }),
    ),

    // ---- Farb-Auswahl (0.1.42) --------------------------------------------
    // Startwert kommt aus einer ALTEN gespeicherten Hex-Farbe (#22c55e) — so
    // steht im Test gleich mit, dass Bestandsdaten weiter anzeigbar sind.
    React.createElement(
      'div',
      { key: 'colors', style: { width: 420, marginTop: 24 } },
      React.createElement(ColorPicker, {
        value: color,
        ariaLabel: 'Farbe des Kalenders',
        onChange: (tone: string) => {
          setColor(tone);
          fired.push(`farbe:${tone}`);
        },
      }),
    ),
    // ---- Ablesefeld (0.1.46) ----------------------------------------------
    React.createElement(
      'div',
      { key: 'readouts', style: { width: 420, marginTop: 24 } },
      React.createElement(
        'div',
        { key: 'log-box', id: 'readout-log' },
        React.createElement(ReadoutField, {
          value: LOG,
          label: 'Aufgezeichnete Schritte',
          rows: 6,
        }),
      ),
      React.createElement(
        'div',
        { key: 'empty-box', id: 'readout-empty' },
        React.createElement(ReadoutField, {
          className: 'mt-3',
          value: '',
          label: 'Vorschau',
          emptyText: 'Noch nichts beigelegt.',
        }),
      ),
      React.createElement(
        'div',
        { key: 'nocopy-box', id: 'readout-nocopy' },
        React.createElement(ReadoutField, {
          className: 'mt-3',
          value: 'ABCD-EFGH-IJKL',
          ariaLabel: 'Rettungs-Nachweis',
          copy: false,
        }),
      ),
    ),
  );
}

export async function mountSmallParts(): Promise<void> {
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

export function readFired(): string[] {
  return [...fired];
}
