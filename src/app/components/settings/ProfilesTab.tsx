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
import { useTranslation } from "react-i18next";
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
  type ProfileMeta,
} from "@/app/lib/profiles";
import { loadIdentity, getEudiHash } from "@/app/auth/identity";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import ActionRow from "../ActionRow";
import StatusCard, { type StatusTone } from "../StatusCard";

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

  const eudi = getEudiHash();
  const ownIdentity = loadIdentity();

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
    } catch {
      setError("Profil-Wechsel fehlgeschlagen.");
    }
  };

  const handleCreate = async () => {
    if (!eudi || !ownIdentity) {
      setError("EUDI-Hash und aktive Identität erforderlich.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createSeparatedProfile(newName, eudi, ownIdentity.deviceId);
      window.location.reload();
    } catch {
      setError("Profil-Erstellung fehlgeschlagen.");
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
    // solange er den EUDI-Hash kennt.
    setProfileHidden(p.id, true);
    refresh();
  };

  const handleConfirmUnhide = () => {
    if (!unhideTarget) return;
    if (!eudi) {
      setUnhideError("Kein EUDI-Hash auf diesem Gerät hinterlegt.");
      return;
    }
    if (unhideEudiInput.trim() !== eudi) {
      setUnhideError("EUDI-Hash stimmt nicht überein.");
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
      await deleteProfile(deleteTarget.id, eudi, ownIdentity.deviceId);
      setDeleteTarget(null);
      refresh();
    } catch (e: any) {
      if (e?.message === "cannot_delete_active_profile") {
        setError("Aktives Profil kann nicht gelöscht werden — vorher wechseln.");
      } else {
        setError("Profil-Löschung fehlgeschlagen.");
      }
    } finally {
      setBusy(false);
    }
  };

  if (!eudi) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title="Profile"
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
        />
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-lg mx-auto space-y-4">
            <NoticeBox tone="warning" icon={<Info size={20} aria-hidden="true" />}>
              <p>
                Mehrere Profile brauchen eine EUDI-Wallet-Verifikation. Bitte erst die Identität in der FSK-Sektion bestätigen.
              </p>
              <Button variant="warn" onClick={onNavigateFsk} block className="mt-3">
                Zur FSK-Sektion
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
        title="Profile"
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      {/* Umbenennen-Dialog — ersetzt das frühere Inline-Formular in der Karte. */}
      <CenteredDialog
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        size="md"
      >
        {renameTarget && (
          <>
            <DialogTitle className="text-lg font-bold text-fg mb-3">Profil umbenennen</DialogTitle>
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={80}
              autoFocus
              aria-label="Profilname"
              className="w-full px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm text-fg placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent mb-4"
            />
            <div className="flex gap-2">
              <Button onClick={commitRename} disabled={!renameValue.trim()} block className="flex-1">
                Speichern
              </Button>
              <Button variant="secondary" onClick={() => setRenameTarget(null)} block className="flex-1 border border-line">
                Abbrechen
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
        <DialogTitle className="text-lg font-bold text-fg mb-3">Neues Profil erstellen</DialogTitle>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Profilname (intern, z.B. Arbeit)"
          maxLength={80}
          autoFocus
          aria-label="Profilname"
          className="w-full px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm text-fg placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent mb-3"
        />
        <p className="text-xs text-fg-muted leading-relaxed mb-4">
          Aregoland erzeugt einen eigenen Schlüssel und eine eigene AL-ID. Nach außen wirkt es wie ein eigenes Konto. Nach Erstellung lädt die App neu.
        </p>
        <div className="flex gap-2">
          <Button onClick={handleCreate} disabled={busy || !newName.trim()} block className="flex-1">
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
            Erstellen
          </Button>
          <Button
            variant="secondary"
            onClick={() => { setCreateOpen(false); setNewName(""); }}
            disabled={busy}
            block
            className="flex-1 border border-line"
          >
            Abbrechen
          </Button>
        </div>
      </CenteredDialog>

      {/* Löschen-Bestätigung — kontrolliert über deleteTarget (ActionRow-Auslöser). */}
      <CenteredAlertDialog open={deleteTarget !== null} onOpenChange={(next) => { if (!next && !busy) setDeleteTarget(null); }}>
        {deleteTarget && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg mb-2">
              Profil „{deleteTarget.name}" löschen?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed mb-4">
              Das Profil wird vom Server entfernt und alle lokalen Daten dazu gelöscht. Externe Kontakte verlieren ihre Verbindung zu dieser Identität — unwiderruflich.
            </AlertDialogDescription>
            <div className="flex gap-2">
              <AlertDialogAction asChild>
                <Button variant="danger" onClick={handleDelete} className="flex-1">
                  Löschen
                </Button>
              </AlertDialogAction>
              <AlertDialogCancel asChild>
                <Button variant="secondary" className="flex-1 border border-line">
                  Abbrechen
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
              <DialogTitle className="text-lg font-bold text-fg">Verstecktes Profil reaktivieren</DialogTitle>
            </div>
            <p className="text-sm text-fg-muted mb-4 leading-relaxed">
              Zur Reaktivierung von „{unhideTarget.name}" bitte den EUDI-Hash dieses Geräts eingeben. Aregoland prüft lokal — der Hash wird nirgends gesendet.
            </p>
            <input
              type="text"
              value={unhideEudiInput}
              onChange={(e) => { setUnhideEudiInput(e.target.value); setUnhideError(null); }}
              placeholder="EUDI-Hash"
              autoFocus
              aria-label="EUDI-Hash"
              className="w-full px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm text-fg placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent mb-3"
            />
            {unhideError && (
              <NoticeBox tone="danger" className="mb-3">{unhideError}</NoticeBox>
            )}
            <div className="flex gap-2">
              <Button
                onClick={handleConfirmUnhide}
                disabled={!unhideEudiInput.trim()}
                block
                className="flex-1"
              >
                <Eye size={14} aria-hidden="true" /> Sichtbar machen
              </Button>
              <Button
                variant="secondary"
                onClick={() => { setUnhideTarget(null); setUnhideError(null); setUnhideEudiInput(""); }}
                block
                className="flex-1 border border-line"
              >
                Abbrechen
              </Button>
            </div>
          </>
        )}
      </CenteredDialog>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">

          <NoticeBox tone="accent" icon={<Users size={20} aria-hidden="true" />}>
            <p className="text-sm font-medium text-fg">Mehrere Profile</p>
            <p className="mt-1 leading-relaxed">
              Trenne Privates und Arbeit oder erstelle ein zusätzliches Konto. Nach außen wirkt jedes Profil wie eine eigenständige Identität — niemand sieht den Zusammenhang. Wechsel zwischen Profilen lädt die App neu.
            </p>
          </NoticeBox>

          {error && (
            <NoticeBox tone="danger">
              {error}
            </NoticeBox>
          )}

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
                  ? { tone: "accent", icon: <CheckCircle2 size={18} aria-hidden="true" />, title: "Aktiv", description: "Dieses Profil ist gerade geöffnet." }
                  : p.isHidden
                  ? { tone: "neutral", icon: <EyeOff size={18} aria-hidden="true" />, title: "Versteckt", description: "Im Geheim-Modus ausgeblendet. Zum Reaktivieren ist der EUDI-Hash nötig." }
                  : p.isSeparated
                  ? { tone: "neutral", icon: <GitBranch size={18} aria-hidden="true" />, title: "Abgespalten", description: "Eigenständige Identität — nach außen ein eigenes Konto." }
                  : { tone: "neutral", icon: <Users size={18} aria-hidden="true" />, title: "Hauptprofil", description: "Dein ursprüngliches Konto." };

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
                        title="Umbenennen"
                        subtitle="Interner Name, nur für dich"
                        actionLabel="Ändern"
                        actionAriaLabel={`„${p.name}" umbenennen`}
                        onAction={() => openRename(p)}
                      />
                      {!isActive && (
                        <ActionRow
                          icon={<ArrowRightLeft size={16} aria-hidden="true" />}
                          iconTone="accent"
                          title="Zu diesem Profil wechseln"
                          subtitle="Lädt die App neu"
                          actionLabel="Wechseln"
                          actionAriaLabel={`Zu „${p.name}" wechseln`}
                          disabled={busy}
                          onAction={() => handleSwitch(p)}
                        />
                      )}
                      {p.isSeparated && (
                        <ActionRow
                          icon={p.isHidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                          title={p.isHidden ? "Sichtbar machen" : "Verstecken"}
                          subtitle={p.isHidden ? "Im UI wieder zeigen" : "Geheim-Modus — aus der Liste ausblenden"}
                          actionLabel={p.isHidden ? "Sichtbar" : "Verstecken"}
                          actionAriaLabel={p.isHidden ? `„${p.name}" sichtbar machen` : `„${p.name}" verstecken`}
                          disabled={busy}
                          onAction={() => handleToggleHidden(p)}
                        />
                      )}
                      {p.isSeparated && !isActive && (
                        <ActionRow
                          icon={<Trash2 size={16} aria-hidden="true" />}
                          iconTone="danger"
                          title="Profil löschen"
                          subtitle="Vom Server entfernen, unwiderruflich"
                          actionLabel="Löschen"
                          actionAriaLabel={`„${p.name}" löschen`}
                          actionVariant="danger"
                          disabled={busy}
                          onAction={() => setDeleteTarget(p)}
                        />
                      )}
                    </SettingsCard>
                  </div>
                </CollapsibleSection>
              );
            })}
          </div>

          {/* Neues Profil — kanonische ActionRow am Listenende. */}
          <SettingsCard padding="none">
            <ActionRow
              icon={<Plus size={16} aria-hidden="true" />}
              iconTone="accent"
              title="Neues Profil erstellen"
              subtitle="Eigener Schlüssel, eigene AL-ID"
              actionLabel="Erstellen"
              onAction={() => { setNewName(""); setCreateOpen(true); }}
            />
          </SettingsCard>

        </div>
      </div>
    </div>
  );
}
