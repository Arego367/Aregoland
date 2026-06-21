/**
 * HausSettingsTab — Sub-Seite „Haus" in den Einstellungen.
 *
 * Liste aller Häuser, in denen der Nutzer Mitglied ist. Pro Haus-Eintrag öffnet
 * ein Akkordeon mit den persönlichen Profil-Einstellungen für dieses Haus
 * (Anzeige in der Menschen-Liste, Benachrichtigungen, Netzwerk-Helfer).
 *
 * Zentrale Pflege der Pro-Nutzer-pro-Haus-Einstellungen — einen eigenen
 * Profil-Tab im Haus-Detail (`SpacesScreen.tsx`) gibt es nicht mehr (Card 6.41).
 *
 * Akkordeon-Pattern aus 2.4.30 (Alltag).
 */

import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Home, Bell, BellOff } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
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
import AppHeader from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SettingsCard from "../SettingsCard";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import RadioCardGroup from "../RadioCardGroup";
import type { SectionTileTone } from "../SectionTile";
import HeaderActionsCard from "./HeaderActionsCard";
import SpaceAttachmentStorageSection from "./SpaceAttachmentStorageSection";

const SPACES_KEY = "aregoland_spaces";

// 512: Sentinel-Schlüssel für die „Schnellzugriff im Kopf"-Karte im selben
// Akkordeon wie die Haus-Einträge (nur eine Sektion gleichzeitig offen).
const HEADER_ACTIONS_SECTION = "__headerActions__";

interface MinimalSpaceMember {
  deviceId: string;
  role?: string;
  is_child?: boolean;
}

interface MinimalSpace {
  id: string;
  name: string;
  color?: string;
  founderId?: string;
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
  const myId = identity?.deviceId ?? "";

  useEffect(() => subscribeSpacesChanged(() => setSpaces(loadSpacesLocal())), []);

  const mySpaces = spaces.filter(s => s.members?.some(m => m.deviceId === myId));

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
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
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-xs text-fg-muted leading-relaxed px-1">
            {t('hausSettings.intro')}
          </p>

          {mySpaces.length === 0 ? (
            <SettingsCard padding="xl" className="text-center">
              <Home size={32} className="mx-auto mb-3 text-fg-muted" aria-hidden="true" />
              <p className="text-sm text-fg-muted">{t('hausSettings.empty')}</p>
            </SettingsCard>
          ) : (
            mySpaces.map(space => {
              const me = space.members.find(m => m.deviceId === myId);
              const isOpen = openSpaceId === space.id;
              const initial = (space.name[0] ?? "?").toUpperCase();
              return (
                <HouseAccordion
                  key={space.id}
                  initial={initial}
                  color={space.color}
                  title={space.name}
                  isOpen={isOpen}
                  onToggle={() => setOpenSpaceId(isOpen ? null : space.id)}
                >
                  <HouseEditor
                    space={space}
                    me={me}
                  />
                </HouseAccordion>
              );
            })
          )}

          {/* 512: Schnellzugriff im Kopf — anheftbare Haus-Aktionen (465b),
              aus der früheren Sammel-Seite hierher in die Modul-Einstellung.
              Modul-weit (nicht pro Haus), darum unter der Haus-Liste. */}
          <HeaderActionsCard
            module="community"
            isOpen={openSpaceId === HEADER_ACTIONS_SECTION}
            onToggle={() => setOpenSpaceId(isOpen => (isOpen === HEADER_ACTIONS_SECTION ? null : HEADER_ACTIONS_SECTION))}
          />
        </div>
      </div>
    </div>
  );
}

// ── Per-Space-Editor (Inhalt im aufgeklappten Akkordeon) ────────────────────

function HouseEditor({
  space,
  me,
}: {
  space: MinimalSpace;
  me: MinimalSpaceMember | undefined;
}) {
  const { t } = useTranslation();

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
  const isFounderOrAdmin = me?.role === "founder" || me?.role === "admin" || space.founderId === me?.deviceId;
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
  const myBalance = me?.is_child === true ? getRewardBalance(space.id, me.deviceId) : null;

  return (
    <div className="p-4 space-y-4">
      {/* Graue Erklärzeile direkt am Anfang des aufgeklappten Inhalts (Struktur A) */}
      <p className="text-xs text-fg-muted leading-relaxed">
        {t('hausSettings.tabHint')}
      </p>

      {/* Meine Belohnungen — Eigen-Sicht des Kindes (6.34f) */}
      {myBalance && (
        <NoticeBox tone="warning" icon={<span className="text-base">⭐</span>}>
          <h3 className="text-sm font-semibold mb-2.5">{t('spaces.rewards.title')}</h3>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-surface-2 rounded-lg px-1 py-2" aria-label={`${myBalance.stars} ${t('spaces.rewards.stars')}`}>
              <div className="text-lg font-bold"><span aria-hidden="true">⭐ </span>{myBalance.stars}</div>
              <div className="text-[10px] text-fg-muted uppercase" aria-hidden="true">{t('spaces.rewards.stars')}</div>
            </div>
            <div className="bg-surface-2 rounded-lg px-1 py-2" aria-label={`${myBalance.points} ${t('spaces.rewards.points')}`}>
              <div className="text-lg font-bold">{myBalance.points}</div>
              <div className="text-[10px] text-fg-muted uppercase" aria-hidden="true">{t('spaces.rewards.points')}</div>
            </div>
            <div className="bg-surface-2 rounded-lg px-1 py-2" aria-label={`${myBalance.streak} ${t('spaces.rewards.streak')}`}>
              <div className="text-lg font-bold"><span aria-hidden="true">🔥 </span>{myBalance.streak}</div>
              <div className="text-[10px] text-fg-muted uppercase" aria-hidden="true">{t('spaces.rewards.streak')}</div>
            </div>
          </div>
          <p className="text-fg-muted mt-2.5 leading-relaxed">
            {t('spaces.rewards.starsHint', { perStar: POINTS_PER_STAR })}
          </p>
        </NoticeBox>
      )}

      {/* Pro-Nutzer-Anzeige-Optionen (umgezogen aus Haus-Settings → Menschen) */}

      {/* 1. In Hauptliste zeigen */}
      <SettingRow
        title={t('spaces.menschenShowInList')}
        description={t('spaces.menschenShowInListDesc')}
        checked={floating.showInMenschen}
        onChange={(next) => patchFloating({ showInMenschen: next })}
      />

      {/* 2. Benachrichtigungen-Modus */}
      <div className="space-y-1.5">
        <p className="text-xs text-fg-muted">{t('spaces.menschenNotifications')}</p>
        <RadioCardGroup<RoomNotificationsMode>
          ariaLabel={t('spaces.menschenNotifications')}
          value={floating.notifications}
          onChange={(next) => patchFloating({ notifications: next })}
          options={[
            { value: "all", label: t('spaces.menschenNotifAll'), description: t('spaces.menschenNotifAllDesc'), icon: <Bell size={18} aria-hidden="true" /> },
            { value: "muted", label: t('spaces.menschenNotifMuted'), description: t('spaces.menschenNotifMutedDesc'), icon: <BellOff size={18} aria-hidden="true" /> },
          ]}
        />
      </div>

      {/* 3. Anruf-Knoepfe verbergen */}
      <SettingRow
        title={t('spaces.menschenHideCalls')}
        description={t('spaces.menschenHideCallsDesc')}
        checked={floating.hideCallButtons}
        onChange={(next) => patchFloating({ hideCallButtons: next })}
      />

      {/* 4. Netzwerk-Helfer (Aufgabe 50, Card 2.4.22) — nur Gründer/Admins */}
      {isFounderOrAdmin && (
        <>
          <div className="h-px bg-line my-1" />
          <SettingRow
            title={t('spaces.networkHelperActive')}
            description={t('spaces.networkHelperDesc')}
            checked={helper.enabled}
            onChange={toggleHelper}
          />

          {helper.enabled && (
            <SettingRow
              title={t('spaces.useMobileData')}
              description={t('spaces.useMobileDataDesc')}
              checked={helper.mobileData}
              onChange={toggleHelperMobile}
            />
          )}

          {helper.enabled && onCellular && !helper.mobileData && (
            <NoticeBox tone="warning">{t('spaces.mobileDataDetected')}</NoticeBox>
          )}

          <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.networkHelperProfileHint')}</p>

          {/* Anhang-Speicher des Hauses festlegen (Modell 2, 536k) — Verwalter-
              Aktion: ein raumloser Haus-Wolke-Ordner als Ziel der Aufgaben-
              Anhänge, damit sie client-direkt statt über den Server laufen. */}
          <SpaceAttachmentStorageSection
            spaceId={space.id}
            memberDeviceIds={space.members.map((m) => m.deviceId).filter(Boolean)}
          />
        </>
      )}
    </div>
  );
}

// ── Akkordeon-Zeile pro Haus ────────────────────────────────────────────────

// 434d: Die Haus-Kachel zeigt KEIN festes Icon, sondern den Anfangsbuchstaben
// des Hauses — daher kein generischer `<SectionTile icon=…>`, sondern eine
// voll-deckende Palette-Kachel im gleichen 40×40-Stil mit dem Initial als
// Glyph. Die frühere harte `bg-gradient-to-br from-X to-Y`-Fläche ist durch
// einen Palette-Ton ersetzt; der Ton wird aus der gespeicherten Haus-Farbe
// abgeleitet, damit die Häuser optisch unterscheidbar bleiben (Auto-Kontrast
// statt fester Hex-Verläufe).
const TILE_SOLID: Record<SectionTileTone, string> = {
  amber: "bg-icon-amber-solid",
  green: "bg-icon-green-solid",
  teal: "bg-icon-teal-solid",
  cyan: "bg-icon-cyan-solid",
  blue: "bg-icon-blue-solid",
  indigo: "bg-icon-indigo-solid",
  violet: "bg-icon-violet-solid",
  pink: "bg-icon-pink-solid",
};

// Bildet das gespeicherte Tailwind-Gradient-Suffix ("from-blue-600 …") auf
// einen Palette-Ton ab — am `from-`-Farbton orientiert (vgl. Spec-Mapping).
function toneFromColor(color?: string): SectionTileTone {
  const c = color ?? "";
  if (c.includes("from-amber") || c.includes("from-yellow") || c.includes("from-orange")) return "amber";
  if (c.includes("from-emerald") || c.includes("from-green") || c.includes("from-lime")) return "green";
  if (c.includes("from-teal")) return "teal";
  if (c.includes("from-cyan") || c.includes("from-sky")) return "cyan";
  if (c.includes("from-indigo")) return "indigo";
  if (c.includes("from-violet") || c.includes("from-purple") || c.includes("from-fuchsia")) return "violet";
  if (c.includes("from-pink") || c.includes("from-rose") || c.includes("from-red")) return "pink";
  return "blue";
}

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
  const tile = (
    <div
      className={`w-10 h-10 rounded-xl ${TILE_SOLID[toneFromColor(color)]} flex items-center justify-center text-base font-bold text-white`}
      aria-hidden="true"
    >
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
