/**
 * Test-Helfer zu `select-menu.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `app-toast.mount.ts`.
 *
 * Gemountet werden die kanonischen Auswahl-/Menü-Bausteine aus
 * `0 App Module.md`: das Auswahl-Feld (0.1.32), das Menü (0.1.33), die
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

/**
 * Sieben Wochentage in einem Rahmen bekannter Breite — daran haengt der
 * Form-Rueckfall der Mehrfachauswahl (0.1.38): 7 x 44 + 6 x 4 = 332 px. Die
 * Reihe darueber (`DAYS`, drei Eintraege) loest ihn nie aus und taugt deshalb
 * nicht zum Pruefen.
 */
const WOCHENTAGE = [
  { value: 'mo', label: 'Montag', shortLabel: 'Mo' },
  { value: 'di', label: 'Dienstag', shortLabel: 'Di' },
  { value: 'mi', label: 'Mittwoch', shortLabel: 'Mi' },
  { value: 'do', label: 'Donnerstag', shortLabel: 'Do' },
  { value: 'fr', label: 'Freitag', shortLabel: 'Fr' },
  { value: 'sa', label: 'Samstag', shortLabel: 'Sa' },
  { value: 'so', label: 'Sonntag', shortLabel: 'So' },
];

/** Breite des Rahmens um die Wochentage — der Test stellt sie zur Laufzeit um. */
export const WOCHENTAGE_RAHMEN_ID = 'ms-wochentage-rahmen';

/** Rahmen um die erste (dreitägige) Mehrfachauswahl — beide tragen dieselben
 *  Wochentags-Namen, darum greift jeder Test über SEINEN Rahmen. */
export const TAGE_RAHMEN_ID = 'ms-tage-rahmen';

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

/**
 * Zehn Prioritäten — die Liste aus Support #103. Sie ist bewusst LÄNGER als der
 * Platz auf beiden Seiten des Feldes (10 × 44 px + Polsterung ≈ 458 px): so
 * füllt die Fläche immer genau das aus, was der Baustein für frei hält, und der
 * Test misst die Rechnung statt der Listenlänge.
 */
const PRIORITAETEN = Array.from({ length: 10 }, (_, i) => ({
  value: String(i + 1),
  label: i === 0 ? '1 · niedrig' : i === 4 ? '5 · normal' : i === 9 ? '10 · am wichtigsten' : String(i + 1),
}));

/**
 * Rahmen des Prioritäts-Feldes. Er hängt frei über dem Fenster, damit der Test
 * den Abstand zum unteren Rand selbst bestimmt — im Fluss der Prüfstand-Seite
 * hinge er an allem, was darüber steht.
 */
export const PRIORITAET_RAHMEN_ID = 'select-prioritaet-rahmen';

function Harness() {
  const [wochentage, setWochentage] = useState<string[]>(['mo', 'di']);
  const [fruit, setFruit] = useState<string>('apfel');
  const [days, setDays] = useState<string[]>(['mo']);
  const [members, setMembers] = useState<string[]>(['anna']);
  const [prioritaet, setPrioritaet] = useState<string>('10');
  const [open, setOpen] = useState(false);
  return React.createElement(
    'div',
    { style: { padding: 40 } },
    // Das Feld aus Support #103: ein Auswahl-Feld mit langer Liste, das im
    // oberen Drittel steht. Unter ihm ist mehr Platz als über ihm — die Liste
    // klappt also nach unten auf und läuft in den System-Streifen hinein, wenn
    // der Baustein ihn nicht abzieht.
    React.createElement(
      'div',
      {
        key: 'prioritaet',
        id: PRIORITAET_RAHMEN_ID,
        style: { position: 'fixed', top: 340, left: 12, width: 300 },
      },
      React.createElement(SelectField, {
        value: prioritaet,
        onChange: (v: string) => {
          setPrioritaet(v);
          fired.push(`prio:${v}`);
        },
        ariaLabel: 'Priorität',
        options: PRIORITAETEN,
      }),
    ),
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
    React.createElement(
      'div',
      { key: 'ms-days', id: TAGE_RAHMEN_ID },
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
    ),
    // Dritte Mehrfachauswahl: sieben Wochentage in einem Rahmen, dessen Breite
    // der Test zur Laufzeit umstellt. Nur so laesst sich pruefen, dass der
    // Baustein SELBST von Pillen auf die Liste faellt, wenn die Pillen ihr
    // Tap-Ziel nicht mehr halten koennten (0.1.38) — sichtbar wird das sonst
    // nur auf schmalen Geraeten, die keiner von uns benutzt.
    React.createElement(
      'div',
      { key: 'ms-tage', id: WOCHENTAGE_RAHMEN_ID, style: { width: 400 } },
      React.createElement(MultiSelect, {
        value: wochentage,
        onChange: (v: string[]) => {
          setWochentage(v);
          fired.push(`wochentage:${v.join('+')}`);
        },
        ariaLabel: 'Wochentage der Ansicht',
        form: 'pills',
        options: WOCHENTAGE,
      }),
    ),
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
