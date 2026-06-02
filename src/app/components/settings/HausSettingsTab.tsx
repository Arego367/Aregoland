/**
 * HausSettingsTab — Sub-Seite „Haus" in den Einstellungen.
 *
 * Liste aller Häuser, in denen der Nutzer Mitglied ist. Pro Haus-Eintrag öffnet
 * ein Akkordeon mit den persönlichen Profil-Einstellungen für dieses Haus:
 * Spitzname und (bei Identitäts-Regel `mixed`) der useNickname-Toggle.
 *
 * Zentrale Pflege der Pro-Nutzer-pro-Haus-Einstellungen — einen eigenen
 * Profil-Tab im Haus-Detail (`SpacesScreen.tsx`) gibt es nicht mehr (Card 6.41).
 * Mechanik: Mutation auf `aregoland_spaces`-localStorage, Broadcast via
 * `notifySpacesChanged`.
 *
 * Akkordeon-Pattern aus 2.4.30 (Alltag).
 */

import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Home, Bell, BellOff } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { notifySpacesChanged, subscribeSpacesChanged } from "@/app/lib/spaces-events";
import {
  getRoomFloatingSettings,
  setRoomFloatingSettings,
  type RoomFloatingSettings,
  type RoomNotificationsMode,
} from "@/app/lib/menschen-rooms";
import {
  getHelperConfig,
  setHelperEnabled,
  setHelperMobileData,
  isOnCellular,
  type HelperConfig,
} from "@/app/lib/space-helper";
import { getRewardBalance, POINTS_PER_STAR } from "@/app/lib/room-tasks";
import { buildSyncPayload, type Space } from "@/app/lib/spaces-domain";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import { SpaceVersionStore } from "@/app/lib/gossip";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import CollapsibleSection from "../CollapsibleSection";
import SettingsCard from "../SettingsCard";

const SPACES_KEY = "aregoland_spaces";

interface MinimalSpaceMember {
  aregolandId: string;
  spaceNickname?: string;
  useNickname?: boolean;
  role?: string;
  is_child?: boolean;
}

interface MinimalSpace {
  id: string;
  name: string;
  color?: string;
  founderId?: string;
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
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function HausSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: Props) {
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
    // 216b: Spitzname/useNickname (6.42) an die anderen Mitglieder propagieren.
    // saveSpacesLocal schreibt nur lokal — ohne Versions-Bump + Sync bliebe die
    // Identitäts-Wahl auf diesem Gerät hängen. Wie `updateSpace` in SpacesScreen:
    // Version erhöhen (zuerst, damit der Payload die neue versionMeta trägt) und
    // einen Voll-Sync per Inbox an alle anderen Mitglieder schicken. Der eigene
    // Spitzname bleibt beim Empfänger über `mergeSpaceMembers` lokal erhalten.
    const updatedSpace = next.find(s => s.id === spaceId);
    if (updatedSpace && myId) {
      const myRole = updatedSpace.members.find(m => m.aregolandId === myId)?.role ?? "guest";
      SpaceVersionStore.increment(spaceId, myId, myRole);
      // 238b: Payload pro Empfänger bauen, damit Meldungen nur an Mitglieder
      // mit der jeweiligen Ziel-Rolle gehen (Filterung in buildSyncPayload).
      for (const m of updatedSpace.members) {
        if (m.aregolandId !== myId) {
          sendSpaceSync(m.aregolandId, buildSyncPayload(updatedSpace as unknown as Space, m.aregolandId)).catch(() => {});
        }
      }
    }
  }, [myId]);

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t('dashboard.spacesLabel')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-3 max-w-lg mx-auto">
          <p className="text-xs text-gray-400 leading-relaxed px-1">
            {t('hausSettings.intro')}
          </p>

          {mySpaces.length === 0 ? (
            <SettingsCard padding="xl" className="text-center">
              <Home size={32} className="mx-auto mb-3 text-gray-600" />
              <p className="text-sm text-gray-400">{t('hausSettings.empty')}</p>
            </SettingsCard>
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

  // 1294-Erweiterung (CEO 2026-05-22): die vier Pro-Nutzer-pro-Haus-Toggles
  // aus dem heutigen Block „In Menschen-Liste" im Haus-Settings-Tab leben
  // jetzt zentral pro Haus. Storage `aregoland_room_floating` bleibt gleich
  // — nur die UI-Heimat wechselt.
  const [floating, setFloating] = useState<RoomFloatingSettings>(() => getRoomFloatingSettings(space.id));
  const patchFloating = (patch: Partial<RoomFloatingSettings>) => {
    const next = setRoomFloatingSettings(space.id, patch);
    setFloating(next);
  };

  // Netzwerk-Helfer (Aufgabe 50, Card 2.4.22) — nur Gründer/Admins.
  const isFounderOrAdmin = me?.role === "founder" || me?.role === "admin" || space.founderId === me?.aregolandId;
  const [helper, setHelper] = useState<HelperConfig>(() => getHelperConfig(space.id));
  const [onCellular, setOnCellular] = useState(false);
  useEffect(() => {
    setOnCellular(isOnCellular());
    const nav = navigator as unknown as {
      connection?: { addEventListener?: (t: string, cb: () => void) => void; removeEventListener?: (t: string, cb: () => void) => void };
    };
    const onChangeNet = () => setOnCellular(isOnCellular());
    nav.connection?.addEventListener?.("change", onChangeNet);
    return () => nav.connection?.removeEventListener?.("change", onChangeNet);
  }, []);
  const toggleHelper = (next: boolean) => {
    setHelperEnabled(space.id, next);
    setHelper(getHelperConfig(space.id));
  };
  const toggleHelperMobile = (next: boolean) => {
    setHelperMobileData(space.id, next);
    setHelper(getHelperConfig(space.id));
  };

  // Eigene Belohnungs-Karte (6.34f, Card 2.4.33): das Kind sieht seine eigene
  // Punkte/Sterne/Streak-Bilanz für dieses Haus. Sichtbar, sobald das
  // synchronisierte Mitglieds-Flag `is_child` gesetzt ist — NICHT über
  // `isRewardActiveForSpace`, weil dessen Kind-Marker nur auf dem Verwalter-
  // Gerät liegt und nicht synct (211b). Eltern sehen die Bilanz pro Kind im
  // Mitglieder-Tab (6.46).
  const myBalance = me?.is_child === true ? getRewardBalance(space.id, me.aregolandId) : null;

  return (
    <div className="p-4 space-y-4">
      {/* Meine Belohnungen — Eigen-Sicht des Kindes (6.34f) */}
      {myBalance && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
          <div className="flex items-center gap-1.5 mb-2.5">
            <span aria-hidden="true">⭐</span>
            <h3 className="text-sm font-semibold text-amber-200">{t('spaces.rewards.title')}</h3>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-gray-900/40 rounded-lg px-1 py-2" aria-label={`${myBalance.stars} ${t('spaces.rewards.stars')}`}>
              <div className="text-lg font-bold text-amber-300"><span aria-hidden="true">⭐ </span>{myBalance.stars}</div>
              <div className="text-[10px] text-gray-400 uppercase" aria-hidden="true">{t('spaces.rewards.stars')}</div>
            </div>
            <div className="bg-gray-900/40 rounded-lg px-1 py-2" aria-label={`${myBalance.points} ${t('spaces.rewards.points')}`}>
              <div className="text-lg font-bold text-amber-200">{myBalance.points}</div>
              <div className="text-[10px] text-gray-400 uppercase" aria-hidden="true">{t('spaces.rewards.points')}</div>
            </div>
            <div className="bg-gray-900/40 rounded-lg px-1 py-2" aria-label={`${myBalance.streak} ${t('spaces.rewards.streak')}`}>
              <div className="text-lg font-bold text-orange-300"><span aria-hidden="true">🔥 </span>{myBalance.streak}</div>
              <div className="text-[10px] text-gray-400 uppercase" aria-hidden="true">{t('spaces.rewards.streak')}</div>
            </div>
          </div>
          <p className="text-[11px] text-gray-400 mt-2.5 leading-relaxed">
            {t('spaces.rewards.starsHint', { perStar: POINTS_PER_STAR })}
          </p>
        </div>
      )}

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
          <Toggle
            tone="blue"
            checked={!!me.useNickname}
            onChange={(next) => onChange({ useNickname: next })}
            aria-label={t('spaces.showNickname')}
          />
        </div>
      )}

      <div className="h-px bg-gray-700/40 my-1" />

      {/* Pro-Nutzer-Anzeige-Optionen (umgezogen aus Haus-Settings → Menschen) */}

      {/* 1. In Hauptliste zeigen */}
      <div className="flex items-start gap-3 bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2.5">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white">{t('spaces.menschenShowInList')}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.menschenShowInListDesc')}</p>
        </div>
        <Toggle
          tone="blue"
          checked={floating.showInMenschen}
          onChange={(next) => patchFloating({ showInMenschen: next })}
          aria-label={t('spaces.menschenShowInList')}
        />
      </div>

      {/* 2. Benachrichtigungen-Modus */}
      <div className="space-y-1.5">
        <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider px-1">{t('spaces.menschenNotifications')}</p>
        {([
          { id: "all" as RoomNotificationsMode, label: t('spaces.menschenNotifAll'), desc: t('spaces.menschenNotifAllDesc'), icon: <Bell size={14} /> },
          { id: "muted" as RoomNotificationsMode, label: t('spaces.menschenNotifMuted'), desc: t('spaces.menschenNotifMutedDesc'), icon: <BellOff size={14} /> },
        ]).map(opt => {
          const active = floating.notifications === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => patchFloating({ notifications: opt.id })}
              aria-pressed={active}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-start transition-all border focus-visible:ring-2 focus-visible:ring-blue-500 ${active ? "bg-blue-600/20 text-blue-400 border-blue-500/50" : "bg-gray-800/50 text-gray-400 border-gray-700/50 hover:bg-gray-800"}`}
            >
              <div className={active ? "text-blue-400" : "text-gray-500"}>{opt.icon}</div>
              <div className="flex-1 min-w-0">
                <span className="text-xs font-medium block">{opt.label}</span>
                <span className="text-[10px] opacity-70 block mt-0.5">{opt.desc}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* 3. Anruf-Knoepfe verbergen */}
      <div className="flex items-start gap-3 bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2.5">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white">{t('spaces.menschenHideCalls')}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.menschenHideCallsDesc')}</p>
        </div>
        <Toggle
          tone="blue"
          checked={floating.hideCallButtons}
          onChange={(next) => patchFloating({ hideCallButtons: next })}
          aria-label={t('spaces.menschenHideCalls')}
        />
      </div>

      {/* 4. Mein Kind hier mit drin */}
      <div className="flex items-start gap-3 bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2.5">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white">{t('spaces.menschenChildMode')}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.menschenChildModeDesc')}</p>
        </div>
        <Toggle
          tone="pink"
          checked={floating.childMode}
          onChange={(next) => patchFloating({ childMode: next })}
          aria-label={t('spaces.menschenChildMode')}
        />
      </div>

      {/* 5. Netzwerk-Helfer (Aufgabe 50, Card 2.4.22) — nur Gründer/Admins */}
      {isFounderOrAdmin && (
        <>
          <div className="h-px bg-gray-700/40 my-1" />
          <div className="flex items-start gap-3 bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2.5">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-white">{t('spaces.networkHelperActive')}</p>
              <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.networkHelperDesc')}</p>
            </div>
            <Toggle
              tone="green"
              checked={helper.enabled}
              onChange={toggleHelper}
              aria-label={t('spaces.networkHelperActive')}
            />
          </div>

          {helper.enabled && (
            <div className="flex items-start gap-3 bg-gray-800/50 border border-gray-700/50 rounded-xl px-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white">{t('spaces.useMobileData')}</p>
                <p className="text-[11px] text-gray-500 mt-0.5">{t('spaces.useMobileDataDesc')}</p>
              </div>
              <Toggle
                tone="blue"
                checked={helper.mobileData}
                onChange={toggleHelperMobile}
                aria-label={t('spaces.useMobileData')}
              />
            </div>
          )}

          {helper.enabled && onCellular && !helper.mobileData && (
            <p className="text-[11px] text-amber-400 leading-relaxed">{t('spaces.mobileDataDetected')}</p>
          )}

          <p className="text-[11px] text-gray-500 leading-relaxed">{t('spaces.networkHelperProfileHint')}</p>
        </>
      )}

      <p className="text-[11px] text-gray-500 leading-relaxed">
        {t('hausSettings.tabHint')}
      </p>
    </div>
  );
}

// ── Akkordeon-Zeile pro Haus ────────────────────────────────────────────────

// Aufgabe 1338: HouseAccordion ist jetzt ein duenner Wrapper auf
// CollapsibleSection (variant="card"). Das Tile-Icon links wird als
// `leading`-Slot vom Aufrufer reingegeben.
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
  const tile = (
    <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${gradient} flex items-center justify-center text-base font-bold text-white`}>
      {initial}
    </div>
  );
  return (
    <CollapsibleSection
      variant="card"
      title={title}
      subtitle={subtitle}
      leading={tile}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      {children}
    </CollapsibleSection>
  );
}
