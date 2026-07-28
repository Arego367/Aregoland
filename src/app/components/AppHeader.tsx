import { useTranslation } from "react-i18next";
import { User, QrCode, Settings, HelpCircle, Check, Phone, Video } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import Button from "./Button";
import ProfileAvatar from "./ProfileAvatar";
import { cn } from "./ui/utils";
import { useSupportUnread } from "@/app/hooks/use-support-unread";
import { useHeaderAppearance } from "@/app/hooks/use-header-appearance";
import { BACK_ICONS, PROFILE_SIZE_PX } from "@/app/lib/header-appearance";

// EIN globaler Kopf für alle Screens. Identische Maße, identische Positionen —
// Wiedererkennung beim Navigieren. Keine Forks pro Screen, Variation nur über
// Props. Aufbau streng nach `0 App Modul.md` 0.1.1: links Zurück/Titel, rechts
// NUR das Profil — der Avatar ist der einzige Knopf rechts und öffnet DAS EINE
// Menü (oben die Konto-Punkte, Trennstrich, darunter die Aktionen dieser Seite).
// Kein separates Drei-Punkte-Menü mehr, kein Plus-Knopf, kein Suchfeld, keine
// angehefteten Schnellzugriff-Knöpfe im Kopf — jede Seiten-Aktion läuft über
// `actions` in die untere Gruppe des Profil-Menüs.

/** Eine modul-spezifische Header-Aktion. Entweder flach (`onClick`) oder mit Untermenü (`submenu`). */
export interface AppHeaderAction {
  /** Stabile ID — app-weit pro Modul eindeutig. */
  id: string;
  /** Sichtbarer/vorgelesener Name der Aktion (deutsch). */
  label: string;
  // ElementType<any>, damit Lucides ForwardRefExoticComponent durchgeht.
  // Optional: Radio-Untermenü-Einträge (z.B. Sortier-Optionen) zeigen nur den
  // Haken statt eines vorangestellten Icons.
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

interface AppHeaderProps {
  /** Sichtbarer Titel. Weglassen, wenn `leadingContent` (z.B. Wetter, Breadcrumb) den Kontext signalisiert. */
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

  /** Modul-spezifische Aktionen — untere Gruppe des Profil-Menüs (0.1.1). */
  actions?: AppHeaderAction[];

  /**
   * Chat UND Haus-Kanal — die einzige sichtbare Zusatz-Aktion im Kopf (0.1.1
   * Ausnahmen 3 + 4): die Anruf-Knöpfe (Video/Audio) rechts vor dem Profil-
   * Avatar, weil Anrufen im Chat/Kanal die Hauptaktion ist. Bewusst eng getippt
   * statt eines freien Slots wie dem früheren `rightExtra`: so kann keine Seite
   * wieder beliebige eigene Icons in den Kopf hängen. Jede andere Seiten-Aktion
   * gehört in `actions`.
   */
  callActions?: {
    onAudio: () => void;
    onVideo: () => void;
  };

  /** Tailwind-Klasse für den Hintergrund (z.B. `bg-gradient-to-br from-…`). Ersetzt Default `bg-background`. */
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
  actions,
  callActions,
  backgroundGradient,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: AppHeaderProps) {
  const { t } = useTranslation();
  // 642g (#34): Ungelesene Support-Antwort? Der rote Punkt reicht vom Avatar in
  // den Menü-Eintrag „Hilfe" durch. Ein Tipp auf den markierten Eintrag springt
  // direkt in „Meine Anliegen" (Deep-Link-Event, das der Hilfe-Screen abfängt),
  // statt nur ins Hilfe-Hauptmenü — so folgt der Nutzer der Punkt-Spur bis zur Quelle.
  const supportUnread = useSupportUnread();

  // 723a: Kopf-Personalisierung (0.1.1) — austauschbares Zurück-Symbol, Profil-
  // Größe und ein eigenes Kopf-Hintergrundbild, alles lokal pro Gerät. Der
  // Kern-Aufbau (Zurück/Titel — Profil-Menü) bleibt fix; nur das Aussehen wandert.
  const headerAppearance = useHeaderAppearance();
  const BackIcon = BACK_ICONS[headerAppearance.backIcon];
  const avatarSize = PROFILE_SIZE_PX[headerAppearance.profileSize];

  const menuActions = actions ?? [];

  return (
    <header
      className={`relative px-4 h-16 flex items-center sticky top-0 z-20 border-b border-line ${backgroundGradient ?? "bg-background"}`}
    >
      {/* 723a: Kopf-Hintergrundbild — eigenes Foto hinter dem Kopf-Inhalt.
          Bewusst OHNE erzwungene Lesbarkeits-Tönung (Prinzip 0.1.1: Werkzeuge
          geben, Nutzer entscheidet). Rein dekorativ, für Screenreader versteckt. */}
      {headerAppearance.image && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-cover bg-center pointer-events-none"
          style={{ backgroundImage: `url("${headerAppearance.image}")` }}
        />
      )}

      {/* Left: Back + (Leading | TitleIcon + Title) */}
      <div className="relative flex items-center gap-2 flex-1 min-w-0">
        {showBack && onBack && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={t("common.back")}
            className="-ms-2"
          >
            <BackIcon className="rtl-mirror" size={22} aria-hidden="true" />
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

      {/* Right: NUR das Profil (0.1.1). Der Avatar ist der einzige Knopf rechts
          und öffnet DAS EINE Menü — oben die Konto-Punkte, Trennstrich, darunter
          die Aktionen dieser Seite. Kein zweites Kopf-Menü (ruhiger Kopf). */}
      <div className="relative flex items-center gap-1.5 shrink-0">
        {/* Chat-/Haus-Kanal-Ausnahme (0.1.1): Anruf-Knöpfe vor dem Profil. Reihenfolge
            Video → Audio wie gehabt; Farbe/Größe kommen aus dem Standard-Button
            (ghost, 44×44), nicht aus einer eigenen Klasse. */}
        {callActions && (
          <>
            <Button
              variant="ghost"
              size="icon"
              onClick={callActions.onVideo}
              aria-label={t("chat.callVideo")}
              className="shrink-0"
            >
              <Video size={20} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={callActions.onAudio}
              aria-label={t("chat.callAudio")}
              className="shrink-0"
            >
              <Phone size={20} aria-hidden="true" />
            </Button>
          </>
        )}

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            {/* 1356: 44×44 statt 40×40 — EAA-Touch-Ziel. Avatar ist auf jedem
                Screen sichtbar, hier zaehlt jeder Klick.
                EAA: Avatar ist selbst der Trigger (echter <button>) — so ist das
                Menü tastaturbedienbar und hat über aria-label einen Namen. */}
            <ProfileAvatar size={avatarSize} aria-label={t("common.menu")} />
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            {/* 475: Höhe auf den verfügbaren Platz unter dem Auslöser deckeln und
                scrollen statt überlaufen. Untermenüs (z.B. Haus-Sortierung)
                mischen sich seit 473 flach ins Menü, und seit dem Zusammenlegen
                hängen Konto-Punkte UND Seiten-Aktionen in derselben Liste — auf
                kleinen Handy-Schirmen ragte sie sonst unten aus dem Fenster. */}
            <DropdownMenu.Content
              className="min-w-[220px] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto bg-surface rounded-xl shadow-2xl p-2 border border-line z-50 me-4"
              sideOffset={8}
              align="end"
            >
              <DropdownMenu.Label className="px-2 py-2 text-xs font-semibold text-fg-muted uppercase tracking-wider">
                {t("common.menu")}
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
                      className="ms-auto w-2.5 h-2.5 rounded-full bg-danger shrink-0"
                      role="img"
                      aria-label={t("help.supportUnreadBadge")}
                    />
                  )}
                </DropdownMenu.Item>
              )}

              {/* Untere Gruppe: die Aktionen DIESER Seite (0.1.1) — durch einen
                  Trennstrich von den Konto-Punkten abgesetzt. Hat die Seite keine
                  eigenen Aktionen, entfällt der ganze Teil samt Strich.
                  Der Trennstrich der ersten Aktion fällt weg: der Gruppen-Strich
                  steht ja schon davor, zwei Striche übereinander wären ein Fehler
                  im Bild (`separatorBefore` gruppiert nur INNERHALB der Aktionen). */}
              {menuActions.length > 0 && (
                <>
                  <DropdownMenu.Separator className="h-px bg-line my-1" />
                  {menuActions.map((action, i) => (
                    <ActionMenuItem
                      key={action.id}
                      action={i === 0 && action.separatorBefore ? { ...action, separatorBefore: false } : action}
                    />
                  ))}
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}
