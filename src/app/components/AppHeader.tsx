import { useTranslation } from "react-i18next";
import { User, QrCode, Settings, HelpCircle, Phone, Video } from "lucide-react";
import AppMenu, { type AppMenuAction } from "./AppMenu";
import Button from "./Button";
import ProfileAvatar from "./ProfileAvatar";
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

/**
 * Eine modul-spezifische Header-Aktion. Ist derselbe Eintrag-Typ wie in jedem
 * anderen Menü der App — das Kopf-Menü ist eine Nutzung des gemeinsamen
 * Menü-Bausteins (0.1.33), kein eigener Zweitbau.
 */
export type AppHeaderAction = AppMenuAction;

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

export default function AppHeader({
  title,
  srTitle,
  titleIcon,
  showBack = true,
  onBack,
  leadingContent,
  actions,
  callActions,
  backgroundClass,
  inkClass,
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
            onClick: () => {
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
            },
            trailing: supportUnread ? (
              // EAA: als Bild mit Namen für Screenreader; ans Zeilenende (ms-auto).
              <span
                className="ms-auto w-2.5 h-2.5 rounded-full bg-danger shrink-0"
                role="img"
                aria-label={t("help.supportUnreadBadge")}
              />
            ) : undefined,
          } satisfies AppMenuAction,
        ]
      : []),
    ...pageActions,
  ];

  return (
    <header
      className={`relative px-4 h-16 flex items-center sticky top-0 z-20 border-b border-line ${backgroundClass ?? "bg-background"}`}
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
              <h1 className={`text-lg font-bold truncate ${inkClass ?? "text-fg"}`}>{title}</h1>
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

        {/* Das Kopf-Menü ist eine Nutzung des gemeinsamen Menü-Bausteins
            (0.1.33) — Fläche, Einträge, Trennstriche und die flache Gruppen-
            Darstellung von Untermenüs kommen von dort, nicht aus dem Kopf.
            475: Höhe deckelt der Baustein auf den verfügbaren Platz und scrollt,
            statt unten aus dem Fenster zu ragen. */}
        <AppMenu
          label={t("common.menu")}
          actions={menuActions}
          align="end"
          sideOffset={8}
          contentClassName="me-4"
          trigger={
            /* 1356: 44×44 statt 40×40 — EAA-Touch-Ziel. Avatar ist auf jedem
               Screen sichtbar, hier zaehlt jeder Klick.
               EAA: Avatar ist selbst der Trigger (echter <button>) — so ist das
               Menü tastaturbedienbar und hat über aria-label einen Namen. */
            <ProfileAvatar size={avatarSize} aria-label={t("common.menu")} />
          }
        />
      </div>
    </header>
  );
}
