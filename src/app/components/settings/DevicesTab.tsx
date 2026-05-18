import { useState, useEffect, useCallback } from "react";
import {
  ArrowLeft,
  Smartphone,
  Trash2,
  Crown,
  Edit2,
  Check,
  X,
  Loader2,
  RefreshCw,
  Circle,
  Info,
  ShieldAlert,
  AlertOctagon,
  Star,
  Cloud,
  CloudOff,
} from "lucide-react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  listLinkedDevices,
  setPrimaryDevice,
  unlinkDevice,
  setLinkedDeviceName,
  setMainDevice,
  setCloudDeviceMode,
  resolveCloudDeviceMode,
  reportDeviceStolen,
  loadIdentity,
  getEudiHash,
  type LinkedDevice,
  type CloudDeviceMode,
} from "@/app/auth/identity";
import { clearOwnCache } from "@/app/lib/cloud-file-cache";

// Aufgabe 1175b: einmalig dismissbarer Hinweis-Banner „Always-Online-Empfehlung"
// beim ersten Mal-Sehen der Geräte-Liste. Nach Schließen kommt er nicht wieder.
const MAIN_DEVICE_BANNER_DISMISSED_KEY = 'aregoland_main_device_banner_dismissed_v1';

interface DevicesTabProps {
  onBack: () => void;
  onNavigateFsk: () => void;
}

export default function DevicesTab({ onBack, onNavigateFsk }: DevicesTabProps) {
  const [devices, setDevices] = useState<LinkedDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // Aufgabe 1137d: zweistufige „Als geklaut melden"-Bestätigung pro Gerät.
  // null = zu, sonst Aregoland-ID des Ziel-Geräts. Stufe wechselt zwischen 1 und 2.
  const [stolenTarget, setStolenTarget] = useState<string | null>(null);
  const [stolenStage, setStolenStage] = useState<1 | 2>(1);
  const [stolenError, setStolenError] = useState<string | null>(null);
  // Aufgabe 1175b: Hauptgerät-Wechsel — Confirmation-Dialog speichert das Ziel.
  const [mainDeviceTarget, setMainDeviceTarget] = useState<string | null>(null);
  // Einmaliger Empfehlungs-Banner „Always-Online-Gerät als Hauptgerät".
  const [mainDeviceBannerVisible, setMainDeviceBannerVisible] = useState<boolean>(
    () => localStorage.getItem(MAIN_DEVICE_BANNER_DISMISSED_KEY) !== '1'
  );
  // Aufgabe 1226a: Wolke-Modus-Wechsel — Bestätigungsdialog speichert das Ziel
  // + den geplanten neuen Modus. Beim Speicher → Abbild räumt der Client den
  // lokalen Cache, deshalb braucht es eine bewusste Bestätigung.
  const [cloudModeTarget, setCloudModeTarget] = useState<{ id: string; nextMode: CloudDeviceMode } | null>(null);

  const ownIdentity = loadIdentity();
  const ownAregolandId = ownIdentity?.aregolandId ?? null;
  const eudi = getEudiHash();

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const list = await listLinkedDevices();
      setDevices(list.filter(d => !d.isSeparated));
    } catch {
      setError("Konnte Geräte-Liste nicht laden.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30_000);
    return () => clearInterval(t);
  }, [refresh]);

  // Aufgabe 1175b: Live-Reload bei serverseitigem `main_device_changed`-Broadcast,
  // damit ein Wechsel von einem anderen Gerät hier sofort sichtbar wird.
  useEffect(() => {
    const handler = () => { refresh(); };
    window.addEventListener('aregoland-main-device-changed', handler);
    return () => window.removeEventListener('aregoland-main-device-changed', handler);
  }, [refresh]);

  // Aufgabe 1226a: Live-Reload bei `cloud_device_mode_changed`-Broadcast.
  useEffect(() => {
    const handler = () => { refresh(); };
    window.addEventListener('aregoland-cloud-device-mode-changed', handler);
    return () => window.removeEventListener('aregoland-cloud-device-mode-changed', handler);
  }, [refresh]);

  const startRename = (device: LinkedDevice) => {
    setRenamingId(device.aregolandId);
    setRenameValue(device.deviceName ?? "");
  };

  const commitRename = async (device: LinkedDevice) => {
    const name = renameValue.trim().slice(0, 80);
    setBusyId(device.aregolandId);
    try {
      await setLinkedDeviceName(device.aregolandId, name);
      setRenamingId(null);
      await refresh();
    } catch {
      setError("Umbenennen fehlgeschlagen.");
    } finally {
      setBusyId(null);
    }
  };

  const promoteToPrimary = async (device: LinkedDevice) => {
    setBusyId(device.aregolandId);
    try {
      await setPrimaryDevice(device.aregolandId);
      await refresh();
    } catch {
      setError("Primary-Wechsel fehlgeschlagen.");
    } finally {
      setBusyId(null);
    }
  };

  const removeDevice = async (device: LinkedDevice) => {
    setBusyId(device.aregolandId);
    try {
      await unlinkDevice(device.aregolandId);
      await refresh();
    } catch {
      setError("Gerät entfernen fehlgeschlagen.");
    } finally {
      setBusyId(null);
    }
  };

  // Aufgabe 1175b: Hauptgerät-Wechsel — Klick auf Radio öffnet Confirmation-Dialog.
  // Wenn das Gerät schon Hauptgerät ist, ist der Radio nicht klickbar (siehe Render).
  const requestMainDeviceChange = (device: LinkedDevice) => {
    if (device.isMainDevice) return;
    setMainDeviceTarget(device.aregolandId);
  };

  const confirmMainDeviceChange = async () => {
    if (!mainDeviceTarget) return;
    setBusyId(mainDeviceTarget);
    try {
      await setMainDevice(mainDeviceTarget);
      setMainDeviceTarget(null);
      await refresh();
    } catch {
      setError("Hauptgerät-Wechsel fehlgeschlagen.");
    } finally {
      setBusyId(null);
    }
  };

  const dismissMainDeviceBanner = () => {
    localStorage.setItem(MAIN_DEVICE_BANNER_DISMISSED_KEY, '1');
    setMainDeviceBannerVisible(false);
  };

  // Aufgabe 1226a: Wolke-Modus pro Gerät umstellen. Bei Wechsel auf 'mirror'
  // auf dem eigenen Gerät: lokalen Cache räumen — passt zum Modus, und der
  // Nutzer hat erwartet, dass die Wolke-Bytes weg sind.
  const requestCloudModeChange = (device: LinkedDevice, nextMode: CloudDeviceMode) => {
    const current = resolveCloudDeviceMode(device);
    if (current === nextMode) return;
    setCloudModeTarget({ id: device.aregolandId, nextMode });
  };
  const confirmCloudModeChange = async () => {
    if (!cloudModeTarget) return;
    setBusyId(cloudModeTarget.id);
    try {
      await setCloudDeviceMode(cloudModeTarget.id, cloudModeTarget.nextMode);
      // Wechsel auf 'mirror' für das eigene Gerät: Cache räumen (sonst hängen
      // die Bytes weiterhin auf der Disk, obwohl der Modus „nur Abbild" sagt).
      if (cloudModeTarget.id === ownAregolandId && cloudModeTarget.nextMode === 'mirror') {
        try { await clearOwnCache(); } catch {}
      }
      setCloudModeTarget(null);
      await refresh();
    } catch {
      setError("Wolke-Modus-Wechsel fehlgeschlagen.");
    } finally {
      setBusyId(null);
    }
  };

  const openStolenFlow = (device: LinkedDevice) => {
    setStolenTarget(device.aregolandId);
    setStolenStage(1);
    setStolenError(null);
  };

  const closeStolenFlow = () => {
    if (busyId === stolenTarget) return; // während Server-Call nicht abbrechbar
    setStolenTarget(null);
    setStolenStage(1);
    setStolenError(null);
  };

  const confirmStolen = async () => {
    if (!stolenTarget) return;
    setBusyId(stolenTarget);
    setStolenError(null);
    try {
      await reportDeviceStolen(stolenTarget);
      setStolenTarget(null);
      setStolenStage(1);
      await refresh();
    } catch (err) {
      setStolenError((err as Error).message || "report_stolen_failed");
    } finally {
      setBusyId(null);
    }
  };

  const formatLastSeen = (iso: string): string => {
    try {
      const d = new Date(iso);
      const now = Date.now();
      const diff = now - d.getTime();
      if (diff < 60_000) return "vor wenigen Sekunden";
      if (diff < 3_600_000) return `vor ${Math.round(diff / 60_000)} min`;
      if (diff < 86_400_000) return `vor ${Math.round(diff / 3_600_000)} h`;
      return d.toLocaleDateString("de-DE");
    } catch { return iso; }
  };

  const idSuffix = (id: string): string => {
    if (id.length <= 8) return id;
    return id.slice(-8);
  };

  if (!eudi) {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
          <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all">
            <ArrowLeft size={24} />
          </button>
          <h1 className="text-xl font-bold">Geräte</h1>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-lg mx-auto space-y-4">
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 space-y-3">
              <div className="flex items-start gap-3">
                <Info size={20} className="text-amber-400 shrink-0 mt-0.5" />
                <p className="text-sm text-amber-100/90">
                  Multi-Device braucht eine EUDI-Wallet-Verifikation. Bitte erst die Identität in der FSK-Sektion bestätigen.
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
        <h1 className="text-xl font-bold flex-1">Geräte</h1>
        <button
          onClick={refresh}
          className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
          aria-label="Aktualisieren"
        >
          <RefreshCw size={20} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">

          {/* Hinweis-Text für „Neues Gerät hinzufügen" */}
          <div className="bg-blue-500/10 border border-blue-500/30 rounded-2xl p-5 space-y-2">
            <div className="flex items-start gap-3">
              <Smartphone size={20} className="text-blue-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-blue-100">Neues Gerät hinzufügen</p>
                <p className="text-xs text-blue-100/80 leading-relaxed">
                  Auf dem neuen Gerät die Aregoland-App öffnen, „Konto wiederherstellen" wählen und denselben EUDI-Hash eingeben. Die Wahl „Dieses Gerät hinzufügen" verknüpft es hier in der Liste.
                </p>
              </div>
            </div>
          </div>

          {/* Aufgabe 1175b: Einmalige Empfehlung „Always-Online-Gerät als Hauptgerät".
              Schließbar via X; nach Dismiss kommt der Banner nicht zurück. */}
          {mainDeviceBannerVisible && (
            <div className="bg-purple-500/10 border border-purple-500/30 rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <Star size={18} className="text-purple-300 shrink-0 mt-0.5" />
                <div className="flex-1 space-y-1">
                  <p className="text-sm font-medium text-purple-100">Hauptgerät wählen</p>
                  <p className="text-xs text-purple-100/80 leading-relaxed">
                    Empfehlung: markiere das Gerät als Hauptgerät, das meistens online ist (z.B. PC zuhause). Das Hauptgerät trägt die Schlüssel für deine verschlüsselten Raum-Chats — wenn es selten online ist, müssen andere Mitglieder länger warten.
                  </p>
                </div>
                <button
                  onClick={dismissMainDeviceBanner}
                  className="p-1 text-purple-300/70 hover:text-purple-100"
                  aria-label="Hinweis schließen"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Software-Schlüssel-Banner: aktuelles Gerät hat keinen Hardware-Bound-Key.
              Auto-Hide ab Sub e Phase 2 (1074a), sobald keyMaterial nicht 'software'. */}
          {(!ownIdentity?.keyMaterial || ownIdentity.keyMaterial === 'software') && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <ShieldAlert size={18} className="text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-amber-100">Dieses Gerät nutzt einen Software-Schlüssel</p>
                  <p className="text-xs text-amber-100/80 leading-relaxed">
                    Diebstahl-Schutz ist reduziert — der private Schlüssel liegt im Browser-Storage und kann beim Geräte-Auslesen extrahiert werden. Auf der Aregoland-Android-App entsteht der Hardware-Schlüssel automatisch (StrongBox/TEE); im Browser kannst du beim nächsten Geräte-Hinzufügen-Flow „Mit Hardware-Schlüssel sichern" anhaken (WebAuthn / Touch ID / Windows Hello).
                  </p>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-8 text-gray-400">
              <Loader2 size={20} className="animate-spin mr-2" />
              <span className="text-sm">Lade Geräte …</span>
            </div>
          ) : devices.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-6">
              Keine verknüpften Geräte. Dieses Gerät hat noch keine EUDI-Verknüpfung.
            </p>
          ) : (
            <div className="space-y-2">
              {devices.map(device => {
                const isOwn = device.aregolandId === ownAregolandId;
                const isRenaming = renamingId === device.aregolandId;
                const busy = busyId === device.aregolandId;
                return (
                  <div
                    key={device.aregolandId}
                    className={`bg-gray-800/50 border rounded-2xl p-4 ${isOwn ? "border-blue-500/40" : "border-gray-700/50"}`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`p-2 rounded-lg shrink-0 ${device.online ? "bg-green-500/20 text-green-400" : "bg-gray-700/50 text-gray-500"}`}>
                        <Smartphone size={20} />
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
                                onClick={() => commitRename(device)}
                                disabled={busy}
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
                              <span className="font-medium text-white">
                                {device.deviceName?.trim() || `Gerät ${idSuffix(device.aregolandId)}`}
                              </span>
                              {device.isPrimary && (
                                <span className="inline-flex items-center gap-1 text-xs bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full">
                                  <Crown size={11} /> Primär
                                </span>
                              )}
                              {/* Aufgabe 1175b: Hauptgerät-Chip — Träger der Sender-Keys (1175c). */}
                              {device.isMainDevice && (
                                <span className="inline-flex items-center gap-1 text-xs bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full" title="Hauptgerät — trägt die Schlüssel für verschlüsselte Raum-Chats">
                                  <Star size={11} /> Hauptgerät
                                </span>
                              )}
                              {isOwn && (
                                <span className="text-xs bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full">
                                  Dieses Gerät
                                </span>
                              )}
                              {device.keyMaterial === 'hardware-webauthn' ? (
                                <span className="text-xs bg-green-500/20 text-green-300 px-2 py-0.5 rounded-full" title="WebAuthn-Hardware-Authenticator (Touch ID / Windows Hello / YubiKey)">
                                  WebAuthn
                                </span>
                              ) : device.keyMaterial === 'hardware-android' ? (
                                (() => {
                                  // Lokales Gerät kennt das Sicherheitslevel direkt aus dem Native-Layer —
                                  // andernfalls den vom Server gelieferten Wert nutzen.
                                  const localLevel = isOwn ? ownIdentity?.hardwareSecurityLevel : undefined;
                                  const level = localLevel ?? device.hardwareSecurityLevel;
                                  const sub = level === 'strongbox' ? 'StrongBox'
                                    : level === 'tee' ? 'TEE'
                                    : level === 'software' ? 'Software-Fallback'
                                    : null;
                                  return (
                                    <span className="text-xs bg-green-500/20 text-green-300 px-2 py-0.5 rounded-full inline-flex items-center gap-1" title="Android Keystore — hardware-gebundener Schlüssel">
                                      <span>Android-Keystore</span>
                                      {sub && (
                                        <span className="px-1 rounded bg-green-500/30 text-[10px] uppercase tracking-wide">
                                          {sub}
                                        </span>
                                      )}
                                    </span>
                                  );
                                })()
                              ) : device.hasAttestation ? (
                                <span className="text-xs bg-green-500/20 text-green-300 px-2 py-0.5 rounded-full" title="Hardware-gebundener Schlüssel">
                                  Hardware
                                </span>
                              ) : (
                                <span className="text-xs bg-gray-700/40 text-gray-400 px-2 py-0.5 rounded-full" title="Software-Schlüssel im Browser-Storage">
                                  Software
                                </span>
                              )}
                              <button
                                onClick={() => startRename(device)}
                                className="p-1 text-gray-500 hover:text-white"
                                aria-label="Umbenennen"
                              >
                                <Edit2 size={12} />
                              </button>
                            </>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                          <Circle size={8} className={device.online ? "text-green-400 fill-green-400" : "text-gray-600 fill-gray-600"} />
                          <span>
                            {device.online ? "online" : `zuletzt ${formatLastSeen(device.lastSeenAt)}`}
                          </span>
                          <span className="text-gray-600">·</span>
                          <span className="font-mono">…{idSuffix(device.aregolandId)}</span>
                        </div>

                        {!isRenaming && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {/* Aufgabe 1226a: Wolke-Modus-Toggle pro Gerät.
                                Default Hauptgerät='Speicher', Rest='Abbild';
                                jedes verknüpfte Gerät darf es für jedes andere
                                umstellen, weil EUDI-Trust-Domain. */}
                            {(() => {
                              const mode = resolveCloudDeviceMode(device);
                              const isStorage = mode === 'storage';
                              const nextMode: CloudDeviceMode = isStorage ? 'mirror' : 'storage';
                              return (
                                <button
                                  type="button"
                                  onClick={() => requestCloudModeChange(device, nextMode)}
                                  disabled={busy || device.isSeparated}
                                  className={`text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 border transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${
                                    isStorage
                                      ? 'bg-teal-500/20 border-teal-500/40 text-teal-100 hover:bg-teal-500/30'
                                      : 'bg-gray-700/40 border-gray-600/60 text-gray-200 hover:bg-teal-500/15 hover:border-teal-500/40 hover:text-teal-100'
                                  }`}
                                  aria-pressed={isStorage}
                                  aria-label={isStorage
                                    ? `Wolke-Inhalte auf „${device.deviceName?.trim() || idSuffix(device.aregolandId)}" speichern — jetzt aktiv. Klick: auf nur Abbild umstellen.`
                                    : `Wolke-Inhalte auf „${device.deviceName?.trim() || idSuffix(device.aregolandId)}" speichern — gerade nur Abbild. Klick: aktivieren.`}
                                  title={isStorage
                                    ? "Volle Datei lokal — Wolke-Inhalte werden auf diesem Gerät gespeichert."
                                    : "Nur Vorschau + Metadaten — die Datei liegt anderswo."}
                                >
                                  {isStorage ? <Cloud size={12} /> : <CloudOff size={12} />}
                                  {isStorage ? 'Wolke speichern' : 'Nur Abbild'}
                                </button>
                              );
                            })()}
                            {/* Aufgabe 1175b: Radio „Als Hauptgerät" pro Zeile.
                                Bei Klick öffnet sich der Confirmation-Dialog
                                (Wechsel triggert in 1175c eine Sender-Keys-Neuverteilung). */}
                            <button
                              type="button"
                              onClick={() => requestMainDeviceChange(device)}
                              disabled={busy || device.isMainDevice || device.isSeparated}
                              className={`text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 border transition-colors ${
                                device.isMainDevice
                                  ? 'bg-purple-500/20 border-purple-500/40 text-purple-200 cursor-default'
                                  : 'bg-gray-700/40 border-gray-600/60 text-gray-200 hover:bg-purple-500/15 hover:border-purple-500/40 hover:text-purple-100 disabled:opacity-50 disabled:hover:bg-gray-700/40 disabled:hover:border-gray-600/60'
                              }`}
                              aria-pressed={device.isMainDevice}
                              role="radio"
                              aria-checked={device.isMainDevice}
                              title={device.isMainDevice ? 'Hauptgerät — Träger der Schlüssel für verschlüsselte Raum-Chats' : 'Als Hauptgerät markieren'}
                            >
                              <span
                                className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border ${
                                  device.isMainDevice
                                    ? 'border-purple-300 bg-purple-300/30'
                                    : 'border-gray-400 bg-transparent'
                                }`}
                              >
                                {device.isMainDevice && <span className="w-1.5 h-1.5 rounded-full bg-purple-200" />}
                              </span>
                              Als Hauptgerät
                            </button>
                            {!device.isPrimary && (
                              <button
                                onClick={() => promoteToPrimary(device)}
                                disabled={busy}
                                className="text-xs bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-white px-3 py-1.5 rounded-lg flex items-center gap-1"
                              >
                                <Crown size={12} /> Primär machen
                              </button>
                            )}
                            {!isOwn && (
                              <button
                                onClick={() => openStolenFlow(device)}
                                disabled={busy}
                                className="text-xs bg-red-900/40 hover:bg-red-800/60 disabled:opacity-50 text-red-300 px-3 py-1.5 rounded-lg flex items-center gap-1"
                              >
                                <AlertOctagon size={12} /> Als geklaut melden
                              </button>
                            )}
                            <AlertDialog.Root>
                              <AlertDialog.Trigger asChild>
                                <button
                                  disabled={busy}
                                  className="text-xs bg-red-900/40 hover:bg-red-800/60 disabled:opacity-50 text-red-300 px-3 py-1.5 rounded-lg flex items-center gap-1"
                                >
                                  <Trash2 size={12} /> Entfernen
                                </button>
                              </AlertDialog.Trigger>
                              <AlertDialog.Portal>
                                <AlertDialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
                                <AlertDialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6 shadow-2xl">
                                  <AlertDialog.Title className="text-lg font-bold text-white mb-2">
                                    Gerät entfernen?
                                  </AlertDialog.Title>
                                  <AlertDialog.Description className="text-sm text-gray-400 leading-relaxed mb-4">
                                    {isOwn
                                      ? "Dieses Gerät wird vom EUDI-Hash getrennt. Du kannst dich danach hier nicht mehr automatisch identifizieren."
                                      : `„${device.deviceName?.trim() || idSuffix(device.aregolandId)}" wird vom EUDI-Hash getrennt. Bestehende Sessions auf jenem Gerät bleiben aktiv, bis es sich wieder anmeldet — dann fliegt es raus.`}
                                  </AlertDialog.Description>
                                  <div className="flex gap-2">
                                    <AlertDialog.Action asChild>
                                      <button
                                        onClick={() => removeDevice(device)}
                                        className="flex-1 bg-red-600 hover:bg-red-500 text-white font-medium py-3 rounded-xl"
                                      >
                                        Entfernen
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
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

        </div>
      </div>

      {/* Aufgabe 1175b: Confirmation-Dialog für Hauptgerät-Wechsel.
          Triggert in 1175c eine Neu-Verteilung der Sender Keys an alle Raum-Mitglieder. */}
      <AlertDialog.Root
        open={mainDeviceTarget !== null}
        onOpenChange={(next) => {
          if (next) return;
          if (busyId === mainDeviceTarget) return;
          setMainDeviceTarget(null);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <div className="flex justify-center mb-4">
              <div className="bg-purple-500/15 p-4 rounded-2xl">
                <Star size={32} className="text-purple-300" />
              </div>
            </div>
            {(() => {
              const targetDevice = devices.find(d => d.aregolandId === mainDeviceTarget);
              const label = targetDevice?.deviceName?.trim() || (mainDeviceTarget ? `Gerät …${idSuffix(mainDeviceTarget)}` : '');
              const busy = busyId === mainDeviceTarget;
              return (
                <>
                  <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                    Hauptgerät wechseln?
                  </AlertDialog.Title>
                  <AlertDialog.Description className="text-sm text-gray-400 text-center leading-relaxed mb-6">
                    „{label}" wird zum neuen Hauptgerät. Beim nächsten Sender-Keys-Refresh werden die Schlüssel für deine verschlüsselten Raum-Chats neu verteilt. Weiter?
                  </AlertDialog.Description>
                  <div className="flex flex-col gap-2">
                    <button
                      onClick={confirmMainDeviceChange}
                      disabled={busy}
                      className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
                    >
                      {busy && <Loader2 size={16} className="animate-spin" />}
                      Hauptgerät wechseln
                    </button>
                    <AlertDialog.Cancel asChild>
                      <button
                        disabled={busy}
                        className="w-full bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700"
                      >
                        Abbrechen
                      </button>
                    </AlertDialog.Cancel>
                  </div>
                </>
              );
            })()}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>

      {/* Aufgabe 1226a: Wolke-Modus-Wechsel — Bestätigungsdialog. Beim Wechsel
          auf 'mirror' für das eigene Gerät: lokaler Cache wird geräumt; das
          ist nicht-destruktiv (die Datei liegt weiter in der Cloud), aber der
          Nutzer soll wissen, dass der schnelle Offline-Zugriff dann weg ist. */}
      <AlertDialog.Root
        open={cloudModeTarget !== null}
        onOpenChange={(next) => {
          if (next) return;
          if (busyId === cloudModeTarget?.id) return;
          setCloudModeTarget(null);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <div className="flex justify-center mb-4">
              <div className="bg-teal-500/15 p-4 rounded-2xl">
                {cloudModeTarget?.nextMode === 'storage'
                  ? <Cloud size={32} className="text-teal-300" />
                  : <CloudOff size={32} className="text-teal-300" />}
              </div>
            </div>
            {(() => {
              const target = cloudModeTarget;
              const targetDevice = devices.find(d => d.aregolandId === target?.id);
              const label = targetDevice?.deviceName?.trim() || (target ? `Gerät …${idSuffix(target.id)}` : '');
              const busy = busyId === target?.id;
              const toStorage = target?.nextMode === 'storage';
              return (
                <>
                  <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                    {toStorage ? 'Wolke speichern?' : 'Auf „nur Abbild" umstellen?'}
                  </AlertDialog.Title>
                  <AlertDialog.Description className="text-sm text-gray-400 text-center leading-relaxed mb-6">
                    {toStorage
                      ? `„${label}" hält ab jetzt die Wolke-Dateien lokal — beim nächsten Lesen sind sie sofort da, auch ohne Internet.`
                      : `„${label}" zeigt nur noch Vorschau und Metadaten. Die Dateien liegen weiter in der Wolke; sie werden vom Gerät runtergeräumt. Beim nächsten Lesen wird wieder aus der Wolke geholt.`}
                  </AlertDialog.Description>
                  <div className="flex flex-col gap-2">
                    <button
                      onClick={confirmCloudModeChange}
                      disabled={busy}
                      className="w-full bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
                    >
                      {busy && <Loader2 size={16} className="animate-spin" />}
                      {toStorage ? 'Speichern aktivieren' : 'Auf Abbild umstellen'}
                    </button>
                    <AlertDialog.Cancel asChild>
                      <button
                        disabled={busy}
                        className="w-full bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400"
                      >
                        Abbrechen
                      </button>
                    </AlertDialog.Cancel>
                  </div>
                </>
              );
            })()}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>

      {/* Zweistufige „Als geklaut melden"-Bestätigung (Aufgabe 1137d). */}
      <AlertDialog.Root open={stolenTarget !== null} onOpenChange={(next) => { if (!next) closeStolenFlow(); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <div className="flex justify-center mb-4">
              <div className="bg-red-500/15 p-4 rounded-2xl">
                <AlertOctagon size={32} className="text-red-500" />
              </div>
            </div>
            {(() => {
              const targetDevice = devices.find(d => d.aregolandId === stolenTarget);
              const label = targetDevice?.deviceName?.trim() || (stolenTarget ? `Gerät …${idSuffix(stolenTarget)}` : '');
              const busy = busyId === stolenTarget;
              if (stolenStage === 1) {
                return (
                  <>
                    <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                      Dieses Gerät wurde gestohlen
                    </AlertDialog.Title>
                    <AlertDialog.Description className="text-sm text-gray-400 text-center leading-relaxed mb-6">
                      „{label}" — die Aregoland-ID wird sofort gesperrt. Beim nächsten Online-Gehen räumt sich das Gerät auf, alle lokalen Daten werden gelöscht. Andere Geräte bleiben unberührt, dein Abo läuft weiter, EUDI bleibt verknüpft.
                    </AlertDialog.Description>
                    <div className="flex flex-col gap-2">
                      <button
                        onClick={() => setStolenStage(2)}
                        className="w-full bg-red-600 hover:bg-red-500 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
                      >
                        Weiter
                      </button>
                      <AlertDialog.Cancel asChild>
                        <button className="w-full bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700">
                          Abbrechen
                        </button>
                      </AlertDialog.Cancel>
                    </div>
                  </>
                );
              }
              return (
                <>
                  <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                    Aregoland-ID sofort sperren?
                  </AlertDialog.Title>
                  <AlertDialog.Description className="text-sm text-gray-400 text-center leading-relaxed mb-4">
                    Endgültig — kein Rückgängig. Die Ziel-ID wird vom Server entfernt, dieses Gerät und dein Abo bleiben unverändert.
                  </AlertDialog.Description>
                  {stolenError && (
                    <p className="text-xs text-red-400 text-center mb-4 font-mono break-all">{stolenError}</p>
                  )}
                  <div className="flex flex-col gap-2">
                    <button
                      onClick={confirmStolen}
                      disabled={busy}
                      className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
                    >
                      {busy && <Loader2 size={16} className="animate-spin" />}
                      Als geklaut melden
                    </button>
                    <AlertDialog.Cancel asChild>
                      <button
                        disabled={busy}
                        className="w-full bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700"
                      >
                        Abbrechen
                      </button>
                    </AlertDialog.Cancel>
                  </div>
                </>
              );
            })()}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
