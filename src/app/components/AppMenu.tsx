import {
  cloneElement,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Check, MoreVertical } from "lucide-react";
import Button from "./Button";
import { cn } from "./ui/utils";
import { pressKeys } from "@/app/lib/own-key";
import { composeHandlers, mergeRefs, type Align, type Side } from "./ui/overlay";
import { MENU_FIELD_ROW, MENU_ITEM_BASE, MenuSeparator, MenuSurface, menuContentClass, useMenuClose, useMenuTrigger } from "./ui/menu";

// EIN Menü-Look für die ganze App (`0 App Module.md` 0.1.33) — für JEDES
// aufklappende Menü, egal wo es hängt: am Profil-Avatar im Kopf (0.1.1), an den
// drei Punkten neben einem einzelnen Eintrag (Datei, Zeile in einer Liste), an
// einem Knopf mitten in der Seite, als Halte-/Rechtsklick-Menü auf einer
// Nachricht. Keine Seite baut sich mehr ihr eigenes Menü mit eigenem Grau,
// eigener Rundung, eigenen Abständen.
//
// Aussehen ausschließlich aus den Theme-Rollen (0.1.2): Fläche `bg-surface`,
// Rand `border-line`, Trennstrich `bg-line`, Schrift `text-fg`/`text-fg-muted`,
// Hervorhebung in der Akzent-Rolle, Gefahr-/Warn-Einträge in ihrer Rolle.
// Nichts fest verdrahtet. Höhe auf den verfügbaren Platz gedeckelt und
// scrollend statt aus dem Fenster ragend.
//
// Verhalten (0.1.33): ein Menü ist NUR zum Auswählen und für Aktionen. Keine
// Schalter, keine Einstellungen, keine verschachtelten Bereiche darin — wer
// etwas einstellt, landet auf einer Einstellungs-Seite (Struktur A, 0.1.5).
// Ausnahme seit 5310 (Aras, Fassung 4): eine Zeile `content` ist KEINE Aktion,
// sondern trägt ein Feld eines Filters (z.B. „Sichtbare Aufgaben [3] [Alle]")
// — sie schließt das Menü nicht, ihre Bedienelemente gehen mit den Pfeilen mit,
// und was man darin tippt, bleibt ihres.
// Untermenüs laufen flach als beschriftete Gruppe im selben Menü mit, kein
// seitliches Ausklappen (das wird auf schmalen Schirmen abgeschnitten).
//
// Die Fläche, die Tastatur-Bedienung und das Positionieren stehen in
// `ui/menu.tsx`, die Grundtechnik darunter (Portal, Esc-Kette, Fokus) in
// `ui/overlay.tsx` — beides Eigenbau und mit den Dialogen (0.1.8) geteilt.

/** Ein Menü-Eintrag. Entweder flach (`onClick`) oder eine Gruppe (`submenu`). */
export interface AppMenuAction {
  /** Stabile ID — innerhalb eines Menüs eindeutig. */
  id: string;
  /** Sichtbarer/vorgelesener Name (deutsch). */
  label: string;
  // ElementType<any>, damit Lucides ForwardRefExoticComponent durchgeht.
  // Optional: Radio-artige Einträge (z.B. Sortier-Optionen) zeigen nur den
  // Haken statt eines vorangestellten Icons.
  icon?: React.ElementType<any>;
  /** Flache Aktion. Sich gegenseitig ausschließend mit `submenu`. */
  onClick?: () => void;
  /** Gruppen-Einträge — laufen flach als beschriftete Gruppe im selben Menü mit. */
  submenu?: AppMenuAction[];
  /**
   * Chosen / switched on: shows a tick. The tick says „what stands here is on",
   * so only an entry whose words stay the same may carry it. An entry whose
   * label flips to the opposite act („Alle Dateien anzeigen") never does (7383).
   */
  active?: boolean;
  disabled?: boolean;
  /** Vorgelesener/sichtbarer Ersatz-Name im deaktivierten Zustand. */
  disabledLabel?: string;
  /** Gefahr-Aktion (Löschen, Blockieren) — Gefahr-Rolle. */
  danger?: boolean;
  /** Warn-Aktion (Melden, Freigabe anfragen) — Warn-Rolle. */
  warning?: boolean;
  /** Trennlinie vor diesem Eintrag (zum Gruppieren). */
  separatorBefore?: boolean;
  /** Zusatz am Zeilenende (z.B. roter Punkt „ungelesen"). */
  trailing?: ReactNode;
  /**
   * 5310: a row that is no action — it draws this content (a field, a
   * switch) instead of an entry and never closes the menu. `label` names it
   * for the caller only; the content brings its own names.
   */
  content?: ReactNode;
}

// Fläche und Eintrag-Grundmaß liegen in `ui/menu.tsx`; hier weiter-gereicht,
// weil der Baustein sie nach außen gibt (das Auswahl-Feld 0.1.32 zieht beide).
export { menuContentClass, MENU_ITEM_BASE };

/** Farb-Rolle eines Eintrags — Normal, Gefahr oder Warnung. */
function itemToneClass(action: AppMenuAction) {
  if (action.danger)
    return "text-danger data-[highlighted]:bg-danger data-[highlighted]:text-danger-fg";
  if (action.warning)
    return "text-warning data-[highlighted]:bg-warning data-[highlighted]:text-warning-fg";
  return "text-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg";
}

/** Rendert eine Aktion als Menü-Eintrag — rekursiv für Gruppen. */
function MenuAction({ action }: { action: AppMenuAction }) {
  const close = useMenuClose();
  const Icon = action.icon;
  const sep = action.separatorBefore ? <MenuSeparator className="h-px bg-line my-1" /> : null;

  if (action.content) {
    return (
      <>
        {sep}
        <div {...{ [MENU_FIELD_ROW]: "" }} className="flex items-center gap-2 px-3 py-1">
          {action.content}
        </div>
      </>
    );
  }

  if (action.submenu && action.submenu.length > 0) {
    // Kein seitliches Flyout-Untermenü: auf schmalen Handy-Schirmen fand ein
    // zweites Menü neben dem ersten keinen Platz und wurde am Rand
    // abgeschnitten. Stattdessen flach als beschriftete Gruppe im selben Menü.
    return (
      <>
        {sep}
        <div role="group">
          <div className="flex items-center gap-2 px-3 pt-2.5 pb-1 text-xs font-semibold text-fg-muted uppercase tracking-wider">
            {Icon && <Icon size={14} aria-hidden="true" />}
            <span>{action.label}</span>
          </div>
          {action.submenu.map((sub) => (
            <MenuAction key={sub.id} action={sub} />
          ))}
        </div>
      </>
    );
  }

  const disabled = !!action.disabled;
  const label = disabled ? (action.disabledLabel ?? action.label) : action.label;

  return (
    <>
      {sep}
      <div
        role="menuitem"
        tabIndex={-1}
        aria-disabled={disabled || undefined}
        data-disabled={disabled ? "" : undefined}
        onClick={() => {
          if (disabled) return;
          action.onClick?.();
          close();
        }}
        className={cn(
          MENU_ITEM_BASE,
          // A locked entry dims its TEXT, not its opacity (0.1.33): half
          // opacity put the one sentence that explains the lock at 3.43 : 1 in
          // the light theme, under the 4.5 : 1 text needs (R5). The muted role
          // REPLACES the tone — a red „Löschen" that deletes nothing shouts
          // louder than it can act.
          // Focused, it stays reachable but in another FORM than a triggerable
          // entry: the neutral lift plus the accent focus ring, never the full
          // accent fill — that one means „this runs" (0.1.33, WCAG 2.4.7).
          disabled
            ? "text-fg-muted cursor-not-allowed data-[highlighted]:bg-surface-2 data-[highlighted]:text-fg-muted data-[highlighted]:ring-2 data-[highlighted]:ring-inset data-[highlighted]:ring-accent"
            : itemToneClass(action),
          !disabled && action.active && !action.danger && !action.warning && "text-accent",
        )}
      >
        {Icon && <Icon size={18} aria-hidden="true" className="shrink-0" />}
        <span className="font-medium flex-1 min-w-0">{label}</span>
        {action.trailing}
        {action.active && (
          <Check
            size={16}
            aria-hidden="true"
            className={cn("shrink-0", !disabled && "group-data-[highlighted]:text-accent-fg")}
          />
        )}
      </div>
    </>
  );
}

/** Eine Liste Aktionen als Menü-Einträge — gemeinsam für Aufklapp- und Halte-Menü. */
function MenuActions({ actions }: { actions: AppMenuAction[] }) {
  return (
    <>
      {actions.map((action) => (
        <MenuAction key={action.id} action={action} />
      ))}
    </>
  );
}

interface AppMenuProps {
  /** Auslöser — ein echtes Element mit Ref (es bekommt Anker, Zustand und Tasten). */
  trigger: ReactNode;
  /** Die Einträge. */
  actions: AppMenuAction[];
  /** Überschrift über dem Menü (z.B. „Menü"). */
  label?: string;
  align?: Align;
  side?: Side;
  sideOffset?: number;
  /** Zusatz-Klassen der Fläche (z.B. Abstand zum Fensterrand). */
  contentClassName?: string;
}

/**
 * Das Aufklapp-Menü der App. Auslöser + Fläche + Einträge in einem — der
 * Aufrufer gibt nur den Knopf und die Aktionen.
 */
export default function AppMenu({
  trigger,
  actions,
  label,
  align = "end",
  side = "bottom",
  sideOffset = 4,
  contentClassName,
}: AppMenuProps) {
  const [open, setOpen] = useState(false);
  // Mit der Maus geöffnet steht kein Eintrag hervorgehoben da, mit der Tastatur
  // der erste — genau so kennt man es von jedem Menü.
  const [autoFocus, setAutoFocus] = useState<"surface" | "first">("surface");
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const fallbackId = useId();

  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => {
    setAutoFocus("surface");
    setOpen((current) => !current);
  }, []);
  const triggerEvents = useMenuTrigger(toggle);

  let triggerNode: ReactNode = trigger;
  let triggerId = fallbackId;

  if (isValidElement(trigger)) {
    const element = trigger as ReactElement<Record<string, unknown>>;
    triggerId = (element.props.id as string | undefined) ?? fallbackId;
    triggerNode = cloneElement(element, {
      ref: mergeRefs(setAnchor, (element as unknown as { ref?: unknown }).ref as never),
      id: triggerId,
      "aria-haspopup": "menu",
      "aria-expanded": open,
      "data-state": open ? "open" : "closed",
      onPointerDown: composeHandlers(
        element.props.onPointerDown as ((event: React.PointerEvent) => void) | undefined,
        triggerEvents.onPointerDown,
      ),
      onClick: composeHandlers(
        element.props.onClick as ((event: React.MouseEvent) => void) | undefined,
        triggerEvents.onClick,
      ),
      onKeyDown: composeHandlers(
        element.props.onKeyDown as ((event: React.KeyboardEvent) => void) | undefined,
        (event: React.KeyboardEvent) => {
          if (!["Enter", " ", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          setAutoFocus("first");
          setOpen(true);
        },
      ),
    } as Record<string, unknown>);
  }

  return (
    <>
      {triggerNode}
      <MenuSurface
        anchor={anchor}
        open={open}
        onClose={close}
        align={align}
        side={side}
        sideOffset={sideOffset}
        autoFocus={autoFocus}
        lockedItems="reachable"
        labelledBy={triggerId}
        className={menuContentClass(contentClassName)}
      >
        {label && (
          <div className="px-2 py-2 text-xs font-semibold text-fg-muted uppercase tracking-wider">
            {label}
          </div>
        )}
        <MenuActions actions={actions} />
      </MenuSurface>
    </>
  );
}

/** Wie lange der Finger liegen bleiben muss, bis das Halte-Menü aufgeht. */
const HOLD_MS = 700;

/**
 * Nur Finger und Stift lösen das Halten aus — mit der Maus ist der Rechtsklick
 * der Weg. Eine gehaltene Maustaste klappt bewusst nichts auf.
 */
function whenTouchOrPen(handler: () => void) {
  return (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") handler();
  };
}

/**
 * Das Halte-/Rechtsklick-Menü — gleiche Fläche, gleiche Einträge wie das
 * Aufklapp-Menü, nur ein anderer Auslöser (langes Drücken bzw. Rechtsklick auf
 * den umschlossenen Inhalt).
 *
 * **Warum es am ELEMENT hängt und nicht am Druckpunkt.** Ein Druckpunkt ist ein
 * Anker ohne Breite und Höhe; eine Fläche daran findet auf einer Zeile über die
 * volle Handy-Breite weder rechts noch links Platz und ragt aus dem Fenster.
 * Am umschlossenen Element und an dessen Unterkante ist die waagerechte
 * Richtung dagegen frei — die Fläche wird von selbst ins Fenster zurück
 * geschoben, wie bei jedem anderen Menü der App.
 *
 * **Der umschlossene Inhalt bleibt, was er ist.** Er bekommt nur den Anker und
 * die Auslöser — kein `aria-haspopup`, kein `aria-expanded`, kein `type` und
 * erst recht kein `data-disabled`: eine Zeile bzw. eine Chat-Blase ist kein
 * Knopf, und ein gesetztes `data-disabled` würde Prüfwerkzeugen erzählen, sie
 * sei gesperrt — die lesen dann still über ihren Inhalt hinweg. Ebenso trägt
 * die Fläche hier KEINE Beschriftung nach ihrem Anker: sonst läse die
 * Sprachausgabe vor dem ersten Eintrag den ganzen Zeilentext vor.
 */
/**
 * What already answers a tap inside the anchored content keeps its tap — an
 * image opens, a link follows, a player plays. `openOnTap` only takes the taps
 * nobody else wants (0.1.68).
 */
const OWN_TAP = "a, button, input, textarea, select, audio, video, img, [role='button'], [role='slider'], [role='link']";

/** Marks the button inside the anchored content that opens its menu — see {@link ContextMenuButton}. */
const MENU_PRESS_ATTR = "data-context-menu-button";

/**
 * 7205: the way into an {@link AppContextMenu} for a screen reader. Its cursor
 * walks the page without the keyboard focus, and Android reports neither a press
 * nor a menu on content that is no button (read from the tree on the Galaxy). So
 * the content holds a real button with a name, out of sight and out of the Tab
 * order: by keyboard the content itself opens the menu (`openOnKey`).
 */
export function ContextMenuButton({ label }: { label: string }) {
  // The name is content, not `aria-label`: Android drops that on a menu button (3636).
  return (
    <button type="button" tabIndex={-1} aria-haspopup="menu" className="sr-only" {...{ [MENU_PRESS_ATTR]: "" }}>
      {label}
    </button>
  );
}

export function AppContextMenu({
  actions,
  children,
  openOnTap = false,
  openOnKey = false,
}: {
  actions: AppMenuAction[];
  children: ReactNode;
  /**
   * A short tap opens the menu as well — for content whose way out is the
   * menu, such as a message that was not delivered: an X is exactly the spot
   * one taps, and „Erneut senden" stands at the top of this menu (0.1.68).
   * Off by default: a tap on a row normally means „open it".
   */
  openOnTap?: boolean;
  /**
   * 7205: the content takes the focus itself (a chat message): Enter and Space
   * open the menu at its first entry, and so does the press of a screen reader.
   */
  openOnKey?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [byKey, setByKey] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const holdTimer = useRef(0);
  const clearHold = useCallback(() => window.clearTimeout(holdTimer.current), []);
  // Ein Finger, der beim Abbau der Zeile noch liegt, würde das Menü einer
  // längst verschwundenen Zeile aufklappen.
  useEffect(() => clearHold, [clearHold]);

  const close = useCallback(() => { setOpen(false); setByKey(false); }, []);

  // Nothing to offer → no menu: a hold would open an empty sheet.
  if (!isValidElement(children) || actions.length === 0) return <>{children}</>;
  const element = children as ReactElement<Record<string, unknown>>;

  const anchored = cloneElement(element, {
    ref: mergeRefs(setAnchor, (element as unknown as { ref?: unknown }).ref as never),
    style: { WebkitTouchCallout: "none", ...((element.props.style as object | undefined) ?? {}) },
    onContextMenu: composeHandlers(
      element.props.onContextMenu as ((event: React.MouseEvent) => void) | undefined,
      (event: React.MouseEvent) => {
        clearHold();
        event.preventDefault();
        setOpen(true);
      },
    ),
    onPointerDown: composeHandlers(
      element.props.onPointerDown as ((event: React.PointerEvent) => void) | undefined,
      whenTouchOrPen(() => {
        clearHold();
        holdTimer.current = window.setTimeout(() => setOpen(true), HOLD_MS);
      }),
    ),
    // Wer wischt oder loslässt, hält nicht: sonst klappt das Menü mitten im
    // Rollen der Liste auf.
    onPointerMove: composeHandlers(
      element.props.onPointerMove as ((event: React.PointerEvent) => void) | undefined,
      whenTouchOrPen(clearHold),
    ),
    onPointerUp: composeHandlers(
      element.props.onPointerUp as ((event: React.PointerEvent) => void) | undefined,
      whenTouchOrPen(clearHold),
    ),
    onPointerCancel: composeHandlers(
      element.props.onPointerCancel as ((event: React.PointerEvent) => void) | undefined,
      whenTouchOrPen(clearHold),
    ),
    onClick: composeHandlers(
      element.props.onClick as ((event: React.MouseEvent) => void) | undefined,
      (event: React.MouseEvent) => {
        const target = event.target as Element | null;
        const button = !!target?.closest?.(`[${MENU_PRESS_ATTR}]`);
        // No finger and no mouse behind it: an assistive tool pressed the focused content.
        const pressed = button || (openOnKey && event.detail === 0);
        if ((!openOnTap && !pressed) || event.defaultPrevented) return;
        if (!button && target?.closest?.(OWN_TAP)) return;
        if (pressed) { setByKey(true); setOpen(true); return; }
        // Whoever just marked text with the mouse is not asking for a menu.
        if (typeof window !== "undefined" && (window.getSelection?.()?.toString() ?? "") !== "") return;
        clearHold();
        setOpen(true);
      },
    ),
    ...(openOnKey
      ? {
          onKeyDown: composeHandlers(
            element.props.onKeyDown as ((event: React.KeyboardEvent) => void) | undefined,
            pressKeys(() => { setByKey(true); setOpen(true); }),
          ),
        }
      : {}),
  } as Record<string, unknown>);

  return (
    <>
      {anchored}
      <MenuSurface
        anchor={anchor}
        open={open}
        onClose={close}
        side="bottom"
        align="start"
        sideOffset={4}
        autoFocus={byKey ? "first" : "surface"}
        lockedItems="reachable"
        className={menuContentClass("animate-in fade-in zoom-in-95 duration-200")}
      >
        <MenuActions actions={actions} />
      </MenuSurface>
    </>
  );
}

/**
 * Der kanonische Drei-Punkte-Knopf neben einem Eintrag. Ghost-Knopf in 44×44
 * (EAA) aus dem Standard-Knopf (0.1.3) — kein seiten-eigenes Rund-Grau mehr.
 * `label` ist Pflicht und nennt den Eintrag, zu dem das Menü gehört. It is the
 * button's content (sr-only), not an `aria-label`: as a menu trigger this is a
 * popup button, and Android drops an attribute name there (3636).
 */
export const AppMenuDotsButton = forwardRef<
  HTMLButtonElement,
  { label: string; className?: string; size?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(function AppMenuDotsButton({ label, className, size = 18, ...rest }, ref) {
  return (
    <Button ref={ref} variant="ghost" size="icon" className={className} {...rest}>
      <span className="sr-only">{label}</span>
      <MoreVertical size={size} aria-hidden="true" />
    </Button>
  );
});
