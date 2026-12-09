import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FocusEvent,
  type FocusEventHandler,
  type KeyboardEvent,
  type KeyboardEventHandler,
  type MutableRefObject,
} from "react";
import { CalendarDays, Clock, Eye, EyeOff, Search, X, type LucideIcon } from "lucide-react";
import { cn } from "./ui/utils";
import InlineErrorCore from "./InlineErrorCore";
import { KIND_WORD_DE } from "./notice-tone";
import {
  dateMask,
  datePlaceholder,
  formatIsoDate,
  formatIsoTime,
  maskDateInput,
  TIME_BLANK,
  eraseTimePlace,
  settleTimeText,
  timeTextEmpty,
  timeTextValue,
  typeTimeDigits,
  type TimeEdit,
  parseLocalDate,
  parseTimeText,
} from "@/app/lib/date-field-format";

// Das kanonische Feld für GETIPPTE Eingaben (`0 App Module.md` 0.1.37) — hier
// der KERN. Löst die roh in die Seiten geschriebenen `<input>`/`<textarea>` ab
// — jedes davon mit selbst zusammengesetzten Klassen, weshalb das
// Erscheinungsbild dort nicht greift.
//
// WARUM DIESE DATEI VOM WORTSCHATZ GETRENNT IST. Der Baustein hat eigene Texte
// („Passwort anzeigen", „Suche leeren") und für Datum/Uhrzeit einen eigenen
// Auswähler. Beides zog über `useTranslation` und `DateTimePickers` den ganzen
// Wortschatz-Apparat der App hinter sich her — und damit fiel der Baustein aus
// dem eigenen Bau der öffentlichen Haus-Seite heraus (`vite.public.config.ts`,
// Deckblatt 1163), die den Apparat nicht hat. Die Seite baute sich daraufhin
// ihr Feld aus losen Klassen selbst nach, also genau das, was dieser Baustein
// abschaffen soll (**P3**).
//
// Der Kern nimmt Worte und Auswähler darum von aussen entgegen, statt sie sich
// zu holen. Zwei Hüllen reichen sie herein, und beide sind dünn:
//   * `TextField.tsx` — die App-Hülle: Worte aus `useTranslation`, Auswähler
//     aus `DateTimePickers`. Alle sieben Formen. Für die App ändert sich
//     nichts; ihre Aufrufstellen sehen nach wie vor `TextField`.
//   * `TextFieldPlain` (unten in dieser Datei) — die wortlose Hülle für die
//     öffentliche Seite: deutsche Texte, kein Auswähler, und darum sperrt ihr
//     Typ die Formen `date` und `time` gleich ganz aus (**P16**: ein Feld ohne
//     Auswähler wäre ein halber Baustein, der so aussieht wie der ganze).
//
// Aussehen komplett aus den Theme-Rollen (0.1.2): Fläche `bg-surface`, Rand
// `border-line-strong` (die Rand-Rolle für Bedienelemente — ein Feld ist ohne
// seinen Rand nicht auffindbar, WCAG 1.4.11 verlangt dafür 3:1; `border-line`
// hielt nur 1,4:1), Schrift `text-fg`/`text-fg-muted`, Fehler in der Gefahr-Rolle,
// Fokus-Ring in der Akzent-Rolle. Rundung, Abstände und Schriftgröße kommen aus
// den Theme-Kanälen (`--radius-scale`, `--spacing`, `--font-size`) — nichts ist
// fest verdrahtet, darum gibt es auch keinen Prop, der die Feld-Optik von außen
// übersteuert (`className` ist für Breite/Fluss des Feldes gedacht).
//
// Abgrenzung: Zahl → `NumberField` (0.1.31). Dauer → `DurationInput` (0.1.18).
// Eine Möglichkeit aus vielen → `SelectField` (0.1.32). Mehrere aus einer festen
// Menge → `MultiSelect` (0.1.38). Formatierter Text (Nachricht, Tagebuch) → die
// Formatier-Leiste (0.1.25) auf der Form `multiline`, kein Zweit-Editor.

/**
 * Die Formen des Feldes. `date`/`time` bringen den eigenen Auswähler mit
 * (0.1.37) und sitzen in derselben Hülle wie die übrigen; `code` malt statt der
 * einen Hülle eine Reihe Kästen — genau das ist seine Aussage.
 */
export type TextFieldForm =
  | "text"
  | "multiline"
  | "password"
  | "search"
  | "date"
  | "time"
  | "code";

/** Erlaubte Zeichen der Form `code`, wenn der Aufrufer nichts anderes sagt. */
const DEFAULT_CODE_CHARSET = /[A-Za-z0-9]/;

/**
 * Die baustein-eigenen Texte (0.1.37). Der AUFRUFER reicht sie nicht durch —
 * das tut die Hülle, einmal für alle Aufrufstellen. Ein Feld soll seine Knöpfe
 * benennen können, ohne dass jede Seite daran denkt.
 */
export interface TextFieldWorte {
  showPassword: string;
  hidePassword: string;
  clearSearch: string;
  pickDate: string;
  pickTime: string;
  dateMaskDay: string;
  dateMaskMonth: string;
  dateMaskYear: string;
  timeMask: string;
  /** Name der Vorschlagsliste. */
  suggestions: string;
  /**
   * Wie viele Vorschläge stehen — als Funktion, nicht als Satz mit Platzhalter:
   * die Mehrzahl hängt an der Zahl und in manchen Sprachen an mehr als der
   * Einzahl/Mehrzahl-Grenze. Das kann nur der Wortschatz entscheiden.
   */
  suggestionCount: (count: number) => string;
  /** The kind word before the field's error line („Fehler:", 0.1.56). */
  errorKind: string;
}

/**
 * Der Wortlaut, den der Kern selbst mitbringt — Deutsch, gleichlautend mit
 * `common.*` in `src/i18n/locales/de.json`. Er ist NICHT der Rückfall der App
 * (die bekommt ihre Worte immer übersetzt herein), sondern der Bestand der
 * wortlosen Hülle: die öffentliche Haus-Seite ist heute durchgehend deutsch
 * geschrieben, und ein Bündel ohne Wortschatz-Apparat kann nichts nachschlagen.
 */
export const TEXT_FIELD_WORTE_DE: TextFieldWorte = {
  showPassword: "Passwort anzeigen",
  hidePassword: "Passwort verbergen",
  clearSearch: "Suche leeren",
  pickDate: "Datum wählen",
  pickTime: "Uhrzeit wählen",
  dateMaskDay: "TT",
  dateMaskMonth: "MM",
  dateMaskYear: "JJJJ",
  timeMask: "HH:MM",
  suggestions: "Vorschläge",
  errorKind: KIND_WORD_DE.error,
  suggestionCount: (count) => (count === 1 ? "1 Vorschlag" : `${count} Vorschläge`),
};

/**
 * Die beiden Auswähler der Formen `date` und `time` (`DateTimePickers.tsx`).
 * Sie kommen von aussen, weil sie ihrerseits am Wortschatz hängen —
 * Monatsnamen, „heute", „Stunden", „Minuten". Wer sie nicht hat, bekommt die
 * beiden Formen gar nicht erst (siehe `TextFieldPlainProps`).
 */
export interface TextFieldAuswaehler {
  DatePickerSheet: ComponentType<{
    open: boolean;
    onClose: () => void;
    value: string;
    onPick: (value: string) => void;
    ariaLabel: string;
  }>;
  TimePickerSheet: ComponentType<{
    open: boolean;
    onClose: () => void;
    value: string;
    onPick: (value: string) => void;
    minuteStep?: number;
    ariaLabel: string;
  }>;
}

/**
 * Ein Knopf IN der Feld-Hülle (0.1.37) — der Emoji-Schalter der Chat-Schreib-
 * zeile ist der Fall, für den das geöffnet wurde. Der Slot nimmt einen Knopf
 * auf, keine Optik: Fläche, Rand, Rundung und Fokus-Ring bleiben beim Baustein.
 */
export interface TextFieldButton {
  /** Symbol des Knopfes. Es ist `aria-hidden` — den Namen trägt `label`. */
  icon: LucideIcon;
  /** Pflicht: ein namenloses Symbol ist kein Bedienelement (EAA). */
  label: string;
  onClick: () => void;
  /**
   * Umschalter-Zustand (`aria-pressed`). Das Aussehen dazu gehört dem Baustein
   * — gedrückt ist die Akzent-Rolle, wie „an" beim `Toggle` (0.1.4).
   */
  pressed?: boolean;
  /** Seite in der Hülle. Vorgabe `end`. */
  side?: "start" | "end";
  disabled?: boolean;
}

/**
 * Höchstens zwei — als Tupel, nicht als beliebig lange Liste. Eine Hülle voller
 * Symbole wäre eine Werkzeugleiste; die gibt es als eigenen Baustein (0.1.25)
 * und sie steht ÜBER dem Feld, nicht darin.
 */
export type TextFieldButtons =
  | readonly [TextFieldButton]
  | readonly [TextFieldButton, TextFieldButton];

export type TextFieldElement = HTMLInputElement | HTMLTextAreaElement;

/**
 * Ein angebotener Vorschlag (0.1.37). `value` landet im Feld, wenn der Nutzer
 * ihn nimmt; `hint` ist die leise Zweitzeile (Herkunft, Einordnung).
 */
export interface TextFieldSuggestion {
  value: string;
  hint?: string;
}

/** Höchstens so viele Treffer stehen gleichzeitig in der Liste (0.1.37). */
const MAX_SUGGESTIONS = 8;

/**
 * Vergleichsform eines Textes: Groß-/Kleinschreibung und diakritische Zeichen
 * fallen weg, damit „muesli" auch „Müsli" findet. `NFD` zerlegt den Buchstaben
 * in Grundzeichen + Zeichen darüber, die Zeichenklasse räumt Letzteres weg;
 * die deutschen Umlaut-Umschreibungen (ue/oe/ae/ss) kennt Unicode nicht, die
 * stehen darum als eigene Ersetzung davor.
 */
function foldForSearch(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

interface TextFieldBaseProps {
  /**
   * Aktueller Wert (controlled). Bei `date` ein `YYYY-MM-DD`, bei `time` ein
   * `HH:MM` (24 Stunden) — angezeigt und getippt wird in der Reihenfolge der
   * eingestellten Sprache, nach außen bleibt es maschinenlesbar.
   */
  value: string;
  onChange: (value: string) => void;
  /** Hilfszeile unter dem Feld. Ein `error` tritt an ihre Stelle. */
  hint?: string;
  /**
   * Fehlertext unter dem Feld — Gefahr-Rolle **plus** Symbol und `aria-invalid`,
   * denn Farbe allein trägt nie die Bedeutung (0.3).
   */
  error?: string;
  placeholder?: string;
  /** Feste Id des Feldes; sonst automatisch (die Beschriftung hängt so oder so). */
  id?: string;
  /** Zusätzliche Beschreibung (Id eines Textes, der schon woanders steht). */
  ariaDescribedBy?: string;
  /** `sm` = kleinere Schrift für dichte Zeilen. Höhe bleibt ≥ 44 px (EAA). */
  size?: "sm" | "md";
  /** Start-Zeilen der Form `multiline`. Default 3. */
  rows?: number;
  /** Ab so vielen Zeilen wächst `multiline` nicht weiter, sondern scrollt. Default 8. */
  maxRows?: number;
  /** Schrittweite der Minuten-Spalte im Uhrzeit-Auswähler. Default 5. */
  minuteStep?: number;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "url" | "numeric" | "decimal" | "search";
  spellCheck?: boolean;
  /**
   * Wie die Bildschirm-Tastatur groß schreibt und ob sie verbessert. Beides
   * ändert nur das Tippen, nicht Aussehen oder Bedienung — darum durchgereicht
   * wie `inputMode` und `spellCheck`, nicht als eigene Form. Gebraucht bei
   * abgetippten Schlüsseln: ohne `characters` kommt der Wiederherstellungs-
   * Schlüssel klein an, ohne `off` verbessert die Tastatur ihn kaputt.
   * Die Form `code` setzt beides selbst und lässt sich nicht übersteuern.
   */
  autoCapitalize?: "off" | "none" | "on" | "sentences" | "words" | "characters";
  autoCorrect?: "on" | "off";
  maxLength?: number;
  /**
   * Nur Form `password`: das Feld steht beim Einhängen schon sichtbar da —
   * etwa gleich nach „Passwort würfeln", wo der Mensch den neuen Wert sehen
   * soll (597). Das Auge schaltet danach wie immer.
   */
  defaultRevealed?: boolean;
  name?: string;
  onFocus?: FocusEventHandler<TextFieldElement>;
  onBlur?: FocusEventHandler<TextFieldElement>;
  onKeyDown?: KeyboardEventHandler<TextFieldElement>;
  /** Zusatz-Klassen des äußeren Blocks (Breite, Fluss) — nicht für die Feld-Optik. */
  className?: string;
}

/**
 * Form und Vorschläge hängen zusammen: eine Vorschlagsliste gibt es nur, wo der
 * Nutzer freien Text tippt (`text`, `search`). Datum, Uhrzeit, Passwort und
 * mehrzeilig haben keine — der Typ lässt sie dort gar nicht erst zu (0.1.37).
 *
 * Aufgeteilt in die Formen OHNE und MIT Auswähler: die beiden mit
 * (`date`, `time`) sind ohne ihn kein halber, sondern ein falscher Baustein —
 * ein Feld, das nach Datum aussieht und keines auswählen lässt. Wer den
 * Auswähler nicht hat, bekommt die Formen darum gar nicht erst angeboten
 * (`TextFieldPlainProps`), statt sie stillschweigend nackt zu zeichnen.
 */
type TextFieldPlainFormProps =
  | {
      form?: "text";
      suggestions?: TextFieldSuggestion[];
      buttons?: TextFieldButtons;
      charwise?: boolean;
      length?: never;
      charset?: never;
      groupSize?: never;
    }
  | {
      form: "multiline";
      suggestions?: never;
      buttons?: TextFieldButtons;
      charwise?: boolean;
      length?: never;
      charset?: never;
      groupSize?: never;
    }
  | {
      form: "search";
      suggestions?: TextFieldSuggestion[];
      buttons?: never;
      charwise?: never;
      length?: never;
      charset?: never;
      groupSize?: never;
    }
  | { form: "password"; suggestions?: never; buttons?: never; charwise?: never; length?: never; charset?: never; groupSize?: never }
  | {
      form: "code";
      suggestions?: never;
      buttons?: never;
      /** `code` malt seine Kästen ohnehin gleichmäßig und setzt es selbst. */
      charwise?: never;
      /** Wie viele Zeichen der Code hat — so viele Kästen stehen da. */
      length: number;
      /**
       * Prüft EIN erlaubtes Zeichen. Vorgabe `[A-Za-z0-9]`. Was nicht passt,
       * fällt beim Tippen und beim Einfügen weg.
       */
      charset?: RegExp;
      /**
       * 2949al: a dash after every `groupSize` boxes (Code S of the Nest: 6 – 6).
       * Display only — the value stays the plain characters. Long codes (more
       * than 8 boxes) get narrower boxes so that 12 fit a phone.
       */
      groupSize?: number;
    };

/** Die zwei Formen, die den Auswähler brauchen. */
type TextFieldPickerFormProps =
  | { form: "date"; suggestions?: never; buttons?: never; charwise?: never; length?: never; charset?: never; groupSize?: never }
  | { form: "time"; suggestions?: never; buttons?: never; charwise?: never; length?: never; charset?: never; groupSize?: never };

type TextFieldFormProps = TextFieldPlainFormProps | TextFieldPickerFormProps;

/**
 * Entweder eine sichtbare Beschriftung (echte `<label htmlFor>`-Verbindung) oder
 * ein `ariaLabel` — namenlos darf kein Feld sein (EAA). Der Typ erzwingt das,
 * statt es nur zu dokumentieren.
 */
type TextFieldLabelProps =
  | { label: string; ariaLabel?: string }
  | { label?: undefined; ariaLabel: string };

/** Was eine Aufrufstelle angibt — bei beiden Hüllen gleich. */
export type TextFieldProps = TextFieldBaseProps & TextFieldLabelProps & TextFieldFormProps;

/**
 * Was der Kern zusätzlich braucht. Das reicht die HÜLLE herein, nie die
 * Aufrufstelle.
 *
 * Der Auswähler steht hier als freiwillig, obwohl `date`/`time` ohne ihn kein
 * ganzes Feld sind — die Zusage sitzt eine Ebene höher, an den Hüllen: die
 * App-Hülle reicht ihn IMMER herein, die wortlose Hülle lässt die beiden
 * Formen gar nicht erst zu (`TextFieldPlainProps`). Damit kann keine der
 * beiden ein Datumsfeld ohne Auswähler zeichnen, und der Kern bleibt eine
 * Komponente statt eines Typs, den nur ein Cast trifft.
 */
export type TextFieldCoreProps = TextFieldProps & {
  worte: TextFieldWorte;
  sprache: string;
  auswaehler?: TextFieldAuswaehler;
};

/** Was die wortlose Hülle annimmt — alles ausser `date` und `time`. */
export type TextFieldPlainProps = TextFieldBaseProps & TextFieldLabelProps & TextFieldPlainFormProps;

/** Die Hülle — Fläche, Rand, Rundung und Fokus-Ring aus den Rollen. */
const SHELL_BASE =
  "flex items-stretch w-full rounded-xl border bg-surface overflow-hidden transition-colors focus-within:ring-2 focus-within:ring-accent";

/**
 * Feld-Fläche: trägt selbst Höhe und Innenabstand, damit die Hülle randlos bleibt.
 * `w-0`: ein `<input>` bringt sonst seine eigene Breite mit (rund 20 Zeichen),
 * und die zählt als Mindestbreite des ganzen Feldes — `min-w-0` hilft dagegen
 * nicht. Zwei Uhrzeit-Felder, die sich auf dem Handy eine Zeile teilen sollen,
 * brachen daran untereinander um (2842). Die Breite kommt allein aus `flex-1`.
 */
const CONTROL_BASE =
  "flex-1 w-0 min-w-0 bg-transparent text-fg placeholder:text-fg-muted focus:outline-none disabled:cursor-not-allowed";

/**
 * Knopf im Feld — Größe, Ring und Verhalten, aber OHNE Schriftfarbe. Wer zwei
 * Farbzustände hat (der Slot-Knopf: ruhend und gedrückt), setzt sie als
 * Entweder-oder darauf, statt eine über die andere zu legen und sich darauf zu
 * verlassen, dass `twMerge` beide Rollen-Klassen derselben Gruppe zuordnet.
 */
const INNER_BUTTON_BASE =
  "shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset disabled:opacity-50 disabled:cursor-not-allowed";

/** Knopf im Feld (Auge, Leeren-Kreuz, Auswähler) — eigenes 44 × 44-Ziel, Ring nach innen. */
const INNER_BUTTON = `${INNER_BUTTON_BASE} text-fg-muted hover:text-fg`;

/** Zeilenhöhe der `multiline`-Form messen — `normal` liefert keine Zahl. */
function lineHeightOf(style: CSSStyleDeclaration): number {
  const parsed = parseFloat(style.lineHeight);
  if (Number.isFinite(parsed)) return parsed;
  const fontSize = parseFloat(style.fontSize);
  return Number.isFinite(fontSize) ? fontSize * 1.5 : 20;
}

/**
 * Der Kern des Eingabefeldes (0.1.37) — die ganze Sache, nur ohne den Weg zum
 * Wortschatz. Aufgerufen wird er nicht direkt, sondern über eine der beiden
 * Hüllen: `TextField` (App) oder `TextFieldPlain` (öffentliche Seite).
 */
export const TextFieldCore = forwardRef<TextFieldElement, TextFieldCoreProps>(function TextFieldCore(
  {
    value,
    onChange,
    form = "text",
    suggestions,
    buttons,
    length,
    charset,
    groupSize,
    worte,
    sprache,
    auswaehler,
    label,
    ariaLabel,
    hint,
    error,
    placeholder,
    id,
    ariaDescribedBy,
    size = "md",
    rows = 3,
    maxRows = 8,
    minuteStep = 5,
    disabled,
    readOnly,
    required,
    autoFocus,
    autoComplete,
    inputMode,
    spellCheck,
    autoCapitalize,
    autoCorrect,
    charwise,
    maxLength,
    defaultRevealed = false,
    name,
    onFocus,
    onBlur,
    onKeyDown,
    className,
  },
  ref,
) {
  // Nur die Formen `date`/`time` erreichen sie, und deren Typ verlangt den
  // Auswähler — die Fragezeichen sind darum kein Zweifel, sondern die Auskunft
  // an TypeScript, dass hier auch die anderen fünf Formen durchkommen.
  const DatePickerSheet = auswaehler?.DatePickerSheet;
  const TimePickerSheet = auswaehler?.TimePickerSheet;
  const autoId = useId();
  const inputId = id ?? `${autoId}-field`;
  const hintId = `${autoId}-hint`;
  const errorId = `${autoId}-error`;
  const innerRef = useRef<TextFieldElement | null>(null);
  const [revealed, setRevealed] = useState(defaultRevealed);

  const setRefs = useCallback(
    (node: TextFieldElement | null) => {
      innerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as MutableRefObject<TextFieldElement | null>).current = node;
    },
    [ref],
  );

  // Die mehrzeilige Form wächst mit dem Text: Höhe zurücksetzen, echte
  // Inhaltshöhe messen, auf `maxRows` deckeln — danach scrollt das Feld.
  const grow = useCallback(() => {
    const el = innerRef.current;
    if (!el || form !== "multiline") return;
    const area = el as HTMLTextAreaElement;
    const style = getComputedStyle(area);
    const border =
      (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const max = lineHeightOf(style) * maxRows + padding + border;
    area.style.height = "auto";
    const needed = area.scrollHeight + border;
    area.style.height = `${Math.min(needed, max)}px`;
    area.style.overflowY = needed > max ? "auto" : "hidden";
  }, [form, maxRows]);

  useLayoutEffect(grow, [grow, value]);

  // Eine schmalere Spalte bricht den Text anders um — dann neu messen.
  useEffect(() => {
    if (form !== "multiline") return;
    window.addEventListener("resize", grow);
    return () => window.removeEventListener("resize", grow);
  }, [form, grow]);

  // Der Fehler ersetzt die Hilfszeile (zwei Zeilen übereinander wären doppelt
  // gemoppelt) und wird darum auch zuerst vorgelesen.
  const describedBy =
    [error ? errorId : hint ? hintId : null, ariaDescribedBy].filter(Boolean).join(" ") || undefined;

  const isSearch = form === "search";
  const isPassword = form === "password";
  const isDate = form === "date";
  const isTime = form === "time";
  const isCode = form === "code";
  const showClear = isSearch && value !== "" && !disabled && !readOnly;

  const clearSearch = () => {
    onChange("");
    // Ohne das säße der Fokus nach dem Leeren auf einem Knopf, der gerade
    // verschwindet — der Tastatur-Nutzer landet sonst am Seitenanfang (EAA).
    innerRef.current?.focus();
  };

  // --- Vorschläge --------------------------------------------------------
  // Freier Text bleibt der Wert, die Liste bietet nur an (0.1.37) — darum sitzt
  // das hier am Textfeld und nicht im Auswahl-Feld (0.1.32).
  const listId = `${autoId}-suggestions`;
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dropUp, setDropUp] = useState(false);

  const matches = useMemo(() => {
    if (!suggestions?.length) return [];
    // Bei leerem Feld bleibt die Liste zu — sonst deckte sie schon beim blossen
    // Antippen den halben Bogen zu.
    const needle = foldForSearch(value.trim());
    if (!needle) return [];
    return suggestions
      .filter((s) => foldForSearch(s.value).includes(needle))
      .slice(0, MAX_SUGGESTIONS);
  }, [suggestions, value]);

  const suggestionsVisible = listOpen && matches.length > 0 && !disabled && !readOnly;
  const activeId = activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined;

  // Die Auswahl-Marke darf nicht auf einen Treffer zeigen, den es nach dem
  // nächsten Tastendruck nicht mehr gibt.
  useEffect(() => {
    setActiveIndex((i) => (i >= matches.length ? -1 : i));
  }, [matches.length]);

  // Passt die Liste unter das Feld? Sonst klappt sie nach oben — gemessen wird
  // beim Öffnen und bei jeder Änderung der Trefferzahl, weil sich damit die
  // gebrauchte Höhe ändert.
  useLayoutEffect(() => {
    if (!suggestionsVisible) return;
    const shell = shellRef.current;
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    const needed = Math.min(matches.length, MAX_SUGGESTIONS) * 44 + 8;
    setDropUp(rect.bottom + needed > window.innerHeight && rect.top > needed);
  }, [suggestionsVisible, matches.length]);

  const takeSuggestion = (index: number) => {
    const picked = matches[index];
    if (!picked) return;
    onChange(picked.value);
    setListOpen(false);
    setActiveIndex(-1);
    // Zurück ins Feld: sonst säße der Fokus auf einer Zeile, die gerade
    // verschwindet, und der Tastatur-Nutzer landete am Seitenanfang.
    innerRef.current?.focus();
  };

  /**
   * Die Fundstelle halbfett — nicht farbig, Farbe allein trägt nie die
   * Bedeutung (0.3). Gesucht wird in der Vergleichsform, angezeigt der
   * Originaltext; weil die Vergleichsform anders lang sein kann (ue ← ü), wird
   * die Länge im Original Zeichen für Zeichen nachgezählt.
   */
  const highlight = (text: string) => {
    const needle = foldForSearch(value.trim());
    if (!needle) return text;
    const folded = foldForSearch(text);
    const at = folded.indexOf(needle);
    if (at < 0) return text;
    let start = 0;
    let seen = 0;
    while (start < text.length && seen < at) seen += foldForSearch(text[start++]).length;
    let end = start;
    let covered = 0;
    while (end < text.length && covered < needle.length) covered += foldForSearch(text[end++]).length;
    return (
      <>
        {text.slice(0, start)}
        <span className="font-semibold">{text.slice(start, end)}</span>
        {text.slice(end)}
      </>
    );
  };

  const handleSuggestionKeys: KeyboardEventHandler<TextFieldElement> = (e) => {
    if (!suggestions?.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (matches.length === 0) return;
      e.preventDefault();
      if (!listOpen) {
        setListOpen(true);
        setActiveIndex(e.key === "ArrowDown" ? 0 : matches.length - 1);
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((i) => (i + step + matches.length) % matches.length);
      return;
    }
    if (e.key === "Enter" && suggestionsVisible && activeIndex >= 0) {
      e.preventDefault();
      takeSuggestion(activeIndex);
      return;
    }
    if (e.key === "Escape" && listOpen) {
      // Der getippte Text bleibt, wie er ist — nur die Liste geht zu.
      e.preventDefault();
      e.stopPropagation();
      setListOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (e.key === "Tab" && listOpen) {
      setListOpen(false);
      setActiveIndex(-1);
    }
  };

  // --- Knöpfe in der Hülle -------------------------------------------------
  // Der Slot nimmt einen Knopf auf, keine Optik (0.1.37): Größe, Fokus-Ring und
  // das Aussehen des gedrückten Zustands kommen von hier, nicht vom Aufrufer.
  const startButtons = (buttons ?? []).filter((b) => b.side === "start");
  const endButtons = (buttons ?? []).filter((b) => (b.side ?? "end") === "end");

  const renderSlotButton = (b: TextFieldButton, key: string) => {
    const Icon = b.icon;
    return (
      <button
        key={key}
        type="button"
        onClick={b.onClick}
        disabled={disabled || b.disabled}
        aria-pressed={b.pressed}
        className={cn(
          INNER_BUTTON_BASE,
          // Gedrückt ist die Akzent-Rolle, wie „an" beim Toggle (0.1.4).
          b.pressed ? "text-accent" : "text-fg-muted hover:text-fg",
        )}
      >
        {/* Name as content, not aria-label: with `pressed` this is a toggle
            button, and Android drops an attribute name there (3636). */}
        <span className="sr-only">{b.label}</span>
        <Icon size={18} aria-hidden="true" />
      </button>
    );
  };

  // --- Code ---------------------------------------------------------------
  // EIN Feld, nicht so viele wie Kästen (0.1.37): darunter liegt genau ein
  // `<input>` mit dem ganzen Code, die Kästen sind gemalte Anzeige. Damit meldet
  // die Sprachausgabe ein Feld mit einem Namen und dem Wert am Stück — und
  // Rücktaste über die Kastengrenze, Fokus-Sprung und Einfügen aus der
  // Zwischenablage fallen ohne Sonderbehandlung je Kasten von selbst heraus.
  const codeLength = length ?? 0;
  const [codeFocused, setCodeFocused] = useState(false);

  // Ein mitgegebener Ausdruck wird ohne `g`/`y` neu gebaut: die machen `test()`
  // zustandsbehaftet (`lastIndex`), jedes zweite Zeichen fiele grundlos durch.
  const codeCharset = useMemo(() => {
    const src = charset ?? DEFAULT_CODE_CHARSET;
    return new RegExp(src.source, src.flags.replace(/[gy]/g, ""));
  }, [charset]);

  /**
   * Die EINE Stelle, an der aussortiert wird — sie greift beim Tippen, beim
   * Einfügen und bei allem, was der Browser sonst ins Feld schreibt. Ein Zeichen
   * wird zusätzlich in Groß- und Kleinschreibung geprüft: bei `[A-Z2-9]` kommt
   * man so auch ohne Umschalt-Taste zum Ziel.
   */
  const filterCode = useCallback(
    (raw: string) => {
      let out = "";
      for (const ch of raw) {
        if (out.length >= codeLength) break;
        const upper = ch.toUpperCase();
        const lower = ch.toLowerCase();
        if (codeCharset.test(ch)) out += ch;
        else if (codeCharset.test(upper)) out += upper;
        else if (codeCharset.test(lower)) out += lower;
      }
      return out;
    },
    [codeCharset, codeLength],
  );

  // Die Schreibmarke steht immer am Ende — auch nach einem Klick mitten in die
  // Reihe. Der aktive Kasten ist damit immer der nächste leere (beim vollen Code
  // der letzte), ohne dass irgendwo eine Marken-Position mitgeführt wird.
  const caretToEnd = useCallback(() => {
    const el = innerRef.current as HTMLInputElement | null;
    if (!el) return;
    const end = el.value.length;
    // Nur setzen, wenn es etwas zu setzen gibt: `setSelectionRange` löst wieder
    // ein `select`-Ereignis aus, sonst drehte sich das im Kreis.
    if (el.selectionStart !== end || el.selectionEnd !== end) el.setSelectionRange(end, end);
  }, []);

  const codeCells = isCode ? Array.from({ length: codeLength }, (_, i) => value[i] ?? "") : [];
  const activeCell = Math.min(value.length, Math.max(codeLength - 1, 0));

  // --- Datum und Uhrzeit -------------------------------------------------
  // Angezeigt wird in der Reihenfolge der Sprache, nach außen geht ISO. Dazu
  // ein eigener Text-Puffer: sonst risse jede halbe Eingabe („13.") den Wert
  // weg oder schriebe das Feld mitten im Tippen um.
  const mask = useMemo(() => dateMask(sprache), [sprache]);
  const asText = useCallback(
    (iso: string) => (isDate ? formatIsoDate(iso, mask) : isTime ? formatIsoTime(iso) : iso),
    [isDate, isTime, mask],
  );
  const fromText = useCallback(
    (text: string) => (isDate ? parseLocalDate(text, mask) : timeTextValue(text)),
    [isDate, mask],
  );
  const [typed, setTyped] = useState(() => asText(value));
  const [pickerOpen, setPickerOpen] = useState(false);

  // Wert von außen übernehmen — aber nur, wenn er etwas anderes meint als das
  // gerade Getippte (sonst stört es die Eingabe).
  useEffect(() => {
    if (!isDate && !isTime) return;
    if ((fromText(typed) ?? "") !== value) setTyped(asText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, isDate, isTime, mask]);

  // Uhrzeit (0.1.37, 4123): jede Ziffer behält ihren Platz, der Doppelpunkt
  // steht fest. Die Marke wird nach dem Neuzeichnen gesetzt — der Zähler
  // sorgt dafür, dass das auch geschieht, wenn der Text gleich blieb.
  const timeCaret = useRef<number | null>(null);
  const [timeTick, setTimeTick] = useState(0);
  useLayoutEffect(() => {
    const el = innerRef.current as HTMLInputElement | null;
    const at = timeCaret.current;
    timeCaret.current = null;
    if (el && at !== null && document.activeElement === el) el.setSelectionRange(at, at);
  }, [timeTick]);

  const applyTimeEdit = (edit: TimeEdit) => {
    setTyped(edit.text);
    timeCaret.current = edit.caret;
    setTimeTick((n) => n + 1);
    // Nach außen geht nur eine ganze, gültige Uhrzeit — oder das leere Feld.
    const parsed = timeTextValue(edit.text);
    if (parsed) onChange(parsed);
    else if (timeTextEmpty(edit.text)) onChange("");
  };

  // Vor der Eingabe abfangen, wo der Browser es erlaubt: so weiß das Feld, ob
  // getippt, zurück- oder vorwärts gelöscht wurde, und an welcher Stelle.
  const typedRef = useRef(typed);
  typedRef.current = typed;
  const applyTimeEditRef = useRef(applyTimeEdit);
  applyTimeEditRef.current = applyTimeEdit;
  useEffect(() => {
    if (!isTime) return;
    const el = innerRef.current as HTMLInputElement | null;
    if (!el || el.tagName !== "INPUT") return;
    const before = (e: InputEvent) => {
      const cur = typedRef.current || TIME_BLANK;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      const type = e.inputType;
      let edit: TimeEdit | null = null;
      if (type.startsWith("insert") && type !== "insertCompositionText") {
        const data = e.data ?? e.dataTransfer?.getData("text") ?? "";
        const whole = parseTimeText(data);
        edit = (type === "insertFromPaste" || type === "insertFromDrop") && whole
          ? { text: whole, caret: 5 }
          : typeTimeDigits(cur, start, end, data);
      } else if (type.startsWith("delete")) {
        edit = eraseTimePlace(cur, start, end, type !== "deleteContentForward");
      }
      if (!edit) return;
      e.preventDefault();
      applyTimeEditRef.current(edit);
    };
    el.addEventListener("beforeinput", before);
    return () => el.removeEventListener("beforeinput", before);
  }, [isTime]);

  const handleTypedDateTime = (raw: string, caret: number) => {
    if (isTime) {
      // Nur noch, wo die Eingabe nicht vorher abzufangen war (Wortvorschläge
      // mancher Tastaturen): aus Länge und Marke ableiten, was geschah.
      applyTimeEdit(settleTimeText(typed || TIME_BLANK, raw, caret));
      return;
    }
    const masked = maskDateInput(raw, mask);
    setTyped(masked);
    const parsed = fromText(masked);
    if (parsed) onChange(parsed);
    else if (masked === "") onChange("");
  };

  // Beim Verlassen auf den echten Wert zurückstellen: was der Nutzer stehen
  // lässt, muss auch das sein, was gespeichert ist — ein halbes „13.0" darf
  // nicht wie ein gültiges Datum aussehen. Ein ganz geleertes Uhrzeit-Feld
  // zeigt wieder seinen Platzhalter.
  const handleDateTimeBlur: FocusEventHandler<TextFieldElement> = (e) => {
    if (isTime && timeTextEmpty(typed)) setTyped("");
    else if (typed !== "" && !fromText(typed)) setTyped(asText(value));
    onBlur?.(e);
  };

  const handlePicked = (picked: string) => {
    onChange(picked);
    setTyped(asText(picked));
  };

  const isDateTime = isDate || isTime;
  const autoPlaceholder = isDate
    ? datePlaceholder(mask, {
        day: worte.dateMaskDay,
        month: worte.dateMaskMonth,
        year: worte.dateMaskYear,
      })
    : isTime
      ? worte.timeMask
      : undefined;

  const shared = {
    id: inputId,
    name,
    value: isDateTime ? typed : value,
    placeholder: placeholder ?? autoPlaceholder,
    disabled,
    readOnly,
    required,
    autoFocus,
    autoComplete,
    spellCheck,
    autoCapitalize,
    autoCorrect,
    maxLength,
    "aria-label": ariaLabel,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    // Combobox nur, wo es wirklich Vorschläge gibt — eine Rolle ins Leere
    // meldete der Sprachausgabe eine Liste, die nie aufgeht (0.1.37).
    ...(suggestions?.length
      ? {
          role: "combobox" as const,
          "aria-expanded": suggestionsVisible,
          "aria-controls": listId,
          "aria-autocomplete": "list" as const,
          "aria-activedescendant": suggestionsVisible ? activeId : undefined,
        }
      : {}),
    onFocus,
    onBlur: isDateTime
      ? handleDateTimeBlur
      : suggestions?.length
        ? (e: FocusEvent<TextFieldElement>) => {
            // Nicht schliessen, wenn der Klick in die eigene Liste ging — der
            // Zeiger-Nutzer wäre sonst schneller als seine eigene Auswahl.
            if (!shellRef.current?.parentElement?.contains(e.relatedTarget as Node)) {
              setListOpen(false);
              setActiveIndex(-1);
            }
            onBlur?.(e);
          }
        : onBlur,
    onKeyDown: suggestions?.length
      ? (e: KeyboardEvent<TextFieldElement>) => {
          handleSuggestionKeys(e);
          if (!e.defaultPrevented) onKeyDown?.(e);
        }
      : onKeyDown,
  } as const;

  const textSize = size === "sm" ? "text-xs" : "text-sm";
  // `charwise` (0.1.37): der Wert wird Zeichen für Zeichen abgetippt und
  // verglichen — in einer Fließtext-Schrift sind 0/O und 1/l nicht zu
  // unterscheiden. WELCHE Schrift daraus folgt, entscheidet der Baustein;
  // der Aufrufer sagt nur, was für ein Wert im Feld steht.
  const charwiseClass = charwise ? "font-mono tracking-wide" : undefined;

  return (
    <div className={cn("w-full", className)}>
      {label && (
        <label htmlFor={inputId} className="block mb-1.5 text-sm font-medium text-fg">
          {label}
        </label>
      )}

      {isCode ? (
        /* Kästen-Reihe statt der einen Hülle (0.1.37). Das echte Feld liegt
           deckungsgleich darüber: durchsichtig, aber in voller Größe — nicht
           `sr-only`, sonst träfe ein Tipp die Kästen daneben statt das Feld. */
        <div className={cn("relative flex justify-center", codeLength > 8 ? "gap-1" : "gap-2", disabled && "opacity-50")}>
          <input
            {...shared}
            ref={setRefs as (node: HTMLInputElement | null) => void}
            type="text"
            inputMode={inputMode ?? "text"}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={spellCheck ?? false}
            // Bewusst KEIN `maxLength`: das schnitte den eingefügten Text ab,
            // BEVOR der Filter ihn sieht — aus „AB-CD-EF" würde „AB-CD-" und
            // daraus „ABCD" statt „ABCDEF". Die Länge deckelt der Filter, und
            // zwar erst nach dem Aussortieren.
            onChange={(e) => onChange(filterCode(e.target.value))}
            onFocus={(e) => {
              setCodeFocused(true);
              caretToEnd();
              onFocus?.(e);
            }}
            onBlur={(e) => {
              setCodeFocused(false);
              onBlur?.(e);
            }}
            onClick={caretToEnd}
            onSelect={caretToEnd}
            className="absolute inset-0 z-10 w-full h-full opacity-0 disabled:cursor-not-allowed"
          />
          {codeCells.map((ch, i) => (
            <Fragment key={i}>
            {groupSize && i > 0 && i % groupSize === 0 ? (
              <span aria-hidden="true" className="self-center text-fg-muted font-bold">–</span>
            ) : null}
            <span
              aria-hidden="true"
              data-code-cell={i}
              className={cn(
                codeLength > 8
                  ? "flex-1 min-w-[1.4rem] max-w-[2.5rem] h-12 min-h-[44px] flex items-center justify-center"
                  : "flex-1 min-w-[2.25rem] max-w-[3rem] h-14 min-h-[44px] flex items-center justify-center",
                "rounded-xl border-2 bg-surface font-mono text-xl font-bold transition-colors",
                error ? "border-danger text-danger" : ch ? "border-accent text-accent" : "border-line-strong text-fg",
                // Die echte Schreibmarke ist unsichtbar — ohne diesen Ring gäbe
                // es gar keinen sichtbaren Fokus (EAA).
                codeFocused && i === activeCell && "ring-2 ring-accent",
              )}
            >
              {ch}
            </span>
            </Fragment>
          ))}
        </div>
      ) : (
      <div className={suggestions?.length ? "relative" : undefined}>
      <div
        ref={shellRef}
        className={cn(
          SHELL_BASE,
          error ? "border-danger" : "border-line-strong",
          disabled && "opacity-50",
        )}
      >
        {isSearch && (
          <span
            aria-hidden="true"
            className="shrink-0 flex items-center ps-3 text-fg-muted"
          >
            <Search size={16} />
          </span>
        )}

        {startButtons.map((b, i) => renderSlotButton(b, `start-${i}`))}

        {form === "multiline" ? (
          <textarea
            {...shared}
            ref={setRefs as (node: HTMLTextAreaElement | null) => void}
            rows={rows}
            inputMode={inputMode}
            onChange={(e) => onChange(e.target.value)}
            className={cn(
              CONTROL_BASE,
              textSize,
              charwiseClass,
              "py-2.5 min-h-[44px] resize-none",
              // Ein Knopf in der Hülle bringt seinen eigenen Abstand mit.
              startButtons.length ? "ps-1" : "ps-3",
              endButtons.length ? "pe-1" : "pe-3",
            )}
          />
        ) : (
          <input
            {...shared}
            ref={setRefs as (node: HTMLInputElement | null) => void}
            // Kein `type="date"`/`type="time"`: die fahren den Auswähler des
            // Betriebssystems hoch, der das Erscheinungsbild ignoriert (0.1.37).
            type={isPassword && !revealed ? "password" : isSearch ? "search" : "text"}
            inputMode={inputMode ?? (isSearch ? "search" : isDateTime ? "numeric" : undefined)}
            enterKeyHint={isSearch ? "search" : undefined}
            onChange={(e) => {
              if (isDateTime) {
                handleTypedDateTime(e.target.value, e.target.selectionStart ?? e.target.value.length);
                return;
              }
              onChange(e.target.value);
              // Ab dem ersten getippten Zeichen geht die Liste auf (0.1.37).
              if (suggestions?.length) {
                setListOpen(true);
                setActiveIndex(-1);
              }
            }}
            className={cn(
              CONTROL_BASE,
              textSize,
              charwiseClass,
              "min-h-[44px]",
              // Die Lupe bringt links schon Abstand mit, das Kreuz rechts auch —
              // ein Knopf in der Hülle genauso.
              startButtons.length ? "ps-1" : isSearch ? "ps-2" : "ps-3",
              isPassword || showClear || isDateTime || endButtons.length ? "pe-1" : "pe-3",
              // Der eingebaute Lösch-Knopf der Suche kommt vom Betriebssystem
              // (Systemfarbe, Systemgröße) — wir zeigen unseren eigenen.
              "[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none",
            )}
          />
        )}

        {isPassword && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            disabled={disabled}
            // Wechselnde Beschriftung statt `aria-pressed`: „Passwort verbergen"
            // sagt schon, dass es gerade sichtbar ist — beides zusammen läse sich
            // als „Passwort anzeigen, gedrückt". Der Fokus bleibt bewusst auf dem
            // Schalter (er verschwindet nicht), sonst wanderte er dem
            // Tastatur-Nutzer unter der Hand weg.
            aria-label={revealed ? worte.hidePassword : worte.showPassword}
            aria-controls={inputId}
            className={INNER_BUTTON}
          >
            {revealed ? (
              <EyeOff size={18} aria-hidden="true" />
            ) : (
              <Eye size={18} aria-hidden="true" />
            )}
          </button>
        )}

        {showClear && (
          <button
            type="button"
            onClick={clearSearch}
            aria-label={worte.clearSearch}
            aria-controls={inputId}
            className={INNER_BUTTON}
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}

        {isDateTime && auswaehler && (
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            disabled={disabled || readOnly}
            aria-label={isDate ? worte.pickDate : worte.pickTime}
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            className={INNER_BUTTON}
          >
            {isDate ? (
              <CalendarDays size={18} aria-hidden="true" />
            ) : (
              <Clock size={18} aria-hidden="true" />
            )}
          </button>
        )}

        {endButtons.map((b, i) => renderSlotButton(b, `end-${i}`))}
      </div>

      {/* Die eigene Vorschlagsliste (0.1.37). Sie sieht aus wie das Menü
          (0.1.33), ist aber keins: der Fokus bleibt im Feld, die Zeile ist nur
          über `aria-activedescendant` hervorgehoben. Darum auch kein
          `AppMenu` — nur dessen Aussehen. */}
      {suggestions?.length ? (
        <>
          {suggestionsVisible && (
            <ul
              id={listId}
              role="listbox"
              aria-label={worte.suggestions}
              className={cn(
                "absolute inset-x-0 z-30 overflow-y-auto max-h-[352px] bg-surface rounded-xl shadow-2xl p-1 border border-line",
                dropUp ? "bottom-full mb-1" : "top-full mt-1",
              )}
            >
              {matches.map((s, i) => (
                <li
                  key={`${s.value}-${i}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === activeIndex}
                  // Kein `onClick`: der Zeiger nähme dem Feld sonst zuerst den
                  // Fokus und das Feld schlösse die Liste, bevor der Klick ankommt.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    takeSuggestion(i);
                  }}
                  onMouseEnter={() => setActiveIndex(i)}
                  className={cn(
                    "flex flex-col justify-center gap-0.5 px-3 py-2 min-h-[44px] rounded-lg cursor-pointer transition-colors",
                    i === activeIndex ? "bg-surface-2" : "",
                  )}
                >
                  <span className={cn("text-fg", textSize)}>{highlight(s.value)}</span>
                  {s.hint && <span className="text-xs text-fg-muted">{s.hint}</span>}
                </li>
              ))}
            </ul>
          )}
          {/* Ohne Ansage merkt die Sprachausgabe nicht, dass sich unter dem
              Feld gerade etwas geöffnet hat. */}
          <span aria-live="polite" className="sr-only">
            {suggestionsVisible ? worte.suggestionCount(matches.length) : ""}
          </span>
        </>
      ) : null}
      </div>
      )}

      {isDate && DatePickerSheet && (
        <DatePickerSheet
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          value={value}
          onPick={handlePicked}
          ariaLabel={worte.pickDate}
        />
      )}
      {isTime && TimePickerSheet && (
        <TimePickerSheet
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          value={value}
          onPick={handlePicked}
          minuteStep={minuteStep}
          ariaLabel={worte.pickTime}
        />
      )}

      {/* Die Fehlerzeile wird NICHT hier gemalt, sondern vom Absage-Baustein
          (0.1.56) — dieselbe Zeile, die unter einem Knopf steht, wenn eine
          Handlung abgelehnt wird. Das Feld reicht nur den Satz hinein und
          hängt ihn über `aria-describedby` an sich; eine Änderung am Aussehen
          trifft damit beide Orte auf einmal.
          Der Baustein steht UNBEDINGT da, auch ohne Fehler (1745i): ein Fehler
          am Feld kommt beim Tippen oder Absenden, also mitten in der Sitzung,
          und angesagt wird er nur, wenn sein Bereich schon vorher steht. */}
      <InlineErrorCore id={errorId} word={worte.errorKind}>{error}</InlineErrorCore>
      {!error && hint ? (
        <p id={hintId} className="mt-1.5 text-xs text-fg-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

/**
 * Die wortlose Hülle — der Baustein 0.1.37 für ein Bündel ohne den
 * Wortschatz-Apparat der App. Heute ist das die öffentliche Haus-Seite
 * (`PublicSpace.tsx`, `vite.public.config.ts`).
 *
 * Sie ist NICHT eine zweite, abgespeckte Ausgabe des Feldes: gezeichnet wird
 * derselbe Kern, mit denselben Klassen, denselben Tap-Zielen und denselben
 * ARIA-Verbindungen. Sie legt nur zwei Dinge fest, die sie selbst weiss —
 * deutsche Texte und keinen Auswähler.
 *
 * Warum ohne `date`/`time`: der Auswähler hängt seinerseits am Wortschatz
 * (Monatsnamen, „heute", „Stunden"). Statt ein Datumsfeld ohne seinen
 * Auswähler zu zeichnen — das sähe aus wie der ganze Baustein und wäre keiner —
 * lässt der Typ die beiden Formen hier gar nicht erst zu. Braucht die
 * öffentliche Seite eines Tages ein Datum, wird das hier entschieden und nicht
 * in der Seite nachgebaut (**P3**).
 */
export const TextFieldPlain = forwardRef<TextFieldElement, TextFieldPlainProps>(
  function TextFieldPlain(props, ref) {
    return <TextFieldCore ref={ref} {...props} worte={TEXT_FIELD_WORTE_DE} sprache="de" />;
  },
);

export default TextFieldCore;
