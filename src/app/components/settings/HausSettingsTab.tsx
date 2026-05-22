/**
 * HausSettingsTab — Sub-Seite „Haus" in den Einstellungen.
 *
 * Liste aller Häuser, in denen der Nutzer Mitglied ist. Pro Haus-Eintrag öffnet
 * ein Akkordeon mit den persönlichen Profil-Einstellungen für dieses Haus:
 * Spitzname und (bei Identitäts-Regel `mixed`) der useNickname-Toggle.
 *
 * Bündelt zentral, was in jedem einzelnen Haus unter dem Tab „[Hausname]"
 * (siehe `SpacesScreen.tsx` activeTab "profile") auch lokal pflegbar ist —
 * Card 6.41. Mechanik identisch: Mutation auf `aregoland_spaces`-localStorage,
 * Broadcast via `notifySpacesChanged`.
 *
 * Akkordeon-Pattern aus 2.4.30 (Alltag).
 */

import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ChevronDown, Home } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { notifySpacesChanged, subscribeSpacesChanged } from "@/app/lib/spaces-events";
import SettingsHeaderActions from "./SettingsHeaderActions";

const SPACES_KEY = "aregoland_spaces";

interface MinimalSpaceMember {
  aregolandId: string;
  spaceNickname?: string;
  useNickname?: boolean;
}

interface MinimalSpace {
  id: string;
  name: string;
  color?: string;
  identityRule?: "real_name" | "nickname" | "nickname_only" | "mixed" | "role_based";
  members: MinimalSpaceMember[];
}

function loadSpacesLocal(): MinimalSpace[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw as MinimalSpace[];
  } catch {
    return [];
  }
}

function saveSpacesLocal(spaces: MinimalSpace[]): void {
  localStorage.setItem(SPACES_KEY, JSON.stringify(spaces));
  notifySpacesChanged();
}

interface Props {
  onBack: () => void;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

export default function HausSettingsTab({ onBack, onOpenProfile, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [openSpaceId, setOpenSpaceId] = useState<string | null>(null);
  const [spaces, setSpaces] = useState<MinimalSpace[]>(loadSpacesLocal);
  const identity = loadIdentity();
  const myId = identity?.aregolandId ?? "";

  useEffect(() => subscribeSpacesChanged(() => setSpaces(loadSpacesLocal())), []);

  const mySpaces = spaces.filter(s => s.members?.some(m => m.aregolandId === myId));

  const updateMember = useCallback((spaceId: string, patch: Partial<MinimalSpaceMember>) => {
    const all = loadSpacesLocal();
    const next = all.map(s =>
      s.id !== spaceId ? s : {
        ...s,
        members: s.members.map(m => m.aregolandId === myId ? { ...m, ...patch } : m),
      }
    );
    saveSpacesLocal(next);
    setSpaces(next);
  }, [myId]);

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all" aria-label={t('common.back')}>
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold flex-1 truncate">{t('dashboard.spacesLabel')}</h1>
        <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-3 max-w-lg mx-auto">
          <p className="text-xs text-gray-400 leading-relaxed px-1">
            {t('hausSettings.intro')}
          </p>

          {mySpaces.length === 0 ? (
            <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-8 text-center">
              <Home size={32} className="mx-auto mb-3 text-gray-600" />
              <p className="text-sm text-gray-400">{t('hausSettings.empty')}</p>
            </div>
          ) : (
            mySpaces.map(space => {
              const me = space.members.find(m => m.aregolandId === myId);
              const isOpen = openSpaceId === space.id;
              const initial = (space.name[0] ?? "?").toUpperCase();
              const subtitle = me?.spaceNickname
                ? t('hausSettings.subtitleWithNick', { nick: me.spaceNickname })
                : t('hausSettings.subtitleNoNick');
              return (
                <HouseAccordion
                  key={space.id}
                  initial={initial}
                  color={space.color}
                  title={space.name}
                  subtitle={subtitle}
                  isOpen={isOpen}
                  onToggle={() => setOpenSpaceId(isOpen ? null : space.id)}
                >
                  <HouseEditor
                    space={space}
                    me={me}
                    onChange={(patch) => updateMember(space.id, patch)}
                  />
                </HouseAccordion>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

// ── Per-Space-Editor (Inhalt im aufgeklappten Akkordeon) ────────────────────

function HouseEditor({
  space,
  me,
  onChange,
}: {
  space: MinimalSpace;
  me: MinimalSpaceMember | undefined;
  onChange: (patch: Partial<MinimalSpaceMember>) => void;
}) {
  const { t } = useTranslation();
  const rule = space.identityRule ?? "real_name";

  return (
    <div className="p-4 space-y-4">
      {/* Spitzname */}
      <div className="space-y-2">
        <label htmlFor={`nick-${space.id}`} className="text-xs font-medium text-gray-400">
          {t('spaces.spaceNickname')}
        </label>
        <input
          id={`nick-${space.id}`}
          type="text"
          defaultValue={me?.spaceNickname ?? ""}
          placeholder={t('spaces.spaceNicknamePlaceholder')}
          onBlur={(e) => {
            const val = e.target.value.trim();
            if (val !== (me?.spaceNickname ?? "")) {
              onChange({ spaceNickname: val || undefined });
            }
          }}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          className="w-full bg-gray-900/50 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500 transition-all"
        />
        {rule === "nickname_only" && !me?.spaceNickname && (
          <p className="text-[11px] text-amber-400">{t('spaces.nicknameRequired')}</p>
        )}
        {rule === "real_name" && me?.spaceNickname && (
          <p className="text-[11px] text-gray-500">{t('spaces.realNameEnforced')}</p>
        )}
      </div>

      {/* useNickname-Toggle — nur bei "mixed" und wenn Spitzname vorhanden */}
      {rule === "mixed" && me?.spaceNickname && (
        <div className="flex items-center justify-between bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2.5">
          <span className="text-sm text-gray-200">{t('spaces.showNickname')}</span>
          <button
            type="button"
            onClick={() => onChange({ useNickname: !me.useNickname })}
            aria-pressed={!!me.useNickname}
            aria-label={t('spaces.showNickname')}
            className={`relative w-11 h-6 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 ${me.useNickname ? "bg-blue-600" : "bg-gray-700"}`}
          >
            <div className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${me.useNickname ? "translate-x-5" : "translate-x-0"}`} />
          </button>
        </div>
      )}

      <p className="text-[11px] text-gray-500 leading-relaxed">
        {t('hausSettings.tabHint')}
      </p>
    </div>
  );
}

// ── Akkordeon-Zeile pro Haus ────────────────────────────────────────────────

function HouseAccordion({
  initial,
  color,
  title,
  subtitle,
  isOpen,
  onToggle,
  children,
}: {
  initial: string;
  color?: string;
  title: string;
  subtitle?: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  // `color` ist im Bestand entweder ein Tailwind-Gradient-Suffix ("from-blue-600 to-cyan-500")
  // oder leer. Fallback: neutraler grauer Verlauf.
  const gradient = color && color.includes("from-") ? color : "from-gray-600 to-gray-500";
  return (
    <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full flex items-center gap-3 p-3 hover:bg-gray-800/80 focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors text-left"
      >
        <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${gradient} flex items-center justify-center text-base font-bold text-white shrink-0`}>
          {initial}
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-medium text-white truncate">{title}</div>
          {subtitle && <div className="text-xs text-gray-500 truncate">{subtitle}</div>}
        </div>
        <ChevronDown size={18} className={`text-gray-400 transition-transform shrink-0 ${isOpen ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-gray-700/50"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
