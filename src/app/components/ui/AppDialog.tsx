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
 * für blockierende Bestätigungen — gleiche Tokens, aber mit dem
 * AlertDialog-Primitive (keine Esc/Outside-Close, Fokus-Falle).
 *
 * z-Index-Schichten:
 *   - `layer="base"` (Default) — Overlay z-40, Content z-50.
 *   - `layer="stacked"` — Overlay z-[60], Content z-[70]. Für Dialoge die
 *     über einem schon offenen Dialog liegen (Lösch-Bestätigung in
 *     ContactDetailModal über dem Kontakt-Modal).
 *
 * Bestehende Radix-Sub-Components (`Dialog.Title`, `Dialog.Description`,
 * `Dialog.Close`) werden hier re-exportiert, damit der Caller nur eine
 * Import-Quelle braucht. Der Container vom Wrapper kommt — der Inhalt
 * (Header, Body, Footer) bleibt freie Komposition.
 */
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as AlertDialogPrimitive from '@radix-ui/react-alert-dialog';
import { X as XIcon } from 'lucide-react';

import { cn } from './utils';

type Layer = 'base' | 'stacked';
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
  return layer === 'stacked' ? 'z-[60]' : 'z-40';
}
function contentZ(layer: Layer): string {
  return layer === 'stacked' ? 'z-[70]' : 'z-50';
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

  const padCls = padding === 'none' ? '' : padding === 'compact' ? 'p-4' : 'p-6';
  const radiusCls = radius === '3xl' ? 'rounded-3xl' : 'rounded-2xl';

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn('fixed inset-0', OVERLAY_BG, overlayZ(layer), OVERLAY_ANIM)}
        />
        <DialogPrimitive.Content
          aria-label={ariaLabel}
          onEscapeKeyDown={(e) => { if (!dismissable) e.preventDefault(); }}
          onPointerDownOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          onInteractOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          className={cn(
            'fixed start-1/2 top-1/2 -translate-x-1/2 rtl:translate-x-1/2 -translate-y-1/2',
            contentZ(layer),
            'w-[92vw]',
            SIZE_MAX_WIDTH[size],
            'max-h-[90vh] overflow-y-auto',
            CARD_BASE,
            radiusCls,
            padCls,
            CENTER_ANIM,
            className,
          )}
        >
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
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
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn('fixed inset-0', OVERLAY_BG, overlayZ(layer), OVERLAY_ANIM)}
        />
        <DialogPrimitive.Content
          aria-label={ariaLabel}
          onEscapeKeyDown={(e) => { if (!dismissable) e.preventDefault(); }}
          onPointerDownOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          onInteractOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          className={cn(
            'fixed inset-x-0 bottom-0',
            contentZ(layer),
            'max-h-[92vh] flex flex-col',
            CARD_BASE,
            'rounded-t-2xl border-t',
            // 501a: Safe-Area unten — das Sheet sitzt am unteren Rand, dort wo die
            // System-Navigationsleiste liegt. Inneren Abstand reservieren, damit der
            // letzte Inhalt (meist Aktions-Knöpfe) nicht unter die Leiste rutscht.
            'pb-[env(safe-area-inset-bottom)]',
            SHEET_ANIM,
            className,
          )}
        >
          {showDragHandle && (
            <div className="flex justify-center pt-3 pb-1" aria-hidden="true">
              <div className="w-10 h-1 bg-line rounded-full" />
            </div>
          )}
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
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

  const padCls = padding === 'none' ? '' : padding === 'compact' ? 'p-4' : 'p-6';
  // 501a: Safe-Area unten — auf Mobile sitzt das Sheet am unteren Rand (System-
  // Navigationsleiste). Bottom-Padding = Grund-Abstand + System-Streifen, damit
  // der untere Inhalt frei bleibt; auf Web/Desktop ist der Inset 0 → nur der
  // Grund-Abstand. Ab `sm:` ist das Sheet zentriert, der Wert schadet dort nicht.
  const safeBottomCls =
    padding === 'none'
      ? 'pb-[env(safe-area-inset-bottom)]'
      : padding === 'compact'
        ? 'pb-[calc(1rem_+_env(safe-area-inset-bottom))]'
        : 'pb-[calc(1.5rem_+_env(safe-area-inset-bottom))]';

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn('fixed inset-0', OVERLAY_BG, overlayZ(layer), OVERLAY_ANIM)}
        />
        <DialogPrimitive.Content
          aria-label={ariaLabel}
          onEscapeKeyDown={(e) => { if (!dismissable) e.preventDefault(); }}
          onPointerDownOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          onInteractOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          className={cn(
            'fixed inset-x-0 bottom-0',
            contentZ(layer),
            'max-h-[90vh] overflow-y-auto',
            CARD_BASE,
            'rounded-t-2xl border-t',
            padCls,
            safeBottomCls,
            'sm:inset-x-auto sm:start-1/2 sm:top-1/2 sm:bottom-auto',
            'sm:-translate-x-1/2 sm:rtl:translate-x-1/2 sm:-translate-y-1/2',
            'sm:w-[92vw]',
            SIZE_MAX_WIDTH_SM[size],
            'sm:rounded-2xl sm:border',
            ADAPTIVE_ANIM,
            className,
          )}
        >
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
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
    children,
  } = props;

  const bodyPad =
    padding === 'none'
      ? 'pb-[env(safe-area-inset-bottom)]'
      : padding === 'compact'
        ? 'px-4 pt-4 pb-[calc(1rem_+_env(safe-area-inset-bottom))]'
        : 'px-6 pt-6 pb-[calc(1.5rem_+_env(safe-area-inset-bottom))]';

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn('fixed inset-0', OVERLAY_BG, overlayZ(layer), OVERLAY_ANIM)}
        />
        <DialogPrimitive.Content
          aria-label={title == null ? ariaLabel : undefined}
          onEscapeKeyDown={(e) => { if (!dismissable) e.preventDefault(); }}
          onPointerDownOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          onInteractOutside={(e) => { if (!dismissable) e.preventDefault(); }}
          className={cn(
            'fixed inset-0',
            contentZ(layer),
            'flex flex-col bg-surface text-fg focus:outline-none',
            // Seiten-Insets zentral: der Kopf trägt den oberen, der Body den unteren.
            'ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)]',
            SHEET_ANIM,
          )}
        >
          {/* Kopf — oberer Safe-Area-Inset, damit der Titel nicht unter die Statusleiste rutscht. */}
          <div className="shrink-0 border-b border-line pt-[env(safe-area-inset-top)]">
            <div className="mx-auto flex w-full max-w-lg items-center gap-2 px-4 py-3">
              <button
                type="button"
                onClick={onClose}
                aria-label="Schliessen"
                className="min-h-[44px] min-w-[44px] -ms-2 flex items-center justify-center rounded-full text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <XIcon size={20} aria-hidden="true" />
              </button>
              {title != null ? (
                <DialogPrimitive.Title className="flex-1 truncate text-lg font-bold">
                  {title}
                </DialogPrimitive.Title>
              ) : (
                <DialogPrimitive.Title className="sr-only">{ariaLabel ?? ''}</DialogPrimitive.Title>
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
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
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
 * AlertDialog-Variante des CenteredDialog — keine Esc/Outside-Close,
 * Fokus-Falle. Für blockierende Ja/Nein-Bestätigungen.
 *
 * Zwei Modi:
 *  - **Controlled**: `open` + `onOpenChange` setzen, kein `trigger`.
 *  - **Uncontrolled**: `trigger` setzen, `open`/`onOpenChange` weglassen.
 *    Radix verwaltet den open-State pro Instanz. Praktisch in Listen, wo
 *    jeder Eintrag seinen eigenen Bestätigungs-Dialog hat.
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

  const rootProps = open !== undefined
    ? { open, onOpenChange }
    : {};

  return (
    <AlertDialogPrimitive.Root {...rootProps}>
      {trigger != null && (
        <AlertDialogPrimitive.Trigger asChild>
          {trigger}
        </AlertDialogPrimitive.Trigger>
      )}
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay
          className={cn('fixed inset-0', OVERLAY_BG, overlayZ(layer), OVERLAY_ANIM)}
        />
        <AlertDialogPrimitive.Content
          aria-label={ariaLabel}
          className={cn(
            'fixed start-1/2 top-1/2 -translate-x-1/2 rtl:translate-x-1/2 -translate-y-1/2',
            contentZ(layer),
            'w-[92vw]',
            SIZE_MAX_WIDTH[size],
            'max-h-[90vh] overflow-y-auto',
            CARD_BASE,
            'rounded-2xl p-6',
            CENTER_ANIM,
            className,
          )}
        >
          {children}
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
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
  /** Variant des Bestätigen-Knopfs. `destructive` = rot. */
  variant?: 'default' | 'destructive';
  /** Bestätigen ist gerade gesperrt (z.B. weil Backend lädt). */
  busy?: boolean;
  /** Wird gerufen wenn der Nutzer bestätigt. */
  onConfirm: () => void;
  /** Optionaler Inhalt zwischen Beschreibung und Knöpfen. */
  children?: React.ReactNode;
  size?: Size;
  layer?: Layer;
}

/**
 * Standard-Bestätigungs-Dialog — Titel + Beschreibung + zwei Knöpfe.
 * Convenience-Wrapper über {@link CenteredAlertDialog}.
 */
export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const {
    open, onOpenChange,
    title, description,
    confirmLabel,
    cancelLabel,
    variant = 'default',
    busy = false,
    onConfirm,
    children,
    size = 'sm',
    layer = 'base',
  } = props;

  // Aufgabe 434c: Knopf-Farben aus den Rollen — Akzent (Standard) bzw. Gefahr.
  const confirmBtnCls = variant === 'destructive'
    ? 'bg-danger text-danger-fg hover:brightness-110 focus-visible:ring-danger'
    : 'bg-accent text-accent-fg hover:brightness-110 focus-visible:ring-accent';

  return (
    <CenteredAlertDialog open={open} onOpenChange={onOpenChange} size={size} layer={layer}>
      <AlertDialogPrimitive.Title className="text-lg font-bold text-fg mb-2">
        {title}
      </AlertDialogPrimitive.Title>
      {description != null && (
        <AlertDialogPrimitive.Description className="text-sm text-fg-muted mb-5 leading-relaxed">
          {description}
        </AlertDialogPrimitive.Description>
      )}
      {children}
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
        <AlertDialogPrimitive.Cancel asChild>
          <button
            type="button"
            disabled={busy}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-surface-2 text-fg hover:brightness-110 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fg-muted disabled:opacity-50"
          >
            {cancelLabel ?? 'Abbrechen'}
          </button>
        </AlertDialogPrimitive.Cancel>
        <AlertDialogPrimitive.Action asChild>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={cn(
              'min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50',
              confirmBtnCls,
            )}
          >
            {confirmLabel}
          </button>
        </AlertDialogPrimitive.Action>
      </div>
    </CenteredAlertDialog>
  );
}

// ----------------------------------------------------- Re-Exports der Sub-Components -
// Damit Caller nur eine Import-Quelle braucht (`@/app/components/ui/AppDialog`),
// statt nochmal das Radix-Primitive direkt einzubinden.

export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
export const DialogClose = DialogPrimitive.Close;

export const AlertDialogTitle = AlertDialogPrimitive.Title;
export const AlertDialogDescription = AlertDialogPrimitive.Description;
export const AlertDialogCancel = AlertDialogPrimitive.Cancel;
export const AlertDialogAction = AlertDialogPrimitive.Action;
