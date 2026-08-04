import { useState } from "react";
import {
  Heart, Users, Map, Globe,
  Calendar, Plus, Info,
} from "lucide-react";
import { useTranslation } from 'react-i18next';
import AppHeader from "./AppHeader";
import Button from "./Button";
import SettingsCard from "./SettingsCard";
import SettingRow from "./SettingRow";
import TextField from "./TextField";
import NoticeBox from "./NoticeBox";
import { showAppToast } from "@/app/lib/app-toast";
import { PALETTE_SOLID_CLASS, type PaletteTone } from "@/app/lib/palette-color";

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

  const handleCreateSpace = () => {
    // Probe-Aufbau: es wird noch nichts angelegt. Die Rückmeldung läuft über den
    // Toast-Baustein (0.1.20), nicht über die System-Meldung `alert()` — die
    // sieht auf jedem Gerät anders aus und kennt das Erscheinungsbild nicht.
    showAppToast({ text: t('discover.createSuccess'), type: "success" });
    setView("overview");
  };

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

  if (view === "create") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('discover.createSpace'), () => setView("overview"))}

        <div className="flex-1 overflow-y-auto p-4 pb-24">
          <div className="max-w-md mx-auto space-y-6">

            {/* Name */}
            <TextField
              label={t('discover.spaceName')}
              value={newSpaceName}
              onChange={setNewSpaceName}
              placeholder={t('discover.spaceNamePlaceholder')}
            />

            {/* Category */}
            <div className="space-y-2">
              <div className="text-sm font-medium text-fg-muted ms-1">{t('discover.category')}</div>
              <div className="grid grid-cols-2 gap-2">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    aria-pressed={selectedCategory === cat.id}
                    className={`flex items-center gap-2 p-3 min-h-[44px] rounded-xl border transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      selectedCategory === cat.id
                        ? "bg-accent border-accent text-accent-fg"
                        : "bg-surface border-line text-fg-muted hover:bg-surface-2"
                    }`}
                  >
                    <cat.icon size={16} aria-hidden="true" />
                    <span className="text-sm font-medium">{cat.label}</span>
                  </button>
                ))}
              </div>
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
              {/* Kein „Premium"-Etikett mehr — Aregoland ist kostenlos, es
                  gibt keinen Bezahl-Tarif, den dieser Schalter bräuchte. */}
              <SettingRow
                title={t('discover.verifiedOnly')}
                checked={requireVerification}
                onChange={setRequireVerification}
              />
            </SettingsCard>

            <Button block size="lg" onClick={handleCreateSpace}>
              {t('discover.createBtn')}
            </Button>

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
