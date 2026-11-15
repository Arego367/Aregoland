/**
 * Test-Helfer zu `alltag-monatsschritt.spec.ts` (5 Day Module.md 5.68). Die
 * Wisch-Spec, fuer die er gebaut wurde, hat der Schnitt 2870a69d geloescht;
 * seit 4935 nutzt `alltag-mausrad.spec.ts` beide Prüfstände (das Mausrad).
 *
 * Zwei Prüfstände:
 *
 *  - `mountProbe()` — der nackte Baustein (`ui/Swipe.tsx`) mit einer Anzeige,
 *    die jeden gemeldeten Wisch mitschreibt. Damit lassen sich die Regeln
 *    einzeln einklagen, die im echten Kalender kaum zu treffen wären
 *    (zu kurz, zu steil, Maus, laufender Zug, Leserichtung, Eingabefeld).
 *  - `mountCalendar()` — der ECHTE Kalender-Schirm. Nur so ist belegt, dass
 *    der Wisch dasselbe tut wie die Pfeile daneben, und zwar in allen drei
 *    Ansichten.
 *
 * **Die Wisch-Fläche der Probe liegt um eine scrollbare Liste herum.** Das ist
 * kein Beiwerk, sondern der Fall, an dem die Geste am Gerät einmal lautlos
 * ausgefallen ist (Support #109): ein `overflow-y-auto` zwischen Finger und
 * Fläche. Eine Probe ohne Roller hätte das nie gezeigt.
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
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

function host(): HTMLElement {
  // The real app and its boot splash out of the way, as in the other mounts:
  // the splash (1841w) sits at the top z-index and took every touch, so the
  // probe saw no swipe at all (1322b). Hidden, not removed.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById('wisch-host')?.remove();
  const h = document.createElement('div');
  h.id = 'wisch-host';
  h.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#fff;display:flex;flex-direction:column;';
  document.body.appendChild(h);
  return h;
}

/** Der nackte Baustein — meldet jeden Wisch in ein Ausgabe-Feld. */
export async function mountProbe(opts?: { blocked?: boolean; rtl?: boolean; noRoller?: boolean }): Promise<void> {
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
          style: { minHeight: '400px', display: 'flex', flexDirection: 'column', background: '#eee' },
          isBlocked: opts?.blocked ? () => true : undefined,
          onSwipe: (dir: -1 | 1) => setLog((l) => [...l, dir > 0 ? 'vor' : 'zurueck']),
        },
        // Der Roller zwischen Finger und Fläche — der Fall aus Support #109.
        React.createElement(
          'div',
          { 'data-testid': 'wisch-roller', style: { flex: 1, overflowY: 'auto', minHeight: 0 } },
          React.createElement('div', { 'data-testid': 'wisch-flaeche', style: { height: '300px' } }, 'Wisch-Fläche'),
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
          // Sorgt dafür, dass der Roller wirklich rollt — `noRoller` lässt sie
          // weg: dann rollt nichts, und das schlichte Mausrad blättert (4935).
          opts?.noRoller ? null : React.createElement('div', { style: { height: '900px' } }, 'Fuellung'),
        ),
      ),
      React.createElement('output', { 'data-testid': 'wisch-log' }, log.join(',')),
    );
  }

  createRoot(h).render(React.createElement(Probe));
  await new Promise((r) => setTimeout(r, 80));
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
