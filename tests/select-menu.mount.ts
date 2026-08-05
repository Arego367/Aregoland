/**
 * Test-Helfer zu `select-menu.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `app-toast.mount.ts`.
 *
 * Gemountet werden die kanonischen Auswahl-/Menü-Bausteine aus
 * `0 App Modul.md`: das Auswahl-Feld (0.1.32), das Menü (0.1.33), die
 * Mehrfachauswahl (0.1.38) und der Aufklapp-Bereich in der Variante `inline`
 * (0.1.36).
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Trash2, Pencil } from 'lucide-react';
import SelectField from '@/app/components/SelectField';
import AppMenu, { AppContextMenu, AppMenuDotsButton } from '@/app/components/AppMenu';
import MultiSelect from '@/app/components/MultiSelect';
import CollapsibleSection from '@/app/components/CollapsibleSection';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'select-menu-test-host';

/** Was der Nutzer wirklich ausgelöst hat — in der Reihenfolge des Auslösens. */
const fired: string[] = [];

const DAYS = [
  { value: 'mo', label: 'Montag', shortLabel: 'Mo' },
  { value: 'di', label: 'Dienstag', shortLabel: 'Di' },
  { value: 'mi', label: 'Mittwoch', shortLabel: 'Mi' },
];

const MEMBERS = [
  { value: 'anna', label: 'Anna' },
  { value: 'ben', label: 'Ben' },
  { value: 'cem', label: 'Cem' },
];

const FRUITS = [
  { value: 'apfel', label: 'Apfel' },
  { value: 'birne', label: 'Birne' },
  { value: 'kirsche', label: 'Kirsche', disabled: true },
  { value: 'dattel', label: 'Dattel' },
];

function Harness() {
  const [fruit, setFruit] = useState<string>('apfel');
  const [days, setDays] = useState<string[]>(['mo']);
  const [members, setMembers] = useState<string[]>(['anna']);
  const [open, setOpen] = useState(false);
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
    // Das Halte-Menü (0.1.33) an einer Zeile ueber die volle Breite — genau die
    // Form, in der es in der Tages-Ansicht und im Chat haengt. Der Knopf DARIN
    // ist Absicht: ein Tipp auf ihn muss die Zeile oeffnen und NICHT das Menue.
    React.createElement(
      AppContextMenu,
      {
        actions: [
          { id: 'reply', label: 'Antworten', icon: Pencil, onClick: () => fired.push('hold:reply') },
          { id: 'remove', label: 'Entfernen', icon: Trash2, danger: true, onClick: () => fired.push('hold:remove') },
        ],
      },
      React.createElement(
        'div',
        { style: { display: 'flex', width: 300, padding: 8 } },
        React.createElement(
          'button',
          { type: 'button', 'aria-label': 'Zeile 2 oeffnen', onClick: () => fired.push('row:open') },
          'Zeile 2',
        ),
      ),
    ),
    React.createElement(MultiSelect, {
      value: days,
      onChange: (v: string[]) => {
        setDays(v);
        fired.push(`days:${v.join('+')}`);
      },
      ariaLabel: 'Wochentage',
      requireOne: true,
      summary: `${days.length} von ${DAYS.length} Tagen gewählt`,
      options: DAYS,
    }),
    // Zweite Form derselben Mehrfachauswahl: Liste mit Häkchen plus
    // Sammel-Schalter „alle / keine" (0.1.38).
    React.createElement(MultiSelect, {
      value: members,
      onChange: (v: string[]) => {
        setMembers(v);
        fired.push(`members:${v.join('+')}`);
      },
      ariaLabel: 'Mitglieder',
      form: 'list',
      selectAll: true,
      summary: `${members.length} von ${MEMBERS.length} Mitgliedern gewählt`,
      options: MEMBERS,
    }),
    React.createElement(
      CollapsibleSection,
      {
        variant: 'inline',
        title: 'Ansicht einstellen',
        summary: '3 Tage',
        isOpen: open,
        onToggle: () => setOpen(!open),
      },
      React.createElement('p', { key: 'body' }, 'Inhalt des Aufklappers'),
    ),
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
