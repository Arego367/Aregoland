/**
 * Aregoland — zentrale Dialog-Komponenten (Aufgabe 1344a, Welle 4)
 *
 * Drei Dialog-Varianten als feste Tokens. Davor lebten ~22 Dialog-Stellen
 * mit eigenem Container-Styling — Hintergrund mal gray-800 mal gray-900 mal
 * zinc-900, Radius mal 2xl mal 3xl mal xl, Overlay mal /50 mal /70 mit oder
 * ohne Blur, z-Index mal 40 mal 50 mal 60, Animation mal animate-contentShow
 * mal zoom-in-95 mal slide-in-from-bottom mal gar nichts. Tester-Bericht 1328
 * Abschnitt 5 listet die Drift-Punkte.
 *
 * Drei Varianten:
 *
 *   - {@link CenteredDialog} — Karte in der Bildschirm-Mitte. Standard für
 *     Form-Modals und mittel-große Auswahlen. Default-Größe `md`.
 *
 *   - {@link BottomSheet} — Modal kommt von unten und bleibt unten. Für
 *     Mobile-zentrierte Flows wo eine Karte in der Mitte verloren wirkt
 *     (AddParticipantSheet: Teilnehmer zu einem Raum hinzufügen).
 *
 *   - {@link AdaptiveSheet} — Bottom-Sheet auf Mobile, zentrierte Karte ab
 *     `sm:`. Für Sheets die auf Desktop besser zentriert lesen
 *     (FileTagsSheet, FileVersionsSheet,
 *     CloudProviderSettingsSheet).
 *
 * AlertDialog-Varianten ({@link CenteredAlertDialog}, {@link ConfirmDialog})
 * für blockierende Bestätigungen — gleiche Tokens, aber ohne Klick daneben und
 * mit „Abbrechen" als scharf gestelltem Ausgang.
 *
 * z-Index-Schichten:
 *   - `layer="base"` (Default) — Overlay z-40, Content z-50.
 *   - `layer="stacked"` — Overlay z-[60], Content z-[70]. Für Dialoge die
 *     über einem schon offenen Dialog liegen (Lösch-Bestätigung in
 *     ContactDetailModal über dem Kontakt-Modal).
 *   - `layer="call"` — Content z-[110], over the call window (z-[100]). Every
 *     sheet opened from a running call takes it (6963): `stacked` lies behind
 *     the call, unseen, and still blocks its buttons. The veil stays under the
 *     call window, so the call is seen undimmed above the sheet; a tap beside
 *     the sheet still closes it. A menu inside such a sheet needs z-[111].
 *
 * `Dialog.Title`, `Dialog.Description` und `Dialog.Close` gibt es hier als
 * eigene Bausteine ({@link DialogTitle}, {@link DialogDescription},
 * {@link DialogClose} und ihre Warn-Dialog-Geschwister), damit der Caller nur
 * eine Import-Quelle braucht. Der Container vom Wrapper kommt — der Inhalt
 * (Header, Body, Footer) bleibt freie Komposition.
 *
 * **Eigenbau, keine fremde Grundlage.** Überlagerung, Fokus-Falle, Esc-Kette
 * und Fokus-Rückgabe stehen in `ui/overlay.tsx` und werden mit dem Menü
 * (0.1.33) geteilt.
 *
 * **Bildschirm-Tastatur (1043a).** Jede Fläche hier ist `position: fixed` und
 * bezieht sich damit auf die *Layout*-Fläche — die verkleinert die Tastatur aber
 * nicht, sie legt sich darüber. Ohne Gegenrechnung sitzt ein Blatt weiter am
 * unteren Rand, also hinter der Tastatur, und wer tippt sieht nichts davon.
 * Darum zieht jede Variante `--kb-inset` ab: die unten klebenden Blätter am
 * `bottom`, die zentrierten Karten an ihrem Mittelpunkt, und alle an ihrer
 * Höhen-Deckelung. Der Wert kommt aus `app/lib/keyboard-inset.ts` und ist 0,
 * solange keine Tastatur offen ist — ohne Tastatur ändert sich also nichts.
 */
import * as React from 'react';
import { Trash2, Undo2, X as XIcon } from 'lucide-react';
import { createPortal } from 'react-dom';
import { OverCallContext } from '@/app/components/ui/call-cover';
import { ColumnWindowContext } from '../column-slot';

import { useTranslation } from '@/i18n/react';
import LiveRegion from '../LiveRegion';
import InlineError from '../InlineError';
import { keepSwipesInWindow } from '@/app/lib/window-swipe';
import { cn } from './utils';
import {
  composeHandlers,
  focusableIn,
  mergeRefs,
  useAriaHideOutside,
  useBlockOutsidePointerEvents,
  useOverlayHost,
  useOverlayLayer,
  usePresence,
  useReturnFocus,
} from './overlay';

/** Exportiert, damit ein Dialog, der einen anderen öffnet, die Ebene durchreichen kann. */
/** `top` (7136): the banner row's own list — above whatever is open, the row lies above it all, too. */
export type Layer = 'base' | 'stacked' | 'call' | 'top';
type Size = 'sm' | 'md' | 'lg' | 'xl';

/**
 * Der EINE Schleier hinter jedem Overlay (0.1.8). Exportiert, damit die wenigen
 * von Hand gebauten Motion-Overlays (Kalender-Dialoge) denselben Wert ziehen,
 * statt ihn je Stelle neu hinzuschreiben — vorher stand dort mal `bg-black/60`,
 * mal `bg-black/70`. Schwarz ist hier kein „harter Farbwert wider die Rollen",
 * sondern der Schleier selbst: er wirkt in beiden Themes gleich.
 */
export const OVERLAY_BG = 'bg-black/70 backdrop-blur-sm';
const OVERLAY_ANIM = 'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0';
const CENTER_ANIM = 'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95 duration-200';
const SHEET_ANIM = 'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom duration-300';
const ADAPTIVE_ANIM = 'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom duration-300';
// Aufgabe 434c: Dialog-Fläche auf Farb-Rollen (surface/line/fg). Das Overlay
// bleibt ein schwarzer Schleier — der wirkt in beiden Themes.
const CARD_BASE = 'bg-surface border border-line shadow-2xl text-fg focus:outline-none';

/**
 * Der Rand eines Blattes/Dialogs — dieselben drei Stufen wie überall (0.1.50).
 *
 * Ein Blatt ist auf dem Handy volle Breite und steht damit in derselben Flucht
 * wie die Seite darunter; es ist keine eigene Welt. Vorher waren die Stufen
 * 0 / 16 / 24 px und damit **zwei weitere Zahlen für dieselbe Sache** — jetzt
 * 0 / 12 / 16, also `FLUSH_EDGE` / 12 px (die Kartenkante) / `SCREEN_EDGE` aus `AppHeader`.
 *
 * Warum hier die Werte nochmal stehen und nicht die Konstanten importiert
 * werden: die drei dort sind **waagerecht** (`px-*`), der Dialog polstert aber
 * rundum (`p-*`) — importieren ginge nur für den waagerechten Anteil und würde
 * dafür die `ui/`-Grundschicht von einem zusammengesetzten Bauteil (`AppHeader`)
 * abhängig machen. Die Kopplung ist darum sprachlich, nicht technisch:
 * **ändert sich eine Stufe in 0.1.50, ändert sie sich hier mit** — und die
 * rem-Werte im Safe-Area-`calc()` weiter unten gehören dazu.
 */
const DIALOG_PAD_COMPACT = 'p-3';
const DIALOG_PAD_DEFAULT = 'p-4';

/**
 * Die Klassen zur Bildschirm-Tastatur (1043a) — als benannte Tokens, damit die
 * lange `calc()`-Schreibweise nicht sechsmal wörtlich in der Datei steht.
 *
 * Die Klassennamen stehen trotzdem **wörtlich** hier drin: Tailwind liest den
 * Quelltext und baut nur, was es dort buchstäblich findet — zusammengesetzt
 * entstünde die Regel nie.
 *
 *   `FIXED_SHEET_*` — unten klebendes Blatt: Unterkante auf die Tastatur legen.
 *   `KB_CENTER_SM`  — ab `sm:` zentriert (AdaptiveSheet): in die Mitte der
 *                     sichtbaren Fläche, also um die halbe Tastatur hoch.
 *   `FIXED_CENTER`  — dasselbe für die immer zentrierten Karten.
 *   `SCREEN_CAP_*`  — Höhen-Deckel in jedem der drei, immer als letzte Klasse. Ohne ihn bliebe das Blatt
 *                     so hoch wie vorher und ragte oben aus dem Bild, sobald es
 *                     nach oben rückt.
 *
 * Der Deckel hat eine **Untergrenze von 6rem**, und die ist kein Zierrat: bliebe
 * vom Bild weniger übrig als die Tastatur hoch ist (querliegendes Handy, sehr
 * kleiner Bildschirm), rechnete `calc()` ins Minus — und eine negative
 * `max-height` klemmt der Browser auf 0. Das Blatt wäre dann nicht eng, sondern
 * WEG. Mit der Grenze bleibt ein rollender Streifen über der Tastatur stehen.
 */
/*
 * 1966af: Oben endet die sichtbare Fläche am Hinweis „Nachrichten kommen gerade
 * nicht an" (`--banner-row-bottom`, `app/lib/banner-row-inset.ts`), wie sie
 * unten an der Tastatur endet — ohne Hinweis 0. Die Mitte der Karten liegt darum
 * in der Mitte zwischen beiden, und der Deckel zieht beide ab. Die festen
 * Positionen stehen als EIN Stück (`fixed` samt Kante und Deckel), damit
 * eine Quelltext-Prüfung jede `fixed`-Fläche an ihrer Stelle ganz sieht (der
 * Smoke dazu fiel im Schnitt 2870a69d).
 */
/*
 * 5137: Centred WITHOUT a transform. The card spans the visible strip
 * (`top` = hint row, `bottom` = keyboard, `inset-x-0`), takes its own content
 * height (`h-fit`, capped by `max-h`) and auto margins put it in the middle —
 * the same spot the old `top: 50% …` + `translate(-50%,-50%)` gave. The
 * static translate made WebKit's accessibility frames of rows inside the
 * card's scrolling list wrong (Mac test app, 5112: every row reported the
 * union of its true box and that box shifted by half the card), so VoiceOver
 * and the test hand hit the wrong spot. The open animations still use
 * transforms, but only while they run.
 */
const KB_CENTER_SM = 'sm:top-[var(--visible-top,0px)] sm:my-auto sm:mx-auto sm:h-fit';
/*
 * 5434: a `flex-1` child (the scrolling list of a `flex flex-col` card) takes
 * `flex-basis: 0%`. WebKitGTK (Linux app) sizes an `h-fit` card from that basis,
 * so the card shrank to its title and the list to 0 px. With `auto` the basis is
 * the content, as every other engine already measures it; the `max-h` cap still
 * shrinks the list (a scroll container may shrink to 0).
 */
const FLEX_FILL_CONTENT = '[&>.flex-1]:basis-auto';
/*
 * 6882: The height cap comes LAST in every variant, after the caller's classes.
 * `cn` keeps only the last `max-h-*`: a caller's `max-h-[80vh]` used to replace
 * the cap and with it the keyboard, so with the keyboard open the card grew past
 * the top of the screen (weather city search: field and cross out of reach). A
 * window that wants to be lower sets `[--sheet-max:80vh]`.
 *
 * 6882e: The wish and the free area are two limits, the lower one holds. The free
 * area is what keyboard and hint row leave, less 0.5rem of air. Taking keyboard and
 * row off the WISH counted its margin (20 % of the whole screen at 80vh) a second
 * time: on an iPhone SE only the 6rem floor was left and no hit was visible.
 * `100%` is the area `top`/`bottom` count in (`100vh` is taller in Safari). Where no
 * hint row stands, the status bar is kept free; twice, because the card is centred.
 */
/** Immer zentrierte Karte. */
const FIXED_CENTER =
  'fixed inset-x-0 mx-auto top-[var(--visible-top,0px)] bottom-[var(--kb-inset,0px)] my-auto h-fit';
/** Unten klebendes Blatt, bis 92 % hoch. */
const FIXED_SHEET_92 =
  'fixed inset-x-0 bottom-[var(--kb-inset,0px)]';
const SCREEN_CAP_92 = 'max-h-[max(6rem,min(var(--sheet-max,92vh),calc(100%_-_var(--kb-inset,0px)_-_var(--visible-top,0px)_-_0.5rem_-_2*max(0px,env(safe-area-inset-top,0px)_-_var(--visible-top,0px)))))]';
/** Unten klebendes Blatt, bis 90 % hoch (ab `sm:` zentriert). */
const FIXED_SHEET_90 =
  'fixed inset-x-0 bottom-[var(--kb-inset,0px)]';
const SCREEN_CAP_90 = 'max-h-[max(6rem,min(var(--sheet-max,90vh),calc(100%_-_var(--kb-inset,0px)_-_var(--visible-top,0px)_-_0.5rem_-_2*max(0px,env(safe-area-inset-top,0px)_-_var(--visible-top,0px)))))]';

const SIZE_MAX_WIDTH: Record<Size, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
};
const SIZE_MAX_WIDTH_SM: Record<Size, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-xl',
};

function overlayZ(layer: Layer): string {
  if (layer === 'top') return 'z-[105]';
  return layer === 'base' ? 'z-40' : 'z-[60]';
}
function contentZ(layer: Layer): string {
  if (layer === 'call' || layer === 'top') return 'z-[110]';
  return layer === 'stacked' ? 'z-[70]' : 'z-50';
}

// ------------------------------------------------------------ Dialog-Rumpf -

interface DialogContextValue {
  /** Id des Titels — die Fläche zeigt mit `aria-labelledby` darauf. */
  titleId: string;
  /** Id der Beschreibung — `aria-describedby`. */
  descriptionId: string;
  setLabelled: (value: boolean) => void;
  setDescribed: (value: boolean) => void;
  /** Schließen von innen heraus (Schließen-Kreuz, Abbrechen, Bestätigen). */
  close: () => void;
  /** Der „Abbrechen"-Knopf eines Warn-Dialogs — er steht beim Öffnen scharf. */
  cancelRef: React.MutableRefObject<HTMLElement | null>;
}

const DialogContext = React.createContext<DialogContextValue | null>(null);

/** 6942: true inside a window that is fading out — a window opened from it goes with it. */
const ClosingContext = React.createContext(false);

/** A window on its way out takes no more taps: its buttons still carry the old action. */
const swallowClick = (event: React.MouseEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

interface DialogShellProps {
  open: boolean;
  onClose: () => void;
  /** Esc schließt. */
  escapable: boolean;
  /** Ein Druck neben die Fläche schließt. */
  outsideClosable: boolean;
  /** `alertdialog` statt `dialog` — Warn-Dialog mit „Abbrechen" im Fokus. */
  alert?: boolean;
  layer: Layer;
  ariaLabel?: string;
  /** Klassen der Fläche (Größe, Rundung, Abstände, Animation). */
  contentClassName: string;
  /** 4873: the inner padding when the window stands as a column (the variant's own). */
  columnPadClassName?: string;
  children: React.ReactNode;
}

/** 6766: a window of the running call belongs to it, wherever it is rendered — with all it opens. */
function DialogShell(props: DialogShellProps): JSX.Element {
  const ofTheCall = React.useContext(OverCallContext) || props.layer === 'call';
  const goesWithParent = React.useContext(ClosingContext);
  const open = props.open && !goesWithParent;
  return <OverCallContext.Provider value={ofTheCall}><DialogBody {...props} open={open} /></OverCallContext.Provider>;
}

/**
 * Der gemeinsame Rumpf aller Dialoge: Portal-Ebene, Schleier, Fläche,
 * Fokus-Falle, Esc, Fokus-Rückgabe und die Aria-Verdrahtung von Titel und
 * Beschreibung. Die einzelnen Varianten geben nur ihre Klassen dazu.
 */
function DialogBody(props: DialogShellProps): JSX.Element | null {
  const { open, onClose, escapable, outsideClosable, alert, layer, ariaLabel, contentClassName, columnPadClassName = DIALOG_PAD_DEFAULT, children } = props;

  // 4873 (0.1.120): standing as a column of the frame — rendered in place.
  // A warning (`alert`) asks about the window and stays a dialog over it.
  const asColumn = React.useContext(ColumnWindowContext) && !alert;
  const overlayOpen = open && !asColumn;
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const [content, setContent] = React.useState<HTMLDivElement | null>(null);
  const setContentNode = React.useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    setContent(node);
  }, []);

  // Beim Schließen bleibt die Fläche stehen, bis ihre Ausblendung durch ist.
  const mounted = usePresence(open, contentRef);
  const host = useOverlayHost(mounted && !asColumn);

  // 6942: while it fades out the window keeps the picture it closed with. The caller
  // has usually reset its state by then (busy off, the chosen entry gone), and the
  // question or an empty card flashed up for the length of the fade.
  const lastOpen = React.useRef<React.ReactNode>(children);
  React.useLayoutEffect(() => {
    if (open) lastOpen.current = children;
    else if (!mounted) lastOpen.current = null;
  }, [open, mounted, children]);
  const shown = open ? children : lastOpen.current;

  // 6882: with the keyboard open a swipe in the window or beside it must not push
  // the whole page (and the window with it) off the top of the screen.
  const veilRef = React.useRef<HTMLDivElement | null>(null);
  const veilPressed = React.useRef(false);
  React.useEffect(() => {
    if (!content || asColumn) return;
    const undo = [content, veilRef.current].map((el) => (el ? keepSwipesInWindow(el) : null));
    return () => undo.forEach((fn) => fn?.());
  }, [content, asColumn]);
  const state = open ? 'open' : 'closed';

  const titleId = React.useId();
  const descriptionId = React.useId();
  const [labelled, setLabelled] = React.useState(false);
  const [described, setDescribed] = React.useState(false);
  const cancelRef = React.useRef<HTMLElement | null>(null);

  useAriaHideOutside(host, overlayOpen);
  useBlockOutsidePointerEvents(host, overlayOpen);
  useOverlayLayer(overlayOpen, {
    trap: true,
    container: () => contentRef.current,
    // Kein Esc-Ausgang heißt: die Taste bleibt hier stehen. Sie darf NICHT an
    // den Dialog darunter durchfallen — sonst schlösse Esc in einem
    // nicht-schließbaren Dialog den, aus dem er aufgegangen ist.
    onEscape: escapable ? onClose : null,
  });
  useReturnFocus(overlayOpen);

  // Beim Öffnen scharf stellen: im Warn-Dialog „Abbrechen" (der harmlose
  // Ausgang), sonst das erste Bedienelement — und wenn es keines gibt, die
  // Fläche selbst, damit Esc und Tab überhaupt ankommen.
  React.useEffect(() => {
    if (!open || !content) return;
    const target = (alert ? cancelRef.current : null) ?? focusableIn(content)[0] ?? content;
    target.focus({ preventScroll: true });
  }, [open, content, alert]);

  const context = React.useMemo<DialogContextValue>(
    () => ({ titleId, descriptionId, setLabelled, setDescribed, close: onClose, cancelRef }),
    [titleId, descriptionId, onClose],
  );

  if (asColumn) {
    if (!open) return null;
    return (
      <ColumnWindowContext.Provider value={false}>
        <DialogContext.Provider value={context}>
          <div
            ref={setContentNode}
            role="region"
            tabIndex={-1}
            aria-label={ariaLabel}
            aria-labelledby={labelled ? titleId : undefined}
            aria-describedby={described ? descriptionId : undefined}
            data-column-window=""
            className={cn('h-full min-h-0 overflow-y-auto bg-background text-fg focus:outline-none', columnPadClassName)}
          >
            {children}
          </div>
        </DialogContext.Provider>
      </ColumnWindowContext.Provider>
    );
  }

  if (!mounted || !host) return null;

  return createPortal(
    <DialogContext.Provider value={context}>
      <div
        ref={veilRef}
        data-state={state}
        className={cn('inset-visible', OVERLAY_BG, overlayZ(layer), OVERLAY_ANIM)}
        // 6882p: a TAP beside the window closes it, not the mere touch — a swipe that
        // starts there used to close it too. The tap must have begun here: the click
        // that opened the window may still land on the veil.
        onPointerDown={() => {
          veilPressed.current = true;
        }}
        onClick={() => {
          if (veilPressed.current && outsideClosable) onClose();
          veilPressed.current = false;
        }}
      />
      {/* Kein Ansage-Bereich nötig (0.1.64): `dialog`/`alertdialog` ist keine Live-Region —
          angesagt wird der Dialog, weil der Fokus beim Öffnen hineinwandert (s. oben). */}
      <div
        ref={setContentNode}
        role={alert ? 'alertdialog' : 'dialog'}
        tabIndex={-1}
        data-state={state}
        aria-label={ariaLabel}
        aria-labelledby={labelled ? titleId : undefined}
        aria-describedby={described ? descriptionId : undefined}
        className={contentClassName}
        onClickCapture={open ? undefined : swallowClick}
      >
        <ClosingContext.Provider value={!open}>{shown}</ClosingContext.Provider>
      </div>
    </DialogContext.Provider>,
    host,
  );
}

function useDialogContext(): DialogContextValue | null {
  return React.useContext(DialogContext);
}

// ----------------------------------------------------------------- Dialog -

export interface CenteredDialogProps {
  open: boolean;
  onClose: () => void;
  /** Schließen über Esc/Outside-Klick erlauben (Default: ja). */
  dismissable?: boolean;
  /** Maximale Breite (sm=384, md=448, lg=512, xl=576). Default `md`. */
  size?: Size;
  /** z-Index-Schicht — `stacked` für Dialoge über anderen Dialogen. */
  layer?: Layer;
  /** Eck-Radius (default `2xl`). 3xl für „weichere" Mobile-Modals. */
  radius?: '2xl' | '3xl';
  /** Innenabstand. Default `p-6`. `none` für eigene Header-Strukturen. */
  padding?: 'default' | 'compact' | 'none';
  /** Aria-Label, wenn Titel nicht sichtbar ist. */
  ariaLabel?: string;
  /** Optional eigene Klassen für den Content-Container. */
  className?: string;
  children: React.ReactNode;
}

/**
 * Zentrierte Karte in Bildschirm-Mitte. Mehrfach-Default für Form-Modals.
 */
export function CenteredDialog(props: CenteredDialogProps): JSX.Element {
  const {
    open, onClose,
    dismissable = true,
    size = 'md',
    layer = 'base',
    radius = '2xl',
    padding = 'default',
    ariaLabel,
    className,
    children,
  } = props;

  const padCls = padding === 'none' ? '' : padding === 'compact' ? DIALOG_PAD_COMPACT : DIALOG_PAD_DEFAULT;
  const radiusCls = radius === '3xl' ? 'rounded-3xl' : 'rounded-2xl';

  return (
    <DialogShell
      open={open}
      onClose={onClose}
      escapable={dismissable}
      outsideClosable={dismissable}
      layer={layer}
      ariaLabel={ariaLabel}
      columnPadClassName={padCls}
      contentClassName={cn(
        FIXED_CENTER,
        contentZ(layer),
        FLEX_FILL_CONTENT,
        'w-[92vw]',
        SIZE_MAX_WIDTH[size],
        'overflow-y-auto',
        CARD_BASE,
        radiusCls,
        padCls,
        CENTER_ANIM,
        className,
        SCREEN_CAP_90,
      )}
    >
      {children}
    </DialogShell>
  );
}

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  dismissable?: boolean;
  layer?: Layer;
  /** Aria-Label, wenn Titel nicht sichtbar ist. */
  ariaLabel?: string;
  /** Optional eigene Klassen. */
  className?: string;
  /** Drag-Handle oben anzeigen (Default: ja). */
  showDragHandle?: boolean;
  children: React.ReactNode;
}

/**
 * Bottom-Sheet — kommt von unten und bleibt unten. Für Mobile-Flows.
 *
 * Das Blatt ist auf 92 % der Fensterhöhe gedeckelt (abzüglich der Tastatur,
 * siehe oben) und **rollt**, sobald sein
 * Inhalt darüber hinauswächst — wie CenteredDialog, AdaptiveSheet und
 * CenteredAlertDialog, die alle schon `max-h-… overflow-y-auto` tragen. Ohne das
 * Rollen war der Deckel eine Abschneide-Kante: was nicht mehr in die 92 % passte,
 * lag unterhalb des Fensterrands und war weder zu sehen noch zu erreichen — es
 * gab nichts, was dorthin hätte rollen können. Getroffen hat es zuerst den
 * untersten Knopf, also überall genau die Haupt-Aktion („Weiter zum Support" im
 * Melde-Blatt an der AL-ID, Support #100: auf 320 × 568 lag er 126 px unter dem
 * Rand, auf 375 × 667 endete er 0,6 px darüber — sichtbar nur aus Zufall).
 *
 * `flex flex-col` bleibt: Blätter mit eigenem Kopf und eigener Roll-Fläche
 * (`flex-1 overflow-y-auto`, z.B. TaskEditorModal, IcsImportModal) füllen die
 * Höhe genau aus, ihr Inhalt rollt weiter innen und dieses äußere Rollen springt
 * dort nie an.
 */
export function BottomSheet(props: BottomSheetProps): JSX.Element {
  const {
    open, onClose,
    dismissable = true,
    layer = 'base',
    ariaLabel,
    className,
    showDragHandle = true,
    children,
  } = props;

  return (
    <DialogShell
      open={open}
      onClose={onClose}
      escapable={dismissable}
      outsideClosable={dismissable}
      layer={layer}
      ariaLabel={ariaLabel}
      contentClassName={cn(
        FIXED_SHEET_92,
        contentZ(layer),
        'flex flex-col overflow-y-auto',
        CARD_BASE,
        'rounded-t-2xl border-t',
        // 501a: Safe-Area unten — das Sheet sitzt am unteren Rand, dort wo die
        // System-Navigationsleiste liegt. Inneren Abstand reservieren, damit der
        // letzte Inhalt (meist Aktions-Knöpfe) nicht unter die Leiste rutscht.
        'pb-[env(safe-area-inset-bottom)]',
        SHEET_ANIM,
        className,
        SCREEN_CAP_92,
      )}
    >
      {showDragHandle && (
        <div className="flex justify-center pt-3 pb-1" aria-hidden="true">
          <div className="w-10 h-1 bg-line rounded-full" />
        </div>
      )}
      {children}
    </DialogShell>
  );
}

export interface AdaptiveSheetProps {
  open: boolean;
  onClose: () => void;
  dismissable?: boolean;
  layer?: Layer;
  /** Maximale Breite ab `sm:`. Default `lg`. */
  size?: Size;
  /** Aria-Label, wenn Titel nicht sichtbar ist. */
  ariaLabel?: string;
  /** Innenabstand. Default `p-6`. */
  padding?: 'default' | 'compact' | 'none';
  /** Optional eigene Klassen. */
  className?: string;
  children: React.ReactNode;
}

/**
 * Adaptive Sheet — Bottom-Sheet auf Mobile, zentrierte Karte ab `sm:`.
 * Für Sheets die auf Desktop besser zentriert lesen.
 */
export function AdaptiveSheet(props: AdaptiveSheetProps): JSX.Element {
  const {
    open, onClose,
    dismissable = true,
    layer = 'base',
    size = 'lg',
    ariaLabel,
    padding = 'default',
    className,
    children,
  } = props;

  const padCls = padding === 'none' ? '' : padding === 'compact' ? DIALOG_PAD_COMPACT : DIALOG_PAD_DEFAULT;
  // 501a: Safe-Area unten — auf Mobile sitzt das Sheet am unteren Rand (System-
  // Navigationsleiste). Bottom-Padding = Grund-Abstand + System-Streifen, damit
  // der untere Inhalt frei bleibt; auf Web/Desktop ist der Inset 0 → nur der
  // Grund-Abstand. Ab `sm:` ist das Sheet zentriert, der Wert schadet dort nicht.
  // Die Grund-Abstände sind die Stufen oben in rem: 0,75rem = 12 px, 1rem = 16 px.
  // Wer die Stufen ändert, ändert sie HIER MIT — sonst steht unten ein anderer
  // Abstand als an den drei anderen Seiten.
  const safeBottomCls =
    padding === 'none'
      ? 'pb-[env(safe-area-inset-bottom)]'
      : padding === 'compact'
        ? 'pb-[calc(0.75rem_+_env(safe-area-inset-bottom))]'
        : 'pb-[calc(1rem_+_env(safe-area-inset-bottom))]';

  return (
    <DialogShell
      open={open}
      onClose={onClose}
      escapable={dismissable}
      outsideClosable={dismissable}
      layer={layer}
      ariaLabel={ariaLabel}
      contentClassName={cn(
        FIXED_SHEET_90,
        contentZ(layer),
        'overflow-y-auto',
        CARD_BASE,
        'rounded-t-2xl border-t',
        padCls,
        safeBottomCls,
        // 5137: centred by insets + auto margins, no translate (see FIXED_CENTER).
        // `inset-x-0` and `bottom` = keyboard come from FIXED_SHEET_90.
        KB_CENTER_SM,
        FLEX_FILL_CONTENT,
        'sm:w-[92vw]',
        SIZE_MAX_WIDTH_SM[size],
        'sm:rounded-2xl sm:border',
        ADAPTIVE_ANIM,
        className,
        SCREEN_CAP_90,
      )}
    >
      {children}
    </DialogShell>
  );
}

// ------------------------------------------------------- FullScreenDialog -

export interface FullScreenDialogProps {
  open: boolean;
  onClose: () => void;
  dismissable?: boolean;
  layer?: Layer;
  /** Aria-Label, falls kein sichtbarer Titel gesetzt ist. */
  ariaLabel?: string;
  /** Sichtbarer Kopf-Titel (links neben dem Schließen-Knopf). */
  title?: React.ReactNode;
  /** Optionale Aktion rechts im Kopf (z.B. ein Speichern-Knopf). */
  headerAction?: React.ReactNode;
  /** Innenabstand des scrollbaren Body. Default `default` (großzügig). */
  padding?: 'default' | 'compact' | 'none';
  /** Optional eigene Klassen für den Body-Container. */
  className?: string;
  /**
   * `white` (0.1.103 Vorzeige-Ansicht): die ganze Seite weiß mit dunkler Schrift,
   * unabhängig vom Theme — ein Scanner liest dunkel auf hell. Vorgabe `theme`.
   */
  surface?: 'theme' | 'white';
  children: React.ReactNode;
}

/**
 * Vollbild-Seite als Dialog — deckt den ganzen Bildschirm ab (kein Overlay-Popup,
 * kein Bottom-Sheet), mit festem Kopf (Schließen-Knopf + Titel + optionale Aktion)
 * und scrollbarem Body. Für lange Formulare/Flows, die auf Mobile als eigene Seite
 * statt als hochschiebendes Sheet gehören (EventFormModal — Termin bearbeiten,
 * Support #66).
 *
 * Safe-Area: Die Fläche blutet randlos bis an die Bildschirmkanten (Hintergrund
 * unter Status-/Navigationsleiste), aber der *Inhalt* wird eingerückt — der Kopf um
 * den oberen Inset (Statusleiste/Kamera), der Body um Seiten- und unteren Inset
 * (System-Navigationsleiste). So überlappt nie ein Knopf die Handy-Leiste. Auf
 * Web/Desktop sind alle Insets 0 → nur die Grund-Abstände.
 */
export function FullScreenDialog(props: FullScreenDialogProps): JSX.Element {
  const {
    open, onClose,
    dismissable = true,
    layer = 'base',
    ariaLabel,
    title,
    headerAction,
    padding = 'default',
    className,
    surface = 'theme',
    children,
  } = props;
  const { t } = useTranslation();
  const white = surface === 'white';

  const bodyPad =
    padding === 'none'
      ? 'pb-[env(safe-area-inset-bottom)]'
      : padding === 'compact'
        ? 'px-3 pt-3 pb-[calc(0.75rem_+_env(safe-area-inset-bottom))]'
        : 'px-4 pt-4 pb-[calc(1rem_+_env(safe-area-inset-bottom))]';

  return (
    <DialogShell
      open={open}
      onClose={onClose}
      escapable={dismissable}
      outsideClosable={dismissable}
      layer={layer}
      ariaLabel={title == null ? ariaLabel : undefined}
      // 4873o: as a column it brings its own head and scrolling body — and its
      // own surface (a card shown white stays white in the dark theme, 4873az).
      columnPadClassName={cn('flex flex-col overflow-hidden', white && 'bg-white text-[#111827]')}
      contentClassName={cn(
        // 1043a: `inset-visible` statt `inset-0` — die Seite endet an der
        // Tastatur. Der rollende Rumpf darunter wird dadurch kürzer, statt unter
        // ihr zu verschwinden; der feste Kopf bleibt oben stehen.
        'inset-visible',
        contentZ(layer),
        white ? 'flex flex-col bg-white text-[#111827] focus:outline-none' : 'flex flex-col bg-surface text-fg focus:outline-none',
        // Seiten-Insets zentral: der Kopf trägt den oberen, der Body den unteren.
        'ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)]',
        SHEET_ANIM,
      )}
    >
      {/* Kopf — oberer Safe-Area-Inset, damit der Titel nicht unter die Statusleiste rutscht. */}
      <div className={cn('shrink-0 border-b pt-[env(safe-area-inset-top)]', white ? 'border-black/10' : 'border-line')}>
        <div className="mx-auto flex w-full max-w-lg items-center gap-2 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className={cn(
              'min-h-[44px] min-w-[44px] -ms-2 flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
              white ? 'text-[#111827] hover:bg-black/5' : 'text-fg hover:bg-surface-2',
            )}
          >
            <XIcon size={20} aria-hidden="true" />
          </button>
          {title != null ? (
            <DialogTitle className="flex-1 truncate text-lg font-bold">{title}</DialogTitle>
          ) : (
            <DialogTitle className="sr-only">{ariaLabel ?? ''}</DialogTitle>
          )}
          {headerAction != null && <div className="shrink-0">{headerAction}</div>}
        </div>
      </div>
      {/* Body — scrollbar, unterer + seitlicher Safe-Area-Inset über bodyPad. */}
      <div className="flex-1 overflow-y-auto">
        <div className={cn('mx-auto w-full max-w-lg', bodyPad, className)}>
          {children}
        </div>
      </div>
    </DialogShell>
  );
}

// ------------------------------------------------------------ AlertDialog -

export interface CenteredAlertDialogProps {
  /** Kontrolliert geöffnet? Lass weg für uncontrolled-Variante mit `trigger`. */
  open?: boolean;
  /** Nur in controlled-Variante. */
  onOpenChange?: (open: boolean) => void;
  /** Optionaler Trigger — wird als Sibling zum Portal gerendert. Für
   *  uncontrolled-Variante: hier den Knopf reinpacken, der den Dialog
   *  öffnet. Lass `open`/`onOpenChange` weg, wenn `trigger` benutzt wird. */
  trigger?: React.ReactNode;
  /** Maximale Breite. Default `sm`. */
  size?: Size;
  layer?: Layer;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * AlertDialog-Variante des CenteredDialog — kein Schließen per Klick daneben,
 * Fokus-Falle, „Abbrechen" steht beim Öffnen scharf. Für blockierende
 * Ja/Nein-Bestätigungen. Esc schließt (auf dem Handy gibt es die Taste nicht,
 * darum braucht so ein Dialog immer einen sichtbaren Ausgang).
 *
 * Zwei Modi:
 *  - **Controlled**: `open` + `onOpenChange` setzen, kein `trigger`.
 *  - **Uncontrolled**: `trigger` setzen, `open`/`onOpenChange` weglassen.
 *    Der Baustein verwaltet den offen-Zustand dann pro Instanz. Praktisch in
 *    Listen, wo jeder Eintrag seinen eigenen Bestätigungs-Dialog hat.
 */
export function CenteredAlertDialog(props: CenteredAlertDialogProps): JSX.Element {
  const {
    open, onOpenChange,
    trigger,
    size = 'sm',
    layer = 'base',
    ariaLabel,
    className,
    children,
  } = props;

  const [selfOpen, setSelfOpen] = React.useState(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : selfOpen;

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (controlled) onOpenChange?.(next);
      else setSelfOpen(next);
    },
    [controlled, onOpenChange],
  );
  const close = React.useCallback(() => setOpen(false), [setOpen]);

  const triggerNode = React.isValidElement(trigger)
    ? React.cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
        onClick: composeHandlers(
          (trigger as React.ReactElement<Record<string, unknown>>).props.onClick as
            | ((event: React.MouseEvent) => void)
            | undefined,
          () => setOpen(true),
        ),
      } as Record<string, unknown>)
    : trigger;

  return (
    <>
      {triggerNode}
      <DialogShell
        open={isOpen}
        onClose={close}
        escapable
        outsideClosable={false}
        alert
        layer={layer}
        ariaLabel={ariaLabel}
        contentClassName={cn(
          FIXED_CENTER,
          contentZ(layer),
          FLEX_FILL_CONTENT,
          'w-[92vw]',
          SIZE_MAX_WIDTH[size],
          'overflow-y-auto',
          CARD_BASE,
          // Kein `padding`-Prop hier — der Warn-Dialog hat immer die Rand-Stufe.
          // Stand vorher hart auf `p-6` und wäre bei der Umstellung auf 0.1.50
          // als einziger Dialog auf 24 px zurückgeblieben.
          'rounded-2xl',
          DIALOG_PAD_DEFAULT,
          CENTER_ANIM,
          className,
          SCREEN_CAP_90,
        )}
      >
        {children}
      </DialogShell>
    </>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Text für den Bestätigen-Knopf. */
  confirmLabel: string;
  /** Text für den Abbrechen-Knopf. Default „Abbrechen". */
  cancelLabel?: string;
  /**
   * Variant des Bestätigen-Knopfs. `destructive` = rot, eine Stufe — für
   * Gefährliches, das nichts löscht (ID wechseln, verstecken). `delete` = rot
   * UND zweistufig: JEDE Lösch-, Entfernen-, Verlassen-, Leeren-Frage (0.1.8,
   * 3276). Der rote Knopf löscht dort noch nicht, er dreht dasselbe Fenster
   * auf Stufe 2 „Bist du sicher?".
   */
  variant?: 'default' | 'destructive' | 'delete';
  /** Stufe 2 (nur `delete`): Titel. Default „Bist du sicher?". */
  finalTitle?: React.ReactNode;
  /**
   * Stufe 2 (nur `delete`): EIN Satz, was danach weg ist. Default
   * „Das lässt sich nicht rückgängig machen."
   */
  finalDescription?: React.ReactNode;
  /**
   * Stufe 2 (nur `delete`): Text des roten Knopfs. Default „Ja, " vor
   * `confirmLabel` — ein einzelnes Wort klein („Löschen" → „Ja, löschen"),
   * mehrere Wörter so wie sie stehen („Profil löschen" → „Ja, Profil löschen").
   */
  finalLabel?: string;
  /** Bestätigen ist gerade gesperrt (z.B. weil Backend lädt). */
  busy?: boolean;
  /**
   * Schließt der Bestätigen-Knopf den Dialog selbst? Default ja. `false` für
   * Löschen, die erst noch laufen und scheitern können: dann schließt der
   * Aufrufer nach dem Erfolg selbst, und ein Fehler steht in `error`.
   */
  closeOnConfirm?: boolean;
  /**
   * Absage der Bestätigung als Satz — steht als `InlineError` (0.1.56) unter
   * dem Text, dessen Ansage-Rahmen ab dem Öffnen dasteht (0.1.64), in beiden
   * Stufen. `null` = keine.
   */
  error?: string | null;
  /**
   * Nur der Bestätigen-Knopf ist gesperrt (z.B. Gerät nicht bestätigt) —
   * anders als `busy` bleibt „Abbrechen" frei. Den Grund sagt der Aufrufer im
   * Inhalt (`children`).
   */
  confirmDisabled?: boolean;
  /** Wird gerufen wenn der Nutzer bestätigt — bei `delete` erst auf Stufe 2. */
  onConfirm: () => void;
  /** Optionaler Inhalt zwischen Beschreibung und Knöpfen (nur Stufe 1). */
  children?: React.ReactNode;
  size?: Size;
  layer?: Layer;
}

const CONFIRM_BTN = 'min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50';
const CANCEL_BTN_CLS = 'bg-surface-2 text-fg hover:brightness-110 focus-visible:ring-fg-muted';
const DANGER_BTN_CLS = 'bg-danger text-danger-fg hover:brightness-110 focus-visible:ring-danger';
const SAFE_BTN_CLS = 'bg-safe text-safe-fg hover:brightness-110 focus-visible:ring-safe';
const GLYPH = 'w-4 h-4 shrink-0';

/**
 * The delete question's buttons, shared with the page form of it (5812,
 * 0.1.124 `PageDeleteQuestion`): the same base, cancel, danger and safe
 * classes, so a page asks with exactly the dialog's buttons.
 */
export const CONFIRM_BUTTON = { base: CONFIRM_BTN, cancel: CANCEL_BTN_CLS, danger: DANGER_BTN_CLS, safe: SAFE_BTN_CLS, glyph: GLYPH } as const;

/** „Löschen" → „löschen", „Profil löschen" bleibt — Hauptwörter behalten ihr Großes. */
function finalVerb(label: string): string {
  const trimmed = label.trim();
  if (/\s/.test(trimmed)) return trimmed;
  return trimmed.charAt(0).toLocaleLowerCase() + trimmed.slice(1);
}

/**
 * Standard-Bestätigungs-Dialog — Titel + Beschreibung + zwei Knöpfe.
 * Convenience-Wrapper über {@link CenteredAlertDialog}.
 *
 * **Löschen fragt zweimal, und die Knöpfe tauschen den Platz (0.1.8, Aras
 * 3217at, gebaut 3276).** Bei `delete` löscht der rote Knopf nicht, er
 * dreht DASSELBE Fenster auf Stufe 2. Dort steht „Ja, löschen" oben (rot,
 * Mülleimer) und „Abbrechen" unten — genau auf den Bildpunkten, wo eben
 * „Löschen" stand — in der Rolle `safe` (grün) mit dem Zurück-Pfeil. Ein
 * versehentlicher Doppel-Tipp bricht also ab, statt zu löschen.
 *
 * Was das trägt, steht hier im Bau, nicht in den Aufrufern:
 *   - **Eine feste Höhe über beide Stufen.** Beide Text-Stufen liegen im
 *     selben Gitter-Feld übereinander, die nicht gezeigte nur `invisible` —
 *     die Karte ist also so hoch wie die höhere der beiden und schrumpft beim
 *     Wechsel nicht. Sonst rückte der untere Knopf (zentrierte Karte!).
 *   - **Feste Knopf-Felder.** Handy: zwei Zeilen, Desktop: zwei gleich breite
 *     Spalten. Wie lang die Aufschrift ist, verschiebt die Stelle nicht.
 *   - **Ansage und Fokus.** Der Wechsel wird über eine `aria-live`-Zeile
 *     angesagt, und der Fokus steht danach auf dem unteren Knopf, der jetzt
 *     „Abbrechen" heißt — ein zweites Enter bricht ab.
 *   - **Nie Farbe allein.** Jeder Knopf der Lösch-Frage trägt Wort UND Zeichen.
 */
export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const {
    open, onOpenChange,
    title, description,
    confirmLabel,
    cancelLabel,
    variant = 'default',
    finalTitle,
    finalDescription,
    finalLabel,
    busy = false,
    closeOnConfirm = true,
    error = null,
    confirmDisabled = false,
    onConfirm,
    children,
    size = 'sm',
    layer = 'base',
  } = props;
  const { t } = useTranslation();
  const twoStage = variant === 'delete';
  const cancelText = cancelLabel ?? t('common.cancel');

  // Jedes Öffnen beginnt auf Stufe 1 — zurückgesetzt im Rendern, nicht im
  // Effekt, sonst stünde beim Öffnen einen Frame lang noch Stufe 2 da.
  const [stage, setStage] = React.useState<1 | 2>(1);
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && stage !== 1) setStage(1);
  }

  const safeRef = React.useRef<HTMLButtonElement | null>(null);
  React.useLayoutEffect(() => {
    if (stage === 2) safeRef.current?.focus();
  }, [stage]);

  const sureTitle = finalTitle ?? t('common.confirmSureTitle');
  const sureBody = finalDescription ?? t('common.confirmSureBody');
  const yesLabel = finalLabel ?? t('common.confirmYes', { action: finalVerb(confirmLabel) });

  // Der Name des Fensters und sein Satz folgen der Stufe; die andere Stufe
  // steht nur als Platzhalter für die Höhe da (unsichtbar, nicht vorgelesen).
  const stageOne = (live: boolean) => (
    <div className={cn('[grid-area:1/1]', !live && 'invisible')} aria-hidden={live ? undefined : true}>
      {live ? (
        <AlertDialogTitle className="text-lg font-bold text-fg mb-2">{title}</AlertDialogTitle>
      ) : (
        <div className="text-lg font-bold text-fg mb-2">{title}</div>
      )}
      {description != null && (live ? (
        <AlertDialogDescription className="text-sm text-fg-muted mb-5 leading-relaxed">
          {description}
        </AlertDialogDescription>
      ) : (
        <div className="text-sm text-fg-muted mb-5 leading-relaxed">{description}</div>
      ))}
      {children}
    </div>
  );
  const stageTwo = (live: boolean) => (
    <div className={cn('[grid-area:1/1]', !live && 'invisible')} aria-hidden={live ? undefined : true}>
      {live ? (
        <AlertDialogTitle className="text-lg font-bold text-fg mb-2">{sureTitle}</AlertDialogTitle>
      ) : (
        <div className="text-lg font-bold text-fg mb-2">{sureTitle}</div>
      )}
      {live ? (
        <AlertDialogDescription className="text-sm text-fg-muted mb-5 leading-relaxed">
          {sureBody}
        </AlertDialogDescription>
      ) : (
        <div className="text-sm text-fg-muted mb-5 leading-relaxed">{sureBody}</div>
      )}
    </div>
  );

  // Der Bestätigen-Knopf schließt nur, wenn der Aufrufer das so will.
  const action = (btn: React.ReactElement) => (closeOnConfirm
    ? <AlertDialogAction asChild>{btn}</AlertDialogAction>
    : btn);
  const errorFrame = <InlineError>{error}</InlineError>;

  if (!twoStage) {
    // Aufgabe 434c: Knopf-Farben aus den Rollen — Akzent (Standard) bzw. Gefahr.
    const confirmBtnCls = variant === 'destructive' ? DANGER_BTN_CLS
      : 'bg-accent text-accent-fg hover:brightness-110 focus-visible:ring-accent';
    return (
      <CenteredAlertDialog open={open} onOpenChange={onOpenChange} size={size} layer={layer}>
        <AlertDialogTitle className="text-lg font-bold text-fg mb-2">
          {title}
        </AlertDialogTitle>
        {description != null && (
          <AlertDialogDescription className="text-sm text-fg-muted mb-5 leading-relaxed">
            {description}
          </AlertDialogDescription>
        )}
        {children}
        {errorFrame}
        {/*
          Mobile-Stack-Reihenfolge richtet sich nach der Variante:
          - `destructive`: `flex-col` → Abbrechen oben, gefährlicher Knopf unten.
            Daumen landet auf Handy zuerst auf dem oberen Knopf; bei roten Aktionen
            soll das nicht die destruktive sein (Tester-Audit aus Aufgabe 1359).
          - sonst: `flex-col-reverse` → primärer Knopf oben (Standard-Stack-Reihenfolge
            für Bestätigen/Weiter, wo der Daumen den Hauptpfad treffen soll).
          Desktop (`sm:flex-row sm:justify-end`) bleibt für beide Varianten gleich:
          Abbrechen links, Aktion rechts.
        */}
        <div className={cn(
          'flex sm:flex-row sm:justify-end gap-2 mt-5',
          variant === 'destructive' ? 'flex-col' : 'flex-col-reverse',
        )}>
          <AlertDialogCancel asChild>
            <button type="button" disabled={busy} className={cn(CONFIRM_BTN, CANCEL_BTN_CLS)}>
              {cancelText}
            </button>
          </AlertDialogCancel>
          {action(
            <button
              type="button"
              disabled={busy || confirmDisabled}
              onClick={onConfirm}
              className={cn(CONFIRM_BTN, confirmBtnCls)}
            >
              {confirmLabel}
            </button>,
          )}
        </div>
      </CenteredAlertDialog>
    );
  }

  return (
    <CenteredAlertDialog open={open} onOpenChange={onOpenChange} size={size} layer={layer}>
      <div className="grid" data-confirm-stage={stage}>
        {stageOne(stage === 1)}
        {stageTwo(stage === 2)}
      </div>
      {/* Die Ansage-Zeile steht ab dem Öffnen da, nur ihr Inhalt kommt mit
          Stufe 2 (0.1.64) — höflich, damit sie die Ansage des Fokus-Knopfs
          „Abbrechen" nicht abschneidet. */}
      {errorFrame}
      <LiveRegion tone="polite" className="sr-only">
        {stage === 2 && <span>{sureTitle} {sureBody}</span>}
      </LiveRegion>
      {/*
        Feste Felder: Handy zwei Zeilen, Desktop zwei gleich breite Spalten.
        Stufe 1: Abbrechen | Löschen. Stufe 2: Ja, löschen | Abbrechen (grün).
        Das zweite Feld (unten bzw. rechts) ist die Stelle, auf der ein
        Doppel-Tipp landet — in Stufe 2 steht dort der Ausgang.
      */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-5">
        {stage === 1 ? (
          <>
            <AlertDialogCancel asChild>
              <button key="s1-cancel" type="button" disabled={busy} className={cn(CONFIRM_BTN, CANCEL_BTN_CLS)}>
                {cancelText}
              </button>
            </AlertDialogCancel>
            <button
              key="s1-delete"
              type="button"
              disabled={busy || confirmDisabled}
              onClick={() => setStage(2)}
              className={cn(CONFIRM_BTN, DANGER_BTN_CLS)}
            >
              <Trash2 className={GLYPH} aria-hidden="true" />
              {confirmLabel}
            </button>
          </>
        ) : (
          <>
            {action(
              <button
                key="s2-yes"
                type="button"
                disabled={busy || confirmDisabled}
                onClick={onConfirm}
                className={cn(CONFIRM_BTN, DANGER_BTN_CLS)}
              >
                <Trash2 className={GLYPH} aria-hidden="true" />
                {yesLabel}
              </button>,
            )}
            <AlertDialogCancel asChild>
              <button
                key="s2-cancel"
                ref={safeRef}
                type="button"
                className={cn(CONFIRM_BTN, SAFE_BTN_CLS)}
              >
                <Undo2 className={GLYPH} aria-hidden="true" />
                {cancelText}
              </button>
            </AlertDialogCancel>
          </>
        )}
      </div>
    </CenteredAlertDialog>
  );
}

// ------------------------------------------------- Titel, Text, Schließer -
// Damit Caller nur eine Import-Quelle braucht (`@/app/components/ui/AppDialog`).
// Titel und Beschreibung melden sich beim Rumpf an: nur dann zeigt die Fläche
// mit `aria-labelledby`/`aria-describedby` auf sie. Ein Verweis ins Leere wäre
// schlimmer als keiner — die Sprachausgabe liest dann gar keinen Namen vor.

type HeadingProps = React.HTMLAttributes<HTMLHeadingElement>;
type ParagraphProps = React.HTMLAttributes<HTMLParagraphElement>;

export const DialogTitle = React.forwardRef<HTMLHeadingElement, HeadingProps>(
  function DialogTitle({ children, className, ...rest }, ref) {
    const ctx = useDialogContext();
    const register = ctx?.setLabelled;
    React.useEffect(() => {
      register?.(true);
      return () => register?.(false);
    }, [register]);
    return (
      <h2 ref={ref} id={ctx?.titleId} className={cn("min-w-0 wrap-anywhere hyphens-auto", className)} {...rest}>
        {children}
      </h2>
    );
  },
);

export const DialogDescription = React.forwardRef<HTMLParagraphElement, ParagraphProps>(
  function DialogDescription({ children, ...rest }, ref) {
    const ctx = useDialogContext();
    const register = ctx?.setDescribed;
    React.useEffect(() => {
      register?.(true);
      return () => register?.(false);
    }, [register]);
    return (
      <p ref={ref} id={ctx?.descriptionId} {...rest}>
        {children}
      </p>
    );
  },
);

interface CloserProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Das Kind IST der Knopf — es bekommt nur den Schließ-Griff dazu. */
  asChild?: boolean;
  children?: React.ReactNode;
}

/**
 * Baut einen Knopf, der den Dialog schließt. `asChild` legt den Griff auf das
 * mitgegebene Element, statt einen eigenen Knopf zu bauen — so behält jede
 * Fundstelle ihre eigene Knopf-Form.
 */
function makeCloser(useCancelRef: boolean) {
  return function Closer({ asChild, children, onClick, ...rest }: CloserProps): JSX.Element {
    const ctx = useDialogContext();
    const close = () => ctx?.close();

    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<Record<string, unknown>>;
      const childRef = (child as unknown as { ref?: unknown }).ref;
      return React.cloneElement(child, {
        ...(useCancelRef && ctx
          ? { ref: mergeRefs(ctx.cancelRef, childRef as never) }
          : {}),
        onClick: composeHandlers(
          child.props.onClick as ((event: React.MouseEvent) => void) | undefined,
          close,
        ),
      } as Record<string, unknown>);
    }

    return (
      <button
        type="button"
        ref={useCancelRef && ctx ? (ctx.cancelRef as React.RefObject<HTMLButtonElement>) : undefined}
        onClick={composeHandlers(onClick as ((event: React.MouseEvent) => void) | undefined, close)}
        {...rest}
      >
        {children}
      </button>
    );
  };
}

export const DialogClose = makeCloser(false);

export const AlertDialogTitle = DialogTitle;
export const AlertDialogDescription = DialogDescription;
/** „Abbrechen" — der harmlose Ausgang, der beim Öffnen scharf steht. */
export const AlertDialogCancel = makeCloser(true);
export const AlertDialogAction = makeCloser(false);
