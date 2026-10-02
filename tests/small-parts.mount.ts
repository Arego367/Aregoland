/**
 * Test-Helfer zu `small-parts.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Vorbild:
 * `select-menu.mount.ts`.
 *
 * Gemountet werden die kleinen Bausteine aus `0 App Module.md`: Schildchen
 * (0.1.39), Pfadleiste (0.1.40), Fortschrittsbalken (0.1.41), Farb-Auswahl
 * (0.1.42), Ablesefeld (0.1.46), Symbol-Auswahl (0.1.47) und der Anlege-Knopf
 * (0.1.49). Sie hängen an keinem Screen — geprüft wird der Baustein selbst.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Shield,
  Newspaper,
  MessageSquare,
  Globe,
  Tv,
  Headphones,
  Music,
  Film,
  Bookmark,
  Filter,
  UserPlus,
} from 'lucide-react';
import AddEntryButton from '@/app/components/AddEntryButton';
import { applyTheme, loadTheme } from '@/app/lib/theme';
import Badge from '@/app/components/Badge';
import Raster from '@/app/components/Raster';
import Breadcrumb from '@/app/components/Breadcrumb';
import ProgressBar from '@/app/components/ProgressBar';
import ColorPicker from '@/app/components/ColorPicker';
import ReadoutField from '@/app/components/ReadoutField';
import CodeReadout from '@/app/components/CodeReadout';
import IconPicker from '@/app/components/IconPicker';
import ChoicePills from '@/app/components/ChoicePills';
import Tabs from '@/app/components/Tabs';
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

/**
 * Neun Symbole mit lesbaren Namen — die Namen kommen beim Baustein IMMER vom
 * Aufrufer (0.1.47), darum stehen sie hier und nicht im Baustein.
 */
const ICONS = [
  { key: 'Newspaper', icon: Newspaper, label: 'Nachrichten' },
  { key: 'MessageSquare', icon: MessageSquare, label: 'Gespräch' },
  { key: 'Globe', icon: Globe, label: 'Welt' },
  { key: 'Tv', icon: Tv, label: 'Fernsehen' },
  { key: 'Headphones', icon: Headphones, label: 'Kopfhörer' },
  { key: 'Music', icon: Music, label: 'Musik' },
  { key: 'Film', icon: Film, label: 'Film' },
  { key: 'Bookmark', icon: Bookmark, label: 'Lesezeichen' },
  { key: 'Filter', icon: Filter, label: 'Filter' },
];

/**
 * Zeichen-Symbole (Emoji) statt gezeichneter Glyphen — dieselbe Auswahl, die
 * der Haus-Kopf nutzt. Ohne diese dritte Auswahl im Prüfstand rutscht die
 * Zeichen-Sorte still hinter die Glyph-Sorte zurück (0.1.47).
 */
const ZEICHEN = [
  { key: '🏠', icon: '🏠', label: 'Haus' },
  { key: '🏫', icon: '🏫', label: 'Schule' },
  { key: '⚽', icon: '⚽', label: 'Fußball' },
  { key: '🎵', icon: '🎵', label: 'Musiknote' },
];

/**
 * Ein EIGENER Ton-Satz für die Farb-Auswahl (0.1.42) — die fünf Tönungen des
 * Erscheinungsbilds. Sie sind bewusst kein Palette-Ton (kaum Sättigung), und
 * ihr Name steht sichtbar unter dem Fleck. Ohne diesen zweiten Satz im
 * Prüfstand prüfte der Test nur die acht festen Palette-Töne.
 */
const TOENUNGEN = [
  { value: 'neutral', label: 'Neutral', color: 'oklch(0.6 0 0)' },
  { value: 'blue', label: 'Blau', color: 'oklch(0.6 0.05 252)' },
  { value: 'green', label: 'Grün', color: 'oklch(0.6 0.05 150)' },
  { value: 'violet', label: 'Violett', color: 'oklch(0.6 0.05 300)' },
  { value: 'warm', label: 'Warm', color: 'oklch(0.65 0.05 70)' },
];

const PATH = [
  { id: 'root', label: 'Wolke' },
  { id: 'a', label: 'Bilder' },
  { id: 'b', label: 'Urlaub 2026' },
  { id: 'c', label: 'Norwegen' },
  { id: 'd', label: 'Fjorde' },
];

/**
 * Absichtlich SEHR kurze Reiter-Namen — „A" ist ein Zeichen breit. Mit den
 * Kalender-Woertern („Monat / Tage / Alltag") pruefte der Test nur diesen einen
 * Fall; die 44 px muessen aber auch dann halten, wenn die Schrift fast nichts
 * beitraegt (0.1.35, `px-1` ist die gerechnete Untergrenze).
 */
const KURZE_REITER = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
  { value: 'c', label: 'Ok' },
];

/** Drei kurze Beschriftungen — ohne Zahl darin (0.1.15). */
const RSVP_OPTIONS = [
  { value: 'yes', label: 'Ja' },
  { value: 'no', label: 'Nein' },
  { value: 'maybe', label: 'Vielleicht' },
];

/**
 * Der Raster-Prüfstand (0.1.57) steht bewusst mit EINBUCHSTABIGEN Spalten und
 * einem sehr langen Zellen-Wort da. Mit den echten Wörtern des Stundenplans
 * („Mo", „Deutsch") fände kein Test je, dass die Zelle ihre Trefferfläche nur
 * so lange hält, wie das Wort lang genug ist — dieselbe Falle wie an der
 * Reiter-Leiste (0.3: „ein Test mit den echten Wörtern der Seite findet das
 * nie").
 */
const RASTER_SPALTEN = [
  { key: 'a', short: 'A', label: 'Spalte A' },
  { key: 'b', short: 'B', label: 'Spalte B', highlight: true },
  { key: 'c', short: 'C', label: 'Spalte C' },
  { key: 'd', short: 'D', label: 'Spalte D' },
  { key: 'e', short: 'E', label: 'Spalte E' },
];
const RASTER_ZEILEN = [
  { key: '1', short: '1', label: 'Zeile eins' },
  { key: '2', short: '2', label: 'Zeile zwei' },
];

function Harness() {
  const [tags, setTags] = useState<string[]>(['Urlaub', 'Rezept']);
  const [rsvp, setRsvp] = useState<string>('no');
  const [reiterSchmal, setReiterSchmal] = useState<string>('a');
  const [reiterVoll, setReiterVoll] = useState<string>('a');
  const [color, setColor] = useState<string>(toPaletteTone('#22c55e'));
  const [toenung, setToenung] = useState<string>('neutral');
  const [icon, setIcon] = useState<string>('Newspaper');
  const [zeichen, setZeichen] = useState<string>('🏠');
  return React.createElement(
    'div',
    { style: { padding: 40 } },

    // ---- Raster (0.1.57) --------------------------------------------------
    React.createElement(
      'div',
      // Der Prüfstand hat 40 px Rand rundum, der echte Bereich hat ihn nicht.
      // Ohne das Herausziehen misst der Lauf 240 statt 320 px verfügbare Breite
      // und meldet ein zu schmales Antipp-Ziel, das es in der App nie gibt.
      { key: 'raster', id: 'raster', style: { marginBottom: 24, marginInline: -40 } },
      React.createElement(Raster, {
        caption: 'Prüfstand-Raster',
        rowHeaderLabel: 'Zeilen-Kennung',
        highlightWord: 'hervorgehoben',
        columns: RASTER_SPALTEN,
        rows: RASTER_ZEILEN,
        cell: (zeile: { key: string; label?: string; short: string }, spalte: { key: string; label?: string; short: string }) => {
          const ort = `${spalte.label}, ${zeile.label}`;
          // Zeile 1 ist antippbar, Zeile 2 rein anzeigend — beide Sorten in
          // EINEM Prüfstand, sonst bliebe die zweite ungemessen.
          if (zeile.key === '1') {
            const text = spalte.key === 'a' ? 'Aussergewoehnlichkeitswort' : spalte.key === 'b' ? 'X' : undefined;
            return {
              text,
              ariaLabel: text ? `${ort}, ${text}` : `${ort}, leer, antippen zum Eintragen`,
              onSelect: () => fired.push(`raster:${spalte.key}${zeile.key}`),
            };
          }
          return { text: spalte.key === 'c' ? 'Nur Text' : undefined, ariaLabel: ort };
        },
      }),
    ),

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
    // Zweite Reihe: EIGENER Ton-Satz + sichtbare Namen (0.1.42). Fünf statt
    // acht Flecken — daran hängt, dass Pfeiltasten und Pos1/Ende wirklich am
    // übergebenen Satz rechnen und nicht weiter an den acht Palette-Tönen.
    React.createElement(
      'div',
      { key: 'colors-own', style: { width: 420, marginTop: 24 }, id: 'color-picker-own' },
      React.createElement(ColorPicker, {
        options: TOENUNGEN,
        showLabels: true,
        value: toenung,
        ariaLabel: 'Hintergrund-Färbung',
        onChange: (v: string) => {
          setToenung(v);
          fired.push(`toenung:${v}`);
        },
      }),
    ),
    // Dritte Reihe mit einem gespeicherten Wert, den der Satz NICHT kennt.
    // Gewählt ist dann nichts — trotzdem muss ein Fleck in die Gruppe
    // hineinführen, sonst ist sie mit der Tastatur gar nicht erreichbar.
    React.createElement(
      'div',
      { key: 'colors-unknown', style: { width: 420, marginTop: 24 }, id: 'color-picker-unknown' },
      React.createElement(ColorPicker, {
        options: TOENUNGEN,
        showLabels: true,
        value: 'gibtsnichtmehr',
        ariaLabel: 'Färbung der alten Einstellung',
        onChange: (v: string) => fired.push(`alttoenung:${v}`),
      }),
    ),
    // ---- Symbol-Auswahl (0.1.47) ------------------------------------------
    // Der Rahmen ist absichtlich schmal: neun Kacheln passen dort nicht in eine
    // Zeile. Nur so lässt sich prüfen, dass Hoch/Runter eine ganze REIHE geht
    // und nicht eine Kachel wie Links/Rechts.
    React.createElement(
      'div',
      { key: 'icons', style: { width: 240, marginTop: 24 }, id: 'icon-picker' },
      React.createElement(IconPicker, {
        options: ICONS,
        value: icon,
        ariaLabel: 'Symbol des Filters',
        onChange: (key: string) => {
          setIcon(key);
          fired.push(`symbol:${key}`);
        },
      }),
    ),
    // Zweite Auswahl mit einem gespeicherten Wert, den die Menge NICHT kennt
    // (ein Symbol, das es einmal gab). Gewählt ist dann nichts — trotzdem muss
    // eine Kachel in die Gruppe hineinführen, sonst ist sie mit der Tastatur
    // gar nicht erreichbar (0.1.47).
    React.createElement(
      'div',
      { key: 'icons-unknown', style: { width: 240, marginTop: 24 }, id: 'icon-picker-unknown' },
      React.createElement(IconPicker, {
        options: ICONS,
        value: 'GibtsNichtMehr',
        ariaLabel: 'Symbol der alten Liste',
        onChange: (key: string) => fired.push(`altsymbol:${key}`),
      }),
    ),
    // Dritte Auswahl: Zeichen-Symbole statt gezeichneter Glyphen (0.1.47).
    React.createElement(
      'div',
      { key: 'icons-chars', style: { width: 240, marginTop: 24 }, id: 'icon-picker-chars' },
      React.createElement(IconPicker, {
        options: ZEICHEN,
        value: zeichen,
        ariaLabel: 'Symbol des Hauses',
        onChange: (key: string) => {
          setZeichen(key);
          fired.push(`zeichen:${key}`);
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
      // 2098aa: Der schaerfste Fall fuer den 44-px-Boden — EIN langer Wert bei
      // `rows={1}`, wo der Deckel ~43 rechnet. Ein Geraete-Code, also genau die
      // Gestalt, fuer die der Kasten in `OnboardingScreen` Weg 2 steht.
      React.createElement(
        'div',
        { key: 'onerow-box', id: 'readout-onerow' },
        React.createElement(ReadoutField, {
          className: 'mt-3',
          value: 'AG1d:2726a800e4b096bfaa635414:BJRKVQyYDP4AGW-J7eZBea_EGIpcAG6J59KSYZJuSXHu-HBqytSNtV2keycjMp6L9ps1Sc_f5qx0u4uANDldU7I',
          label: 'Der Code dieses Geraets',
          rows: 1,
        }),
      ),
    ),

    // ---- Code zum Weitergeben (0.1.70) ------------------------------------
    // Drei Lagen: ohne Knopf (die Vorgabe), mit Knopf, abgelaufen. Dazu ein
    // schmaler Kasten, an dem sich zeigt, ob ein Code umbricht statt über die
    // Kante zu laufen.
    React.createElement(
      'div',
      { key: 'codes', style: { width: 320, marginTop: 24 } },
      React.createElement('div', { key: 'c1', id: 'code-plain' },
        React.createElement(CodeReadout, { value: 'K7M2PQ', label: 'Code am neuen Gerät eintippen', hint: 'Erst dann wird verbunden.' })),
      React.createElement('div', { key: 'c2', id: 'code-copy', className: 'mt-3' },
        React.createElement(CodeReadout, { value: 'ZRTJ9Y', ariaLabel: 'Kurzcode', copy: true })),
      React.createElement('div', { key: 'c3', id: 'code-dimmed', className: 'mt-3' },
        React.createElement(CodeReadout, { value: 'HX4W8N', ariaLabel: 'Abgelaufener Kurzcode', copy: true, dimmed: true })),
      React.createElement('div', { key: 'c4', id: 'code-narrow', className: 'mt-3', style: { width: 120 } },
        React.createElement(CodeReadout, { value: 'ABCDEF', ariaLabel: 'Schmaler Kasten' })),
    ),

    // ---- Auswahl-Pillen, gesperrt (0.1.15) --------------------------------
    // Zwei gleiche Reihen, eine bedienbar und eine gesperrt. Nur so lässt sich
    // prüfen, dass die gesperrte wirklich NICHTS auslöst — und nicht bloß den
    // Tipp im `onChange` verschluckt, was für Sprachausgabe und Tastatur gar
    // kein Zustand wäre.
    React.createElement(
      'div',
      { key: 'pills', style: { width: 340, marginTop: 24 }, id: 'pills-open' },
      React.createElement(ChoicePills, {
        options: RSVP_OPTIONS,
        value: rsvp,
        ariaLabel: 'Zusage offen',
        onChange: (v: string) => {
          setRsvp(v);
          fired.push(`zusage:${v}`);
        },
      }),
    ),
    // ---- Reiter-Leiste, beide Formen (0.1.35) ----------------------------
    // Schmal steht in einer Werkzeug-Leiste NEBEN etwas anderem — darum hier
    // ein Nachbar mit 44 px, an dem sich die sichtbare Hoehe messen laesst.
    React.createElement(
      'div',
      {
        key: 'tabs-compact',
        id: 'tabs-compact',
        style: { display: 'flex', alignItems: 'center', gap: 8, width: 340, marginTop: 24 },
      },
      React.createElement(Tabs, {
        size: 'compact',
        options: KURZE_REITER,
        value: reiterSchmal,
        ariaLabel: 'Ansicht schmal',
        onChange: (v: string) => {
          setReiterSchmal(v);
          fired.push(`reiter-schmal:${v}`);
        },
      }),
      React.createElement(
        'button',
        {
          key: 'nachbar',
          type: 'button',
          id: 'reiter-nachbar',
          className: 'inline-flex items-center justify-center min-h-[44px]',
        },
        React.createElement(
          'span',
          { className: 'px-1.5 py-0.5 rounded-sm text-xs font-semibold border border-line' },
          'Heute',
        ),
      ),
    ),
    React.createElement(
      'div',
      { key: 'tabs-full', id: 'tabs-full', style: { width: 340, marginTop: 24 } },
      React.createElement(Tabs, {
        options: KURZE_REITER,
        value: reiterVoll,
        ariaLabel: 'Ansicht voll',
        onChange: (v: string) => {
          setReiterVoll(v);
          fired.push(`reiter-voll:${v}`);
        },
      }),
    ),
    React.createElement(
      'div',
      { key: 'pills-locked', style: { width: 340, marginTop: 24 }, id: 'pills-disabled' },
      React.createElement(ChoicePills, {
        options: RSVP_OPTIONS,
        value: 'yes',
        ariaLabel: 'Zusage gesperrt',
        disabled: true,
        onChange: (v: string) => fired.push(`gesperrt:${v}`),
      }),
    ),

    // ---- Anlege-Knopf (0.1.49) --------------------------------------------
    // Der Knopf steht überall UNTER einem Bereich, also auf dessen Fläche —
    // darum sitzt er hier in einer echten `bg-surface`-Karte. Genau darauf war
    // die Vorlage in `DayView` blind: ihr `hover:bg-surface` malte Fläche auf
    // dieselbe Fläche.
    React.createElement(
      'div',
      {
        key: 'add-entry',
        id: 'add-entry',
        className: 'bg-surface rounded-2xl border border-line p-3 space-y-2',
        style: { width: 340, marginTop: 24 },
      },
      React.createElement(AddEntryButton, {
        key: 'md',
        label: 'Neuer Termin',
        onClick: () => fired.push('anlegen:termin'),
      }),
      // Zwei nebeneinander in der kleinen Größe — der Fall, für den es `sm` und
      // `block={false}` gibt (Taschengeld-Zeile im Kreis).
      React.createElement(
        'div',
        { key: 'row', className: 'flex gap-1.5' },
        React.createElement(AddEntryButton, {
          key: 'wish',
          size: 'sm',
          block: false,
          className: 'flex-1',
          label: 'Wunsch',
          onClick: () => fired.push('anlegen:wunsch'),
        }),
        React.createElement(AddEntryButton, {
          key: 'cash',
          size: 'sm',
          block: false,
          className: 'flex-1',
          icon: UserPlus,
          label: 'Bar',
          ariaLabel: 'Bargeld eintragen',
          onClick: () => fired.push('anlegen:bar'),
        }),
      ),
      React.createElement(AddEntryButton, {
        key: 'locked',
        label: 'Gesperrt',
        disabled: true,
        onClick: () => fired.push('anlegen:gesperrt'),
      }),
    ),
  );
}

/**
 * Wartet, bis die FARBEN eines Elements stehen. Der Knopf trägt
 * `transition-colors` (150 ms) — wer direkt nach einem Erscheinungsbild-Wechsel
 * misst, liest einen Zwischenwert der Überblendung und hält ihn für die
 * Rollen-Farbe. Genau daran ging die erste Fassung dieser Messung baden: sie las
 * im HELLEN eine Aufschrift mit L 0.678 (das ist der DUNKEL-Wert 0.70, kurz
 * nach dem Start der Überblendung) und meldete 3,12:1 statt der echten 5,6:1.
 *
 * Wie {@link stableBoundingBox} für Größen: erst alle laufenden Übergänge
 * abwarten, dann als Netz drei Frames mit unveränderter Farbe.
 */
async function settled(el: HTMLElement): Promise<void> {
  const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
  await nextFrame();
  await nextFrame();
  const running = el.getAnimations?.({ subtree: true }) ?? [];
  await Promise.all(running.map((a) => a.finished.catch(() => undefined)));
  await new Promise<void>((resolve) => {
    let last = '';
    let stable = 0;
    const tick = () => {
      const cs = getComputedStyle(el);
      const now = `${cs.color}|${cs.backgroundColor}|${cs.borderColor}`;
      if (now === last) {
        stable += 1;
        if (stable >= 3) {
          resolve();
          return;
        }
      } else {
        stable = 0;
        last = now;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** {@link settled} für den Prüfstand: wartet auf die Farben eines Knopfs. */
export async function waitColorsSettled(ariaLabel: string): Promise<void> {
  const el = document.querySelector<HTMLElement>(`#add-entry button[aria-label="${ariaLabel}"]`);
  if (!el) throw new Error(`kein Knopf „${ariaLabel}" im Prüfstand`);
  await settled(el);
}

/**
 * Farb-String → sRGB. Über ein 1×1-Canvas statt per Regex: das Theme rechnet in
 * `oklch()`, dessen L/C/H ein Zahlen-Regex als R/G/B missdeuten würde.
 */
function makeToRgb() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  return (color: string): [number, number, number, number] => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = color; // ungültig → bleibt #000, fällt als Ausreisser auf
    ctx.globalCompositeOperation = 'copy';
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
}
const relLum = (c: number[]) => {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
const over = (fg: [number, number, number, number], bg: number[]) =>
  [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
const ratio = (fg: number[], bg: number[]) => {
  const a = relLum(fg);
  const b = relLum(bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
};

/**
 * Die Fläche, die der Nutzer an dieser Stelle WIRKLICH sieht: die eigene
 * Fläche des Elements auf die seiner Vorfahren gerechnet, bis eine deckt.
 *
 * Der Umweg ist der Kern der Sache. `getComputedStyle(btn).backgroundColor`
 * beantwortet nur, was am Knopf steht — ein `hover:bg-surface` auf einer Karte,
 * die schon `bg-surface` ist, ändert diesen Wert von „durchsichtig" auf
 * „Fläche" und sieht nach Rückmeldung aus, während im Bild nichts passiert.
 * Gerechnet sieht man den Unterschied: dieselbe Farbe wie vorher.
 */
function sichtbareFlaeche(el: HTMLElement, toRgb: ReturnType<typeof makeToRgb>): number[] {
  const kette: [number, number, number, number][] = [];
  let node: HTMLElement | null = el;
  while (node) {
    const c = toRgb(getComputedStyle(node).backgroundColor);
    kette.push(c);
    if (c[3] >= 1) break;
    node = node.parentElement;
  }
  // Von unten (deckend) nach oben zusammenrechnen.
  let unten: number[] = kette.length ? kette[kette.length - 1].slice(0, 3) : [255, 255, 255];
  for (let i = kette.length - 2; i >= 0; i--) unten = over(kette[i], unten);
  return unten;
}

/**
 * Kontrast der Aufschrift am ECHTEN Knopf — im Ruhezustand und mit der
 * Überfahr-Tönung, in beiden Erscheinungsbildern. Die Tönung ist der Punkt:
 * eine Fläche, die beim Überfahren kräftiger wird, darf die Schrift darauf
 * nicht unter WCAG-AA drücken (0.1.2).
 */
export async function measureAddEntryContrast(
  dark: boolean,
): Promise<{ ruhe: number; ueberfahren: number; toenung: string }> {
  applyTheme({ ...loadTheme(), mode: (dark ? 'dark' : 'light') as const });
  const host = document.getElementById('add-entry')!;
  const btn = host.querySelector('button')!;
  await settled(btn);

  const toRgb = makeToRgb();
  const karte = sichtbareFlaeche(host, toRgb);
  const schrift = over(toRgb(getComputedStyle(btn).color), karte);

  // Die Überfahr-Tönung steht als Klasse, nicht als Zustand — der Wert kommt
  // aus dem erzeugten Stylesheet, damit hier wirklich `hover:bg-accent-soft`
  // gemessen wird und nicht ein von Hand nachgeschriebener Farbwert.
  const probe = document.createElement('div');
  probe.className = 'bg-accent-soft';
  host.appendChild(probe);
  const toenung = getComputedStyle(probe).backgroundColor;
  probe.remove();

  return {
    ruhe: ratio(schrift, karte),
    ueberfahren: ratio(schrift, over(toRgb(toenung), karte)),
    toenung,
  };
}

/**
 * Was am Knopf zu SEHEN ist — Fläche und Aufschrift, beide auf den Grund
 * darunter gerechnet. Zweimal aufgerufen (ruhend / überfahren) zeigt es, ob
 * eine Rückmeldung wirklich ankommt.
 */
export async function readAddEntryLook(
  ariaLabel: string,
): Promise<{ flaeche: number[]; schrift: number[] }> {
  const btn = document.querySelector<HTMLElement>(`#add-entry button[aria-label="${ariaLabel}"]`);
  if (!btn) throw new Error(`kein Knopf „${ariaLabel}" im Prüfstand`);
  await settled(btn);
  const toRgb = makeToRgb();
  const flaeche = sichtbareFlaeche(btn, toRgb);
  return { flaeche, schrift: over(toRgb(getComputedStyle(btn).color), flaeche) };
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
  // Der Body ist app-weit fest an den sichtbaren Bereich genagelt
  // (`app-lock.css`: `position: fixed; overflow: hidden`) — die Seite selbst
  // kann also gar nicht scrollen. Ohne eigene scrollbare Fläche liegt alles
  // unterhalb der Falz für immer außerhalb des Sichtfelds und ist nicht mehr
  // anklickbar: der Prüfstand wäre auf Bildschirmhöhe gedeckelt, und jeder
  // Baustein, der hier dazukommt, kippte den Test eines anderen um.
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.overflow = 'auto';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Harness));
  await new Promise((resolve) => setTimeout(resolve, 120));
}

export function readFired(): string[] {
  return [...fired];
}
