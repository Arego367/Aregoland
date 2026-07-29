/**
 * Test-Helfer zu `select-menu.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `app-toast.mount.ts`.
 *
 * Gemountet werden die zwei kanonischen Bausteine aus `0 App Modul.md`:
 * das Auswahl-Feld (0.1.32) und das Menü (0.1.33).
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Trash2, Pencil } from 'lucide-react';
import SelectField from '@/app/components/SelectField';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'select-menu-test-host';

/** Was der Nutzer wirklich ausgelöst hat — in der Reihenfolge des Auslösens. */
const fired: string[] = [];

const FRUITS = [
  { value: 'apfel', label: 'Apfel' },
  { value: 'birne', label: 'Birne' },
  { value: 'kirsche', label: 'Kirsche', disabled: true },
  { value: 'dattel', label: 'Dattel' },
];

function Harness() {
  const [fruit, setFruit] = useState<string>('apfel');
  return React.createElement(
    'div',
    { style: { padding: 40 } },
    React.createElement(SelectField, {
      value: fruit,
      onChange: (v: string) => {
        setFruit(v);
        fired.push(`select:${v}`);
      },
      ariaLabel: 'Obst',
      options: FRUITS,
    }),
    React.createElement(AppMenu, {
      trigger: React.createElement(AppMenuDotsButton, { 'aria-label': 'Menü für Zeile 1' }),
      actions: [
        { id: 'edit', label: 'Umbenennen', icon: Pencil, onClick: () => fired.push('menu:edit') },
        {
          id: 'delete',
          label: 'Löschen',
          icon: Trash2,
          danger: true,
          separatorBefore: true,
          onClick: () => fired.push('menu:delete'),
        },
      ],
    }),
  );
}

export async function mountSelectMenu(): Promise<void> {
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
