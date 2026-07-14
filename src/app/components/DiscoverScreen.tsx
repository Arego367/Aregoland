import { useState } from "react";
import {
  Heart, Users, Map, Globe,
  Calendar, CheckCircle, Plus, ChevronRight, Info,
} from "lucide-react";
import { useTranslation } from 'react-i18next';
import { motion } from "motion/react";
import AppHeader from "./AppHeader";
import Toggle from "./Toggle";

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
  color: string;
}

export default function DiscoverScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: DiscoverScreenProps) {
  const { t } = useTranslation();

  const CATEGORIES: CategoryInfo[] = [
    {
      id: "dating",
      label: t('discover.dating'),
      description: t('discover.datingDesc'),
      icon: Heart,
      color: "bg-icon-pink-solid text-white"
    },
    {
      id: "friends",
      label: t('discover.friendships'),
      description: t('discover.friendshipsDesc'),
      icon: Users,
      color: "bg-icon-blue-solid text-white"
    },
    {
      id: "travel",
      label: t('discover.travel'),
      description: t('discover.travelDesc'),
      icon: Map,
      color: "bg-icon-green-solid text-white"
    },
    {
      id: "events",
      label: t('discover.events'),
      description: t('discover.eventsDesc'),
      icon: Calendar,
      color: "bg-icon-violet-solid text-white"
    },
    {
      id: "networking",
      label: t('discover.networking'),
      description: t('discover.networkingDesc'),
      icon: Globe,
      color: "bg-icon-amber-solid text-white"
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
    // Logic to create space would go here
    alert(t('discover.createSuccess'));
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
            <div className="space-y-2">
              <label className="text-sm font-medium text-fg-muted ms-1">{t('discover.spaceName')}</label>
              <input aria-label={t('discover.spaceNamePlaceholder')} 
                type="text" 
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                placeholder={t('discover.spaceNamePlaceholder')}
                className="w-full bg-surface border border-line rounded-xl p-4 text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all"
              />
            </div>

            {/* Category */}
            <div className="space-y-2">
              <label className="text-sm font-medium text-fg-muted ms-1">{t('discover.category')}</label>
              <div className="grid grid-cols-2 gap-2">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`flex items-center gap-2 p-3 rounded-xl border transition-all text-start ${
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
            <div className="space-y-2">
              <label className="text-sm font-medium text-fg-muted ms-1">{t('discover.description')}</label>
              <textarea aria-label={t('discover.descPlaceholder')} 
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('discover.descPlaceholder')}
                rows={4}
                className="w-full bg-surface border border-line rounded-xl p-4 text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all resize-none"
              />
            </div>

            {/* Verification Toggle */}
            <div className="bg-surface border border-line rounded-xl p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="bg-warning-soft p-2 rounded-lg text-warning">
                  <CheckCircle size={20} aria-hidden="true" />
                </div>
                <div>
                  <div className="font-medium text-sm text-fg">{t('discover.verifiedOnly')}</div>
                  <div className="text-xs text-warning">{t('discover.premiumFeature')}</div>
                </div>
              </div>
              <Toggle
                checked={requireVerification}
                onChange={(next) => setRequireVerification(next)}
                tone="amber"
                aria-label={t('discover.verifiedOnly')}
              />
            </div>

            <button 
              onClick={handleCreateSpace}
              className="w-full bg-accent hover:bg-accent/90 text-accent-fg font-bold py-4 rounded-xl shadow-lg shadow-accent/20"
            >
              {t('discover.createBtn')}
            </button>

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

          <div
            className="bg-warning-soft border border-warning/30 rounded-2xl p-4 flex gap-3"
            role="note"
            aria-label={t('discover.previewTitle')}
          >
            <Info size={20} className="text-warning flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-sm">
              <div className="font-medium text-warning mb-1">{t('discover.previewTitle')}</div>
              <p className="text-warning">{t('discover.previewBody')}</p>
            </div>
          </div>

          {/* Intro Card */}
          <div className="bg-icon-indigo-solid text-white rounded-2xl p-6 relative overflow-hidden border border-line">
            <div className="absolute top-0 end-0 -me-10 -mt-10 w-40 h-40 bg-icon-violet-soft blur-3xl rounded-full" />
            <h2 className="text-2xl font-bold mb-2 relative z-10">{t('discover.findCommunity')}</h2>
            <p className="text-icon-violet text-sm relative z-10 mb-4 max-w-[80%]">
              {t('discover.findCommunityDesc')}
            </p>
            
            {/* Filter Toggle */}
            <button
              type="button"
              onClick={() => setShowVerifiedOnly(!showVerifiedOnly)}
              aria-pressed={showVerifiedOnly}
              className="flex items-center gap-3 bg-fg/10 backdrop-blur-sm p-3 rounded-xl border border-line w-fit relative z-10 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning"
            >
              <span
                aria-hidden="true"
                className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                  showVerifiedOnly ? "bg-warning border-warning" : "border-line"
                }`}
              >
                {showVerifiedOnly && <CheckCircle size={10} className="text-black" />} /* rollen-umbau: nicht anfassen — Haken sitzt nur auf gelbem Grund (10,97:1), Span ist aria-hidden */
              </span>
              <span className="text-xs font-medium text-fg text-start">
                {t('discover.verifiedOnly')} <span className="text-warning opacity-80">({t('discover.premium')})</span>
              </span>
            </button>
          </div>

          {/* Categories Grid */}
          <div className="grid grid-cols-1 gap-4">
            {CATEGORIES.map((cat, index) => (
              <motion.div
                key={cat.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.1 }}
                className="group relative h-28 w-full rounded-2xl overflow-hidden border border-line shadow-lg"
              >
                {/* Background Gradient (Privacy-First: no external images) */}
                <div className="absolute inset-0">
                  <div className={`w-full h-full bg-gradient-to-br ${cat.color} opacity-40 transition-transform duration-700 group-hover:scale-110`} />
                  <div className="absolute inset-0 bg-gradient-to-r from-gray-900 via-gray-900/60 to-transparent" />
                </div>
                
                {/* Content */}
                <div className="absolute inset-0 p-5 flex flex-col justify-center items-start">
                  <div className={`mb-2 p-2 rounded-lg bg-gradient-to-br ${cat.color} text-fg shadow-lg`}>
                    <cat.icon size={20} aria-hidden="true" />
                  </div>
                  <h3 className="text-xl font-bold text-fg">{cat.label}</h3>
                  <p className="text-xs text-fg-muted">{cat.description}</p>
                </div>
                
                <div className="absolute end-4 top-1/2 -translate-y-1/2 bg-fg/10 backdrop-blur-sm p-2 rounded-full opacity-0 group-hover:opacity-100 transition-opacity">
                  <ChevronRight className="rtl-mirror" size={20} aria-hidden="true" />
                </div>
              </motion.div>
            ))}
          </div>

          <button 
            onClick={() => setView("create")}
            className="w-full bg-surface border border-line hover:bg-surface-2 text-fg font-bold py-4 rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <Plus size={20} className="text-accent" aria-hidden="true" /> {t('discover.newConnectSpace')}
          </button>

        </div>
      </div>

    </div>
  );
}