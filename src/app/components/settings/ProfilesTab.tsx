import { useEffect, useState, useCallback } from "react";
import {
  ArrowLeft,
  Users,
  Plus,
  Edit2,
  Check,
  X,
  Loader2,
  Trash2,
  ArrowRightLeft,
  EyeOff,
  Eye,
  Info,
  CheckCircle2,
  ShieldCheck,
} from "lucide-react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  listProfiles,
  getActiveProfileId,
  switchProfile,
  createSeparatedProfile,
  renameProfile,
  deleteProfile,
  setProfileHidden,
  type ProfileMeta,
} from "@/app/lib/profiles";
import { loadIdentity, getEudiHash } from "@/app/auth/identity";
import SettingsHeaderActions from "./SettingsHeaderActions";

interface ProfilesTabProps {
  onBack: () => void;
  onNavigateFsk: () => void;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

export default function ProfilesTab({ onBack, onNavigateFsk, onOpenProfile, onOpenSearch }: ProfilesTabProps) {
  const [profiles, setProfiles] = useState<ProfileMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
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
      await createSeparatedProfile(newName, eudi, ownIdentity.aregolandId);
      window.location.reload();
    } catch {
      setError("Profil-Erstellung fehlgeschlagen.");
      setBusy(false);
    }
  };

  const startRename = (p: ProfileMeta) => {
    setRenamingId(p.id);
    setRenameValue(p.name);
  };
  const commitRename = (p: ProfileMeta) => {
    renameProfile(p.id, renameValue);
    setRenamingId(null);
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

  const handleDelete = async (p: ProfileMeta) => {
    if (!eudi || !ownIdentity) return;
    setBusy(true);
    try {
      await deleteProfile(p.id, eudi, ownIdentity.aregolandId);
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
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
          <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all">
            <ArrowLeft size={24} />
          </button>
          <h1 className="text-xl font-bold flex-1 truncate">Profile</h1>
          <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-lg mx-auto space-y-4">
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 space-y-3">
              <div className="flex items-start gap-3">
                <Info size={20} className="text-amber-400 shrink-0 mt-0.5" />
                <p className="text-sm text-amber-100/90">
                  Mehrere Profile brauchen eine EUDI-Wallet-Verifikation. Bitte erst die Identität in der FSK-Sektion bestätigen.
                </p>
              </div>
              <button
                onClick={onNavigateFsk}
                className="w-full bg-amber-600 hover:bg-amber-500 text-white font-medium py-3 px-4 rounded-xl transition-colors"
              >
                Zur FSK-Sektion
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all">
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold flex-1 truncate">Profile</h1>
        <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
      </header>

      {/* EUDI-Confirm-Dialog für Reaktivierung versteckter Profile (Sub d) */}
      {unhideTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-gray-900 border border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex items-center gap-3 mb-3">
              <div className="bg-purple-500/20 p-2 rounded-lg text-purple-400">
                <ShieldCheck size={22} />
              </div>
              <h2 className="text-lg font-bold text-white">Verstecktes Profil reaktivieren</h2>
            </div>
            <p className="text-sm text-gray-400 mb-4 leading-relaxed">
              Zur Reaktivierung von „{unhideTarget.name}" bitte den EUDI-Hash dieses Geräts eingeben. Aregoland prüft lokal — der Hash wird nirgends gesendet.
            </p>
            <input
              type="text"
              value={unhideEudiInput}
              onChange={(e) => { setUnhideEudiInput(e.target.value); setUnhideError(null); }}
              placeholder="EUDI-Hash"
              autoFocus
              className="w-full px-3 py-2 bg-gray-950 border border-gray-700 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-purple-500 mb-3"
            />
            {unhideError && <p className="text-sm text-red-400 mb-3">{unhideError}</p>}
            <div className="flex gap-2">
              <button
                onClick={handleConfirmUnhide}
                disabled={!unhideEudiInput.trim()}
                className="flex-1 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-medium py-3 rounded-xl flex items-center justify-center gap-2"
              >
                <Eye size={14} /> Sichtbar machen
              </button>
              <button
                onClick={() => { setUnhideTarget(null); setUnhideError(null); setUnhideEudiInput(""); }}
                className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 rounded-xl border border-gray-700"
              >
                Abbrechen
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">

          <div className="bg-blue-500/10 border border-blue-500/30 rounded-2xl p-5 space-y-2">
            <div className="flex items-start gap-3">
              <Users size={20} className="text-blue-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-blue-100">Mehrere Profile</p>
                <p className="text-xs text-blue-100/80 leading-relaxed">
                  Trenne Privates und Arbeit oder erstelle ein zusätzliches Konto. Nach außen wirkt jedes Profil wie eine eigenständige Identität — niemand sieht den Zusammenhang. Wechsel zwischen Profilen lädt die App neu.
                </p>
              </div>
            </div>
          </div>

          {error && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="space-y-2">
            {profiles.map(p => {
              const isActive = p.id === activeId;
              const isRenaming = renamingId === p.id;
              return (
                <div
                  key={p.id}
                  className={`bg-gray-800/50 border rounded-2xl p-4 ${isActive ? "border-blue-500/40" : "border-gray-700/50"}`}
                >
                  <div className="flex items-start gap-3">
                    <div className={`p-2 rounded-lg shrink-0 ${isActive ? "bg-blue-500/20 text-blue-400" : p.isHidden ? "bg-purple-500/20 text-purple-400" : "bg-gray-700/50 text-gray-400"}`}>
                      {p.isHidden ? <EyeOff size={20} /> : <Users size={20} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        {isRenaming ? (
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              maxLength={80}
                              autoFocus
                              className="flex-1 px-2 py-1 bg-gray-900 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                            <button
                              onClick={() => commitRename(p)}
                              className="p-1.5 bg-green-600 hover:bg-green-500 rounded-lg text-white"
                            >
                              <Check size={14} />
                            </button>
                            <button
                              onClick={() => setRenamingId(null)}
                              className="p-1.5 bg-gray-700 hover:bg-gray-600 rounded-lg text-white"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="font-medium text-white">{p.name}</span>
                            {isActive && (
                              <span className="inline-flex items-center gap-1 text-xs bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full">
                                <CheckCircle2 size={11} /> Aktiv
                              </span>
                            )}
                            {p.isSeparated && (
                              <span className="text-xs bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full">
                                Abgespalten
                              </span>
                            )}
                            {p.isHidden && (
                              <span className="inline-flex items-center gap-1 text-xs bg-purple-700/40 text-purple-200 px-2 py-0.5 rounded-full">
                                <EyeOff size={11} /> Versteckt
                              </span>
                            )}
                            <button
                              onClick={() => startRename(p)}
                              className="p-1 text-gray-500 hover:text-white"
                              aria-label="Umbenennen"
                            >
                              <Edit2 size={12} />
                            </button>
                          </>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-gray-500 font-mono truncate">…{p.aregolandId.slice(-12)}</p>

                      {!isRenaming && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {!isActive && (
                            <button
                              onClick={() => handleSwitch(p)}
                              disabled={busy}
                              className="text-xs bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white px-3 py-1.5 rounded-lg flex items-center gap-1"
                            >
                              <ArrowRightLeft size={12} /> Zu diesem Profil wechseln
                            </button>
                          )}
                          {p.isSeparated && (
                            <button
                              onClick={() => handleToggleHidden(p)}
                              disabled={busy}
                              className="text-xs bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-white px-3 py-1.5 rounded-lg flex items-center gap-1"
                              title={p.isHidden ? "Im UI wieder zeigen" : "Profil hier verstecken (Geheim-Modus)"}
                            >
                              {p.isHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                              {p.isHidden ? "Sichtbar machen" : "Verstecken"}
                            </button>
                          )}
                          {p.isSeparated && !isActive && (
                            <AlertDialog.Root>
                              <AlertDialog.Trigger asChild>
                                <button
                                  disabled={busy}
                                  className="text-xs bg-red-900/40 hover:bg-red-800/60 disabled:opacity-50 text-red-300 px-3 py-1.5 rounded-lg flex items-center gap-1"
                                >
                                  <Trash2 size={12} /> Löschen
                                </button>
                              </AlertDialog.Trigger>
                              <AlertDialog.Portal>
                                <AlertDialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
                                <AlertDialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6 shadow-2xl">
                                  <AlertDialog.Title className="text-lg font-bold text-white mb-2">
                                    Profil „{p.name}" löschen?
                                  </AlertDialog.Title>
                                  <AlertDialog.Description className="text-sm text-gray-400 leading-relaxed mb-4">
                                    Das Profil wird vom Server entfernt und alle lokalen Daten dazu gelöscht. Externe Kontakte verlieren ihre Verbindung zu dieser Identität — unwiderruflich.
                                  </AlertDialog.Description>
                                  <div className="flex gap-2">
                                    <AlertDialog.Action asChild>
                                      <button
                                        onClick={() => handleDelete(p)}
                                        className="flex-1 bg-red-600 hover:bg-red-500 text-white font-medium py-3 rounded-xl"
                                      >
                                        Löschen
                                      </button>
                                    </AlertDialog.Action>
                                    <AlertDialog.Cancel asChild>
                                      <button className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 rounded-xl border border-gray-700">
                                        Abbrechen
                                      </button>
                                    </AlertDialog.Cancel>
                                  </div>
                                </AlertDialog.Content>
                              </AlertDialog.Portal>
                            </AlertDialog.Root>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Neues Profil */}
          <div className="bg-gray-800/30 border border-gray-700/50 rounded-2xl p-4">
            {creating ? (
              <div className="space-y-3">
                <p className="text-sm font-medium text-white">Neues Profil erstellen</p>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Profilname (intern, z.B. Arbeit)"
                  maxLength={80}
                  autoFocus
                  className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <div className="flex gap-2">
                  <button
                    onClick={handleCreate}
                    disabled={busy || !newName.trim()}
                    className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium py-2 rounded-lg flex items-center justify-center gap-2"
                  >
                    {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                    Erstellen
                  </button>
                  <button
                    onClick={() => { setCreating(false); setNewName(""); }}
                    className="px-4 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 rounded-lg border border-gray-700"
                  >
                    Abbrechen
                  </button>
                </div>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Aregoland erzeugt einen eigenen Schlüssel und eine eigene Aregoland-ID. Nach außen wirkt es wie ein eigenes Konto. Nach Erstellung lädt die App neu.
                </p>
              </div>
            ) : (
              <button
                onClick={() => setCreating(true)}
                className="w-full flex items-center justify-center gap-2 text-blue-400 hover:text-blue-300 font-medium py-2"
              >
                <Plus size={16} /> Neues Profil erstellen
              </button>
            )}
          </div>

        </div>
      </div>
    </div>
  );
}
