/**
 * Test-Helfer zu `alltag-wischen.spec.ts` (5 Alltag Modul.md 5.68).
 *
 * Zwei Prüfstände:
 *
 *  - `mountProbe()` — der nackte Baustein (`ui/Swipe.tsx`) mit einer Anzeige,
 *    die jeden gemeldeten Wisch mitschreibt. Damit lassen sich die Regeln
 *    einzeln einklagen, die im echten Kalender kaum zu treffen wären
 *    (Maus wird nicht angesehen, senkrecht zählt nicht, zu kurz zählt nicht,
 *    laufender Zug hat Vorrang, Leserichtung dreht die Bedeutung).
 *  - `mountCalendar()` — der ECHTE Kalender-Schirm. Nur so ist belegt, dass
 *    der Wisch dasselbe tut wie die Pfeile daneben, und zwar in allen drei
 *    Ansichten.
 *
 * Liegt bewusst unter tests/ (nicht src/): der Dev-Server liefert und
 * transformiert es, in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';

import CalendarScreen from '@/app/components/CalendarScreen';
import { SwipeArea } from '@/app/components/ui/Swipe';
import { NAV, seedStorage } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';

function host(): HTMLElement {
  document.getElementById('wisch-host')?.remove();
  const h = document.createElement('div');
  h.id = 'wisch-host';
  h.style.cssText = 'position:fixed;inset:0;z-index:9999;background:var(--color-background,#fff);display:flex;flex-direction:column;';
  document.body.appendChild(h);
  return h;
}

/** Der nackte Baustein — meldet jeden Wisch in ein Ausgabe-Feld. */
export async function mountProbe(opts?: { blocked?: boolean; rtl?: boolean }): Promise<void> {
  await i18n.changeLanguage('de');
  const h = host();
  if (opts?.rtl) h.dir = 'rtl';

  function Probe() {
    const [log, setLog] = React.useState<string[]>([]);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        SwipeArea,
        {
          className: 'flex-1',
          style: { minHeight: '300px', background: '#eee' },
          isBlocked: opts?.blocked ? () => true : undefined,
          onSwipe: (dir: -1 | 1) => setLog((l) => [...l, dir > 0 ? 'vor' : 'zurueck']),
        },
        React.createElement('div', { 'data-testid': 'wisch-flaeche', style: { height: '200px' } }, 'Wisch-Fläche'),
        // Zwei Flächen, die das waagerechte Streichen schon selbst beanspruchen.
        React.createElement('input', {
          'data-testid': 'wisch-feld',
          defaultValue: 'Text zum Auswählen',
          style: { width: '300px', height: '44px' },
        }),
        React.createElement(
          'div',
          { 'data-testid': 'wisch-streifen', style: { width: '300px', height: '60px', overflowX: 'auto' } },
          React.createElement('div', { style: { width: '2000px', height: '40px', background: '#ccc' } }, 'breit'),
        ),
      ),
      React.createElement('output', { 'data-testid': 'wisch-log' }, log.join(',')),
    );
  }

  createRoot(h).render(React.createElement(Probe));
  await new Promise((r) => setTimeout(r, 60));
}

/**
 * Der echte Kalender-Schirm, aufgeschlagen im Alltag (Default-Ansicht).
 *
 * Mit EINEM eigenen Termin am heutigen Tag: nur eine ziehbare Pille im
 * Tages-Raster kann belegen, dass der Zug (5.35) und der Wisch nebeneinander
 * bestehen. Ohne Termin ist die Fläche leer und der heikle Fall gar nicht da.
 */
export async function mountCalendar(): Promise<void> {
  await i18n.changeLanguage('de');
  seedStorage();
  const heute = new Date();
  const iso = `${heute.getFullYear()}-${String(heute.getMonth() + 1).padStart(2, '0')}-${String(heute.getDate()).padStart(2, '0')}`;
  localStorage.setItem(
    'aregoland_calendar_events',
    JSON.stringify([
      {
        id: 'wisch-test-termin',
        title: 'Zahnarzt',
        date: iso,
        startTime: '10:00',
        duration: '2h',
        reminder: 'none',
        color: 'blue',
      },
    ]),
  );
  const h = host();
  createRoot(h).render(React.createElement(CalendarScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 250));
}
