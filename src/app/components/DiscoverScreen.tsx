import { useEffect, useState } from "react";
import {
  Heart, Users, Map, Globe,
  Calendar, Plus, Info,
} from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader from "./AppHeader";
import Button from "./Button";
import SettingsCard from "./SettingsCard";
import SettingRow from "./SettingRow";
import RadioCardGroup from "./RadioCardGroup";
import TextField from "./TextField";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import { PALETTE_SOLID_CLASS, type PaletteTone } from "@/app/lib/palette-color";
import { isScreenFskBlocked } from "@/app/lib/fsk-catalog";
import { useTileReachable } from "@/app/lib/tile-gate";

interface DiscoverScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

// Types
type ConnectCategory = "dating" | "friends" | "travel" | "events" | "networking";

interface CategoryInfo {
  id: ConnectCategory;
  label: string;
  description: string;
  icon: React.ElementType;
  /** Kachel-Farbe — ein Ton der Icon-Palette (0.1.2), kein harter Verlauf. */
  tone: PaletteTone;
}

export default function DiscoverScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: DiscoverScreenProps) {
  const { t } = useTranslation();

  const CATEGORIES: CategoryInfo[] = [
    {
      id: "dating",
      label: t('discover.dating'),
      description: t('discover.datingDesc'),
      icon: Heart,
      tone: "pink",
    },
    {
      id: "friends",
      label: t('discover.friendships'),
      description: t('discover.friendshipsDesc'),
      icon: Users,
      tone: "blue",
    },
    {
      id: "travel",
      label: t('discover.travel'),
      description: t('discover.travelDesc'),
      icon: Map,
      tone: "green",
    },
    {
      id: "events",
      label: t('discover.events'),
      description: t('discover.eventsDesc'),
      icon: Calendar,
      tone: "violet",
    },
    {
      id: "networking",
      label: t('discover.networking'),
      description: t('discover.networkingDesc'),
      icon: Globe,
      tone: "amber",
    }
  ];
  const [view, setView] = useState<"overview" | "create">("overview");
  const [showVerifiedOnly, setShowVerifiedOnly] = useState(false);

  // Creation State
  const [newSpaceName, setNewSpaceName] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<ConnectCategory>("dating");
  const [description, setDescription] = useState("");
  const [requireVerification, setRequireVerification] = useState(false);
  // Der Vorschau-Hinweis unter „Erstellen" — er bleibt stehen, bis der Weg
  // wieder verlassen wird.
  const [createNote, setCreateNote] = useState(false);

  const handleCreateSpace = () => {
    // Probe-Aufbau: es wird noch nichts angelegt — und genau das sagt die
    // Rückmeldung jetzt, statt „erstellt!" zu behaupten. Sie steht unter dem
    // Knopf, der sie ausgelöst hat, und bleibt dort stehen (`0 App Module.md`
    // 0.1.56); der frühere Toast war nach sechs Sekunden weg, und wer ihn
    // verpasste, hielt ein Haus für angelegt, das es nie gab (**P14**: was nicht
    // ging, sagt warum). Darum springt die Ansicht auch nicht mehr zurück.
    setCreateNote(true);
  };

  // 2942j: Discover guards itself, like WorldScreen does for the world lever.
  // Whatever way led here (remembered spot, start screen, a level drop while
  // open), below `tile:discover` the screen renders nothing and leaves at once
  // — catalogue rule 1: no lock, no "from 18", no trace.
  const reachable = useTileReachable("discover");
  useEffect(() => {
    if (!reachable) onBack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reachable]);
  if (!reachable) return null;

  const renderHeader = (title: string, backAction: () => void) => (
    <AppHeader
      title={title}
      onBack={backAction}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
    />
  );

  // 2947d: the screen's own check, behind App's render gate — whoever mounts
  // it, an account below tile:discover sees nothing.
  if (isScreenFskBlocked("discover")) return null;

  if (view === "create") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('discover.createSpace'), () => setView("overview"))}

        <div className="flex-1 overflow-y-auto p-4 pb-24">
          {/* Standard-Spalte (0.1.50) — die Übersicht desselben Bildschirms stand
              schon auf `max-w-lg`, das Anlegen-Formular auf `max-w-md`. */}
          <div className="max-w-lg mx-auto space-y-6">

            {/* Name */}
            <TextField
              label={t('discover.spaceName')}
              value={newSpaceName}
              onChange={setNewSpaceName}
              placeholder={t('discover.spaceNamePlaceholder')}
            />

            {/* Category */}
            {/* Genau EINE aus fünf, jede mit Symbol und Erklärtext → Auswahl-Karten
                (0.1.16). Von Hand trug die gewählte Kachel die VOLLE Akzent-Fläche;
                die gehört der EINEN Haupt-Aktion — hier dem „Erstellen" darunter —
                und nicht einem gewählten Eintrag (0.1.7). Die Pillen-Reihe (0.1.15)
                scheidet aus: gemessen braucht sie mit diesen fünf Beschriftungen
                617 px („Freundschaften" allein 117 px), der Behälter hier ist auf
                einem 375-px-Handy 343 px breit. Die Erklärtexte standen bisher nur
                in der Übersicht; die Karte zeigt sie da, wo gewählt wird. */}
            <div className="space-y-2">
              <div className="text-sm font-medium text-fg-muted ms-1">{t('discover.category')}</div>
              <RadioCardGroup<ConnectCategory>
                ariaLabel={t('discover.category')}
                value={selectedCategory}
                onChange={setSelectedCategory}
                options={CATEGORIES.map((cat) => ({
                  value: cat.id,
                  label: cat.label,
                  description: cat.description,
                  icon: <cat.icon size={16} />,
                }))}
              />
            </div>

            {/* Description */}
            <TextField
              form="multiline"
              label={t('discover.description')}
              value={description}
              onChange={setDescription}
              placeholder={t('discover.descPlaceholder')}
              rows={4}
            />

            {/* Verification Toggle */}
            <SettingsCard padding="md">
              {/* Kein „Premium"-Etikett mehr — es gibt keinen Bezahl-Tarif, den
                  dieser Schalter bräuchte, also auch nichts zu beschriften.
                  Nicht wegen eines Preis-Verbots: P15 erlaubt einen Preis in
                  Euro. Käme ein Tarif, stünde sein Betrag in Euro dabei. */}
              <SettingRow
                title={t('discover.verifiedOnly')}
                checked={requireVerification}
                onChange={setRequireVerification}
              />
            </SettingsCard>

            <Button
              block
              size="lg"
              onClick={handleCreateSpace}
              aria-describedby={createNote ? "entdecken-vorschau-hinweis" : undefined}
            >
              {t('discover.createBtn')}
            </Button>
            {/* Ansage-Bereich steht vorher schon da (0.1.64): der Hinweis kommt nach dem
                Tippen auf „Erstellen" — sonst bliebe er stumm. */}
            <LiveRegion tone="polite">
              {createNote && (
                <NoticeBox tone="info" icon={<Info size={16} aria-hidden="true" />}>
                  <p id="entdecken-vorschau-hinweis">{t('discover.createPreviewNote')}</p>
                </NoticeBox>
              )}
            </LiveRegion>

          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans relative">
      {renderHeader(t('discover.title'), onBack)}

      <div className="flex-1 overflow-y-auto p-4 pb-24">
        <div className="max-w-lg mx-auto space-y-6">

          <NoticeBox tone="warning" icon={<Info size={20} aria-hidden="true" />}>
            <div className="font-medium mb-1">{t('discover.previewTitle')}</div>
            <p>{t('discover.previewBody')}</p>
          </NoticeBox>

          {/* Intro-Karte */}
          <SettingsCard padding="lg" className="space-y-3">
            <h2 className="text-2xl font-bold text-fg">{t('discover.findCommunity')}</h2>
            <p className="text-sm text-fg-muted">{t('discover.findCommunityDesc')}</p>
            <SettingRow
              title={t('discover.verifiedOnly')}
              checked={showVerifiedOnly}
              onChange={setShowVerifiedOnly}
            />
          </SettingsCard>

          {/* Categories Grid */}
          <div className="space-y-3">
            {CATEGORIES.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center gap-3 p-4 rounded-2xl bg-surface border border-line"
              >
                {/* Voll-deckender Palette-Ton mit weißem Glyph — die
                    dokumentierte Paarung (0.1.2). */}
                <div
                  className={`shrink-0 w-12 h-12 rounded-xl flex items-center justify-center text-white ${PALETTE_SOLID_CLASS[cat.tone]}`}
                  aria-hidden="true"
                >
                  <cat.icon size={22} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-fg">{cat.label}</h3>
                  <p className="text-xs text-fg-muted mt-0.5">{cat.description}</p>
                </div>
              </div>
            ))}
          </div>

          <Button variant="secondary" block size="lg" onClick={() => setView("create")}>
            <Plus size={20} aria-hidden="true" /> {t('discover.newConnectSpace')}
          </Button>

        </div>
      </div>

    </div>
  );
}
