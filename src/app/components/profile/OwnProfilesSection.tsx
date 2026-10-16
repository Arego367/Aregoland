import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Edit2, Eye, EyeOff, Home, Loader2, Plus, Trash2, User, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, ConfirmDialog, DialogTitle } from "@/app/components/ui/AppDialog";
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
import { loadIdentity, getEudiHash } from "@/app/auth/identity";
import { verifyUnlockInput, isUnlockOnLegacyAnchor, hasNoUnlockValue } from "@/app/auth/unlock-secret";
import { loadFsk } from "@/app/auth/fsk";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import { useDeviceTrust, deviceLockedHint } from "@/app/auth/device-trust";
import { IDENTITIES_CHANGED_EVENT, listBindings, listIdentities } from "@/app/lib/identities/registry";
import { HAUS_KIND } from "@/app/lib/identities/haus-identity";
import { MAX_IDENTITY_NICKNAME, setIdentityCard } from "@/app/lib/identities/identity-card";
import { JOIN_ALWAYS_MAIN_CHANGED_EVENT, loadJoinAlwaysMain, setJoinAlwaysMain } from "@/app/lib/identities/join-main-setting";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import { makeGroupAvatar } from "@/app/lib/group-avatar";
import { localImageSrc } from "@/app/lib/safe-image-src";

/** One further identity as its card shows it. */
interface ProfileCardView {
  id: string;
  nickname: string;
  avatar: string | null;
  alId: string | null;
  hidden: boolean;
  /** The Häuser that know the person as this profile. */
  haeuser: string[];
}

interface ProfilesView {
  cards: ProfileCardView[];
  /** The Häuser that know the person as the main profile. */
  mainHaeuser: string[];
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
    haeuser: bindings.filter((b) => b.identityId === r.id).map((b) => nameOf(b.ref)).filter(Boolean),
  }));
  const bound = new Set(bindings.map((b) => b.ref));
  const mainHaeuser = spaces.filter((s) => !bound.has(s.id)).map((s) => s.name).filter(Boolean);
  return { cards, mainHaeuser };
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
  // „Neues Profil erstellen" (the sheet with the Haus choice is U2)
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ProfileCardView | null>(null);
  // Hidden profiles: shown on this page only after the unlock secret.
  const [revealed, setRevealed] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const refresh = useCallback(() => setView(readView()), []);
  useEffect(() => {
    window.addEventListener(IDENTITIES_CHANGED_EVENT, refresh);
    const off = subscribeSpacesChanged(refresh);
    const onAlways = () => setAlwaysMain(loadJoinAlwaysMain());
    window.addEventListener(JOIN_ALWAYS_MAIN_CHANGED_EVENT, onAlways);
    return () => {
      window.removeEventListener(IDENTITIES_CHANGED_EVENT, refresh);
      window.removeEventListener(JOIN_ALWAYS_MAIN_CHANGED_EVENT, onAlways);
      off();
    };
  }, [refresh]);

  const trusted = useDeviceTrust();
  if (!hasFskFor("account:identity-create")) return null;

  const eudi = getEudiHash();
  const ownIdentity = loadIdentity();
  const fsk = loadFsk();
  // 585aj: creating stays from 18 until the new sheet (3301 U2) brings it to 12.
  const fskOk = !!(fsk?.verified && fsk.level >= 18);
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
      await createSeparatedProfile(newName, eudi, ownIdentity);
      setCreateOpen(false);
      setNewName("");
      refresh();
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

      {/* „Neues Profil erstellen" */}
      <CenteredDialog open={createOpen} onClose={() => { if (!busy) { setCreateOpen(false); setNewName(""); } }} size="md">
        <DialogTitle className="text-lg font-bold text-fg mb-3">{t("settings.profilesCreateTitle")}</DialogTitle>
        <TextField
          value={newName}
          onChange={setNewName}
          label={t("ownProfiles.nicknameLabel")}
          placeholder={t("ownProfiles.nicknamePlaceholder")}
          hint={t("ownProfiles.createHint")}
          maxLength={MAX_IDENTITY_NICKNAME}
          autoFocus
          size="sm"
          className="mb-4"
        />
        <div className="flex gap-2">
          <Button onClick={() => { void handleCreate(); }} disabled={busy || !newName.trim()} block className="flex-1">
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
            {t("settings.profilesCreateBtn")}
          </Button>
          <Button variant="secondary" onClick={() => { setCreateOpen(false); setNewName(""); }} disabled={busy} block className="flex-1 border border-line">
            {t("settings.profilesCancel")}
          </Button>
        </div>
      </CenteredDialog>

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
        <LiveRegion tone="assertive">
          {error && <NoticeBox tone="danger">{error}</NoticeBox>}
        </LiveRegion>

        {cards.map((c) => {
          const inHaus = c.haeuser.length > 0;
          const subtitle = inHaus
            ? t("ownProfiles.subHaus", { haus: c.haeuser.join(", ") })
            : t("ownProfiles.subReady");
          const status = c.hidden
            ? { icon: <EyeOff size={18} aria-hidden="true" />, title: t("ownProfiles.statusHiddenTitle"), description: t("ownProfiles.statusHiddenDesc") }
            : inHaus
            ? {
                icon: <Home size={18} aria-hidden="true" />,
                title: c.haeuser.length === 1
                  ? t("ownProfiles.statusHausTitle", { haus: c.haeuser[0] })
                  : t("ownProfiles.statusHaeuserTitle", { haeuser: quoted(c.haeuser) }),
                description: t("ownProfiles.statusHausDesc", { nick: c.nickname }),
              }
            : { icon: <User size={18} aria-hidden="true" />, title: t("ownProfiles.statusReadyTitle"), description: t("ownProfiles.statusReadyDesc") };
          return (
            <CollapsibleSection
              key={c.id}
              variant="card"
              title={c.nickname}
              subtitle={subtitle}
              leading={<SectionTile icon={c.hidden ? EyeOff : inHaus ? Home : User} tone={c.hidden ? "violet" : inHaus ? "amber" : "blue"} />}
              isOpen={openId === c.id}
              onToggle={() => setOpenId(openId === c.id ? null : c.id)}
            >
              <div className="p-3 space-y-3">
                <p className="text-xs text-fg-muted font-mono break-all">{c.alId ?? t("profile.idPending")}</p>
                <StatusCard tone="neutral" icon={status.icon} title={status.title} description={status.description} />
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
            {t("ownProfiles.mainHaeuser", { count: view.mainHaeuser.length, names: view.mainHaeuser.join(", ") })}
          </p>
        )}

        {/* Ohne Konto-Anker lässt sich kein Profil anlegen (er weist das Konto beim Abspalten aus). */}
        {!eudi && fskOk && (
          <NoticeBox tone="warning">{t("settings.profilesEudiRequired")}</NoticeBox>
        )}

        <SettingsCard padding="none" className="divide-y divide-line">
          {/* 1057k: unter der Altersstufe gibt es das Anlegen gar nicht, auch keinen Hinweis. */}
          {fskOk && eudi && (
            <ActionRow
              icon={<Plus size={16} aria-hidden="true" />}
              iconTone="accent"
              title={t("settings.profilesActionCreate")}
              subtitle={t("settings.profilesActionCreateSub")}
              actionLabel={t("settings.profilesCreateBtn")}
              disabled={!trusted}
              disabledHint={!trusted ? deviceLockedHint(t) : undefined}
              onAction={() => { setNewName(""); setCreateOpen(true); }}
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
        {hasFskFor("account:profile-split") && (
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
