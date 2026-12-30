/**
 * HausSettingsTab — Sub-Seite „Haus" in den Einstellungen.
 *
 * Liste aller Häuser, in denen der Nutzer Mitglied ist. Ein Haus antippen öffnet
 * seine eigene Seite mit den persönlichen Einstellungen für dieses Haus
 * (Anzeige in der Menschen-Liste, Benachrichtigungen, Netzwerk-Helfer).
 *
 * Zentrale Pflege der Pro-Nutzer-pro-Haus-Einstellungen — einen eigenen
 * Profil-Tab im Haus-Detail (`SpacesScreen.tsx`) gibt es nicht mehr (Card 6.41).
 *
 * 4950f (Fassung 2): settings-page groups (SettingsGroup, 4936p) — no accordion,
 * no section tiles, no explanation sentences; the house is its own page.
 */

import { useState, useEffect } from "react";
import { useTranslation } from "@/i18n/react";
import { Home, LogOut, ChevronRight } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { areChildCallVotesBlocked, areChildRoomLikesBlocked, isChildAccount } from "@/app/lib/child-lock";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import {
  getRoomFloatingSettings,
  setRoomFloatingSettings,
  type RoomFloatingSettings,
  type RoomNotificationsMode,
} from "@/app/lib/menschen-rooms";
import {
  CONTACT_REQUEST_HOUSES_CHANGED_EVENT,
  CONTACT_REQUEST_POLICY_CHANGED_EVENT,
  loadContactRequestPolicy,
  loadHouseRequestPolicy,
  setHouseRequestPolicy,
} from "@/app/lib/contact-request-policy";
import { hasFskFor } from "@/app/lib/fsk-catalog";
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
import { getRewardBalance } from "@/app/lib/room-tasks";
import { hausDeviceId } from "@/app/lib/identities/haus-identity";
import { startSpaceLeave } from "@/app/lib/space-leave-sync";
import { purgeSpaceData } from "@/app/lib/space-purge";
import Button from "../Button";
import { ConfirmDialog } from "../ui/AppDialog";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import SpaceDeviceCertBanner from "./SpaceDeviceCertBanner";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import SettingRow from "../SettingRow";
import InlineError from "../InlineError";
import ChoicePills from "../ChoicePills";
import GuardianLockNotice from "../GuardianLockNotice";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import { TransferPriorityBody } from "./TransferSettingsTab";
import { Group, SwitchRow } from "./SettingsGroup";
import { spaceSurfacePaint } from "@/app/lib/space-text-color";
import SpaceAttachmentStorageSection from "./SpaceAttachmentStorageSection";
import { readLocal } from "@/app/lib/local-store";

const SPACES_KEY = "aregoland_spaces";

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
    const raw = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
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

  const headerProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp };

  // 4950f: the house is its own page (AppHeader with the house name; the back
  // arrow returns to the list). A house that went away (left, removed) falls
  // back to the list by itself.
  const openSpace = openSpaceId ? mySpaces.find(s => s.id === openSpaceId) : undefined;
  if (openSpace) {
    const me = openSpace.members.find(m => memberHasDevice(m, meIn(openSpace.id)));
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader title={openSpace.name} onBack={() => setOpenSpaceId(null)} {...headerProps} />
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          <div className="space-y-4 max-w-lg mx-auto">
            <HouseEditor key={openSpace.id} space={openSpace} me={me} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('dashboard.spacesLabel')}
        onBack={onBack}
        {...headerProps}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        {/* 1221o: Steht hier, weil dieser Bildschirm ALLE Häuser auflistet — und
            der fehlende Schritt gilt fürs ganze Konto, nicht für ein einzelnes
            Haus. Rendert nichts, solange nichts fehlt. */}
        <SpaceDeviceCertBanner />
        <div className="space-y-4 max-w-lg mx-auto">
          {/* 989 / 556: „Gefällt mir" im Haus and upvoting questions in a call
              lie with the guardian for a child (552h, DSA Art. 28). The switch
              stands visibly there — locked, with who set it. Valid for the whole
              account, so above the house list (4950f: group „Alle Häuser",
              only while a lock stands). */}
          {(roomLikesLock.locked || callVotesLock.locked) && (
            <Group title={t('hausSettings.groupAllHouses')}>
              {roomLikesLock.locked && (
                <SwitchRow
                  label={t('settings.guardianLock.roomLikesRow')}
                  checked={!likesBlocked}
                  onChange={() => {}}
                  disabled
                >
                  {/* No announcement frame (1745u): the row appears only with the
                      lock, it is read on opening, not shown mid-session. */}
                  <GuardianLockNotice kategorie="room_likes" />
                </SwitchRow>
              )}
              {callVotesLock.locked && (
                <SwitchRow
                  label={t('settings.guardianLock.callVotesRow')}
                  checked={!callVotesBlocked}
                  onChange={() => {}}
                  disabled
                >
                  <GuardianLockNotice kategorie="call_votes" />
                </SwitchRow>
              )}
            </Group>
          )}

          {mySpaces.length === 0 ? (
            <SettingsCard padding="xl" className="text-center">
              <Home size={32} className="mx-auto mb-3 text-fg-muted" aria-hidden="true" />
              <p className="text-sm text-fg-muted">{t('hausSettings.empty')}</p>
            </SettingsCard>
          ) : (
            <Group title={t('hausSettings.groupHouses')}>
              {mySpaces.map(space => (
                <HouseRow
                  key={space.id}
                  initial={(space.name[0] ?? "?").toUpperCase()}
                  color={space.color}
                  title={space.name}
                  onOpen={() => setOpenSpaceId(space.id)}
                />
              ))}
            </Group>
          )}

          {/* 894 (0.36) — Vorrang der Haus-Anhänge in der Übertragungs-Schleuse.
              Gilt fürs ganze Konto (nicht je Haus). 4950f: the shared body
              without its intro and with this page's own label. */}
          <Group title={t('hausSettings.groupTransfer')}>
            <div className="p-3">
              <TransferPriorityBody kinds={["community"]} intro={false} labelFor={() => t('hausSettings.transferRow')} />
            </div>
          </Group>
        </div>
      </div>
    </div>
  );
}

/**
 * 6660w (rule 278): contact requests out of this one house. Shows what holds;
 * set back to the value of the switch for all houses it is no own choice any
 * more and follows that switch. Not shown below 12 (always off there).
 */
function HouseRequestsRow({ spaceId }: { spaceId: string }) {
  const { t } = useTranslation();
  const [on, setOn] = useState(() => loadHouseRequestPolicy(spaceId).value === "allow");
  const [general, setGeneral] = useState(() => loadContactRequestPolicy("house") === "allow");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const refresh = () => {
      setOn(loadHouseRequestPolicy(spaceId).value === "allow");
      setGeneral(loadContactRequestPolicy("house") === "allow");
    };
    const events = [CONTACT_REQUEST_HOUSES_CHANGED_EVENT, CONTACT_REQUEST_POLICY_CHANGED_EVENT];
    for (const e of events) window.addEventListener(e, refresh);
    return () => { for (const e of events) window.removeEventListener(e, refresh); };
  }, [spaceId]);
  return (
    <div className="p-3 space-y-2">
      <SettingRow
        title={t('spaces.requestsFromHouse')}
        description={t(on === general ? 'spaces.requestsFromHouseAll' : 'spaces.requestsFromHouseOwn')}
        checked={on}
        onChange={(next) => void setHouseRequestPolicy(spaceId, next ? "allow" : "block").then((ok) => setFailed(!ok))}
      />
      <InlineError>{failed ? t('settings.contactRequestPolicySyncFailed') : null}</InlineError>
    </div>
  );
}

// ── Seite eines Hauses ──────────────────────────────────────────────────────

function HouseEditor({
  space,
  me,
}: {
  space: MinimalSpace;
  me: MinimalSpaceMember | undefined;
}) {
  const { t } = useTranslation();

  // 1294-Erweiterung (CEO 2026-05-22): die Pro-Nutzer-pro-Haus-Toggles leben
  // zentral pro Haus. Storage `aregoland_room_floating`.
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

  // Eigene Belohnungen (6.34f, Card 2.4.33): das Kind sieht seine eigene
  // Punkte/Sterne/Streak-Bilanz für dieses Haus. 3404: Sichtbar für das eigene
  // Kind-Konto (`isChildAccount`). 6791g: neue Punkte entstehen hier nicht mehr
  // (die Punkte des Hauses, 6.142, führt jeder selbst); was da ist, bleibt lesbar. Eltern sehen die Bilanz ihres Kindes im Alltag (6.34d).
  const myBalance = me && isChildAccount() ? getRewardBalance(space.id, me.deviceId) : null;

  return (
    <SettingsCard padding="none" className="divide-y divide-line">
      {/* Meine Belohnungen — Eigen-Sicht des Kindes (6.34f); 4950f: a small
          sub-head and the three values as a grid, no inner boxes. */}
      {myBalance && myBalance.points > 0 && (
        <div className="p-3 space-y-2">
          <h4 className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('spaces.rewards.title')}</h4>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div aria-label={`${t('spaces.rewards.stars')}: ${myBalance.stars}`}>
              <div className="text-lg font-bold"><span aria-hidden="true">⭐ </span>{myBalance.stars}</div>
              <div className="text-[10px] text-fg-muted uppercase" aria-hidden="true">{t('spaces.rewards.stars')}</div>
            </div>
            <div aria-label={`${t('spaces.rewards.points')}: ${myBalance.points}`}>
              <div className="text-lg font-bold">{myBalance.points}</div>
              <div className="text-[10px] text-fg-muted uppercase" aria-hidden="true">{t('spaces.rewards.points')}</div>
            </div>
            <div aria-label={`${t('spaces.rewards.streak')}: ${myBalance.streak}`}>
              <div className="text-lg font-bold"><span aria-hidden="true">🔥 </span>{myBalance.streak}</div>
              <div className="text-[10px] text-fg-muted uppercase" aria-hidden="true">{t('spaces.rewards.streak')}</div>
            </div>
          </div>
        </div>
      )}

      <SwitchRow
        label={t('spaces.menschenShowInList')}
        checked={floating.showInMenschen}
        onChange={(next) => patchFloating({ showInMenschen: next })}
      />

      {/* 873i: Standard „Nur Erwähnungen" — nur Wichtiges meldet/weckt. */}
      <div className="p-3 space-y-2">
        <p className="text-sm font-medium text-fg">{t('spaces.menschenNotifications')}</p>
        <ChoicePills<RoomNotificationsMode>
          ariaLabel={t('spaces.menschenNotifications')}
          value={floating.notifications}
          onChange={(next) => patchFloating({ notifications: next })}
          options={[
            { value: "all", label: t('spaces.menschenNotifAll') },
            { value: "mentions", label: t('spaces.menschenNotifMentions') },
            { value: "muted", label: t('spaces.menschenNotifMuted') },
          ]}
        />
      </div>

      {hasFskFor("contact:accept-unknown") && <HouseRequestsRow spaceId={space.id} />}

      <SwitchRow
        label={t('spaces.menschenHideCalls')}
        checked={floating.hideCallButtons}
        onChange={(next) => patchFloating({ hideCallButtons: next })}
      />

      {/* Haus-Look für mich abschalten (0.1.54 Ebene 3, 6.86). Nur bei Häusern,
          die überhaupt einen Look gesetzt haben. „An" heißt „ich behalte mein
          eigenes Aussehen" — genau der gespeicherte „Haus-Look aus"-Merker. */}
      {hasLook && (
        <SwitchRow
          label={t('hausSettings.lookOwn')}
          checked={lookOff}
          onChange={(next) => {
            setSpaceLookOff(space.id, next);
            setLookOff(next);
          }}
        />
      )}

      {/* Netzwerk-Helfer (Aufgabe 50, Card 2.4.22) — nur Gründer/Admins */}
      {isFounderOrAdmin && (
        <SwitchRow
          label={t('spaces.networkHelperActive')}
          checked={helper.enabled}
          onChange={toggleHelper}
        />
      )}
      {isFounderOrAdmin && helper.enabled && (
        <SwitchRow
          label={t('spaces.useMobileData')}
          checked={helper.mobileData}
          onChange={toggleHelperMobile}
        >
          {onCellular && !helper.mobileData && (
            <NoticeBox tone="warning">{t('spaces.mobileDataDetected')}</NoticeBox>
          )}
        </SwitchRow>
      )}

      {/* Anhang-Speicher des Hauses festlegen (Modell 2, 536k) — Verwalter-
          Aktion: ein raumloser Haus-Wolke-Ordner als Ziel der Aufgaben-
          Anhänge, des Haus-Bilds und der Emojis (3475). 4950f: shows only
          when a folder is set or one can be set. */}
      {isFounderOrAdmin && (
        <SpaceAttachmentStorageSection
          spaceId={space.id}
          memberDeviceIds={space.members.map((m) => m.deviceId).filter(Boolean)}
        />
      )}

      {/* Haus verlassen (3386) — ganz unten */}
      <div className="p-3">
        <LeaveHouse space={space} me={me} />
      </div>
    </SettingsCard>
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
    } catch {
      setError(t('hausSettings.leaveFailed'));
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

// ── Zeile pro Haus ──────────────────────────────────────────────────────────

// 434d: Die Haus-Kachel zeigt KEIN festes Icon, sondern den Anfangsbuchstaben
// des Hauses auf einer voll-deckenden Palette-Kachel (40×40). 4319: die Fläche
// zeichnet `spaceSurfacePaint` (space-text-color.ts) — ein Ton über seine
// Klasse, eine freie Haus-Farbe über `style`, die Aufschrift nach Kontrast.
// 4950f: a plain row (tile + name + chevron) that opens the house page.
function HouseRow({
  initial,
  color,
  title,
  onOpen,
}: {
  initial: string;
  color?: string;
  title: string;
  onOpen: () => void;
}) {
  const paint = spaceSurfacePaint(color, undefined);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 p-3 text-start hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset min-h-[44px]"
    >
      <div
        className={`w-10 h-10 rounded-xl shrink-0 ${paint.className} flex items-center justify-center text-base font-bold`}
        style={paint.style}
        aria-hidden="true"
      >
        {initial}
      </div>
      <span className="flex-1 min-w-0 truncate text-sm font-medium text-fg">{title}</span>
      <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
    </button>
  );
}
