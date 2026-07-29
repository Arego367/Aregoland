import { forwardRef, type ReactNode } from "react";
import { Check, MoreVertical } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as ContextMenu from "@radix-ui/react-context-menu";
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
 * Fläche des Menüs. `kind` wählt nur die passende Radix-Höhen-Variable —
 * Aufklapp-Menü und Halte-Menü sehen identisch aus.
 *
 * `z-[71]`: ein Menü liegt IMMER über dem, was es geöffnet hat — auch über
 * einem gestapelten Blatt (`AppDialog` layer="stacked", z-[70]), aus dem heraus
 * es aufgeht. Gleichzeitig bleibt es UNTER dem Sicherheits-Tor (z-[75]) und dem
 * Sperr-Schirm (z-[80]): erst entsperren, dann bedienen.
 */
export function menuContentClass(kind: "dropdown" | "context", className?: string) {
  return cn(
    "min-w-[220px] overflow-y-auto bg-surface rounded-xl shadow-2xl p-2 border border-line z-[71]",
    kind === "dropdown"
      ? "max-h-[var(--radix-dropdown-menu-content-available-height)]"
      : "max-h-[var(--radix-context-menu-content-available-height)]",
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

/** Die Radix-Bausteine — identisch benannt bei Aufklapp- und Halte-Menü. */
interface MenuPrimitives {
  Item: React.ElementType<any>;
  Separator: React.ElementType<any>;
  Label: React.ElementType<any>;
  Group: React.ElementType<any>;
}

const DROPDOWN_PARTS: MenuPrimitives = {
  Item: DropdownMenu.Item,
  Separator: DropdownMenu.Separator,
  Label: DropdownMenu.Label,
  Group: DropdownMenu.Group,
};

const CONTEXT_PARTS: MenuPrimitives = {
  Item: ContextMenu.Item,
  Separator: ContextMenu.Separator,
  Label: ContextMenu.Label,
  Group: ContextMenu.Group,
};

/** Rendert eine Aktion als Menü-Eintrag — rekursiv für Gruppen. */
function MenuAction({ action, parts }: { action: AppMenuAction; parts: MenuPrimitives }) {
  const { Item, Separator, Label, Group } = parts;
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
            <MenuAction key={sub.id} action={sub} parts={parts} />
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
function MenuActions({
  actions,
  kind = "dropdown",
}: {
  actions: AppMenuAction[];
  kind?: "dropdown" | "context";
}) {
  const parts = kind === "context" ? CONTEXT_PARTS : DROPDOWN_PARTS;
  return (
    <>
      {actions.map((action) => (
        <MenuAction key={action.id} action={action} parts={parts} />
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
          className={menuContentClass("dropdown", contentClassName)}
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

/**
 * Das Halte-/Rechtsklick-Menü — gleiche Fläche, gleiche Einträge wie das
 * Aufklapp-Menü, nur ein anderer Auslöser (langes Drücken bzw. Rechtsklick auf
 * den umschlossenen Inhalt).
 */
export function AppContextMenu({
  actions,
  children,
}: {
  actions: AppMenuAction[];
  children: ReactNode;
}) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          collisionPadding={12}
          className={menuContentClass("context", "animate-in fade-in zoom-in-95 duration-200")}
        >
          <MenuActions actions={actions} kind="context" />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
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
