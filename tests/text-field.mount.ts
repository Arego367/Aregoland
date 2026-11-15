/**
 * Test-Helfer zu `text-field.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `select-menu.mount.ts`.
 *
 * Gemountet wird das kanonische Eingabefeld (`0 App Module.md` 0.1.37) in allen
 * sieben Formen: einzeilig, mehrzeilig, Passwort, Suche, Datum, Uhrzeit und
 * Code — dazu je eine Ausprägung mit Hilfszeile, mit Fehler und ohne sichtbare
 * Beschriftung, ein einzeiliges Feld mit Vorschlagsliste und ein mehrzeiliges
 * mit Knöpfen in der Hülle (der Fall der Chat-Schreibzeile).
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Smile, Sparkles } from 'lucide-react';
import TextField from '@/app/components/TextField';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'text-field-test-host';

/** Was der Baustein wirklich nach außen gemeldet hat, in Reihenfolge. */
const fired: string[] = [];

function Harness() {
  const [name, setName] = useState('');
  const [mail, setMail] = useState('keine-adresse');
  const [note, setNote] = useState('');
  const [secret, setSecret] = useState('geheim123');
  const [query, setQuery] = useState('Suchbegriff');
  const [day, setDay] = useState('2026-03-13');
  const [time, setTime] = useState('07:05');
  const [meal, setMeal] = useState('');
  const [code, setCode] = useState('');
  const [chat, setChat] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);

  return React.createElement(
    'div',
    { style: { padding: 40, display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 480 } },

    // Einzeilig mit sichtbarer Beschriftung und Hilfszeile.
    React.createElement(TextField, {
      key: 'name',
      label: 'Anzeigename',
      hint: 'So sehen dich andere.',
      value: name,
      onChange: (v: string) => {
        setName(v);
        fired.push(`name:${v}`);
      },
    }),

    // Einzeilig mit Fehler — Gefahr-Rolle, aria-invalid, aria-describedby.
    React.createElement(TextField, {
      key: 'mail',
      label: 'E-Mail',
      error: 'Das ist keine gültige Adresse.',
      value: mail,
      onChange: (v: string) => {
        setMail(v);
        fired.push(`mail:${v}`);
      },
    }),

    // Mehrzeilig — wächst mit dem Text, deckelt bei maxRows.
    React.createElement(TextField, {
      key: 'note',
      label: 'Notiz',
      form: 'multiline' as const,
      rows: 2,
      maxRows: 4,
      value: note,
      onChange: (v: string) => {
        setNote(v);
        fired.push(`note:${v.length}`);
      },
    }),

    // Passwort — Augen-Schalter gehört dem Baustein.
    React.createElement(TextField, {
      key: 'secret',
      label: 'Passwort',
      form: 'password' as const,
      value: secret,
      onChange: (v: string) => {
        setSecret(v);
        fired.push(`secret:${v}`);
      },
    }),

    // Suche — ohne sichtbare Beschriftung, also mit Pflicht-ariaLabel.
    React.createElement(TextField, {
      key: 'query',
      ariaLabel: 'Kontakte durchsuchen',
      form: 'search' as const,
      value: query,
      onChange: (v: string) => {
        setQuery(v);
        fired.push(`query:${v}`);
      },
    }),

    // Datum — eigener Auswähler, kein natives type="date".
    React.createElement(TextField, {
      key: 'day',
      label: 'Geburtstag',
      form: 'date' as const,
      value: day,
      onChange: (v: string) => {
        setDay(v);
        fired.push(`day:${v}`);
      },
    }),

    // Einzeilig MIT Vorschlägen — freier Text bleibt der Wert, die Liste bietet
    // nur an. „Müsli" prüft die Umlaut-unabhängige Suche.
    React.createElement(TextField, {
      key: 'meal',
      label: 'Mahlzeit',
      value: meal,
      suggestions: [
        { value: 'Nudelauflauf', hint: 'Kochbuch' },
        { value: 'Nudelsalat', hint: 'Kochbuch' },
        { value: 'Müsli', hint: 'Kochbuch' },
        { value: 'Milchreis' },
        { value: 'Kartoffelsuppe' },
      ],
      onChange: (v: string) => {
        setMeal(v);
        fired.push(`meal:${v}`);
      },
    }),

    // Uhrzeit — eigener Auswähler, kein natives type="time".
    React.createElement(TextField, {
      key: 'time',
      label: 'Startzeit',
      form: 'time' as const,
      value: time,
      onChange: (v: string) => {
        setTime(v);
        fired.push(`time:${v}`);
      },
    }),

    // Mehrzeilig MIT Knopf in der Hülle — der Fall der Chat-Schreibzeile: der
    // Knopf sitzt IM Rahmen (am Anfang) und ist ein Umschalter. Ein zweiter
    // Knopf am Ende belegt, dass beide Seiten gehen und dass zwei erlaubt sind.
    React.createElement(TextField, {
      key: 'chat',
      ariaLabel: 'Nachricht schreiben',
      form: 'multiline' as const,
      rows: 1,
      maxRows: 5,
      value: chat,
      buttons: [
        {
          icon: Smile,
          label: 'Emoji einfügen',
          pressed: emojiOpen,
          side: 'start' as const,
          onClick: () => {
            setEmojiOpen((v) => !v);
            fired.push('emoji:toggle');
          },
        },
        {
          icon: Sparkles,
          label: 'Verzieren',
          onClick: () => fired.push('sparkle:tap'),
        },
      ] as const,
      onChange: (v: string) => {
        setChat(v);
        fired.push(`chat:${v}`);
      },
    }),

    // Code — Kästen-Reihe fester Länge, aber EIN Feld. Der Zeichensatz ist der
    // des Kurzcodes beim Kontakt-Hinzufügen (0 und 1 fehlen bewusst), damit die
    // Groß-/Kleinschreibungs-Regel und das Aussortieren wirklich greifen.
    React.createElement(TextField, {
      key: 'code',
      label: 'Kurzcode',
      form: 'code' as const,
      length: 6,
      charset: /[A-Z2-9]/,
      value: code,
      onChange: (v: string) => {
        setCode(v);
        fired.push(`code:${v}`);
      },
    }),
  );
}

export async function mountTextFields(): Promise<void> {
  fired.length = 0;
  // The colours, the ring and the pressed tone come from the app stylesheet;
  // the app's own import of it may still be on its way (4873bl). Measure
  // only once it stands.
  await import('@/styles/index.css');
  await document.fonts.ready;
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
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
