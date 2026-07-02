import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Plus as PlusIcon, Search, User, QrCode, Settings, HelpCircle, MoreVertical, Check } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import Button from "./Button";
import ProfileAvatar from "./ProfileAvatar";
import { cn } from "./ui/utils";
import { useSupportUnread } from "@/app/hooks/use-support-unread";
import {
  HEADER_ACTIONS_CHANGED_EVENT,
  loadHeaderActionPinsFor,
  type HeaderModuleId,
} from "@/app/lib/header-actions";

// Aufgabe 1309: Eine `AppHeader`-Komponente für alle Screens. Identische Maße,
// identische Positionen — Wiedererkennung beim Navigieren. Keine Forks mehr
// pro Screen, Variation nur über Props. Vorgänger `SettingsHeaderActions` ist
// weggefallen — der Avatar-Slot lebt jetzt direkt im AppHeader (immer derselbe
// Dropdown mit Profil/QR/Einstellungen/Hilfe).

/** Plus-Knopf-Slot. Entweder mit direktem `onClick` oder mit Dropdown-Inhalt. */
export type AppHeaderPlus = {
  label: string;
  // ElementType<any>, damit Lucides ForwardRefExoticComponent durchgeht
  // (LucideProps ist weiter als das hier gerenderte size/className-Set).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon?: React.ElementType<any>;
  disabled?: boolean;
  disabledLabel?: string;
} & (
  | { onClick: () => void; menuContent?: never }
  | { onClick?: never; menuContent: React.ReactNode }
);

/** Search-Icon rechts vor dem Avatar. */
export interface AppHeaderSearch {
  onToggle: () => void;
  active: boolean;
  label?: string;
}

// Aufgabe 465a: Modul-spezifische Header-Aktionen wandern ins Drei-Punkte-
// Überlauf-Menü. Statt jede Aktion selbst rechts im Header zu platzieren,
// übergibt das Modul eine Liste — der AppHeader entscheidet, was sichtbar ist
// und was ins Menü kommt. In diesem Schritt landen alle Aktionen im Menü
// (ruhiger Kopf: nur Zurück, Titel, Drei-Punkte, Avatar). Die stabile `id`
// pro Aktion ist der Anker für den nächsten Schritt (pro Modul wählbar, welche
// Aktion sichtbar oben bleibt).
/** Eine modul-spezifische Header-Aktion. Entweder flach (`onClick`) oder mit Untermenü (`submenu`). */
export interface AppHeaderAction {
  /** Stabile ID — Anker für die pro-Modul-Sichtbarkeit (Schritt 465b). App-weit pro Modul eindeutig. */
  id: string;
  /** Sichtbarer/vorgelesener Name der Aktion (deutsch). */
  label: string;
  // ElementType<any>, damit Lucides ForwardRefExoticComponent durchgeht.
  // Optional: Radio-Untermenü-Einträge (z.B. Sortier-Optionen) zeigen nur den
  // Haken statt eines vorangestellten Icons.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon?: React.ElementType<any>;
  /** Flache Aktion. Sich gegenseitig ausschließend mit `submenu`. */
  onClick?: () => void;
  /** Untermenü-Einträge (z.B. Alltag „Hinzufügen…", Wolke „Neu…"). */
  submenu?: AppHeaderAction[];
  /** Toggle-Zustand (z.B. Suche aktiv) — zeigt eine Häkchen-Markierung. */
  active?: boolean;
  disabled?: boolean;
  /** Vorgelesener/sichtbarer Ersatz-Name im deaktivierten Zustand. */
  disabledLabel?: string;
  /** Gefahr-Aktion (rot im Menü). */
  danger?: boolean;
  /** Trennlinie vor diesem Eintrag (zum Gruppieren im Untermenü). */
  separatorBefore?: boolean;
}

const MENU_ITEM_BASE =
  "group flex items-center gap-3 px-3 py-2.5 text-sm rounded-lg outline-none cursor-pointer transition-colors";

/** Rendert eine Aktion als Menü-Eintrag — rekursiv für Untermenüs. */
function ActionMenuItem({ action }: { action: AppHeaderAction }) {
  const Icon = action.icon;
  const sep = action.separatorBefore ? (
    <DropdownMenu.Separator className="h-px bg-line my-1" />
  ) : null;

  if (action.submenu && action.submenu.length > 0) {
    // 473: Kein seitliches Flyout-Untermenü — auf schmalen Handy-Schirmen fand
    // ein 220px-Untermenü neben dem 220px-Hauptmenü keinen Platz und wurde am
    // linken Rand abgeschnitten. Stattdessen flach als beschriftete Gruppe im
    // selben Menü, voll sichtbar auf jeder Breite.
    return (
      <>
        {sep}
        <DropdownMenu.Group>
          <DropdownMenu.Label className="flex items-center gap-2 px-3 pt-2.5 pb-1 text-xs font-semibold text-fg-muted uppercase tracking-wider">
            {Icon && <Icon size={14} aria-hidden="true" />}
            <span>{action.label}</span>
          </DropdownMenu.Label>
          {action.submenu.map((sub) => (
            <ActionMenuItem key={sub.id} action={sub} />
          ))}
        </DropdownMenu.Group>
      </>
    );
  }

  const disabled = !!action.disabled;
  const label = disabled ? action.disabledLabel ?? action.label : action.label;

  return (
    <>
      {sep}
      <DropdownMenu.Item
        disabled={disabled}
        onSelect={() => { if (!disabled) action.onClick?.(); }}
        className={cn(
          MENU_ITEM_BASE,
          action.danger
            ? "text-danger data-[highlighted]:bg-danger data-[highlighted]:text-danger-fg"
            : "text-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg",
          action.active && !action.danger && "text-accent",
          disabled && "opacity-50 cursor-not-allowed data-[highlighted]:bg-transparent data-[highlighted]:text-fg-muted",
        )}
      >
        {Icon && <Icon size={18} aria-hidden="true" />}
        <span className="font-medium flex-1">{label}</span>
        {action.active && <Check size={16} aria-hidden="true" className="shrink-0 group-data-[highlighted]:text-accent-fg" />}
      </DropdownMenu.Item>
    </>
  );
}

// Aufgabe 465b: Liest die pro-Nutzer-Einstellung „Schnellzugriff im Kopf" und
// hält sie live nach (Änderung in den Einstellungen feuert das Event).
function useHeaderActionPins(moduleId?: HeaderModuleId): Set<string> {
  const [pins, setPins] = useState<Set<string>>(() =>
    moduleId ? loadHeaderActionPinsFor(moduleId) : new Set(),
  );
  useEffect(() => {
    if (!moduleId) {
      setPins(new Set());
      return;
    }
    const reload = () => setPins(loadHeaderActionPinsFor(moduleId));
    reload();
    window.addEventListener(HEADER_ACTIONS_CHANGED_EVENT, reload);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener(HEADER_ACTIONS_CHANGED_EVENT, reload);
      window.removeEventListener("storage", reload);
    };
  }, [moduleId]);
  return pins;
}

// Aufgabe 465b: Eine angeheftete Aktion als sichtbarer Knopf rechts im Kopf.
// Spiegelt die vorhandenen Slot-Knöpfe: Toggle-Aktion (`active`) wie die Lupe
// (`aria-pressed`), Untermenü-Aktion wie der Plus-Menü-Knopf (Dropdown).
function ActionHeaderButton({ action }: { action: AppHeaderAction }) {
  const Icon = action.icon;
  const disabled = !!action.disabled;
  const label = disabled ? action.disabledLabel ?? action.label : action.label;

  if (action.submenu && action.submenu.length > 0) {
    return (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={action.label}
            title={action.label}
            className="shrink-0"
          >
            {Icon ? <Icon size={20} aria-hidden="true" /> : <MoreVertical size={20} aria-hidden="true" />}
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="min-w-[220px] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto bg-surface rounded-xl shadow-2xl p-2 border border-line z-50 me-1"
            sideOffset={8}
            align="end"
          >
            {action.submenu.map((sub) => (
              <ActionMenuItem key={sub.id} action={sub} />
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => { if (!disabled) action.onClick?.(); }}
      disabled={disabled}
      aria-disabled={disabled}
      aria-label={label}
      aria-pressed={action.active}
      title={label}
      className={cn("shrink-0", action.active && "text-accent bg-accent-soft")}
    >
      {Icon && <Icon size={20} aria-hidden="true" />}
    </Button>
  );
}

interface AppHeaderProps {
  /** Sichtbarer Titel. Weglassen, wenn der Gradient (Haus-Detail) den Kontext signalisiert. */
  title?: string;
  /** Screenreader-Titel — Pflicht wenn kein sichtbarer `title`. */
  srTitle?: string;
  /** Kleines Icon vor dem Titel (z.B. Modul-Icon). */
  titleIcon?: React.ReactNode;

  /** Pfeil-zurück links. Default true; Dashboard setzt false. */
  showBack?: boolean;
  /** Pflicht wenn `showBack !== false`. */
  onBack?: () => void;

  /** Ersatz-Inhalt für den Title-Bereich (z.B. Wetter-Mini im Dashboard, Breadcrumb in Wolke). Hat Vorrang vor title/titleIcon. */
  leadingContent?: React.ReactNode;

  /** Plus-Knopf rechts, direkt vor dem Avatar (rund, blau, 44×44). */
  plus?: AppHeaderPlus;

  /** Such-Icon zwischen rightExtra und Avatar. */
  search?: AppHeaderSearch;

  /** Extra-Inhalte rechts (vor Such-Icon + Avatar) — Sortier-Knopf, Call-Status, Mode-Switcher etc. */
  rightExtra?: React.ReactNode;

  /** Modul-spezifische Aktionen fürs Drei-Punkte-Überlauf-Menü (vor dem Avatar). */
  actions?: AppHeaderAction[];

  /** Modul-Kennung — schaltet die pro-Nutzer-Einstellung „Schnellzugriff im Kopf" (465b)
      frei: angeheftete Aktionen werden sichtbar gerendert, der Rest bleibt im Menü. */
  moduleId?: HeaderModuleId;

  /** Tailwind-Klasse für den Hintergrund (z.B. `bg-gradient-to-br from-…`). Ersetzt Default `bg-gray-900`. */
  backgroundGradient?: string;

  // Account-Menü (Pflicht)
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function AppHeader({
  title,
  srTitle,
  titleIcon,
  showBack = true,
  onBack,
  leadingContent,
  plus,
  search,
  rightExtra,
  actions,
  moduleId,
  backgroundGradient,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: AppHeaderProps) {
  const { t } = useTranslation();
  const PlusIconC = plus?.icon ?? PlusIcon;
  // 642g (#34): Ungelesene Support-Antwort? Der rote Punkt reicht vom Avatar in
  // den Menü-Eintrag „Hilfe" durch. Ein Tipp auf den markierten Eintrag springt
  // direkt in „Meine Anliegen" (Deep-Link-Event, das der Hilfe-Screen abfängt),
  // statt nur ins Hilfe-Hauptmenü — so folgt der Nutzer der Punkt-Spur bis zur Quelle.
  const supportUnread = useSupportUnread();

  // 465b: Angeheftete Aktionen wandern aus dem Menü als sichtbare Knöpfe in den
  // Kopf. Ohne Einstellung (oder ohne `moduleId`) bleibt alles im Menü (ruhiger
  // Standard). Reihenfolge der sichtbaren Knöpfe folgt der Modul-Aktions-Liste.
  const pinnedIds = useHeaderActionPins(moduleId);
  const allActions = actions ?? [];
  const visibleActions =
    moduleId && pinnedIds.size > 0 ? allActions.filter((a) => pinnedIds.has(a.id)) : [];
  const menuActions =
    moduleId && pinnedIds.size > 0 ? allActions.filter((a) => !pinnedIds.has(a.id)) : allActions;

  return (
    <header
      className={`px-4 h-16 flex items-center sticky top-0 z-20 border-b border-line ${backgroundGradient ?? "bg-background"}`}
    >
      {/* Left: Back + (Leading | TitleIcon + Title) */}
      <div className="flex items-center gap-2 flex-1 min-w-0">
        {showBack && onBack && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={t("common.back")}
            className="-ms-2"
          >
            <ArrowLeft className="rtl-mirror" size={22} aria-hidden="true" />
          </Button>
        )}
        {leadingContent ?? (
          <>
            {titleIcon && <div className="shrink-0">{titleIcon}</div>}
            {title ? (
              <h1 className="text-lg font-bold text-fg truncate">{title}</h1>
            ) : (
              srTitle && <h1 className="sr-only">{srTitle}</h1>
            )}
          </>
        )}
      </div>

      {/* Right: Extras + Search + Plus + Avatar-Dropdown.
          1360: Plus von der Mitte in die rechte Gruppe direkt vor den Avatar
          gewandert. Vorher rutschte er auf Screens ohne Titel an den linken
          Rand neben den Zurück-Pfeil und wirkte nervös. Jetzt fester Anker
          rechts (WhatsApp/Telegram/Signal-Pattern, daumen-erwartbar). */}
      <div className="flex items-center gap-1.5 shrink-0">
        {rightExtra}

        {search && (
          <Button
            variant="ghost"
            size="icon"
            onClick={search.onToggle}
            aria-label={search.label ?? t("common.search")}
            aria-pressed={search.active}
            title={search.label ?? t("common.search")}
            className={search.active ? "text-accent bg-accent-soft" : ""}
          >
            <Search size={20} aria-hidden="true" />
          </Button>
        )}

        {plus && (
          plus.menuContent ? (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button
                  size="icon"
                  aria-label={plus.label}
                  title={plus.label}
                  disabled={plus.disabled}
                  className={`shrink-0 ${plus.disabled ? "bg-surface-2 text-fg-muted" : ""}`}
                >
                  <PlusIconC size={20} aria-hidden="true" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>{plus.menuContent}</DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : (
            <Button
              size="icon"
              onClick={() => { if (!plus.disabled) plus.onClick?.(); }}
              disabled={plus.disabled}
              aria-disabled={plus.disabled}
              aria-label={plus.disabled ? (plus.disabledLabel ?? plus.label) : plus.label}
              title={plus.disabled ? (plus.disabledLabel ?? plus.label) : plus.label}
              className={`shrink-0 ${plus.disabled ? "bg-surface-2 text-fg-muted" : ""}`}
            >
              <PlusIconC size={20} aria-hidden="true" />
            </Button>
          )
        )}

        {/* 465b: Angeheftete Aktionen sichtbar vor dem Drei-Punkte-Menü. */}
        {visibleActions.map((action) => (
          <ActionHeaderButton key={action.id} action={action} />
        ))}

        {menuActions.length > 0 && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("common.moreActions")}
                title={t("common.moreActions")}
                className="shrink-0"
              >
                <MoreVertical size={20} aria-hidden="true" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              {/* 475: Höhe auf den verfügbaren Platz unter dem Auslöser deckeln
                  und scrollen statt überlaufen. Seit 473 werden Untermenüs (z.B.
                  Haus-Sortierung) flach ins Hauptmenü gemischt — auf kleinen
                  Handy-Schirmen ragte die so verlängerte Liste sonst unten aus
                  dem Fenster. Gilt für alle drei Kopf-Menüs hier. */}
              <DropdownMenu.Content
                className="min-w-[220px] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto bg-surface rounded-xl shadow-2xl p-2 border border-line z-50 me-1"
                sideOffset={8}
                align="end"
              >
                {menuActions.map((action) => (
                  <ActionMenuItem key={action.id} action={action} />
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            {/* 1356: 44×44 statt 40×40 — EAA-Touch-Ziel. Avatar ist auf jedem
                Screen sichtbar, hier zaehlt jeder Klick.
                EAA: Avatar ist selbst der Trigger (echter <button>) — so ist das
                Konto-Menü tastaturbedienbar und hat über aria-label einen Namen. */}
            <ProfileAvatar size={44} aria-label={t("common.myAccount")} />
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="min-w-[220px] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto bg-surface rounded-xl shadow-2xl p-2 border border-line z-50 me-4"
              sideOffset={8}
              align="end"
            >
              <DropdownMenu.Label className="px-2 py-2 text-xs font-semibold text-fg-muted uppercase tracking-wider">
                {t("common.myAccount")}
              </DropdownMenu.Label>

              <DropdownMenu.Item
                onClick={onOpenProfile}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-fg rounded-lg hover:bg-accent hover:text-accent-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg outline-none cursor-pointer transition-colors"
              >
                <User size={18} aria-hidden="true" />
                <span className="font-medium">{t("common.profile")}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onClick={onOpenQRCode}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-fg rounded-lg hover:bg-accent hover:text-accent-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg outline-none cursor-pointer transition-colors"
              >
                <QrCode size={18} aria-hidden="true" />
                <span className="font-medium">{t("common.qrCode")}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onClick={onOpenSettings}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-fg rounded-lg hover:bg-accent hover:text-accent-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg outline-none cursor-pointer transition-colors"
              >
                <Settings size={18} aria-hidden="true" />
                <span className="font-medium">{t("common.settings")}</span>
              </DropdownMenu.Item>

              {onOpenHelp && (
                <DropdownMenu.Item
                  onClick={() => {
                    onOpenHelp();
                    // Bei ungelesener Support-Antwort direkt zu „Meine Anliegen"
                    // durchreichen. Der Hilfe-Screen mountet durch onOpenHelp neu
                    // und fängt das Event in seinem useEffect ab — kurzer Verzug,
                    // bis der Hörer steht (gleiche Mechanik wie der Antwort-Toast).
                    if (supportUnread) {
                      setTimeout(
                        () => window.dispatchEvent(new CustomEvent("aregoland-open-tickets")),
                        100,
                      );
                    }
                  }}
                  className="group flex items-center gap-3 px-3 py-2.5 text-sm text-fg rounded-lg hover:bg-accent hover:text-accent-fg data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg outline-none cursor-pointer transition-colors"
                >
                  <HelpCircle size={18} aria-hidden="true" />
                  <span className="font-medium">{t("common.help")}</span>
                  {supportUnread && (
                    <span
                      // EAA: als Bild mit Namen für Screenreader; ans Zeilenende (ms-auto).
                      className="ms-auto w-2.5 h-2.5 rounded-full bg-red-500 shrink-0"
                      role="img"
                      aria-label={t("help.supportUnreadBadge")}
                    />
                  )}
                </DropdownMenu.Item>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}
