/**
 * Faelle des UI-Standard-Pruefers — Bereich BAUSTEIN (App-weite Bausteine aus
 * `0 App Module.md` 0.1, die in mehreren Modulen stecken und darum keinem
 * einzelnen gehoeren).
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Baustein selbst, AUSSERHALB eines Dialogs. Bis
 *     1172 wurde eine Form nur gemessen, wenn zufaellig ein Dialog sie enthielt;
 *     ein Knopf, ein Feld oder eine Karte, die nur frei auf einem Schirm steht,
 *     war damit nie vermessen.
 *   - `modus: 'portal'` (Standard) — der Baustein, der SELBST eine Portal-Ebene
 *     aufmacht (Menue, Dialog), ueber `open` aufgeklappt.
 *
 * Die Ansichts-Faelle sind SCHAUFENSTER: sie stellen den echten Baustein mit
 * echten Eigenschaften hin, in allen Formen nebeneinander, die er kennt. Das ist
 * hier genau richtig und anderswo genau falsch — ein Modul-Bereich misst seine
 * ECHTEN Schirme, weil dort die Zusammensetzung der Fehler steckt. Ein Baustein
 * dagegen gehoert keinem Schirm; seine Formen stehen ueber die App verstreut,
 * und ein Schaufenster ist der einzige Ort, an dem sie vollstaendig
 * nebeneinander liegen.
 *
 * Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht nur, was
 * DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';
import {
  Trash2, Pencil, Share2, Users, Bell, Shield, ShieldCheck, Cloud, Home,
  Newspaper, Music, Film, Bookmark, Image as ImageIcon, Folder,
} from 'lucide-react';

import ActionRow from '@/app/components/ActionRow';
import AddEntryButton from '@/app/components/AddEntryButton';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import Badge from '@/app/components/Badge';
import Breadcrumb from '@/app/components/Breadcrumb';
import Button from '@/app/components/Button';
import ChoicePills from '@/app/components/ChoicePills';
import CollapsibleSection from '@/app/components/CollapsibleSection';
import ColorPicker from '@/app/components/ColorPicker';
import DurationInput from '@/app/components/DurationInput';
import EntityCard from '@/app/components/EntityCard';
import IconPicker from '@/app/components/IconPicker';
import ListRow from '@/app/components/ListRow';
import MultiSelect from '@/app/components/MultiSelect';
import NoticeBox from '@/app/components/NoticeBox';
import NumberField from '@/app/components/NumberField';
import ProgressBar from '@/app/components/ProgressBar';
import RadioCardGroup from '@/app/components/RadioCardGroup';
import ReadoutField from '@/app/components/ReadoutField';
import CodeReadout from '@/app/components/CodeReadout';
import SectionTile from '@/app/components/SectionTile';
import SelectField from '@/app/components/SelectField';
import SettingRow from '@/app/components/SettingRow';
import SettingsCard from '@/app/components/SettingsCard';
import Slider from '@/app/components/Slider';
import StatusCard from '@/app/components/StatusCard';
import StatusDot from '@/app/components/StatusDot';
import Tabs from '@/app/components/Tabs';
import TextField from '@/app/components/TextField';
import Toggle from '@/app/components/Toggle';

import { makeCaseApi, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * WARUM DIESE DATEI IHREN RAHMEN AUS STIL-ANGABEN BAUT UND NICHT AUS KLASSEN
 *
 * Tailwind erzeugt nur Klassen, die es beim Bauen SIEHT — und es schaut in
 * `src/**` (`@source` in `src/styles/index.css`), nicht unter `tests/`. Eine
 * Klasse, die es NUR hier gaebe, existierte im Stylesheet also gar nicht: sie
 * stuende im Auszeichnungstext, wirkte aber nichts.
 *
 * Fuer eine Messung ist das die schlimmste Sorte Fehler, denn sie faellt nicht
 * auf. Ohne Flaeche misst der Kontrast gegen das nackte Weiss des Dokuments —
 * im Dunkel-Durchgang ist dann jeder Wert frei erfunden, und der Bericht sieht
 * genauso gruen aus wie ein richtiger. (Gefunden beim Gegenprobe-Aufbau zu
 * 1172: ein `w-[420px]` blieb wirkungslos, der Kasten behielt seine Breite.)
 *
 * Der Rahmen kommt darum aus Stil-Angaben mit den Farb-Variablen des Themes
 * (`--background`, `--text`) — die stehen in `theme.css` und haengen an keinem
 * Suchlauf. Die Bausteine SELBST bringen ihre Klassen aus `src/` mit; die sind
 * gesehen und erzeugt. Nur was dieses Schaufenster drumherum baut, darf sich
 * nicht auf Tailwind verlassen.
 */
const RAHMEN: React.CSSProperties = {
  height: '100%',
  overflowY: 'auto',
  background: 'var(--background)',
  color: 'var(--text)',
  padding: 16,
};

/** Der Rahmen jedes Schaufensters — Handy-Breite, eigene Flaeche, Roll-Raum. */
function schaufenster(...kinder: React.ReactNode[]): React.ReactElement {
  return React.createElement(
    'div',
    { style: RAHMEN },
    ...kinder,
  );
}

/** Ueberschrift ueber einer Gruppe — nur zur Orientierung im Bericht. */
function gruppe(titel: string, ...kinder: React.ReactNode[]): React.ReactElement {
  return React.createElement(
    'section',
    { key: titel, style: { display: 'grid', gap: 12, marginBottom: 24 } },
    React.createElement(
      'h2',
      { style: { fontSize: 14, fontWeight: 600, color: 'var(--text-muted)' } },
      titel,
    ),
    ...kinder,
  );
}

/** Nebeneinander, mit Umbruch — so stehen mehrere Formen auf 390 px nebeneinander. */
function reihe(...kinder: React.ReactNode[]): React.ReactElement {
  return React.createElement(
    'div',
    { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
    ...kinder,
  );
}

export const CASES: AuditCases = {
  // ── Ansichten: die Bausteine ausserhalb eines Dialogs ─────────────────────
  /**
   * Knoepfe und Schilder (0.1.7, 0.1.49, 0.1.3, 0.1.39, 0.1.4, 0.1.41).
   *
   * Alle fuenf Knopf-Groessen mal allen Formen — genau die Kreuzung, an der der
   * Befund dieses Deckblatts hing: `sm` um ein 16-px-Symbol herum war 40 breit,
   * und niemand mass es, weil kein Dialog so einen Knopf enthielt.
   */
  'baustein/knoepfe': {
    deck: '0.1.7',
    modus: 'ansicht',
    render: () =>
      schaufenster(
        gruppe(
          'Knopf — Formen',
          reihe(
            React.createElement(Button, { variant: 'primary' }, 'Speichern'),
            React.createElement(Button, { variant: 'secondary' }, 'Abbrechen'),
            React.createElement(Button, { variant: 'danger' }, 'Loeschen'),
            React.createElement(Button, { variant: 'ghost' }, 'Spaeter'),
            React.createElement(Button, { variant: 'warn' }, 'Vorsicht'),
          ),
          reihe(
            React.createElement(Button, { variant: 'soft', tone: 'accent' }, 'Weich Akzent'),
            React.createElement(Button, { variant: 'soft', tone: 'warning' }, 'Weich Warnung'),
            React.createElement(Button, { variant: 'soft', tone: 'danger' }, 'Weich Gefahr'),
          ),
        ),
        gruppe(
          'Knopf — Groessen mit Text',
          reihe(
            React.createElement(Button, { size: 'sm' }, 'Klein'),
            React.createElement(Button, { size: 'md' }, 'Mittel'),
            React.createElement(Button, { size: 'lg' }, 'Gross'),
          ),
        ),
        gruppe(
          'Knopf — nur Symbol',
          // Der Fall aus dem Deckblatt: ein 16-px-Symbol ohne Text. `icon` ist
          // die richtige Form dafuer; `sm` und `md` stehen daneben, weil sie an
          // Aufruf-Stellen vorkommen und ihre 44 seit 1172a im Baustein selbst
          // halten muessen.
          reihe(
            React.createElement(Button, { size: 'icon', variant: 'ghost', 'aria-label': 'Umbenennen' },
              React.createElement(Pencil, { size: 16 })),
            React.createElement(Button, { size: 'icon', variant: 'secondary', 'aria-label': 'Teilen' },
              React.createElement(Share2, { size: 16 })),
            React.createElement(Button, { size: 'icon', variant: 'danger', 'aria-label': 'Eintrag loeschen' },
              React.createElement(Trash2, { size: 16 })),
            React.createElement(Button, { size: 'sm', variant: 'ghost', 'aria-label': 'Klein nur Symbol' },
              React.createElement(Bell, { size: 16 })),
            React.createElement(Button, { size: 'md', variant: 'ghost', 'aria-label': 'Mittel nur Symbol' },
              React.createElement(Bell, { size: 16 })),
          ),
        ),
        gruppe(
          'Knopf — gesperrt und ueber die volle Breite',
          React.createElement(Button, { variant: 'primary', block: true, disabled: true }, 'Erst mit Namen'),
          React.createElement(Button, { variant: 'secondary', block: true }, 'Ueber die ganze Breite'),
        ),
        gruppe(
          'Anlege-Knopf (0.1.49)',
          React.createElement(AddEntryButton, { label: 'Neue Aufgabe', onClick: NOOP }),
          React.createElement(AddEntryButton, { label: 'Kurz', size: 'sm', onClick: NOOP }),
          React.createElement(AddEntryButton, {
            label: 'Dateien hierher ziehen', form: 'drop',
            hint: 'oder tippen zum Auswaehlen', onClick: NOOP,
          }),
        ),
        gruppe(
          'Schalter (0.1.4) und Punkt (0.1.3)',
          reihe(
            React.createElement(Toggle, { checked: true, onChange: NOOP, 'aria-label': 'An' }),
            React.createElement(Toggle, { checked: false, onChange: NOOP, 'aria-label': 'Aus' }),
            React.createElement(Toggle, { checked: false, indeterminate: true, onChange: NOOP, 'aria-label': 'Teilweise' }),
            React.createElement(Toggle, { checked: true, onChange: NOOP, disabled: true, 'aria-label': 'Gesperrt' }),
          ),
          reihe(
            React.createElement(StatusDot, { tone: 'bg-icon-green-solid', size: 'md', ariaLabel: 'Verbunden' }),
            React.createElement(StatusDot, { tone: 'bg-warning', size: 'md', ariaLabel: 'Wackelig' }),
            React.createElement(StatusDot, { tone: 'bg-danger', size: 'sm', ariaLabel: 'Getrennt' }),
          ),
        ),
        gruppe(
          'Schildchen (0.1.39)',
          reihe(
            React.createElement(Badge, { tone: 'warning', icon: Shield }, 'FSK 12'),
            React.createElement(Badge, { tone: 'violet' }, 'Verwalter'),
            React.createElement(Badge, { tone: 'teal', onRemove: NOOP, removeLabel: 'Schlagwort Urlaub entfernen' }, 'Urlaub'),
            React.createElement(Badge, { form: 'count', tone: 'danger', count: 3, ariaLabel: '3 ungelesen' }),
            React.createElement(Badge, { form: 'count', tone: 'accent', count: 128, ariaLabel: '128 offene Anfragen' }),
          ),
        ),
        gruppe(
          'Fortschritt (0.1.41)',
          React.createElement(ProgressBar, {
            title: 'Belegter Speicher', label: '8,1 von 10 GB',
            value: 8.1, max: 10, warnAt: 80, dangerAt: 95,
          }),
          React.createElement(ProgressBar, {
            form: 'indeterminate', title: 'Wird hochgeladen', label: 'Laeuft — Ende unbekannt',
          }),
        ),
      ),
  },

  /**
   * Eingabe-Formen (0.1.37, 0.1.31, 0.1.32, 0.1.38, 0.1.18, 0.1.45, 0.1.46).
   *
   * Jede Form einmal im Ruhezustand und die kritischen zusaetzlich mit Fehler
   * bzw. gesperrt — ein Fehlertext ist die haeufigste Stelle, an der Gefahr-Rot
   * auf heller Flaeche unter den Kontrast-Mindestwert faellt.
   */
  'baustein/felder': {
    deck: '0.1.37',
    modus: 'ansicht',
    render: () =>
      schaufenster(
        gruppe(
          'Eingabefeld (0.1.37)',
          React.createElement(TextField, {
            label: 'Anzeigename', value: 'Anna Bergmann', onChange: NOOP,
            hint: 'So sehen dich andere.',
          }),
          React.createElement(TextField, {
            label: 'Kurzname', value: '', onChange: NOOP, placeholder: 'Noch nichts eingetragen',
            error: 'Der Name darf nicht leer sein.',
          }),
          React.createElement(TextField, {
            label: 'Notiz', form: 'multiline', value: 'Vollkorn, beim Baecker in der Hauptstrasse.',
            onChange: NOOP,
          }),
          React.createElement(TextField, { label: 'Suchen', form: 'search', value: 'Urlaub', onChange: NOOP }),
          React.createElement(TextField, { label: 'Kennwort', form: 'password', value: 'geheim123', onChange: NOOP }),
          React.createElement(TextField, { label: 'Faellig am', form: 'date', value: '2026-03-14', onChange: NOOP }),
          React.createElement(TextField, { label: 'Uhrzeit', form: 'time', value: '18:30', onChange: NOOP }),
          React.createElement(TextField, { label: 'Code', form: 'code', length: 6, value: 'AB12', onChange: NOOP }),
          React.createElement(TextField, {
            label: 'Gesperrt', value: 'Nicht aenderbar', onChange: NOOP, disabled: true,
          }),
        ),
        gruppe(
          'Zahl, Auswahl, Mehrfachauswahl',
          React.createElement(NumberField, { value: 25, onChange: NOOP, ariaLabel: 'Speicher-Grenze', unit: 'GB' }),
          React.createElement(NumberField, { value: null, onChange: NOOP, ariaLabel: 'Ohne Wert', placeholder: 'Unbegrenzt' }),
          React.createElement(SelectField, {
            value: 'woche', onChange: NOOP, ariaLabel: 'Zeitraum',
            options: [
              { value: 'tag', label: 'Heute' },
              { value: 'woche', label: 'Diese Woche' },
              { value: 'monat', label: 'Dieser Monat' },
            ],
          } as never),
          React.createElement(MultiSelect, {
            ariaLabel: 'Wochentage', value: ['mo', 'mi'], onChange: NOOP, summary: '2 von 7 Tagen',
            options: [
              { value: 'mo', label: 'Mo' }, { value: 'di', label: 'Di' }, { value: 'mi', label: 'Mi' },
              { value: 'do', label: 'Do' }, { value: 'fr', label: 'Fr' }, { value: 'sa', label: 'Sa' },
              { value: 'so', label: 'So' },
            ],
          } as never),
          React.createElement(MultiSelect, {
            ariaLabel: 'Rechte', form: 'list', selectAll: true, value: ['lesen'], onChange: NOOP,
            summary: '1 von 3 Rechten',
            options: [
              { value: 'lesen', label: 'Lesen' },
              { value: 'schreiben', label: 'Schreiben' },
              { value: 'loeschen', label: 'Loeschen' },
            ],
          } as never),
        ),
        gruppe(
          'Dauer (0.1.18), Regler (0.1.45), Ablesefeld (0.1.46), Code zum Weitergeben (0.1.70)',
          React.createElement(DurationInput, { valueMs: 900_000, onChange: NOOP, ariaLabel: 'Sperre nach' }),
          React.createElement(Slider, {
            label: 'Tempo-Grenze', value: 4, min: 1, max: 10, onChange: NOOP,
            valueText: '4 MB pro Sekunde', minLabel: 'langsam', maxLabel: 'schnell',
          }),
          React.createElement(ReadoutField, {
            label: 'Wiederherstellungs-Schluessel',
            value: 'ABCD-EFGH-IJKL-MNOP\nQRST-UVWX-YZ01-2345',
            rows: 3,
          }),
          React.createElement(CodeReadout, {
            label: 'Code am neuen Geraet eintippen',
            value: 'K7M2PQ',
            hint: 'Erst dann wird verbunden.',
            copy: true,
          }),
        ),
      ),
  },

  /**
   * Karten und Zeilen (0.1.6, 0.1.11, 0.1.12, 0.1.13, 0.1.14, 0.1.17, 0.1.9,
   * 0.1.36) — die Formen, aus denen jede Einstellungs-Seite nach Struktur A
   * (0.1.5) besteht.
   */
  'baustein/karten': {
    deck: '0.1.6',
    modus: 'ansicht',
    render: () =>
      schaufenster(
        gruppe(
          'Hinweis-Kasten (0.1.12) in allen Toenen',
          React.createElement(NoticeBox, { tone: 'info' }, 'Ein sachlicher Hinweis ohne Farbe.'),
          React.createElement(NoticeBox, { tone: 'accent' }, 'Etwas, das gerade neu dazugekommen ist.'),
          React.createElement(NoticeBox, { tone: 'warning' }, 'Achtung: das laesst sich nicht zurueckdrehen.'),
          React.createElement(NoticeBox, { tone: 'danger' }, 'Das Geraet ist nicht bestaetigt.'),
        ),
        gruppe(
          'Zustands-Karte (0.1.13)',
          React.createElement(StatusCard, {
            tone: 'accent', icon: React.createElement(ShieldCheck, { size: 20 }),
            title: 'Verbindung gesichert',
            description: 'Ende-zu-Ende verschluesselt, der Server sieht nichts davon.',
          }),
          React.createElement(StatusCard, {
            tone: 'danger', icon: React.createElement(Shield, { size: 20 }),
            title: 'Kein Anker',
            description: 'Ohne Anker bleibt dieses Geraet ohne Konto.',
            action: React.createElement(Button, { size: 'sm', variant: 'danger' }, 'Einrichten'),
          }),
        ),
        gruppe(
          'Aktions-Zeile (0.1.14) und Schalter-Zeile (0.1.17)',
          React.createElement(SettingsCard, { padding: 'md' },
            React.createElement(ActionRow, {
              icon: React.createElement(Cloud, { size: 18 }), iconTone: 'accent',
              title: 'Wolke verbinden', subtitle: 'Noch kein Anbieter eingerichtet',
              actionLabel: 'Verbinden', onAction: NOOP,
            }),
            React.createElement(ActionRow, {
              icon: React.createElement(Trash2, { size: 18 }), iconTone: 'danger',
              title: 'Konto loeschen', subtitle: 'Alles weg, ohne Umweg',
              actionLabel: 'Loeschen', actionVariant: 'danger', onAction: NOOP,
            }),
            React.createElement(ActionRow, {
              icon: React.createElement(Bell, { size: 18 }),
              title: 'Gesperrte Aktion', subtitle: 'Braucht erst einen Anker',
              actionLabel: 'Los', onAction: NOOP, disabled: true,
              disabledHint: 'Erst den Anker einrichten.',
            }),
          ),
          React.createElement(SettingsCard, { padding: 'md' },
            React.createElement(SettingRow, {
              title: 'Benachrichtigungen', description: 'Nur, wenn jemand dich direkt anspricht.',
              checked: true, onChange: NOOP,
            }),
            React.createElement(SettingRow, {
              title: 'Automatisch laden', description: 'Grosse Dateien nur im WLAN.',
              checked: false, onChange: NOOP,
            }),
          ),
        ),
        gruppe(
          'Listen-Zeile (ListRow) und Sachen-Karte (0.1.9)',
          React.createElement(SettingsCard, { padding: 'none' },
            React.createElement(ListRow, {
              icon: React.createElement('div', { className: 'bg-accent-soft p-2 rounded-lg text-accent' },
                React.createElement(Bell, { size: 20 })),
              label: 'Toene und Vibration', onClick: NOOP,
            }),
            React.createElement(ListRow, {
              icon: React.createElement('div', { className: 'bg-danger-soft p-2 rounded-lg text-danger' },
                React.createElement(Shield, { size: 20 })),
              label: 'Sicherheit', sublabel: 'Ein Geraet ist noch unbestaetigt', onClick: NOOP,
            }),
          ),
          React.createElement(EntityCard, {
            icon: React.createElement(Newspaper, { size: 22 }), tone: 'teal',
            title: 'Nachrichten am Morgen', subtitle: '12 Quellen',
            onClick: NOOP, onEdit: NOOP, editAriaLabel: 'Filter Nachrichten am Morgen bearbeiten',
          }),
        ),
        gruppe(
          'Aufklapp-Bereich (0.1.36) und Karten-Struktur A (0.1.5)',
          React.createElement(CollapsibleSection, {
            variant: 'card', title: 'Mein Haus', subtitle: '3 Mitglieder',
            leading: React.createElement(SectionTile, { icon: Home, tone: 'blue' }),
            isOpen: true, onToggle: NOOP,
          }, React.createElement('div', { className: 'p-3 text-sm text-fg-muted' },
            'Was in der Karte steht, wenn sie offen ist.')),
          React.createElement(CollapsibleSection, {
            variant: 'card', title: 'Zugeklappt', subtitle: 'Nichts eingestellt',
            leading: React.createElement(SectionTile, { icon: Users, tone: 'violet' }),
            isOpen: false, onToggle: NOOP,
          }, React.createElement('div', null, 'unsichtbar')),
          React.createElement(CollapsibleSection, {
            variant: 'inline', title: 'Feiner Aufklapper', summary: '3 von 7 Tagen',
            isOpen: false, onToggle: NOOP,
          }, React.createElement('div', null, 'unsichtbar')),
          React.createElement(CollapsibleSection, {
            variant: 'slim', title: 'Mit Randknoepfen',
            headerEnd: React.createElement(Button, { size: 'icon', variant: 'ghost', 'aria-label': 'Bereich loeschen' },
              React.createElement(Trash2, { size: 16 })),
            isOpen: true, onToggle: NOOP,
          }, React.createElement('div', { className: 'px-4 pb-3 text-sm text-fg-muted' }, 'Inhalt.')),
        ),
      ),
  },

  /**
   * Auswahl-Formen (0.1.15, 0.1.16, 0.1.35, 0.1.40, 0.1.42, 0.1.47).
   *
   * Die Formen, bei denen der GEWAEHLTE Eintrag eine andere Flaeche traegt als
   * die uebrigen — also die, bei denen ein Kontrast-Fehler nur in genau einem
   * der beiden Zustaende auftritt und im anderen unsichtbar bleibt.
   */
  'baustein/auswahl': {
    deck: '0.1.15',
    modus: 'ansicht',
    render: () =>
      schaufenster(
        gruppe(
          'Pillen (0.1.15) und Reiter (0.1.35)',
          React.createElement(ChoicePills, {
            ariaLabel: 'Anzeige', value: 'liste', onChange: NOOP,
            options: [
              { value: 'liste', label: 'Liste' },
              { value: 'raster', label: 'Raster' },
              { value: 'karte', label: 'Karte' },
            ],
          } as never),
          React.createElement(Tabs, {
            ariaLabel: 'Bereiche', value: 'alle', onChange: NOOP,
            options: [
              { value: 'alle', label: 'Alle' },
              { value: 'offen', label: 'Offen' },
              { value: 'fertig', label: 'Fertig' },
            ],
          } as never),
          React.createElement(Tabs, {
            ariaLabel: 'Knappe Reiter', size: 'compact', value: 'tag', onChange: NOOP,
            options: [
              { value: 'tag', label: 'Tag' },
              { value: 'woche', label: 'Woche' },
              { value: 'monat', label: 'Monat' },
            ],
          } as never),
        ),
        gruppe(
          'Radio-Karten (0.1.16)',
          React.createElement(RadioCardGroup, {
            ariaLabel: 'Sichtbarkeit', value: 'privat', onChange: NOOP,
            options: [
              { value: 'privat', label: 'Privat', description: 'Nur wer eingeladen ist.', icon: React.createElement(Shield, { size: 18 }) },
              { value: 'offen', label: 'Offen', description: 'Im Verzeichnis auffindbar.', icon: React.createElement(Users, { size: 18 }) },
            ],
          } as never),
        ),
        gruppe(
          'Pfadleiste (0.1.40)',
          React.createElement(Breadcrumb, {
            ariaLabel: 'Ordner-Pfad', onNavigate: NOOP,
            items: [
              { id: 'root', label: 'Wolke' },
              { id: 'a', label: 'Bilder' },
              { id: 'b', label: 'Urlaub 2026' },
              { id: 'c', label: 'Kreta' },
            ],
          } as never),
        ),
        gruppe(
          'Farb-Auswahl (0.1.42) und Symbol-Auswahl (0.1.47)',
          React.createElement(ColorPicker, { value: 'teal', onChange: NOOP, ariaLabel: 'Farbe des Hauses' } as never),
          React.createElement(ColorPicker, {
            value: 'blue', onChange: NOOP, ariaLabel: 'Farbe mit Namen', showLabels: true,
          } as never),
          React.createElement(IconPicker, {
            value: 'news', onChange: NOOP, ariaLabel: 'Symbol des Filters',
            options: [
              { key: 'news', icon: Newspaper, label: 'Nachrichten' },
              { key: 'music', icon: Music, label: 'Musik' },
              { key: 'film', icon: Film, label: 'Film' },
              { key: 'mark', icon: Bookmark, label: 'Merkzettel' },
              { key: 'image', icon: ImageIcon, label: 'Bild' },
              { key: 'folder', icon: Folder, label: 'Ordner' },
            ],
          } as never),
        ),
      ),
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  // Punkt-Menue (0.1.33) — steckt in Haus, Wolke, Welt und Chat.
  'baustein/punkt-menue': {
    deck: '0.1.33',
    // Ein Menue haengt erst am Dokument-Rumpf, wenn es aufgeklappt ist — der
    // Ausloeser muss also gedrueckt werden, sonst gibt es keine Portal-Ebene.
    open: ['[aria-label="Menue zu Urlaubsbilder-2026.zip"]'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 24 } },
        React.createElement(AppMenu, {
          label: 'Datei',
          trigger: React.createElement(AppMenuDotsButton, { 'aria-label': 'Menue zu Urlaubsbilder-2026.zip' }),
          actions: [
            { id: 'rename', label: 'Umbenennen', icon: Pencil, onClick: NOOP },
            { id: 'share', label: 'Teilen', icon: Share2, onClick: NOOP },
            { id: 'delete', label: 'Loeschen', icon: Trash2, onClick: NOOP, danger: true, separatorBefore: true },
          ],
        } as never),
      ),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
