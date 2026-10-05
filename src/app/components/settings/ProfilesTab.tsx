import { useEffect, useState, useCallback } from "react";
import {
  Users,
  Plus,
  Edit2,
  Loader2,
  Trash2,
  ArrowRightLeft,
  EyeOff,
  Eye,
  Info,
  CheckCircle2,
  ShieldCheck,
  GitBranch,
} from "lucide-react";
import { useTranslation } from "@/i18n/react";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  CenteredDialog,
  DialogTitle,
} from "@/app/components/ui/AppDialog";
import {
  listProfiles,
  getActiveProfileId,
  switchProfile,
  createSeparatedProfile,
  renameProfile,
  deleteProfile,
  setProfileHidden,
  getProfileAlId,
  PROFILE_STORAGE_FULL,
  type ProfileMeta,
} from "@/app/lib/profiles";
import { loadIdentity, getEudiHash } from "@/app/auth/identity";
import {
  verifyUnlockInput,
  isUnlockOnLegacyAnchor,
  hasNoUnlockValue,
} from "@/app/auth/unlock-secret";
import { loadFsk } from "@/app/auth/fsk";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import HelpLink from "../HelpLink";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import ActionRow from "../ActionRow";
import StatusCard, { type StatusTone } from "../StatusCard";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust, deviceLockedHint } from "@/app/auth/device-trust";
import TextField from "../TextField";

interface ProfilesTabProps {
  onBack: () => void;
  onNavigateFsk: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function ProfilesTab({ onBack, onNavigateFsk, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: ProfilesTabProps) {
  const { t } = useTranslation();
  const [profiles, setProfiles] = useState<ProfileMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  // 510k: Struktur A — jede Einstellung (hier: jedes Profil) ist eine
  // CollapsibleSection variant="card"; immer nur eine gleichzeitig offen.
  const [openId, setOpenId] = useState<string | null>(null);
  // Umbenennen läuft jetzt über einen Dialog statt eines Inline-Formulars in
  // der Karte — Struktur A kennt keine eigene Inline-Rename-Vorlage.
  const [renameTarget, setRenameTarget] = useState<ProfileMeta | null>(null);
  const [renameValue, setRenameValue] = useState("");
  // „Neues Profil" ebenfalls als Dialog, ausgelöst von einer ActionRow.
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  // Löschen als kanonische ActionRow + kontrollierter Bestätigungs-Dialog.
  const [deleteTarget, setDeleteTarget] = useState<ProfileMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sub d (Geheim-Modus): Reaktivierung erfordert EUDI-Confirm
  const [unhideTarget, setUnhideTarget] = useState<ProfileMeta | null>(null);
  const [unhideEudiInput, setUnhideEudiInput] = useState("");
  const [unhideError, setUnhideError] = useState<string | null>(null);

  // Der Anker bleibt, was er war: er identifiziert das Konto beim Abspalten
  // (`createSeparatedProfile`). Aufgesperrt wird damit nur noch übergangsweise.
  const eudi = getEudiHash();
  const unlockOnLegacyAnchor = isUnlockOnLegacyAnchor();
  // Das Feld muss sagen, WELCHER Wert gemeint ist — sonst tippt der Mensch den
  // falschen.
  const unlockField = unlockOnLegacyAnchor
    ? t('settings.profilesEudiPlaceholder')
    : t('settings.unlockSecretLabel');
  const ownIdentity = loadIdentity();
  // 585aj (Aras): Ein abgespaltenes Profil darf nur ab FSK 18 angelegt werden —
  // generell, nicht nur für Kind-Konten. Darunter ist der „Neues Profil"-Knopf
  // gesperrt; bestehende Profile bleiben verwalt-/wechselbar.
  const fsk = loadFsk();
  // 593a: Abspalten ist eine kritische Aktion — nur auf einem EUDI-bestätigten
  // Gerät erlaubt (Server setzt es zusätzlich durch).
  const trusted = useDeviceTrust();
  const fskOk = !!(fsk?.verified && fsk.level >= 18);
  const canCreateProfile = fskOk && trusted;

  const refresh = useCallback(() => {
    setProfiles(listProfiles());
    setActiveId(getActiveProfileId());
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleSwitch = (target: ProfileMeta) => {
    if (target.id === activeId) return;
    try {
      switchProfile(target.id);
      // Re-Init via Page-Reload — der Aregoland-App-State ist groß genug,
      // dass ein sauberer Reload weniger Bug-Fläche bietet als ein In-App-Re-Init.
      window.location.reload();
    } catch (e) {
      // 2117: a full device is a reason the person can resolve — say it (P14).
      setError(t((e as Error)?.message === PROFILE_STORAGE_FULL ? 'settings.profilesErrStorageFull' : 'settings.profilesErrSwitch'));
    }
  };

  const handleCreate = async () => {
    if (!canCreateProfile) return; // 585aj: nur ab FSK 18
    if (!eudi || !ownIdentity) {
      setError(t('settings.profilesErrEudiNeeded'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createSeparatedProfile(newName, eudi, ownIdentity);
      window.location.reload();
    } catch (e) {
      setError(t((e as Error)?.message === PROFILE_STORAGE_FULL ? 'settings.profilesErrStorageFull' : 'settings.profilesErrCreate'));
      setBusy(false);
    }
  };

  const openRename = (p: ProfileMeta) => {
    setRenameTarget(p);
    setRenameValue(p.name);
  };
  const commitRename = () => {
    if (!renameTarget) return;
    renameProfile(renameTarget.id, renameValue);
    setRenameTarget(null);
    refresh();
  };

  const handleToggleHidden = (p: ProfileMeta) => {
    if (p.isHidden) {
      // Reaktivierung: EUDI-Confirm erforderlich (Sub d)
      setUnhideTarget(p);
      setUnhideEudiInput("");
      setUnhideError(null);
      return;
    }
    // Verstecken: keine Bestätigung — der Nutzer kann es jederzeit zurücknehmen,
    // solange er sein Entsperr-Geheimnis kennt (1061).
    setProfileHidden(p.id, true);
    refresh();
  };

  // 1061: gegen das Entsperr-Geheimnis, nicht mehr gegen den Server-Anker. Auf
  // einem Gerät ohne eigenes Geheimnis öffnet der Anker übergangsweise weiter —
  // das steckt in `verifyUnlockInput`, hier ist nichts zu unterscheiden.
  const handleConfirmUnhide = () => {
    if (!unhideTarget) return;
    // 1261: dieselbe EINE Bedingung wie in den Sperr-Bildschirmen.
    if (hasNoUnlockValue()) {
      setUnhideError(t('settings.profilesErrNoEudi'));
      return;
    }
    if (!verifyUnlockInput(unhideEudiInput)) {
      setUnhideError(t('settings.unlockMismatch'));
      return;
    }
    setProfileHidden(unhideTarget.id, false);
    setUnhideTarget(null);
    setUnhideEudiInput("");
    setUnhideError(null);
    refresh();
  };

  const handleDelete = async () => {
    if (!deleteTarget || !eudi || !ownIdentity) return;
    setBusy(true);
    try {
      await deleteProfile(deleteTarget.id, eudi, ownIdentity);
      setDeleteTarget(null);
      refresh();
    } catch (e: any) {
      if (e?.message === "cannot_delete_active_profile") {
        setError(t('settings.profilesErrActiveDelete'));
      } else {
        setError(t('settings.profilesErrDelete'));
      }
    } finally {
      setBusy(false);
    }
  };

  if (!eudi) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={t('settings.profilesTitle')}
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          <div className="max-w-lg mx-auto space-y-4">
            <NoticeBox tone="warning" icon={<Info size={20} aria-hidden="true" />}>
              <p>
                {t('settings.profilesEudiRequired')}
              </p>
              <Button variant="warn" onClick={onNavigateFsk} block className="mt-3">
                {t('settings.profilesGoToFsk')}
              </Button>
            </NoticeBox>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.profilesTitle')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      {/* Umbenennen-Dialog — ersetzt das frühere Inline-Formular in der Karte. */}
      <CenteredDialog
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        size="md"
      >
        {renameTarget && (
          <>
            <DialogTitle className="text-lg font-bold text-fg mb-3">{t('settings.profilesRenameTitle')}</DialogTitle>
            <TextField
              value={renameValue}
              onChange={setRenameValue}
              maxLength={80}
              autoFocus
              ariaLabel={t('settings.profilesNameAria')}
              size="sm"
              className="mb-4"
            />
            <div className="flex gap-2">
              <Button onClick={commitRename} disabled={!renameValue.trim()} block className="flex-1">
                {t('settings.profilesSave')}
              </Button>
              <Button variant="secondary" onClick={() => setRenameTarget(null)} block className="flex-1 border border-line">
                {t('settings.profilesCancel')}
              </Button>
            </div>
          </>
        )}
      </CenteredDialog>

      {/* Neues-Profil-Dialog — ausgelöst von der ActionRow am Listenende. */}
      <CenteredDialog
        open={createOpen}
        onClose={() => { if (!busy) { setCreateOpen(false); setNewName(""); } }}
        size="md"
      >
        <DialogTitle className="text-lg font-bold text-fg mb-3">{t('settings.profilesCreateTitle')}</DialogTitle>
        {/* Der Hinweis haengt als `hint` am Feld (0.1.37) — so liest ihn die
            Sprachausgabe zusammen mit dem Feld vor. */}
        <TextField
          value={newName}
          onChange={setNewName}
          placeholder={t('settings.profilesNamePlaceholder')}
          hint={t('settings.profilesCreateHint')}
          maxLength={80}
          autoFocus
          ariaLabel={t('settings.profilesNameAria')}
          size="sm"
          className="mb-4"
        />
        <div className="flex gap-2">
          <Button onClick={handleCreate} disabled={busy || !newName.trim()} block className="flex-1">
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
            {t('settings.profilesCreateBtn')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => { setCreateOpen(false); setNewName(""); }}
            disabled={busy}
            block
            className="flex-1 border border-line"
          >
            {t('settings.profilesCancel')}
          </Button>
        </div>
      </CenteredDialog>

      {/* Löschen-Bestätigung — kontrolliert über deleteTarget (ActionRow-Auslöser). */}
      <CenteredAlertDialog open={deleteTarget !== null} onOpenChange={(next) => { if (!next && !busy) setDeleteTarget(null); }}>
        {deleteTarget && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg mb-2">
              {t('settings.profilesDeleteTitle', { name: deleteTarget.name })}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed mb-4">
              {t('settings.profilesDeleteDesc')}
            </AlertDialogDescription>
            <div className="flex gap-2">
              <AlertDialogAction asChild>
                <Button variant="danger" onClick={handleDelete} className="flex-1">
                  {t('settings.profilesDeleteBtn')}
                </Button>
              </AlertDialogAction>
              <AlertDialogCancel asChild>
                <Button variant="secondary" className="flex-1 border border-line">
                  {t('settings.profilesCancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
      </CenteredAlertDialog>

      {/* EUDI-Confirm-Dialog für Reaktivierung versteckter Profile (Sub d) */}
      <CenteredDialog
        open={unhideTarget !== null}
        onClose={() => { setUnhideTarget(null); setUnhideError(null); setUnhideEudiInput(""); }}
        size="md"
      >
        {unhideTarget && (
          <>
            <div className="flex items-center gap-3 mb-3">
              <SectionTile icon={ShieldCheck} tone="violet" />
              <DialogTitle className="text-lg font-bold text-fg">{t('settings.profilesUnhideTitle')}</DialogTitle>
            </div>
            <p className="text-sm text-fg-muted mb-4 leading-relaxed">
              {t('settings.profilesUnhideDesc', { name: unhideTarget.name })}
            </p>
            {/* Fehler am Feld statt als lose Hinweisbox darunter (0.1.37):
                Gefahr-Rolle plus Symbol, `aria-invalid` und `aria-describedby`. */}
            <TextField
              value={unhideEudiInput}
              onChange={(v) => { setUnhideEudiInput(v); setUnhideError(null); }}
              placeholder={unlockField}
              autoFocus
              ariaLabel={unlockField}
              error={unhideError ?? undefined}
              size="sm"
              className="mb-3"
            />
            <div className="flex gap-2">
              <Button
                onClick={handleConfirmUnhide}
                disabled={!unhideEudiInput.trim()}
                block
                className="flex-1"
              >
                <Eye size={14} aria-hidden="true" /> {t('settings.profilesUnhideBtn')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => { setUnhideTarget(null); setUnhideError(null); setUnhideEudiInput(""); }}
                block
                className="flex-1 border border-line"
              >
                {t('settings.profilesCancel')}
              </Button>
            </div>
          </>
        )}
      </CenteredDialog>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">

          <DeviceConfirmBanner />

          {/* „Was sind mehrere Profile" stand hier als dauerhafte Box. Reine
              Erklaerung — steht jetzt in der Anleitung, der Hilfe-Verweis unten
              zeigt darauf (0.1.12/0.1.34). */}

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {error && (
              <NoticeBox tone="danger">
                {error}
              </NoticeBox>
            )}
          </LiveRegion>

          {/* 510k: Struktur A — eine Karte pro Profil (CollapsibleSection
              variant="card" + SectionTile), Status als StatusCard, Aktionen als
              ActionRow. Immer nur eine Karte offen. */}
          <div className="space-y-3">
            {profiles.map(p => {
              const isActive = p.id === activeId;
              const alId = getProfileAlId(p.id);

              // Tile-Ton + Glyph nach Status: aktiv = blau, versteckt = violett,
              // abgespalten/Haupt = teal.
              const tone: SectionTileTone = isActive ? "blue" : p.isHidden ? "violet" : "teal";
              const TileIcon = p.isHidden ? EyeOff : Users;

              // Status-Karte: ein klarer Zustand pro Profil.
              const status: { tone: StatusTone; icon: React.ReactNode; title: string; description: string } =
                isActive
                  ? { tone: "accent", icon: <CheckCircle2 size={18} aria-hidden="true" />, title: t('settings.profilesStatusActiveTitle'), description: t('settings.profilesStatusActiveDesc') }
                  : p.isHidden
                  ? { tone: "neutral", icon: <EyeOff size={18} aria-hidden="true" />, title: t('settings.profilesStatusHiddenTitle'), description: t('settings.profilesStatusHiddenDesc') }
                  : p.isSeparated
                  ? { tone: "neutral", icon: <GitBranch size={18} aria-hidden="true" />, title: t('settings.profilesStatusSeparatedTitle'), description: t('settings.profilesStatusSeparatedDesc') }
                  : { tone: "neutral", icon: <Users size={18} aria-hidden="true" />, title: t('settings.profilesStatusMainTitle'), description: t('settings.profilesStatusMainDesc') };

              return (
                <CollapsibleSection
                  key={p.id}
                  variant="card"
                  title={p.name}
                  leading={<SectionTile icon={TileIcon} tone={tone} />}
                  isOpen={openId === p.id}
                  onToggle={() => setOpenId(openId === p.id ? null : p.id)}
                >
                  <div className="p-3 space-y-3">
                    {/* Graue Erklärzeile: öffentliche AL-ID (nie die Geräte-ID). */}
                    <p className="text-xs text-fg-muted font-mono break-all">
                      {alId ?? t('profile.idPending')}
                    </p>

                    <StatusCard
                      tone={status.tone}
                      icon={status.icon}
                      title={status.title}
                      description={status.description}
                    />

                    <SettingsCard padding="none" className="divide-y divide-line">
                      <ActionRow
                        icon={<Edit2 size={16} aria-hidden="true" />}
                        title={t('settings.profilesActionRename')}
                        subtitle={t('settings.profilesActionRenameSub')}
                        actionLabel={t('settings.profilesActionChange')}
                        actionAriaLabel={t('settings.profilesRenameAria', { name: p.name })}
                        onAction={() => openRename(p)}
                      />
                      {!isActive && (
                        <ActionRow
                          icon={<ArrowRightLeft size={16} aria-hidden="true" />}
                          iconTone="accent"
                          title={t('settings.profilesActionSwitch')}
                          subtitle={t('settings.profilesActionSwitchSub')}
                          actionLabel={t('settings.profilesSwitchLabel')}
                          actionAriaLabel={t('settings.profilesSwitchAria', { name: p.name })}
                          disabled={busy}
                          onAction={() => handleSwitch(p)}
                        />
                      )}
                      {p.isSeparated && (
                        <ActionRow
                          icon={p.isHidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                          title={p.isHidden ? t('settings.profilesUnhideBtn') : t('settings.profilesActionHide')}
                          subtitle={p.isHidden ? t('settings.profilesActionUnhideSub') : t('settings.profilesActionHideSub')}
                          actionLabel={p.isHidden ? t('settings.profilesUnhideShort') : t('settings.profilesHideShort')}
                          actionAriaLabel={p.isHidden ? t('settings.profilesUnhideAria', { name: p.name }) : t('settings.profilesHideAria', { name: p.name })}
                          disabled={busy}
                          onAction={() => handleToggleHidden(p)}
                        />
                      )}
                      {p.isSeparated && !isActive && (
                        <ActionRow
                          icon={<Trash2 size={16} aria-hidden="true" />}
                          iconTone="danger"
                          title={t('settings.profilesActionDelete')}
                          subtitle={t('settings.profilesActionDeleteSub')}
                          actionLabel={t('settings.profilesDeleteBtn')}
                          actionAriaLabel={t('settings.profilesDeleteAria', { name: p.name })}
                          actionVariant="danger"
                          disabled={busy || !trusted}
                          disabledHint={!trusted ? deviceLockedHint(t) : undefined}
                          onAction={() => setDeleteTarget(p)}
                        />
                      )}
                    </SettingsCard>
                  </div>
                </CollapsibleSection>
              );
            })}
          </div>

          {/* Neues Profil — kanonische ActionRow am Listenende. Ab FSK 18 (585aj):
              darunter gesperrt + sichtbarer Hinweis. */}
          {/*
            1057k: Unter FSK 18 gibt es das Anlegen GAR NICHT — weder die Zeile
            noch einen Hinweis. Vorher stand hier ein grauer Knopf plus zweimal
            der Satz „Abgespaltene Profile kannst du erst ab 18 Jahren erstellen":
            genau die Bauform, die Katalog-Regel 1 ausschließt, und die
            Alters-Begründung dazu. Bestehende Profile bleiben verwalt- und
            wechselbar (585aj) — gestuft ist nur das Anlegen.

            Die Geräte-Bestätigung (`trusted`) bleibt als DEAKTIVIERTER Knopf mit
            Hinweis stehen: das ist keine Altersgrenze, sondern ein Zustand, den
            der Mensch selbst auflösen kann und darum auch erklärt bekommen muss.
          */}
          {fskOk && (
            <SettingsCard padding="none">
              <ActionRow
                icon={<Plus size={16} aria-hidden="true" />}
                iconTone="accent"
                title={t('settings.profilesActionCreate')}
                subtitle={t('settings.profilesActionCreateSub')}
                actionLabel={t('settings.profilesCreateBtn')}
                // Der ganze Block rendert nur bei `fskOk` (siehe oben) — hier
                // bleibt also allein die Geräte-Bestätigung als Grund übrig.
                // Bewusst `!trusted` statt `!canCreateProfile`: an einem
                // `disabled` darf keine Altersstufe mehr hängen (1057m).
                disabled={!trusted}
                disabledHint={!trusted ? deviceLockedHint(t) : undefined}
                onAction={() => { setNewName(""); setCreateOpen(true); }}
              />
            </SettingsCard>
          )}

          {/* 2941ag: Der Abschnitt steht unter 18 nicht in der Anleitung —
              der Verweis darauf dann auch nicht. */}
          {hasFskFor('account:profile-split') && (
            <HelpLink
              file="2 Mein Konto Bedienung.md"
              section="Mehrere Profile verwenden"
              label={t('settings.profilesHelpLink')}
              onOpenHelp={onOpenHelp}
            />
          )}

        </div>
      </div>
    </div>
  );
}
