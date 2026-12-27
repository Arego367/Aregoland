import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Clock, Edit2, Eye, EyeOff, Home, Loader2, Plus, Trash2, User, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, CenteredDialog, ConfirmDialog, DialogClose, DialogTitle } from "@/app/components/ui/AppDialog";
import ChoicePills from "../ChoicePills";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import InlineError from "../InlineError";
import HelpLink from "../HelpLink";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ActionRow from "../ActionRow";
import StatusCard from "../StatusCard";
import TextField from "../TextField";
import { ImageWithFallback } from "../ImageWithFallback";
import { MEDIA_SURFACE } from "../MediaOverlay";
import { createSeparatedProfile, deleteProfile, setProfileHidden, PROFILE_STORAGE_FULL } from "@/app/lib/profiles";
import { loadIdentity, getEudiHash, loadAlId } from "@/app/auth/identity";
import { verifyUnlockInput, isUnlockOnLegacyAnchor, hasNoUnlockValue } from "@/app/auth/unlock-secret";
import { readLocal } from "@/app/lib/local-store";
import { PROFILE_KEY } from "@/app/lib/own-profile-sync";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import { useDeviceTrust, deviceLockedHint } from "@/app/auth/device-trust";
import { IDENTITIES_CHANGED_EVENT, cleanIdentityFields, listBindings, listIdentities, updateIdentity } from "@/app/lib/identities/registry";
import { HAUS_KIND, hausIdentity } from "@/app/lib/identities/haus-identity";
import { ownShareableName } from "@/app/lib/app-helpers";
import {
  SPACE_CONTINUE_CHANGED_EVENT, dismissContinuation, listPendingContinuations,
  startFounderContinuation, startSpaceContinuation, type PendingContinue,
} from "@/app/lib/space-member-continue";
import { MAX_IDENTITY_NICKNAME, setIdentityCard } from "@/app/lib/identities/identity-card";
import { JOIN_ALWAYS_MAIN_CHANGED_EVENT, loadJoinAlwaysMain, setJoinAlwaysMain } from "@/app/lib/identities/join-main-setting";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import { makeGroupAvatar } from "@/app/lib/group-avatar";
import { formatDate } from "@/app/lib/clock-format";
import { dueUnusedProfile } from "@/app/lib/identities/unused-profile";
import { healIdentityAlId } from "@/app/lib/identities/identity-al-id";
import { localImageSrc } from "@/app/lib/safe-image-src";

/** One further identity as its card shows it. */
interface ProfileCardView {
  id: string;
  nickname: string;
  avatar: string | null;
  alId: string | null;
  hidden: boolean;
  /** The Häuser that know the person as this profile. */
  haeuser: HausRef[];
  /** 3301 (U5): when it left its last Haus, and that Haus's name. */
  leftAt: string | null;
  leftPlace: string | null;
}

interface HausRef { id: string; name: string }

interface ProfilesView {
  cards: ProfileCardView[];
  /** The Häuser that know the person as the main profile. */
  mainHaeuser: HausRef[];
  /** 3301 (U1b): swaps waiting for (or refused by) a Haus. */
  pending: PendingContinue[];
}

function readView(): ProfilesView {
  const spaces = loadSpaces();
  const bindings = listBindings().filter((b) => b.kind === HAUS_KIND);
  const nameOf = (spaceId: string) => spaces.find((s) => s.id === spaceId)?.name ?? "";
  const cards = listIdentities().map((r) => ({
    id: r.id,
    nickname: r.nickname,
    avatar: r.avatar,
    alId: r.alId,
    hidden: r.hidden,
    haeuser: bindings.filter((b) => b.identityId === r.id).map((b) => ({ id: b.ref, name: nameOf(b.ref) })).filter((h) => h.name),
    leftAt: r.leftAt ?? null,
    leftPlace: r.leftPlace ?? null,
  }));
  const bound = new Set(bindings.map((b) => b.ref));
  const mainHaeuser = spaces.filter((s) => !bound.has(s.id) && s.name).map((s) => ({ id: s.id, name: s.name }));
  const pending = listPendingContinuations().filter((p) => nameOf(p.spaceId));
  return { cards, mainHaeuser, pending };
}

const nameOfSpace = (spaceId: string) => loadSpaces().find((s) => s.id === spaceId)?.name ?? "";

/** 3301 (U2, Aras 3301da): what a new profile may take over — only what reaches someone. */
type TakeField = "avatar" | "name" | "status";
const TAKE_FIELDS: TakeField[] = ["avatar", "name", "status"];
const TAKE_LABEL: Record<TakeField, string> = {
  avatar: "ownProfiles.takeAvatar",
  name: "ownProfiles.takeName",
  status: "ownProfiles.takeStatus",
};

/** The main profile's picture, name and status — the source of „Vom Hauptprofil übernehmen". */
function readMainProfile() {
  let p: Record<string, unknown> = {};
  try { p = JSON.parse(readLocal(PROFILE_KEY) ?? "{}") ?? {}; } catch { p = {}; }
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const avatar = str(p.avatarBase64), firstName = str(p.firstName), lastName = str(p.lastName), status = str(p.status);
  return {
    avatar, firstName, lastName, status,
    has: { avatar: !!avatar, name: !!(firstName || lastName), status: !!status } as Record<TakeField, boolean>,
  };
}

const quoted = (names: string[]) => names.map((n) => `„${n}“`).join(", ");

/**
 * 3301 (U1): „Deine Profile" on Mein Profil — the person's further identities
 * (the profiles the Häuser know them by), each as a card: nickname, its Haus,
 * its AL-ID, how the Haus sees it, and what can be done with it. No „Aktiv",
 * no „Wechseln": the person is always themselves (one view, H5).
 *
 * A hidden profile (2.7.4) has no card here until the unlock secret is
 * entered on this page („Versteckte Profile zeigen" — always there, so it
 * gives nothing away); then it shows with „Sichtbar machen".
 *
 * Under 12 the section is not there at all.
 */
export default function OwnProfilesSection({ onOpenHelp }: { onOpenHelp?: () => void }) {
  const { t } = useTranslation();
  const [view, setView] = useState<ProfilesView>(readView);
  const [openId, setOpenId] = useState<string | null>(null);
  const [alwaysMain, setAlwaysMain] = useState(loadJoinAlwaysMain);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // „Bild und Spitzname ändern"
  const [cardTarget, setCardTarget] = useState<ProfileCardView | null>(null);
  const [cardNick, setCardNick] = useState("");
  const [cardAvatar, setCardAvatar] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // „Neues Profil" (3301 U2): for a Haus or ready, and what it takes over.
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newHaus, setNewHaus] = useState<string | null>(null);
  const [take, setTake] = useState<Record<TakeField, boolean>>({ avatar: false, name: false, status: false });
  const [takeOpen, setTakeOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProfileCardView | null>(null);
  // Hidden profiles: shown on this page only after the unlock secret.
  const [revealed, setRevealed] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  // 3301 (U1b): which identity a Haus knows — „Hauptprofil in diesem Haus
  // zeigen" (profile → main) and „In einem Haus verwenden" (ready profile).
  const [mainInTarget, setMainInTarget] = useState<{ card: ProfileCardView; haus: HausRef } | null>(null);
  const [useTarget, setUseTarget] = useState<ProfileCardView | null>(null);
  const [useHaus, setUseHaus] = useState<string | null>(null);
  const [swapError, setSwapError] = useState<string | null>(null);

  const refresh = useCallback(() => setView(readView()), []);
  // 3382ak: an opened card without its AL-ID asks the server for it once.
  useEffect(() => {
    if (!openId || view.cards.find((c) => c.id === openId)?.alId) return;
    void healIdentityAlId(openId).then((alId) => { if (alId) refresh(); });
  }, [openId, view.cards, refresh]);
  useEffect(() => {
    window.addEventListener(IDENTITIES_CHANGED_EVENT, refresh);
    const off = subscribeSpacesChanged(refresh);
    const onAlways = () => setAlwaysMain(loadJoinAlwaysMain());
    window.addEventListener(JOIN_ALWAYS_MAIN_CHANGED_EVENT, onAlways);
    window.addEventListener(SPACE_CONTINUE_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener(SPACE_CONTINUE_CHANGED_EVENT, refresh);
      window.removeEventListener(IDENTITIES_CHANGED_EVENT, refresh);
      window.removeEventListener(JOIN_ALWAYS_MAIN_CHANGED_EVENT, onAlways);
      off();
    };
  }, [refresh]);

  const trusted = useDeviceTrust();
  if (!hasFskFor("account:identity-create")) return null;

  const eudi = getEudiHash();
  const ownIdentity = loadIdentity();
  // 3301 (U2): creating from 12, like the server's gate (`account:identity-create`)
  // — the section itself only renders from there.
  const fskOk = true;
  const main = readMainProfile();
  const takeCount = TAKE_FIELDS.filter((f) => take[f] && main.has[f]).length;
  const unlockField = isUnlockOnLegacyAnchor() ? t("settings.profilesEudiPlaceholder") : t("settings.unlockSecretLabel");
  const cards = view.cards.filter((c) => !c.hidden || revealed);
  const hiddenCount = view.cards.filter((c) => c.hidden).length;

  const openCard = (c: ProfileCardView) => {
    setCardTarget(c);
    setCardNick(c.nickname);
    setCardAvatar(c.avatar);
    setCardError(null);
  };

  const pickAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const dataUrl = await makeGroupAvatar(file);
    if (!dataUrl) {
      setCardError(t("ownProfiles.avatarUnreadable"));
      return;
    }
    setCardError(null);
    setCardAvatar(dataUrl);
  };

  const saveCard = async () => {
    if (!cardTarget) return;
    setBusy(true);
    const ok = await setIdentityCard(cardTarget.id, { nickname: cardNick, avatar: cardAvatar });
    setBusy(false);
    if (!ok) {
      setCardError(t("ownProfiles.cardSaveFailed"));
      return;
    }
    setCardTarget(null);
    refresh();
  };

  const handleCreate = async () => {
    if (!fskOk || !trusted) return;
    if (!eudi || !ownIdentity) {
      setError(t("settings.profilesErrEudiNeeded"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const meta = await createSeparatedProfile(newName, eudi, ownIdentity);
      // What it takes over from the main profile (Aras 3301da: only what
      // reaches someone — picture, name, status).
      const fields = cleanIdentityFields({
        ...(take.name && main.has.name ? { firstName: main.firstName, lastName: main.lastName } : {}),
        ...(take.status && main.has.status ? { status: main.status } : {}),
      });
      const avatar = take.avatar && main.has.avatar ? main.avatar : null;
      if (fields || avatar) updateIdentity(meta.id, { ...(avatar ? { avatar } : {}), ...(fields ? { fields } : {}), cardAt: new Date().toISOString() });
      const hausId = newHaus;
      const nick = newName.trim();
      setCreateOpen(false);
      setNewName("");
      setNewHaus(null);
      setTake({ avatar: false, name: false, status: false });
      refresh();
      // For a Haus: the existing membership continues as the new profile (U1b).
      if (hausId && !(await swap(hausId, meta.id))) {
        setError(t("ownProfiles.createdNotSwapped", { nick, haus: nameOfSpace(hausId) }));
      }
    } catch (e) {
      setError(t((e as Error)?.message === PROFILE_STORAGE_FULL ? "settings.profilesErrStorageFull" : "settings.profilesErrCreate"));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !eudi || !ownIdentity) return;
    setBusy(true);
    try {
      await deleteProfile(deleteTarget.id, eudi, ownIdentity);
      setDeleteTarget(null);
      refresh();
    } catch {
      setError(t("settings.profilesErrDelete"));
    } finally {
      setBusy(false);
    }
  };

  const hide = (c: ProfileCardView) => {
    // No confirmation: it comes back with the unlock secret (1061).
    setProfileHidden(c.id, true);
    if (openId === c.id && !revealed) setOpenId(null);
    refresh();
  };

  const unhide = (c: ProfileCardView) => {
    setProfileHidden(c.id, false);
    refresh();
  };

  const confirmUnlock = () => {
    // 1261: the one condition of the lock screens.
    if (hasNoUnlockValue()) {
      setUnlockError(t("settings.profilesErrNoEudi"));
      return;
    }
    if (!verifyUnlockInput(unlockInput)) {
      setUnlockError(t("settings.unlockMismatch"));
      return;
    }
    setRevealed(true);
    setUnlockOpen(false);
    setUnlockInput("");
    setUnlockError(null);
  };

  /**
   * Let a Haus know the person under another identity. As its founder the swap
   * is done at once (the server sees both are one person); as a member it
   * waits for the founder's device. `null` = the main profile.
   */
  const swap = async (spaceId: string, toIdentityId: string | null): Promise<boolean> => {
    setBusy(true);
    setSwapError(null);
    try {
      const space = loadSpaces().find((sp) => sp.id === spaceId);
      const asFounder = !!space && space.founderId === hausIdentity(spaceId)?.deviceId;
      if (asFounder) {
        const r = await startFounderContinuation(spaceId, toIdentityId);
        if (r === "done") return true;
        setSwapError(t(r === "unreachable" ? "ownProfiles.swapErrOffline" : "ownProfiles.swapErrFailed"));
        return false;
      }
      const r = await startSpaceContinuation(spaceId, toIdentityId);
      if (r === "sent" || r === "waiting") return true;
      setSwapError(t(r === "blocked" ? "ownProfiles.refusedBlocked" : "ownProfiles.swapErrFailed"));
      return false;
    } catch {
      setSwapError(t("ownProfiles.swapErrFailed"));
      return false;
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const confirmMainIn = async () => {
    if (!mainInTarget) return;
    if (await swap(mainInTarget.haus.id, null)) setMainInTarget(null);
  };

  const confirmUse = async () => {
    if (!useTarget || !useHaus) return;
    if (await swap(useHaus, useTarget.id)) { setUseTarget(null); setUseHaus(null); }
  };

  const mainName = ownShareableName() || (loadIdentity()?.displayName ?? "");
  const mainLabel = [mainName, loadAlId()].filter(Boolean).join(" · ");
  const closeUnlock = () => { setUnlockOpen(false); setUnlockInput(""); setUnlockError(null); };
  const cardSrc = localImageSrc(cardAvatar);

  return (
    <div className="w-full mb-6">
      <h3 className="text-sm font-bold text-fg-muted uppercase tracking-wider mb-2 border-b border-line pb-1">{t("ownProfiles.title")}</h3>

      {/* „Bild und Spitzname ändern" */}
      <CenteredDialog open={cardTarget !== null} onClose={() => { if (!busy) setCardTarget(null); }} size="md">
        {cardTarget && (
          <>
            <DialogTitle className="text-lg font-bold text-fg mb-3">{t("ownProfiles.cardTitle")}</DialogTitle>
            <div className="flex flex-col items-center mb-3">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy}
                  aria-label={t("ownProfiles.avatarChange")}
                  aria-describedby="profilbild-absage"
                  className="relative group rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <div className="w-20 h-20 border-2 border-line rounded-full overflow-hidden bg-surface-2 text-fg-muted flex items-center justify-center">
                    {cardSrc
                      ? <ImageWithFallback src={cardSrc} alt={cardNick} className="w-full h-full object-cover" />
                      : <User size={32} aria-hidden="true" />}
                  </div>
                  <span className={`absolute inset-0 ${MEDIA_SURFACE} rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity`}>
                    <Camera size={22} aria-hidden="true" />
                  </span>
                  <span className="absolute -bottom-1 -end-1 w-8 h-8 rounded-full bg-accent text-accent-fg border-2 border-line flex items-center justify-center">
                    <Camera size={16} aria-hidden="true" />
                  </span>
                </button>
                {cardSrc && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => { setCardError(null); setCardAvatar(null); }}
                    className="absolute -top-2 -end-2"
                    aria-label={t("ownProfiles.avatarRemove")}
                  >
                    <span className="w-7 h-7 rounded-full border-2 border-line bg-danger text-danger-fg flex items-center justify-center" aria-hidden="true">
                      <X size={12} />
                    </span>
                  </Button>
                )}
                <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { void pickAvatar(e); }} />
              </div>
            </div>
            <TextField
              value={cardNick}
              onChange={(v) => { setCardNick(v); setCardError(null); }}
              label={t("ownProfiles.nicknameLabel")}
              hint={cardTarget.haeuser.length ? t("ownProfiles.cardHintHaus") : t("ownProfiles.cardHintReady")}
              maxLength={MAX_IDENTITY_NICKNAME}
              size="sm"
              className="mb-2"
            />
            <div className="mb-3"><InlineError id="profilbild-absage">{cardError}</InlineError></div>
            <div className="flex gap-2">
              <Button onClick={() => { void saveCard(); }} disabled={busy || !cardNick.trim()} block className="flex-1">
                {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                {t("common.save")}
              </Button>
              <Button variant="secondary" onClick={() => setCardTarget(null)} disabled={busy} block className="flex-1 border border-line">
                {t("common.cancel")}
              </Button>
            </div>
          </>
        )}
      </CenteredDialog>

      {/* „Neues Profil" (3301 U2, sheet way 4): für ein Haus oder bereitgelegt. */}
      <BottomSheet open={createOpen} onClose={() => { if (!busy) setCreateOpen(false); }} ariaLabel={t("ownProfiles.createTitle")}>
        <div className="flex items-center justify-between px-5 py-3">
          <DialogTitle className="font-bold text-lg text-fg">{t("ownProfiles.createTitle")}</DialogTitle>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label={t("common.close")}>
              <X size={20} aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
        <div className="px-5 pb-6 space-y-4">
          {view.mainHaeuser.length > 0 && (
            <div>
              <p className="text-xs text-fg-muted mb-2">{t("ownProfiles.useHausLabel")}</p>
              <ChoicePills
                options={view.mainHaeuser.map((h) => ({ value: h.id, label: h.name }))}
                value={newHaus}
                onChange={(v) => setNewHaus(v === newHaus ? null : v)}
                ariaLabel={t("ownProfiles.useHausLabel")}
              />
            </div>
          )}
          <p className="text-xs text-fg-muted">{t(view.mainHaeuser.length > 0 ? "ownProfiles.createHausHint" : "ownProfiles.createReadyHint")}</p>
          <TextField
            value={newName}
            onChange={setNewName}
            label={t("ownProfiles.nicknameLabel")}
            placeholder={t("ownProfiles.nicknamePlaceholder")}
            maxLength={MAX_IDENTITY_NICKNAME}
            size="sm"
          />
          <CollapsibleSection
            variant="inline"
            title={t("ownProfiles.takeTitle")}
            summary={takeCount ? t("ownProfiles.takeCount", { count: takeCount }) : t("ownProfiles.takeNone")}
            isOpen={takeOpen}
            onToggle={() => setTakeOpen(!takeOpen)}
          >
            <div className="space-y-3 pt-2">
              {TAKE_FIELDS.map((f) => (
                <SettingRow
                  key={f}
                  title={t(TAKE_LABEL[f])}
                  checked={take[f] && main.has[f]}
                  disabled={!main.has[f]}
                  onChange={(next) => setTake({ ...take, [f]: next })}
                />
              ))}
            </div>
          </CollapsibleSection>
          <LiveRegion tone="polite">
            {newHaus && (
              <NoticeBox tone="warning">
                {t("ownProfiles.linkHint", { haus: nameOfSpace(newHaus), a: mainName, b: newName.trim() || t("ownProfiles.createTitle") })}
              </NoticeBox>
            )}
          </LiveRegion>
          <div className="flex gap-2">
            <Button onClick={() => { void handleCreate(); }} disabled={busy || !newName.trim()} block className="flex-1">
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
              {t("settings.profilesCreateBtn")}
            </Button>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={busy} block className="flex-1 border border-line">
              {t("common.cancel")}
            </Button>
          </div>
          <p className="text-xs text-fg-muted text-center">{t("ownProfiles.createFoot")}</p>
        </div>
      </BottomSheet>

      {/* Löschen — zweistufig (0.1.8, 3276). */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => { if (!next && !busy) setDeleteTarget(null); }}
        title={t("settings.profilesDeleteTitle", { name: deleteTarget?.nickname ?? "" })}
        description={t("settings.profilesDeleteDesc")}
        confirmLabel={t("settings.profilesDeleteBtn")}
        cancelLabel={t("settings.profilesCancel")}
        variant="delete"
        finalDescription={t("settings.profilesDeleteFinal", { name: deleteTarget?.nickname ?? "" })}
        busy={busy}
        onConfirm={handleDelete}
      />

      {/* 3301 (U1b): „Hauptprofil in diesem Haus zeigen". Löscht nichts — eine
          Stufe; der Hinweis sagt, was das Haus danach weiß (CEO 3301cl). */}
      <ConfirmDialog
        open={mainInTarget !== null}
        onOpenChange={(next) => { if (!next && !busy) setMainInTarget(null); }}
        title={t("ownProfiles.mainInTitle", { haus: mainInTarget?.haus.name ?? "" })}
        description={mainInTarget ? (
          <>
            <span className="block">{t("ownProfiles.mainInDesc", { main: mainLabel, nick: mainInTarget.card.nickname })}</span>
            <span className="block mt-2">{t("ownProfiles.linkHint", { haus: mainInTarget.haus.name, a: mainInTarget.card.nickname, b: mainName })}</span>
            <span className="block mt-2"><InlineError id="hauptprofil-absage">{swapError}</InlineError></span>
          </>
        ) : undefined}
        confirmLabel={t("ownProfiles.mainInConfirm")}
        cancelLabel={t("common.cancel")}
        busy={busy}
        onConfirm={confirmMainIn}
      />

      {/* 3301 (U1b): „In einem Haus verwenden" — ein bereitliegendes Profil für
          ein Haus, in dem die Person heute mit dem Hauptprofil ist. */}
      <BottomSheet open={useTarget !== null} onClose={() => { if (!busy) setUseTarget(null); }} ariaLabel={t("ownProfiles.useTitle", { nick: useTarget?.nickname ?? "" })}>
        <div className="flex items-center justify-between px-5 py-3">
          <DialogTitle className="font-bold text-lg text-fg">{t("ownProfiles.useTitle", { nick: useTarget?.nickname ?? "" })}</DialogTitle>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label={t("common.close")}>
              <X size={20} aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
        <div className="px-5 pb-6 space-y-4">
          <div>
            <p className="text-xs text-fg-muted mb-2">{t("ownProfiles.useHausLabel")}</p>
            <ChoicePills
              options={view.mainHaeuser.map((h) => ({ value: h.id, label: h.name }))}
              value={useHaus}
              onChange={(v) => { setUseHaus(v); setSwapError(null); }}
              ariaLabel={t("ownProfiles.useHausLabel")}
            />
            <p className="text-xs text-fg-muted mt-2">{t("ownProfiles.useHint")}</p>
          </div>
          <LiveRegion tone="polite">
            {useHaus && useTarget && (
              <NoticeBox tone="warning">
                {t("ownProfiles.linkHint", { haus: nameOfSpace(useHaus), a: mainName, b: useTarget.nickname })}
              </NoticeBox>
            )}
          </LiveRegion>
          <InlineError id="verwenden-absage">{swapError}</InlineError>
          <div className="flex gap-2">
            <Button onClick={() => { void confirmUse(); }} disabled={busy || !useHaus} block className="flex-1">
              {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
              {t("ownProfiles.useConfirm")}
            </Button>
            <Button variant="secondary" onClick={() => setUseTarget(null)} disabled={busy} block className="flex-1 border border-line">
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* „Versteckte Profile zeigen" — gegen das Entsperr-Geheimnis, nur auf diesem Gerät geprüft. */}
      <CenteredDialog open={unlockOpen} onClose={closeUnlock} size="md">
        <DialogTitle className="text-lg font-bold text-fg mb-3">{t("ownProfiles.showHiddenTitle")}</DialogTitle>
        <p className="text-sm text-fg-muted mb-4 leading-relaxed">{t("ownProfiles.showHiddenDesc")}</p>
        <TextField
          value={unlockInput}
          onChange={(v) => { setUnlockInput(v); setUnlockError(null); }}
          placeholder={unlockField}
          autoFocus
          ariaLabel={unlockField}
          error={unlockError ?? undefined}
          size="sm"
          className="mb-3"
        />
        <div className="flex gap-2">
          <Button onClick={confirmUnlock} disabled={!unlockInput.trim()} block className="flex-1">
            <Eye size={14} aria-hidden="true" /> {t("ownProfiles.showHiddenBtn")}
          </Button>
          <Button variant="secondary" onClick={closeUnlock} block className="flex-1 border border-line">
            {t("settings.profilesCancel")}
          </Button>
        </div>
      </CenteredDialog>

      <div className="space-y-3">
        {/* Ansage-Bereich steht vorher schon da (0.1.64). */}
        <InlineError>{error}</InlineError>

        {/* 3301 (U5): „Brauchst du dieses Profil noch?" — asked once, never a deletion by itself. */}
        {(() => {
          const due = dueUnusedProfile();
          const card = due ? view.cards.find((x) => x.id === due.identityId) : undefined;
          if (!due || !card) return null;
          return (
            <NoticeBox tone="warning">
              <p className="font-semibold">
                {due.place
                  ? t("ownProfiles.askTitlePlace", { nick: due.nickname, haus: due.place })
                  : t("ownProfiles.askTitle", { nick: due.nickname })}
              </p>
              <p className="mt-1">{t("ownProfiles.askDesc", { count: due.months })}</p>
              <div className="flex gap-2 mt-3">
                <Button size="sm" variant="secondary" onClick={() => { updateIdentity(due.identityId, { keptAt: new Date().toISOString() }); refresh(); }}>
                  {t("ownProfiles.askKeep")}
                </Button>
                <Button size="sm" variant="soft" tone="danger" disabled={!trusted || !eudi} onClick={() => setDeleteTarget(card)}>
                  {t("settings.profilesDeleteBtn")}
                </Button>
              </div>
            </NoticeBox>
          );
        })()}

        {cards.map((c) => {
          const inHaus = c.haeuser.length > 0;
          const names = c.haeuser.map((h) => h.name);
          // 3301 (U5): a profile that left its Haus says so until it is used again.
          const left = !inHaus && !!c.leftAt;
          // 3301 (U1b): a swap of this profile that waits for its Haus, or
          // that the Haus refused — it is what the card says first.
          const swapOf = view.pending.find((p) => (p.toIdentityId === c.id) || (p.toIdentityId === null && c.haeuser.some((h) => h.id === p.spaceId)));
          // Where the profile stands — said by the status below, except where a
          // swap, „hidden" or the date of leaving is what the status says (6972).
          const place = !swapOf && !c.hidden && !(left && c.leftPlace)
            ? null
            : inHaus
            ? t("ownProfiles.subHaus", { haus: names.join(", ") })
            : left
            ? (c.leftPlace ? t("ownProfiles.subLeftPlace", { haus: c.leftPlace }) : t("ownProfiles.subLeft"))
            : t("ownProfiles.subReady");
          const swapHaus = swapOf ? nameOfSpace(swapOf.spaceId) : "";
          const status = swapOf?.refused
            ? {
                tone: "warning" as const,
                icon: <Clock size={18} aria-hidden="true" />,
                title: t("ownProfiles.statusRefusedTitle", { haus: swapHaus }),
                description: t(swapOf.refused === "blocked" ? "ownProfiles.refusedBlocked" : "ownProfiles.refusedOther"),
              }
            : swapOf
            ? {
                tone: "neutral" as const,
                icon: <Clock size={18} aria-hidden="true" />,
                title: t("ownProfiles.statusWaitingTitle", { haus: swapHaus }),
                description: swapOf.toIdentityId === null
                  ? t("ownProfiles.statusWaitingDescMain")
                  : t("ownProfiles.statusWaitingDescUse", { nick: c.nickname }),
              }
            : c.hidden
            ? { tone: "neutral" as const, icon: <EyeOff size={18} aria-hidden="true" />, title: t("ownProfiles.statusHiddenTitle"), description: t("ownProfiles.statusHiddenDesc") }
            : inHaus
            ? {
                tone: "neutral" as const,
                icon: <Home size={18} aria-hidden="true" />,
                title: names.length === 1
                  ? t("ownProfiles.statusHausTitle", { haus: names[0] })
                  : t("ownProfiles.statusHaeuserTitle", { haeuser: quoted(names) }),
                description: t("ownProfiles.statusHausDesc", { nick: c.nickname }),
              }
            : left
            ? { tone: "warning" as const, icon: <Clock size={18} aria-hidden="true" />, title: t("ownProfiles.statusLeftTitle", { date: formatDate(c.leftAt!) }), description: t("ownProfiles.statusLeftDesc") }
            : { tone: "neutral" as const, icon: <User size={18} aria-hidden="true" />, title: t("ownProfiles.statusReadyTitle"), description: t("ownProfiles.statusReadyDesc") };
          return (
            <CollapsibleSection
              key={c.id}
              variant="card"
              title={c.nickname}
              leading={<SectionTile icon={c.hidden ? EyeOff : inHaus ? Home : User} tone={c.hidden ? "violet" : inHaus ? "amber" : "blue"} />}
              isOpen={openId === c.id}
              onToggle={() => setOpenId(openId === c.id ? null : c.id)}
            >
              <div className="p-3 space-y-3">
                <p className="text-xs text-fg-muted font-mono break-all">{c.alId ?? t("profile.idPending")}</p>
                {place && <p className="text-xs text-fg-muted">{place}</p>}
                <StatusCard tone={status.tone} icon={status.icon} title={status.title} description={status.description} />
                {swapOf?.refused && (
                  <Button variant="secondary" size="sm" onClick={() => dismissContinuation(swapOf.spaceId)}>
                    {t("ownProfiles.refusedOk")}
                  </Button>
                )}
                <SettingsCard padding="none" className="divide-y divide-line">
                  <ActionRow
                    icon={<Edit2 size={16} aria-hidden="true" />}
                    title={t("ownProfiles.actionCard")}
                    subtitle={inHaus ? t("ownProfiles.actionCardSubHaus") : t("ownProfiles.actionCardSubReady")}
                    actionLabel={t("settings.profilesActionChange")}
                    actionAriaLabel={t("ownProfiles.actionCardAria", { name: c.nickname })}
                    disabled={busy}
                    onAction={() => openCard(c)}
                  />
                  {!c.hidden && !swapOf && c.haeuser.map((h) => (
                    <ActionRow
                      key={h.id}
                      icon={<User size={16} aria-hidden="true" />}
                      title={t("ownProfiles.actionMainIn")}
                      subtitle={c.haeuser.length > 1
                        ? t("ownProfiles.actionMainInSubHaus", { haus: h.name, nick: c.nickname })
                        : t("ownProfiles.actionMainInSub", { nick: c.nickname })}
                      actionLabel={t("ownProfiles.actionMainInBtn")}
                      actionAriaLabel={t("ownProfiles.actionMainInAria", { haus: h.name })}
                      disabled={busy}
                      onAction={() => { setSwapError(null); setMainInTarget({ card: c, haus: h }); }}
                    />
                  ))}
                  {!c.hidden && !swapOf && !inHaus && (
                    <ActionRow
                      icon={<Home size={16} aria-hidden="true" />}
                      iconTone="accent"
                      title={t("ownProfiles.actionUse")}
                      subtitle={t("ownProfiles.actionUseSub")}
                      actionLabel={t("ownProfiles.actionUseBtn")}
                      actionAriaLabel={t("ownProfiles.actionUseAria", { name: c.nickname })}
                      disabled={busy || view.mainHaeuser.length === 0}
                      disabledHint={view.mainHaeuser.length === 0 ? t("ownProfiles.useNone") : undefined}
                      onAction={() => { setSwapError(null); setUseHaus(null); setUseTarget(c); }}
                    />
                  )}
                  <ActionRow
                    icon={c.hidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                    title={c.hidden ? t("settings.profilesUnhideBtn") : t("settings.profilesActionHide")}
                    subtitle={c.hidden ? t("ownProfiles.unhideSub") : t("settings.profilesActionHideSub")}
                    actionLabel={c.hidden ? t("settings.profilesUnhideShort") : t("settings.profilesHideShort")}
                    actionAriaLabel={c.hidden ? t("settings.profilesUnhideAria", { name: c.nickname }) : t("settings.profilesHideAria", { name: c.nickname })}
                    disabled={busy}
                    onAction={() => (c.hidden ? unhide(c) : hide(c))}
                  />
                  <ActionRow
                    icon={<Trash2 size={16} aria-hidden="true" />}
                    iconTone="danger"
                    title={t("settings.profilesActionDelete")}
                    subtitle={t("settings.profilesActionDeleteSub")}
                    actionLabel={t("settings.profilesDeleteBtn")}
                    actionAriaLabel={t("settings.profilesDeleteAria", { name: c.nickname })}
                    actionVariant="danger"
                    disabled={busy || !trusted || !eudi}
                    disabledHint={!trusted ? deviceLockedHint(t) : undefined}
                    onAction={() => setDeleteTarget(c)}
                  />
                </SettingsCard>
              </div>
            </CollapsibleSection>
          );
        })}

        {revealed && hiddenCount === 0 && (
          <p className="text-xs text-fg-muted px-1">{t("ownProfiles.noneHidden")}</p>
        )}

        {view.mainHaeuser.length > 0 && (
          <p className="text-xs text-fg-muted px-1">
            {t("ownProfiles.mainHaeuser", { count: view.mainHaeuser.length, names: view.mainHaeuser.map((h) => h.name).join(", ") })}
          </p>
        )}

        {/* Ohne Konto-Anker lässt sich kein Profil anlegen (er weist das Konto beim Abspalten aus). */}
        {!eudi && fskOk && (
          <NoticeBox tone="accent">{t("settings.profilesEudiRequired")}</NoticeBox>
        )}

        <SettingsCard padding="none" className="divide-y divide-line">
          {/* 1057k: unter der Altersstufe gibt es das Anlegen gar nicht, auch keinen Hinweis. */}
          {fskOk && eudi && (
            <ActionRow
              icon={<Plus size={16} aria-hidden="true" />}
              iconTone="accent"
              title={t("settings.profilesActionCreate")}
              subtitle={t("ownProfiles.actionCreateSub")}
              actionLabel={t("settings.profilesCreateBtn")}
              disabled={!trusted}
              disabledHint={!trusted ? deviceLockedHint(t) : undefined}
              onAction={() => { setNewName(""); setNewHaus(null); setTake({ avatar: false, name: false, status: false }); setTakeOpen(false); setCreateOpen(true); }}
            />
          )}
          {!revealed && (
            <ActionRow
              icon={<Eye size={16} aria-hidden="true" />}
              title={t("ownProfiles.showHiddenTitle")}
              subtitle={t("ownProfiles.showHiddenSub")}
              actionLabel={t("ownProfiles.showHiddenBtn")}
              onAction={() => setUnlockOpen(true)}
            />
          )}
        </SettingsCard>

        <SettingsCard>
          <SettingRow
            title={t("ownProfiles.alwaysMain")}
            description={t("ownProfiles.alwaysMainDesc")}
            checked={alwaysMain}
            onChange={(next) => { if (setJoinAlwaysMain(next)) setAlwaysMain(next); }}
          />
        </SettingsCard>

        {/* 2941ag: Der Abschnitt steht unter 18 nicht in der Anleitung — der Verweis darauf dann auch nicht. */}
        {hasFskFor("account:identity-create") && (
          <HelpLink
            file="2 Mein Konto Bedienung.md"
            section="Mehrere Profile verwenden"
            label={t("settings.profilesHelpLink")}
            onOpenHelp={onOpenHelp}
          />
        )}
      </div>
    </div>
  );
}
