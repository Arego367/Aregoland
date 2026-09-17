/**
 * Test-Helfer zu `keyboard-inset.spec.ts` (Aufgabe 1043a). Liegt bewusst unter
 * tests/ (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Vorbild: `app-toast.mount.ts`.
 *
 * Gemountet wird das ECHTE Blatt aus dem Baukasten (`0 App Module.md` 0.1.8) mit
 * einem Schreibfeld darin — nachgestellt ist das Momente-Blatt
 * (`MomentComposeSheet`), an dem Aras die verdeckte Eingabe gemeldet hat. Das
 * Blatt kommt unverändert aus `ui/AppDialog`; gemessen wird also der Baustein,
 * nicht eine Nachbildung.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AdaptiveSheet, BottomSheet, CenteredDialog, DialogTitle } from '@/app/components/ui/AppDialog';

export const HOST_ID = 'keyboard-inset-test-host';

/** Welche Blatt-Form gemountet wird — die drei, in denen getippt wird. */
export type SheetKind = 'adaptive' | 'bottom' | 'centered';

/** Marke am Schreibfeld, damit der Test es ohne Text-Treffer findet. */
export const FIELD_ID = 'keyboard-inset-test-field';
/** Marke an der Blatt-Fläche selbst (die Fläche, die `--kb-inset` einrechnet). */
export const SHEET_TESTID = 'keyboard-inset-test-sheet';

function Sheet({ kind }: { kind: SheetKind }): React.ReactElement {
  const body = React.createElement(
    React.Fragment,
    null,
    React.createElement(DialogTitle, { className: 'text-lg font-bold' }, 'Moment teilen'),
    React.createElement('textarea', {
      id: FIELD_ID,
      'aria-label': 'Was gibt es Neues?',
      rows: 3,
      className: 'w-full mt-3 rounded-xl border border-line bg-surface-2 p-3',
    }),
  );

  // Viel Inhalt UNTER dem Feld: so füllt das Blatt seine Deckelung wirklich aus.
  // Bliebe es kurz, ginge der Test auch dann grün, wenn die Deckelung gar nicht
  // mitrechnet — das Blatt wäre schlicht klein genug gewesen.
  const filler = React.createElement(
    'div',
    { className: 'mt-3 space-y-2' },
    ...Array.from({ length: 40 }, (_, i) =>
      React.createElement('p', { key: i, className: 'text-sm' }, `Zeile ${i + 1}`),
    ),
  );

  // Die Marke reist als `className` mit — die Blatt-Bausteine reichen keine
  // fremden Attribute durch, aber ihre Klassen landen an genau der Fläche, die
  // `--kb-inset` einrechnen soll. Ein unbekannter Name überlebt `twMerge`.
  const props = { open: true, onClose: () => {}, className: SHEET_TESTID };

  if (kind === 'bottom') return React.createElement(BottomSheet, props, body, filler);
  if (kind === 'centered') return React.createElement(CenteredDialog, props, body, filler);
  return React.createElement(AdaptiveSheet, props, body, filler);
}

export async function mountSheet(kind: SheetKind): Promise<void> {
  // Die echte App aus dem Weg räumen — sie rendert ihren eigenen Bildschirm und
  // läge sonst mit im Bild. Ausblenden statt entfernen, damit sie nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Sheet, { kind }));

  // Einblenden abwarten (`slide-in-from-bottom`, 300 ms). Vorher wandert das
  // Blatt noch — eine Messung träfe eine Zwischenstufe statt der Endlage.
  await new Promise((resolve) => setTimeout(resolve, 500));
}
