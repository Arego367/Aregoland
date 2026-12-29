import type { CSSProperties } from "react";
import { useTranslation } from "@/i18n/react";
import { User, QrCode, Settings, HelpCircle, Phone, Video, Search, PanelLeftClose } from "lucide-react";
import AppMenu, { type AppMenuAction } from "./AppMenu";
import Button from "./Button";
import HeaderTitle from "./HeaderTitle";
import ProfileAvatar from "./ProfileAvatar";
import { useHeaderAppearance } from "@/app/hooks/use-header-appearance";
import { BACK_ICONS, PROFILE_SIZE_PX } from "@/app/lib/header-appearance";
import { useColumnSlot } from "./column-slot";

// EIN globaler Kopf für alle Screens. Identische Maße, identische Positionen —
// Wiedererkennung beim Navigieren. Keine Forks pro Screen, Variation nur über
// Props. Aufbau streng nach `0 App Module.md` 0.1.1: links Zurück/Titel, rechts
// NUR das Profil — der Avatar ist der einzige Knopf rechts und öffnet DAS EINE
// Menü (oben die Konto-Punkte, Trennstrich, darunter die Aktionen dieser Seite).
// Kein separates Drei-Punkte-Menü mehr, kein Plus-Knopf, kein Suchfeld, keine
// angehefteten Schnellzugriff-Knöpfe im Kopf — jede Seiten-Aktion läuft über
// `actions` in die untere Gruppe des Profil-Menüs. Die einzigen sichtbaren
// Zusatz-Knöpfe sind eng getippt: `callActions` (Chat, Haus-Kanal),
// `dayTools` (Alltag), `discoverTools` (Entdecken) und `peopleTools`
// (Menschen). Das Zahnrad der Seite
// „Neue Aufgabe" fiel mit 4390 weg.

/**
 * Eine modul-spezifische Header-Aktion. Ist derselbe Eintrag-Typ wie in jedem
 * anderen Menü der App — das Kopf-Menü ist eine Nutzung des gemeinsamen
 * Menü-Bausteins (0.1.33), kein eigener Zweitbau.
 */
export type AppHeaderAction = AppMenuAction;

/** The modules that carry the 4953f gear on their first screen (0.1.1 exception 8). */
export type ModuleGearId = "kreis" | "spaces" | "world" | "cloud" | "cooking";
const MODULE_GEAR_LABEL: Record<ModuleGearId, string> = {
  kreis: "kreis.settingsGear",
  spaces: "spaces.settingsGear",
  world: "world.settingsGear",
  cloud: "cloud.settingsGear",
  cooking: "cooking.settingsAria",
};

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

  /**
   * The header of a conversation: the chat (1:1 and group) and the house's
   * channel. Up to 375 px of its own width its gaps give way, so that the name
   * keeps room (7189, card 0.1.1). No button moves; every other page keeps its
   * spacing at every width.
   */
  conversation?: boolean;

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

  /**
   * Alltag — Lupe und Zahnrad vor dem Profil (0.1.1 Ausnahme 5, 3452i). Eng
   * getippt wie `callActions`: genau diese zwei Knöpfe, kein freier Slot. Die
   * Lupe öffnet die Suchzeile unter dem Kopf (`searchOpen` = gedrückt), das
   * Zahnrad die Einstellungen der gezeigten Ansicht — sein Name kommt mit,
   * weil er je Ansicht ein anderer ist.
   */
  dayTools?: {
    searchOpen: boolean;
    onSearch: () => void;
    settingsLabel: string;
    onSettings: () => void;
  };

  /**
   * Entdecken — ein Zahnrad vor dem Profil (0.1.1 Ausnahme 6, 385j). Eng
   * getippt wie `dayTools`: genau dieser eine Knopf; er öffnet Einstellungen ›
   * Entdecken mit „Kategorien" offen.
   */
  discoverTools?: {
    onSettings: () => void;
  };

  /**
   * Menschen — Lupe, dann Zahnrad vor dem Profil (0.1.1 Ausnahme 7, 4936n).
   * Eng getippt wie `dayTools`: genau diese zwei Knöpfe, kein freier Slot. Die
   * Lupe klappt die Suchzeile auf (`searchOpen` = gedrückt), das Zahnrad
   * „Menschen einstellen" öffnet Einstellungen › Menschen › Liste (5812bw).
   */
  peopleTools?: {
    searchOpen: boolean;
    onSearch: () => void;
    onSettings: () => void;
  };

  /**
   * A page's own gear (5812, card 0.1.61): a page that has settings of its own
   * („Neuer Termin") carries one gear before the profile, the same button as
   * Alltag's. Its name comes with it („Neuer Termin einstellen"); it opens
   * only that page's settings.
   */
  pageGear?: {
    label: string;
    onSettings: () => void;
  };

  /**
   * Kreis, Haus, Welt, Wolke, Kochen — one gear before the profile on the
   * module's first screen (0.1.1 exception 8, 4953f). Narrow like
   * `discoverTools`: exactly this one button, its name comes from the module
   * („Kreis einstellen" …), no free slot. It opens Einstellungen › <module>.
   */
  moduleGear?: {
    module: ModuleGearId;
    onSettings: () => void;
  };

  /**
   * Tailwind-Flächen-Klasse für den Kopf-Hintergrund (voll-deckender Palette-Ton,
   * 0.1.42). Ersetzt den Default `bg-background`.
   *
   * Hieß früher `backgroundGradient` und bekam rohe Verlaufs-Klassen. Der Name
   * war eine Falle: seit der Farb-Auswahl trägt die Haus-Farbe einen Ton-Namen,
   * und `bg-gradient-to-br blue` gibt es nicht — der Kopf stand dann ganz ohne
   * Fläche da. Weil er `sticky` ist, scrollte der Inhalt sichtbar durch ihn
   * hindurch. Wer hier etwas übergibt, übergibt eine fertige Flächen-Klasse.
   */
  backgroundClass?: string;

  /** A free surface colour that has no class (a House's free colour, 4319). */
  backgroundStyle?: CSSProperties;

  /**
   * Aufschrift-Klasse für die neutralen Kopf-Elemente (Titel, Zurück-Pfeil),
   * wenn die Fläche darunter vom NUTZER gewählt ist — heute nur die Haus-Farbe
   * (0.1.42). Ohne Angabe bleibt es bei den Theme-Rollen wie überall sonst.
   *
   * Gehört zusammen mit `backgroundClass`: wer die Fläche setzt, setzt auch die
   * Aufschrift darauf. Wir bessern hier nichts nach — kein aufgezwungener
   * Kontrast, keine automatische Tönung (0.1.2, gleiche Linie wie beim
   * Kopf-Hintergrundbild). Das Profil-Menü und seine Einträge bleiben
   * unberührt: das Menü bringt seine eigene Fläche mit.
   */
  inkClass?: string;

  /**
   * 3461ac: no account menu at all — for the one screen that stands before an
   * account exists (the test device's role pick). Everywhere else the avatar
   * menu is the header's fixed right end (0.1.1).
   */
  noAccountMenu?: boolean;

  // Account-Menü (Pflicht)
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

/**
 * Der Abstand vom Kopf zum Seiten-Inhalt — app-weit EINER (0.1.1).
 *
 * Warum als Konstante und nicht pro Seite: er stand in 30 Bildschirmen einzeln
 * hingeschrieben, meist als `p-4`, dazwischen aber auch `py-3` und `py-4`. Das
 * war kein Standard, sondern dieselbe Zahl an vielen Stellen — mit dem
 * Ergebnis, dass der Inhalt je nach Seite unterschiedlich weit unter der
 * Trennlinie begann. Jetzt eine Stelle; wer sie ändert, ändert sie überall.
 *
 * `pt-2` ist eine Abstands-Stufe; die rechnen ohnehin aus der Dichte-Rolle
 * (`--spacing`, 0.1.2), die Einstellung des Nutzers nimmt den Abstand also mit.
 * Das galt schon für das abgelöste `p-4` — verboten ist nicht die Stufe,
 * sondern die freie Pixelzahl (`pt-[13px]`). Bei normaler Dichte sind es
 * **8 px** (vorher 16, zwischenzeitlich 12). Der Maßstab war die vollste Seite,
 * nicht die schönste: unter Menschen sah 12 gut aus, in den Einstellungen war
 * es zu viel.
 *
 * Gilt für den **scrollenden Seiten-Körper** (`flex-1 overflow-y-auto`), und
 * nur OBEN. Links, rechts und unten bleibt jede Seite bei dem, was sie hat —
 * der untere Rand war ausdrücklich nicht Teil des Auftrags. Werkzeug- und
 * Such-Leisten direkt unter dem Kopf behalten ihre eigene, oben und unten
 * gleiche Polsterung (`py-2`): sie sind Kopf-Zubehör, nicht der Inhalt, und
 * eine einseitig geänderte Leiste stünde schief. Seit 8 px ist das ohnehin
 * derselbe Wert — alles unter dem Kopf steht gleich weit weg, egal ob eine
 * Leiste dazwischen sitzt. Woran man sie erkennt (0.1.1): eine Leiste, die den
 * Inhalt darunter UMSCHALTET oder FILTERT, gehört zum Kopf; eine Fläche, die
 * SELBST Inhalt zeigt, ist der Körper.
 */
export const SCREEN_BODY_TOP = "pt-2";

/**
 * Der Seitenrand — die senkrechte Kante, app-weit EINE (0.1.50).
 *
 * Der waagerechte Bruder von `SCREEN_BODY_TOP` darüber, aus demselben Befund:
 * nachgezählt stand der Wert app-weit an rund 1470 Stellen einzeln im Code,
 * ohne gemeinsame Stelle. Derselbe Wert an vielen Stellen ist kein Standard,
 * sondern eine wiederholte Zahl — und dann rutscht eine davon ab, ohne dass es
 * jemandem auffällt.
 *
 * Warum getrennt vom senkrechten und nicht eine Konstante für beides: oben ist
 * der Wert nur Luft (darf schrumpfen, Maßstab ist die vollste Seite, darum
 * 8 px), hier ist er eine KANTE. Titel im Kopf, Leiste darunter, Text im
 * Inhalt und die Kante jeder Karte stehen auf derselben senkrechten Linie;
 * weicht eine Ebene um 4 px ab, sieht man das sofort als Versatz — dreifach
 * übereinander. Genau das war der Auslöser (Such-Leisten auf 12 zwischen Kopf
 * und Liste auf 16).
 *
 * Drei Stufen, mehr gibt es nicht. Ein vierter Wert kommt nicht dazu, ohne
 * dass er in 0.1.50 steht — sonst ist der nächste Durchgang derselbe wie
 * dieser. Weggefallen sind damit 8, 12, 20 und 24 px als SEITENRAND; 12 bleibt
 * ausschließlich die Innen-Stufe der Karte, 8 ausschließlich das
 * Kalender-Monatsgitter (die eine namentlich eingetragene Ausnahme).
 *
 * Alle drei sind Abstands-Stufen, keine freien Pixelzahlen (`px-[15px]`) — die
 * Stufen rechnen aus der Dichte-Rolle (`--spacing`, 0.1.2), die Einstellung des
 * Nutzers nimmt den Rand also mit.
 *
 * Diese hier ist Stufe „Rand" — 16 px, der Regelfall: Kopf, Leisten unter dem
 * Kopf, scrollender Seiten-Körper, Blätter und Dialoge, die äußere Kante jeder
 * Karte. Die beiden anderen Stufen stehen direkt darunter.
 */
export const SCREEN_EDGE = "px-4";

/**
 * Stufe „Randbündig" — 0. NUR dort, wo der Rand eine Ebene tiefer wandert,
 * nicht dort, wo er verschwindet: die Zeile trägt ihn dann selbst und steht auf
 * denselben `SCREEN_EDGE`, damit Hover-Fläche und Trennstrich bis an den Rand
 * laufen, der Text aber in der Flucht bleibt. Absichtlich eine leere Klasse und
 * kein weggelassenes Attribut — so ist am Aufrufer les- und prüfbar, dass hier
 * jemand randbündig WOLLTE und nicht die Polsterung vergessen hat.
 */
export const FLUSH_EDGE = "";

/**
 * 7189: the header's icon buttons are 44 px and stay it. `w-11` counts from the
 * text size and the spacing choice, so at „Sehr groß" each button took 55 px
 * for the same glyph, and the chat header had no room left for the name.
 */
const HEADER_ICON = "shrink-0 w-[44px] h-[44px]";

/**
 * 7189: what gives way in the header of a conversation while the header itself
 * is at most 375 px wide. Fixed px, so neither text size nor spacing choice
 * takes room from the name. `back` puts the 22 px arrow on the 16 px edge; the
 * own picture is 44 px there whatever size is chosen.
 */
const NARROW = {
  edge: "[@container(max-width:375px)]:px-[16px]",
  noGap: "[@container(max-width:375px)]:gap-0",
  back: "[@container(max-width:375px)]:-ms-[11px]",
  picture: "[@container(max-width:375px)]:w-[44px]! [@container(max-width:375px)]:h-[44px]!",
} as const;

export default function AppHeader({
  title,
  srTitle,
  titleIcon,
  showBack = true,
  onBack,
  leadingContent,
  conversation = false,
  actions,
  callActions,
  dayTools,
  pageGear,
  discoverTools,
  moduleGear,
  peopleTools,
  backgroundClass,
  backgroundStyle,
  inkClass,
  noAccountMenu = false,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: AppHeaderProps) {
  const { t } = useTranslation();
  // 723a: Kopf-Personalisierung (0.1.1) — austauschbares Zurück-Symbol, Profil-
  // Größe und ein eigenes Kopf-Hintergrundbild, alles lokal pro Gerät. Der
  // Kern-Aufbau (Zurück/Titel — Profil-Menü) bleibt fix; nur das Aussehen wandert.
  const headerAppearance = useHeaderAppearance();
  const BackIcon = BACK_ICONS[headerAppearance.backIcon];
  const avatarSize = PROFILE_SIZE_PX[headerAppearance.profileSize];
  // 4873 (0.1.120): in the column frame only the rightmost column with a header
  // carries the profile picture, and a column that may go offers to hide itself.
  const columnSlot = useColumnSlot();
  const accountMenu = !noAccountMenu && columnSlot?.accountMenu !== false;

  // Konto-Punkte + Seiten-Aktionen in EINER Liste für den Menü-Baustein
  // (0.1.33). Der Trennstrich der ersten Seiten-Aktion setzt die untere Gruppe
  // ab; ein eigener `separatorBefore` der ersten Aktion fällt weg, sonst
  // stünden zwei Striche übereinander (`separatorBefore` gruppiert nur
  // INNERHALB der Seiten-Aktionen).
  const pageActions = (actions ?? []).map((action, i) =>
    i === 0 ? { ...action, separatorBefore: true } : action,
  );

  const menuActions: AppMenuAction[] = [
    { id: "account-profile", label: t("common.profile"), icon: User, onClick: onOpenProfile },
    { id: "account-qr", label: t("common.qrCode"), icon: QrCode, onClick: onOpenQRCode },
    { id: "account-settings", label: t("common.settings"), icon: Settings, onClick: onOpenSettings },
    ...(onOpenHelp
      ? [
          {
            id: "account-help",
            label: t("common.help"),
            icon: HelpCircle,
            onClick: onOpenHelp,
          } satisfies AppMenuAction,
        ]
      : []),
    ...pageActions,
  ];

  // A container's width is its content's, so the edge stands on the row inside it.
  const narrow = (cls: string) => (conversation ? cls : "");

  return (
    <header
      className={`relative ${conversation ? "@container" : ""} h-16 sticky top-0 z-20 border-b border-line ${backgroundClass ?? (backgroundStyle ? "" : "bg-background")}`}
      style={backgroundStyle}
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

      <div className={`h-full flex items-center ${SCREEN_EDGE} ${narrow(NARROW.edge)}`}>
      {/* Left: Back + (Leading | TitleIcon + Title) */}
      <div className={`relative flex items-center gap-2 flex-1 min-w-0 ${narrow(NARROW.noGap)}`}>
        {showBack && onBack && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={t("common.back")}
            data-device-back
            className={`${HEADER_ICON} -ms-2 ${narrow(NARROW.back)}`}
          >
            {/* Die Aufschrift-Farbe sitzt am SYMBOL, nicht am Knopf. Am Knopf
                stünde sie neben der `text-fg-muted` der ghost-Variante, und
                welche der beiden gewinnt, entscheidet die Reihenfolge im
                erzeugten Stylesheet — nicht die im class-Attribut; dazu zöge
                `hover:text-fg` sie beim Überfahren ohnehin wieder weg. Am
                eigenen Element gibt es den Streit gar nicht erst. */}
            <BackIcon className={`rtl-mirror ${inkClass ?? ""}`} size={22} aria-hidden="true" />
          </Button>
        )}
        {leadingContent ?? (
          <>
            {titleIcon && <div className="shrink-0">{titleIcon}</div>}
            {title ? (
              /* 6865, 6910: two lines at most, and smaller only until it is whole. */
              <HeaderTitle title={title} inkClass={inkClass} />
            ) : (
              srTitle && <h1 className="sr-only">{srTitle}</h1>
            )}
          </>
        )}
      </div>

      {/* Right: NUR das Profil (0.1.1). Der Avatar ist der einzige Knopf rechts
          und öffnet DAS EINE Menü — oben die Konto-Punkte, Trennstrich, darunter
          die Aktionen dieser Seite. Kein zweites Kopf-Menü (ruhiger Kopf). */}
      <div className={`relative flex items-center gap-1.5 shrink-0 ${narrow(NARROW.noGap)}`}>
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
              className={HEADER_ICON}
            >
              <Video size={20} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={callActions.onAudio}
              aria-label={t("chat.callAudio")}
              className={HEADER_ICON}
            >
              <Phone size={20} aria-hidden="true" />
            </Button>
          </>
        )}

        {/* Alltag-Ausnahme (0.1.1, 5): Lupe, dann Zahnrad — ghost, 44×44. */}
        {dayTools && (
          <>
            <Button
              variant={dayTools.searchOpen ? "soft" : "ghost"}
              tone="accent"
              size="icon"
              onClick={dayTools.onSearch}
              aria-pressed={dayTools.searchOpen}
              className={HEADER_ICON}
            >
              <span className="sr-only">{t("common.search")}</span>
              <Search size={20} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={dayTools.onSettings}
              aria-label={dayTools.settingsLabel}
              className={HEADER_ICON}
            >
              <Settings size={20} aria-hidden="true" />
            </Button>
          </>
        )}

        {/* Menschen-Ausnahme (0.1.1, 7): Lupe, dann Zahnrad — ghost, 44×44. */}
        {peopleTools && (
          <>
            <Button
              variant={peopleTools.searchOpen ? "soft" : "ghost"}
              tone="accent"
              size="icon"
              onClick={peopleTools.onSearch}
              aria-pressed={peopleTools.searchOpen}
              className={HEADER_ICON}
            >
              {/* Name as content, not aria-label: Android drops an aria-label
                  on a toggle button (0.3, check-android-names). */}
              <span className="sr-only">{t("common.search")}</span>
              <Search size={20} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={peopleTools.onSettings}
              aria-label={t("menschen.settingsGear")}
              className={HEADER_ICON}
            >
              <Settings size={20} aria-hidden="true" />
            </Button>
          </>
        )}

        {/* 5812 a page's own gear: one gear — ghost, 44×44, like Alltag's. */}
        {pageGear && (
          <Button
            variant="ghost"
            size="icon"
            onClick={pageGear.onSettings}
            aria-label={pageGear.label}
            className={HEADER_ICON}
          >
            <Settings size={20} aria-hidden="true" />
          </Button>
        )}

        {/* 4953f module gear (0.1.1, 8): one gear — ghost, 44×44. */}
        {moduleGear && (
          <Button
            variant="ghost"
            size="icon"
            onClick={moduleGear.onSettings}
            aria-label={t(MODULE_GEAR_LABEL[moduleGear.module])}
            className={HEADER_ICON}
            data-module-gear={moduleGear.module}
          >
            <Settings size={20} aria-hidden="true" />
          </Button>
        )}

        {/* Entdecken-Ausnahme (0.1.1, 6): ein Zahnrad — ghost, 44×44. */}
        {discoverTools && (
          <Button
            variant="ghost"
            size="icon"
            onClick={discoverTools.onSettings}
            aria-label={t("discover.settingsGear")}
            className={HEADER_ICON}
          >
            <Settings size={20} aria-hidden="true" />
          </Button>
        )}


        {/* Das Kopf-Menü ist eine Nutzung des gemeinsamen Menü-Bausteins
            (0.1.33) — Fläche, Einträge, Trennstriche und die flache Gruppen-
            Darstellung von Untermenüs kommen von dort, nicht aus dem Kopf.
            475: Höhe deckelt der Baustein auf den verfügbaren Platz und scrollt,
            statt unten aus dem Fenster zu ragen. */}
        {/* 4873 (0.1.120): „Spalte ausblenden" — styled like the back button,
            before the profile picture; only in a column the frame lets go. */}
        {columnSlot?.onHide && (
          <Button
            variant="ghost"
            size="icon"
            onClick={columnSlot.onHide}
            aria-label={t("columnFrame.hide")}
            className={HEADER_ICON}
            data-column-hide
          >
            <PanelLeftClose className={`rtl-mirror ${inkClass ?? ""}`} size={20} aria-hidden="true" />
          </Button>
        )}

        {accountMenu && <AppMenu
          label={t("common.menu")}
          actions={menuActions}
          align="end"
          sideOffset={8}
          contentClassName="me-4"
          trigger={
            /* 1356: 44×44 statt 40×40 — EAA-Touch-Ziel. Avatar ist auf jedem
               Screen sichtbar, hier zaehlt jeder Klick.
               EAA: Avatar ist selbst der Trigger (echter <button>) — so ist das
               Menü tastaturbedienbar und hat über `label` (Inhalt, 3636) einen Namen. */
            <ProfileAvatar size={avatarSize} label={t("common.menu")} className={narrow(NARROW.picture)} data-app-menu="header" />
          }
        />}
      </div>
      </div>
    </header>
  );
}
