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
      color: "from-pink-500 to-rose-500"
    },
    {
      id: "friends",
      label: t('discover.friendships'),
      description: t('discover.friendshipsDesc'),
      icon: Users,
      color: "from-blue-500 to-cyan-500"
    },
    {
      id: "travel",
      label: t('discover.travel'),
      description: t('discover.travelDesc'),
      icon: Map,
      color: "from-green-500 to-emerald-500"
    },
    {
      id: "events",
      label: t('discover.events'),
      description: t('discover.eventsDesc'),
      icon: Calendar,
      color: "from-purple-500 to-violet-500"
    },
    {
      id: "networking",
      label: t('discover.networking'),
      description: t('discover.networkingDesc'),
      icon: Globe,
      color: "from-orange-500 to-amber-500"
    }
  ];
  const [view, setView] = useState<"overview" | "create">("overview");
  const [showVerifiedOnly, setShowVerifiedOnly] = useState(false);

  // Creation State
  const [newSpaceName, setNewSpaceName] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<ConnectCategory>("dating");
  const [description, setDescription] = useState("");
  const [identityRule, setIdentityRule] = useState<"real_name" | "nickname">("nickname");
  const [requireVerification, setRequireVerification] = useState(false);

  const handleCreateSpace = () => {
    // Logic to create space would go here
    alert("Connect Space erstellt!");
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
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        {renderHeader(t('discover.createSpace'), () => setView("overview"))}
        
        <div className="flex-1 overflow-y-auto p-4 pb-24">
          <div className="max-w-md mx-auto space-y-6">
            
            {/* Name */}
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-400 ms-1">{t('discover.spaceName')}</label>
              <input 
                type="text" 
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                placeholder={t('discover.spaceNamePlaceholder')}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl p-4 text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all"
              />
            </div>

            {/* Category */}
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-400 ms-1">{t('discover.category')}</label>
              <div className="grid grid-cols-2 gap-2">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`flex items-center gap-2 p-3 rounded-xl border transition-all text-start ${
                      selectedCategory === cat.id
                        ? "bg-blue-600 border-blue-500 text-white"
                        : "bg-gray-800 border-gray-700 text-gray-400 hover:bg-gray-700"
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
              <label className="text-sm font-medium text-gray-400 ms-1">{t('discover.description')}</label>
              <textarea 
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('discover.descPlaceholder')}
                rows={4}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl p-4 text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all resize-none"
              />
            </div>

            {/* Identity Rules */}
            <div className="space-y-3">
              <label className="text-sm font-medium text-gray-400 ms-1">{t('discover.identity')}</label>
              <div className="bg-gray-800 rounded-xl p-1 border border-gray-700 flex">
                {([
                  { id: "nickname", label: t('discover.nicknameAllowed') },
                  { id: "real_name", label: t('discover.realNameRequired') }
                ] as const).map((rule) => (
                  <button
                    key={rule.id}
                    onClick={() => setIdentityRule(rule.id)}
                    className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                      identityRule === rule.id 
                        ? "bg-gray-700 text-white shadow-sm" 
                        : "text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    {rule.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Verification Toggle */}
            <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="bg-yellow-500/10 p-2 rounded-lg text-yellow-500">
                  <CheckCircle size={20} aria-hidden="true" />
                </div>
                <div>
                  <div className="font-medium text-sm text-white">{t('discover.verifiedOnly')}</div>
                  <div className="text-xs text-yellow-500/80">{t('discover.premiumFeature')}</div>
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
              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold py-4 rounded-xl shadow-lg shadow-blue-600/20"
            >
              {t('discover.createBtn')}
            </button>

          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans relative">
      {renderHeader(t('discover.title'), onBack)}
      
      <div className="flex-1 overflow-y-auto p-4 pb-24">
        <div className="max-w-lg mx-auto space-y-6">

          <div
            className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex gap-3"
            role="note"
            aria-label={t('discover.previewTitle')}
          >
            <Info size={20} className="text-amber-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-sm">
              <div className="font-medium text-amber-200 mb-1">{t('discover.previewTitle')}</div>
              <p className="text-amber-100/80">{t('discover.previewBody')}</p>
            </div>
          </div>

          {/* Intro Card */}
          <div className="bg-gradient-to-br from-indigo-900 to-purple-900 rounded-2xl p-6 relative overflow-hidden border border-white/10">
            <div className="absolute top-0 end-0 -me-10 -mt-10 w-40 h-40 bg-purple-500/30 blur-3xl rounded-full" />
            <h2 className="text-2xl font-bold mb-2 relative z-10">{t('discover.findCommunity')}</h2>
            <p className="text-purple-200 text-sm relative z-10 mb-4 max-w-[80%]">
              {t('discover.findCommunityDesc')}
            </p>
            
            {/* Filter Toggle */}
            <button
              type="button"
              onClick={() => setShowVerifiedOnly(!showVerifiedOnly)}
              aria-pressed={showVerifiedOnly}
              className="flex items-center gap-3 bg-black/20 backdrop-blur-sm p-3 rounded-xl border border-white/10 w-fit relative z-10 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-500"
            >
              <span
                aria-hidden="true"
                className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                  showVerifiedOnly ? "bg-yellow-500 border-yellow-500" : "border-gray-400"
                }`}
              >
                {showVerifiedOnly && <CheckCircle size={10} className="text-black" />}
              </span>
              <span className="text-xs font-medium text-white text-start">
                {t('discover.verifiedOnly')} <span className="text-yellow-400 opacity-80">({t('discover.premium')})</span>
              </span>
            </button>
          </div>

          {/* Categories Grid */}
          <div className="grid grid-cols-1 gap-4">
            {CATEGORIES.map((cat, index) => (
              <motion.button
                key={cat.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.1 }}
                whileTap={{ scale: 0.98 }}
                className="group relative h-28 w-full rounded-2xl overflow-hidden border border-gray-700 shadow-lg"
              >
                {/* Background Gradient (Privacy-First: no external images) */}
                <div className="absolute inset-0">
                  <div className={`w-full h-full bg-gradient-to-br ${cat.color} opacity-40 transition-transform duration-700 group-hover:scale-110`} />
                  <div className="absolute inset-0 bg-gradient-to-r from-gray-900 via-gray-900/60 to-transparent" />
                </div>
                
                {/* Content */}
                <div className="absolute inset-0 p-5 flex flex-col justify-center items-start">
                  <div className={`mb-2 p-2 rounded-lg bg-gradient-to-br ${cat.color} text-white shadow-lg`}>
                    <cat.icon size={20} aria-hidden="true" />
                  </div>
                  <h3 className="text-xl font-bold text-white">{cat.label}</h3>
                  <p className="text-xs text-gray-300">{cat.description}</p>
                </div>
                
                <div className="absolute end-4 top-1/2 -translate-y-1/2 bg-white/10 backdrop-blur-sm p-2 rounded-full opacity-0 group-hover:opacity-100 transition-opacity">
                  <ChevronRight className="rtl-mirror" size={20} aria-hidden="true" />
                </div>
              </motion.button>
            ))}
          </div>

          <button 
            onClick={() => setView("create")}
            className="w-full bg-gray-800 border border-gray-700 hover:bg-gray-700 text-white font-bold py-4 rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <Plus size={20} className="text-blue-400" aria-hidden="true" /> {t('discover.newConnectSpace')}
          </button>

        </div>
      </div>

    </div>
  );
}