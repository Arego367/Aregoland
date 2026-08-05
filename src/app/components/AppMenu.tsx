import { forwardRef, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, MoreVertical } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import Button from "./Button";
import { cn } from "./ui/utils";

// EIN Menü-Look für die ganze App (`0 App Modul.md` 0.1.33) — für JEDES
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
// Untermenüs laufen flach als beschriftete Gruppe im selben Menü mit, kein
// seitliches Ausklappen (das wird auf schmalen Schirmen abgeschnitten).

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
  /** Ausgewählt/aktiv — zeigt eine Häkchen-Markierung. */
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
}

/**
 * Fläche des Menüs — eine für alle. Aufklapp-Menü und Halte-Menü sind
 * dasselbe Radix-Menü, also gibt es auch nur EINE Höhen-Variable.
 *
 * `z-[71]`: ein Menü liegt IMMER über dem, was es geöffnet hat — auch über
 * einem gestapelten Blatt (`AppDialog` layer="stacked", z-[70]), aus dem heraus
 * es aufgeht. Gleichzeitig bleibt es UNTER dem Sicherheits-Tor (z-[75]) und dem
 * Sperr-Schirm (z-[80]): erst entsperren, dann bedienen.
 */
export function menuContentClass(className?: string) {
  return cn(
    "min-w-[220px] overflow-y-auto bg-surface rounded-xl shadow-2xl p-2 border border-line z-[71]",
    "max-h-[var(--radix-dropdown-menu-content-available-height)]",
    className,
  );
}

/** Grund-Klassen eines Eintrags. Touch-Ziel ≥ 44 px (EAA). */
export const MENU_ITEM_BASE =
  "group flex items-center gap-3 px-3 py-2.5 min-h-[44px] text-sm rounded-lg outline-none cursor-pointer transition-colors";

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
  const { Item, Separator, Label, Group } = DropdownMenu;
  const Icon = action.icon;
  const sep = action.separatorBefore ? <Separator className="h-px bg-line my-1" /> : null;

  if (action.submenu && action.submenu.length > 0) {
    // Kein seitliches Flyout-Untermenü: auf schmalen Handy-Schirmen fand ein
    // zweites Menü neben dem ersten keinen Platz und wurde am Rand
    // abgeschnitten. Stattdessen flach als beschriftete Gruppe im selben Menü.
    return (
      <>
        {sep}
        <Group>
          <Label className="flex items-center gap-2 px-3 pt-2.5 pb-1 text-xs font-semibold text-fg-muted uppercase tracking-wider">
            {Icon && <Icon size={14} aria-hidden="true" />}
            <span>{action.label}</span>
          </Label>
          {action.submenu.map((sub) => (
            <MenuAction key={sub.id} action={sub} />
          ))}
        </Group>
      </>
    );
  }

  const disabled = !!action.disabled;
  const label = disabled ? action.disabledLabel ?? action.label : action.label;

  return (
    <>
      {sep}
      <Item
        disabled={disabled}
        onSelect={() => {
          if (!disabled) action.onClick?.();
        }}
        className={cn(
          MENU_ITEM_BASE,
          itemToneClass(action),
          action.active && !action.danger && !action.warning && "text-accent",
          disabled &&
            "opacity-50 cursor-not-allowed data-[highlighted]:bg-transparent data-[highlighted]:text-fg-muted",
        )}
      >
        {Icon && <Icon size={18} aria-hidden="true" className="shrink-0" />}
        <span className="font-medium flex-1 min-w-0">{label}</span>
        {action.trailing}
        {action.active && (
          <Check
            size={16}
            aria-hidden="true"
            className="shrink-0 group-data-[highlighted]:text-accent-fg"
          />
        )}
      </Item>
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
  /** Auslöser — bekommt `asChild` (muss also ein echtes Element mit Ref sein). */
  trigger: ReactNode;
  /** Die Einträge. */
  actions: AppMenuAction[];
  /** Überschrift über dem Menü (z.B. „Menü"). */
  label?: string;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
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
  side,
  sideOffset = 4,
  contentClassName,
}: AppMenuProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          side={side}
          sideOffset={sideOffset}
          collisionPadding={12}
          className={menuContentClass(contentClassName)}
        >
          {label && (
            <DropdownMenu.Label className="px-2 py-2 text-xs font-semibold text-fg-muted uppercase tracking-wider">
              {label}
            </DropdownMenu.Label>
          )}
          <MenuActions actions={actions} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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
 * **Warum das Aufklapp-Menü darunter liegt und nicht Radix' Kontextmenü.**
 * Radix' Kontextmenü hängt sich an den DRUCKPUNKT — einen Anker ohne Breite und
 * Höhe — und legt sich fest an dessen SEITLICHE Kante (`side: "right"`, im
 * Fremd-Code fest verdrahtet, von außen nicht zu ändern). Passt es rechts nicht,
 * klappt es nach links. Passt es dort auch nicht, fällt es aus dem Fenster: das
 * waagerechte Zurückschieben ist bei einer seitlichen Kante die *cross*-Achse,
 * und die schaltet Radix ab (`shift({ mainAxis: true, crossAxis: false })`).
 * Auf 390 px Breite traf das jeden Druck zwischen etwa x=169 und x=221 — die
 * Fläche ist 220 px breit, rechts vom Finger passt sie ab x=169 nicht mehr,
 * links vom Finger erst ab x=222. Genau dort landet der Daumen auf einer
 * Aufgaben-Zeile über die volle Breite. `sticky` und `collisionPadding` greifen
 * dagegen nicht, beide sitzen hinter derselben abgeschalteten Achse.
 *
 * Darum hängt das Menü jetzt am umschlossenen ELEMENT (echter Anker mit Breite)
 * und an dessen UNTERKANTE. Dort ist die waagerechte Richtung die Haupt-Achse,
 * also schiebt Radix von selbst ins Fenster zurück — dieselbe Mechanik, mit der
 * jedes andere Menü der App seit jeher sauber liegt.
 *
 * Der Auslöser bleibt derselbe: langes Drücken mit Finger oder Stift,
 * Rechtsklick mit der Maus. Beides bauen wir selbst, weil Radix' Aufklapp-Menü
 * von sich aus schon auf einen KURZEN Druck aufgeht — und ein Tipp auf eine
 * Aufgaben-Zeile soll die Aufgabe öffnen, nicht das Menü. `disabled` schaltet
 * genau diese beiden eingebauten Auslöser ab (kurzer Druck, Enter/Leertaste) und
 * sonst nichts; geöffnet wird über den eigenen Zustand.
 */
export function AppContextMenu({
  actions,
  children,
}: {
  actions: AppMenuAction[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const holdTimer = useRef(0);
  const clearHold = useCallback(() => window.clearTimeout(holdTimer.current), []);
  // Ein Finger, der beim Abbau der Zeile noch liegt, würde das Menü einer
  // längst verschwundenen Zeile aufklappen.
  useEffect(() => clearHold, [clearHold]);

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger
        asChild
        disabled
        // Wir wollen von Radix nur den ANKER, nicht seine Knopf-Bedeutung: der
        // umschlossene Inhalt ist eine Zeile bzw. eine Chat-Blase, kein Knopf.
        // Radix trägt seine Knopf-Eigenschaften vor den eigenen auf, darum lassen
        // sie sich hier abräumen. `aria-haspopup` und `aria-expanded` sind auf
        // einem gewöhnlichen Behälter nicht erlaubt (sie gelten nur an echten
        // Bedienelementen), `type` gehört an einen Knopf, und `data-disabled`
        // würde behaupten, die ganze Zeile sei gesperrt — was Prüfwerkzeuge
        // glauben und dann still über ihren Inhalt hinweglesen. Das blosse
        // `disabled` bleibt stehen (Radix trägt es nach den eigenen auf); auf
        // einem Behälter ist es wirkungslos — es zählt nur an Formular-Elementen,
        // die Sprachausgabe liest `aria-disabled`, und `:disabled` greift dort
        // ebenfalls nicht.
        type={undefined}
        aria-haspopup={undefined}
        aria-expanded={undefined}
        {...{ "data-disabled": undefined }}
        style={{ WebkitTouchCallout: "none" }}
        onContextMenu={(event: React.MouseEvent) => {
          clearHold();
          event.preventDefault();
          setOpen(true);
        }}
        onPointerDown={whenTouchOrPen(() => {
          clearHold();
          holdTimer.current = window.setTimeout(() => setOpen(true), HOLD_MS);
        })}
        // Wer wischt oder loslässt, hält nicht: sonst klappt das Menü mitten im
        // Rollen der Liste auf.
        onPointerMove={whenTouchOrPen(clearHold)}
        onPointerUp={whenTouchOrPen(clearHold)}
        onPointerCancel={whenTouchOrPen(clearHold)}
      >
        {children}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          // Ohne das benennt Radix das Menü nach seinem Auslöser — hier also nach
          // dem GANZEN Zeilen- bzw. Nachrichtentext. Die Sprachausgabe läse vor
          // dem ersten Eintrag die komplette Nachricht vor. Ein Menü braucht
          // keinen eigenen Namen; seine Einträge tragen ihn.
          aria-labelledby={undefined}
          className={menuContentClass("animate-in fade-in zoom-in-95 duration-200")}
        >
          <MenuActions actions={actions} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * Der kanonische Drei-Punkte-Knopf neben einem Eintrag. Ghost-Knopf in 44×44
 * (EAA) aus dem Standard-Knopf (0.1.3) — kein seiten-eigenes Rund-Grau mehr.
 * `aria-label` ist Pflicht und nennt den Eintrag, zu dem das Menü gehört.
 */
export const AppMenuDotsButton = forwardRef<
  HTMLButtonElement,
  { "aria-label": string; className?: string; size?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(function AppMenuDotsButton({ className, size = 18, ...rest }, ref) {
  return (
    <Button ref={ref} variant="ghost" size="icon" className={className} {...rest}>
      <MoreVertical size={size} aria-hidden="true" />
    </Button>
  );
});
