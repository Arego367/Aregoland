import { useEffect } from "react";
import {
  Heart, Users, Map, Globe, Calendar,
} from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader from "./AppHeader";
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

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans relative">
      {renderHeader(t('discover.title'), onBack)}

      <div className="flex-1 overflow-y-auto p-4 pb-24">
        <div className="max-w-lg mx-auto space-y-6">

          {/* Categories in the World row form (0.1.109, exception Discover) —
              display only, no row is tappable. */}
          <div className="space-y-2">
            {CATEGORIES.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center gap-3 p-3 min-h-[64px] rounded-2xl bg-surface border border-line"
              >
                {/* Voll-deckender Palette-Ton mit weißem Glyph — die
                    dokumentierte Paarung (0.1.2). */}
                <div
                  className={`shrink-0 w-12 h-12 rounded-xl flex items-center justify-center shadow-md shadow-fg/20 text-white ${PALETTE_SOLID_CLASS[cat.tone]}`}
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

        </div>
      </div>

    </div>
  );
}
