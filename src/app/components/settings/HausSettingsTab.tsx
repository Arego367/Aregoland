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
import { useTranslation } from "@/i18n/react";
import { Home, Bell, BellOff, AtSign, Lock, LogOut } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { areChildCallVotesBlocked, areChildRoomLikesBlocked, isChildAccount } from "@/app/lib/child-lock";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import {
  getRoomFloatingSettings,
  setRoomFloatingSettings,
  type RoomFloatingSettings,
  type RoomNotificationsMode,
} from "@/app/lib/menschen-rooms";
import { publishSpaceWakePref } from "@/app/lib/space-wake";
import { loadSpaceLook, memberHasDevice } from "@/app/lib/spaces-domain";
import { isSpaceLookOff, setSpaceLookOff } from "@/app/lib/space-look";
import {
  getHelperConfig,
  setHelperEnabled,
  setHelperMobileData,
  type HelperConfig,
} from "@/app/lib/space-helper";
// 939: Netz-Erkennung liegt zentral — dieselbe Antwort wie beim Schalter „Auch
// im Mobilfunk hochladen" in der Wolke, damit sich beide gleich verhalten.
import { isOnCellular, subscribeNetworkType } from "@/app/lib/network-type";
import { getRewardBalance, POINTS_PER_STAR } from "@/app/lib/room-tasks";
import { hausDeviceId } from "@/app/lib/identities/haus-identity";
import { startSpaceLeave } from "@/app/lib/space-leave-sync";
import { purgeSpaceData } from "@/app/lib/space-purge";
import Button from "../Button";
import { ConfirmDialog } from "../ui/AppDialog";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import SpaceDeviceCertBanner from "./SpaceDeviceCertBanner";
import CollapsibleSection from "../CollapsibleSection";
import SettingsCard from "../SettingsCard";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import RadioCardGroup from "../RadioCardGroup";
import GuardianLockNotice from "../GuardianLockNotice";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import { TransferPrioritySection } from "./TransferSettingsTab";
import { PALETTE_SOLID_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import SpaceAttachmentStorageSection from "./SpaceAttachmentStorageSection";

const SPACES_KEY = "aregoland_spaces";
/** Akkordeon-Schlüssel der Verwalter-Karte (Struktur A: eine Karte offen). */
const GUARDIAN_LIKES_KEY = "__guardianRoomLikes";
/** 556: accordion key of the "upvote questions in a call" guardian card. */
const GUARDIAN_CALL_VOTES_KEY = "__guardianCallVotes";

interface MinimalSpaceMember {
  deviceId: string;
  role?: string;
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
  // 989: Verwalter-Freigabe der „Gefällt mir"-Zähler (552h) sichtbar machen.
  const roomLikesLock = useGuardianLock("room_likes");
  const [likesBlocked, setLikesBlocked] = useState(() => areChildRoomLikesBlocked());

  // 556: upvoting questions in a house call. Default ON, so the lock (VALUE_ONLY
  // in guardian-locks) only stands once the guardian has turned it off.
  const callVotesLock = useGuardianLock("call_votes");
  const [callVotesBlocked, setCallVotesBlocked] = useState(() => areChildCallVotesBlocked());

  useEffect(() => subscribeSpacesChanged(() => setSpaces(loadSpacesLocal())), []);

  useEffect(() => {
    const sync = () => setLikesBlocked(areChildRoomLikesBlocked());
    window.addEventListener("aregoland-room-likes-changed", sync);
    window.addEventListener("aregoland-fsk-updated", sync);
    return () => {
      window.removeEventListener("aregoland-room-likes-changed", sync);
      window.removeEventListener("aregoland-fsk-updated", sync);
    };
  }, []);

  useEffect(() => {
    const sync = () => setCallVotesBlocked(areChildCallVotesBlocked());
    window.addEventListener("aregoland-call-votes-changed", sync);
    window.addEventListener("aregoland-fsk-updated", sync);
    return () => {
      window.removeEventListener("aregoland-call-votes-changed", sync);
      window.removeEventListener("aregoland-fsk-updated", sync);
    };
  }, []);

  // 3386: „me" per Haus is the identity that Haus knows (3301 H1) — a Haus
  // joined under a profile is listed (and can be left) too.
  const meIn = (spaceId: string) => hausDeviceId(spaceId) ?? myId;
  const mySpaces = spaces.filter(s => s.members?.some(m => memberHasDevice(m, meIn(s.id))));

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('dashboard.spacesLabel')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        {/* 1221o: Steht hier, weil dieser Bildschirm ALLE Häuser auflistet — und
            der fehlende Schritt gilt fürs ganze Konto, nicht für ein einzelnes
            Haus. Rendert nichts, solange nichts fehlt. */}
        <SpaceDeviceCertBanner />
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-xs text-fg-muted leading-relaxed px-1">
            {t('hausSettings.intro')}
          </p>

          {/* 989: „Gefällt mir" im Haus liegt beim Kind ganz beim Verwalter
              (552h, DSA Art. 28 — ab Werk zu, bis er freigibt). Bisher wirkte
              das unsichtbar: der Knopf war einfach weg. Jetzt steht der Schalter
              sichtbar da — gesperrt, mit Hinweis, wer ihn gesetzt hat. Gilt fürs
              ganze Konto, darum über der Häuser-Liste. */}
          {roomLikesLock.locked && (
            <CollapsibleSection
              variant="card"
              title={t('settings.guardianLock.roomLikesRow')}
              leading={<SectionTile icon={Lock} tone="amber" />}
              isOpen={openSpaceId === GUARDIAN_LIKES_KEY}
              onToggle={() => setOpenSpaceId(openSpaceId === GUARDIAN_LIKES_KEY ? null : GUARDIAN_LIKES_KEY)}
            >
              <div className="p-3 space-y-3">
                <SettingRow
                  title={t('settings.guardianLock.roomLikesRow')}
                  description={t('settings.guardianLock.roomLikesRowDesc')}
                  checked={!likesBlocked}
                  onChange={() => {}}
                  disabled
                />
                {/* Kein Ansage-Rahmen nötig (1745u): dieser Abschnitt erscheint nur mit
                    der Sperre und ist zugeklappt — der Hinweis wird beim Aufklappen
                    gelesen, nicht mitten in der Sitzung eingeblendet. */}
                <GuardianLockNotice kategorie="room_likes" />
              </div>
            </CollapsibleSection>
          )}

          {/* 556: same card for upvoting questions in a house call — shown only
              while the guardian has it turned off (default on, no hint then). */}
          {callVotesLock.locked && (
            <CollapsibleSection
              variant="card"
              title={t('settings.guardianLock.callVotesRow')}
              leading={<SectionTile icon={Lock} tone="amber" />}
              isOpen={openSpaceId === GUARDIAN_CALL_VOTES_KEY}
              onToggle={() => setOpenSpaceId(openSpaceId === GUARDIAN_CALL_VOTES_KEY ? null : GUARDIAN_CALL_VOTES_KEY)}
            >
              <div className="p-3 space-y-3">
                <SettingRow
                  title={t('settings.guardianLock.callVotesRow')}
                  description={t('settings.guardianLock.callVotesRowDesc')}
                  checked={!callVotesBlocked}
                  onChange={() => {}}
                  disabled
                />
                <GuardianLockNotice kategorie="call_votes" />
              </div>
            </CollapsibleSection>
          )}

          {/* 894 (0.36) — Vorrang der Haus-Anhänge in der Übertragungs-Schleuse.
              Gilt fürs ganze Konto (nicht je Haus), darum über der Häuser-Liste
              — wie der Verwalter-Hinweis darüber. Tempo für alles zusammen liegt
              in den App-Einstellungen. */}
          <TransferPrioritySection
            kinds={["community"]}
            openSection={openSpaceId}
            onToggle={(key) => setOpenSpaceId(openSpaceId === key ? null : key)}
          />

          {mySpaces.length === 0 ? (
            <SettingsCard padding="xl" className="text-center">
              <Home size={32} className="mx-auto mb-3 text-fg-muted" aria-hidden="true" />
              <p className="text-sm text-fg-muted">{t('hausSettings.empty')}</p>
            </SettingsCard>
          ) : (
            mySpaces.map(space => {
              const me = space.members.find(m => memberHasDevice(m, meIn(space.id)));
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
    // 880: Den Weck-Wunsch den anderen Mitgliedern mitteilen. Ohne das bliebe der
    // Modus eine reine In-App-Sache: am gesperrten Handy zeigt die native Hülle
    // die Meldung, ohne dass die Web-Schicht läuft, und der inhaltsfreie Weck-Ruf
    // trägt kein Haus — filtern kann dort nur noch der ABSENDER, und der muss den
    // Wunsch also kennen. Nur beim Modus, nicht bei den anderen Schaltern (die
    // sind rein lokal).
    if (patch.notifications !== undefined) publishSpaceWakePref(space.id, next.notifications);
  };

  // Haus-Look für mich abschalten (0.1.54 Ebene 3). Der Look selbst gehört dem
  // Haus und kommt aus dem Sync; ob ich ihn sehen will, ist meine Sache und
  // bleibt auf diesem Gerät.
  const hasLook = !!loadSpaceLook(space.id);
  const [lookOff, setLookOff] = useState(() => isSpaceLookOff(space.id));

  // Netzwerk-Helfer (Aufgabe 50, Card 2.4.22) — nur Gründer/Admins.
  const isFounderOrAdmin = me?.role === "founder" || me?.role === "admin" || space.founderId === me?.deviceId;
  const [helper, setHelper] = useState<HelperConfig>(() => getHelperConfig(space.id));
  const [onCellular, setOnCellular] = useState(false);
  useEffect(() => {
    setOnCellular(isOnCellular());
    return subscribeNetworkType(() => setOnCellular(isOnCellular()));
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
  // Punkte/Sterne/Streak-Bilanz für dieses Haus. 3404: Sichtbar für das eigene
  // Kind-Konto (`isChildAccount`) — der Kind-Status eines Mitglieds steht in
  // keinem Haus mehr. Eltern sehen die Bilanz ihres Kindes im Alltag (6.34d).
  const myBalance = me && isChildAccount() ? getRewardBalance(space.id, me.deviceId) : null;

  return (
    <div className="p-4 space-y-4">
      {/* 3382ce: the grey tip line pointed to „the tab with the house name“
          inside the house — there is no such tab; these settings live only
          here (Einstellungen → Haus). */}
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
            // 873i: Standard — nur Wichtiges (Erwähnung, News, Moderator-Ereignisse)
            // meldet/weckt; der normale Chat bleibt still (nur Ungelesen-Punkt).
            { value: "mentions", label: t('spaces.menschenNotifMentions'), description: t('spaces.menschenNotifMentionsDesc'), icon: <AtSign size={18} aria-hidden="true" /> },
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

      {/* 3a. Haus-Look für mich abschalten (0 App Module.md 0.1.54 Ebene 3,
          6.86). Nur bei Häusern, die überhaupt einen Look gesetzt haben — ein
          Schalter ohne Wirkung ist schlimmer als keiner. Rein lokal, pro Haus:
          Haus A darf gefallen und Haus B nicht, und das Haus erfährt nichts
          davon. „An" heißt hier „ich behalte mein eigenes Aussehen" — also
          genau der gespeicherte „Haus-Look aus"-Merker, keine Umkehrung. */}
      {hasLook && (
        <SettingRow
          title={t('hausSettings.lookOwn')}
          description={t('hausSettings.lookOwnDesc')}
          checked={lookOff}
          onChange={(next) => {
            setSpaceLookOff(space.id, next);
            setLookOff(next);
          }}
        />
      )}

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
              Anhänge, des Haus-Bilds und der Emojis — ohne ihn gehen sie nicht
              (3475: Aregoland speichert nichts von Häusern). */}
          <SpaceAttachmentStorageSection
            spaceId={space.id}
            memberDeviceIds={space.members.map((m) => m.deviceId).filter(Boolean)}
          />
        </>
      )}

      {/* 5. Haus verlassen (3386) — ganz unten */}
      <div className="h-px bg-line my-1" />
      <LeaveHouse space={space} me={me} />
    </div>
  );
}

// ── Haus verlassen (3386) ───────────────────────────────────────────────────

/**
 * The member leaves: the signed leave request goes to the founder and the
 * admins (`space-leave-sync.ts`, it waits until one of them is reachable), and
 * the house is cleared on this device at once — exactly as on a received
 * removal (card 6.99: house data, keys, channels, calendar; the Haus binding
 * goes, a profile card says it left). The founder sees the reason instead of
 * the button: a Haus does not lose its founder by leaving.
 */
function LeaveHouse({ space, me }: { space: MinimalSpace; me: MinimalSpaceMember | undefined }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isFounder = me?.role === "founder" || (!!me && space.founderId === me.deviceId);

  if (isFounder) {
    return <p className="text-xs text-fg-muted leading-relaxed">{t('hausSettings.leaveFounder')}</p>;
  }

  const leave = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await startSpaceLeave(space.id);
      if (result !== "parked") {
        setError(t(result === "not-member" ? 'hausSettings.leaveNotMember' : 'hausSettings.leaveFailed'));
        return;
      }
      // The request is parked and on its way; the house goes here at once.
      await purgeSpaceData(space.id);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="soft" tone="danger" block onClick={() => { setError(null); setOpen(true); }}>
        <LogOut size={16} aria-hidden="true" />
        {t('hausSettings.leave')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => { if (!busy) setOpen(o); }}
        size="md"
        title={t('hausSettings.leaveTitle', { name: space.name })}
        description={t('hausSettings.leaveDesc')}
        confirmLabel={t('hausSettings.leave')}
        cancelLabel={t('common.cancel')}
        variant="delete"
        finalDescription={t('hausSettings.leaveFinal', { name: space.name })}
        busy={busy}
        closeOnConfirm={false}
        error={error}
        onConfirm={() => { void leave(); }}
      />
    </>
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
// Der Weg vom gespeicherten Haus-Wert zum Palette-Ton liegt jetzt in
// `palette-color.ts` (0.1.42) — dort zusammen mit dem Hex-Weg, damit es EINE
// Stelle gibt, die das entscheidet. Ein Haus kann beides gespeichert haben:
// einen Verlauf ("from-blue-600 …") aus der Zeit vor der Farb-Auswahl oder
// direkt einen Ton-Namen.
function toneFromColor(color?: string): SectionTileTone {
  return toPaletteTone(color);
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
      className={`w-10 h-10 rounded-xl ${PALETTE_SOLID_CLASS[toneFromColor(color)]} flex items-center justify-center text-base font-bold text-white`}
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
