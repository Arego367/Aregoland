/**
 * Test-Helfer, heute von `motion.mount.ts` genutzt (die eigene Spec fiel im
 * Schnitt 2870a69d). Liegt bewusst unter tests/
 * (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert —
 * so lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code
 * auf. Vorbild: `small-parts.mount.ts`.
 *
 * Gemountet wird der Aufklapp-Bereich (`0 App Module.md` 0.1.36) mit den beiden
 * Kopfzeilen-Rändern und einem frei gebauten Titel — genau die Bauform, die die
 * Zeile im `EntityManagerSheet` braucht (Ziehgriff links, Löschen rechts).
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GripVertical, Trash2 } from 'lucide-react';
import CollapsibleSection from '@/app/components/CollapsibleSection';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'collapsible-header-test-host';

/** Was der Nutzer wirklich ausgelöst hat — in der Reihenfolge des Auslösens. */
const fired: string[] = [];

const EDGE_BUTTON =
  'min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

function Harness() {
  const [openWithEdges, setOpenWithEdges] = useState(false);
  const [openPlain, setOpenPlain] = useState(false);

  return React.createElement(
    'div',
    { style: { padding: 40, width: 420 } },

    // ---- Mit beiden Rändern + frei gebautem Titel -------------------------
    React.createElement(
      CollapsibleSection,
      {
        key: 'edges',
        variant: 'card',
        // Frei gebauter Titel: zweizeiliger Eintrag, nichts Bedienbares darin.
        title: React.createElement(
          'div',
          { className: 'min-w-0' },
          React.createElement('div', { className: 'text-sm font-semibold truncate' }, 'Zahnarzt'),
          React.createElement('div', { className: 'text-xs text-fg-muted truncate' }, 'Mo 14:30'),
        ),
        ariaLabel: 'Eintrag auf- und zuklappen',
        isOpen: openWithEdges,
        onToggle: () => {
          setOpenWithEdges((v) => !v);
          fired.push('umschalten');
        },
        headerStart: React.createElement(
          'button',
          {
            type: 'button',
            'aria-label': 'Eintrag verschieben',
            className: EDGE_BUTTON,
            onClick: () => fired.push('ziehgriff'),
          },
          React.createElement(GripVertical, { size: 14, 'aria-hidden': 'true' }),
        ),
        headerEnd: React.createElement(
          'button',
          {
            type: 'button',
            'aria-label': 'Eintrag löschen',
            className: EDGE_BUTTON,
            onClick: () => fired.push('loeschen'),
          },
          React.createElement(Trash2, { size: 14, 'aria-hidden': 'true' }),
        ),
      },
      React.createElement('p', { key: 'body' }, 'Inhalt mit Rändern'),
    ),

    // ---- Ohne Ränder: der DOM soll KEINE leeren Zonen tragen --------------
    React.createElement(
      CollapsibleSection,
      {
        key: 'plain',
        variant: 'card',
        title: 'Ohne Ränder',
        isOpen: openPlain,
        onToggle: () => setOpenPlain((v) => !v),
      },
      React.createElement('p', { key: 'body' }, 'Inhalt ohne Ränder'),
    ),
  );
}

export async function mountCollapsibleHeader(): Promise<void> {
  fired.length = 0;
  await i18n.changeLanguage('de');
  // Der Band-Test misst Farben und Breiten — erst mit dem App-Stil rendern.
  await import('@/styles/index.css');
  await document.fonts.ready;

  // Die echte App aus dem Weg räumen — sonst liegt sie darunter, schiebt den
  // Host aus dem Bild und fängt Klicks ab. Ausblenden statt entfernen, damit
  // sie nichts merkt (gleiches Vorgehen wie in `small-parts.mount.ts`).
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
