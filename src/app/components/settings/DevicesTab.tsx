import { useState, useEffect, useCallback } from "react";
import {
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
  Star,
  Cloud,
  CloudOff,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import {
  listLinkedDevices,
  setPrimaryDevice,
  unlinkDevice,
  setLinkedDeviceName,
  setMainDevice,
  setCloudDeviceMode,
  resolveCloudDeviceMode,
  loadIdentity,
  getEudiHash,
  type LinkedDevice,
  type CloudDeviceMode,
} from "@/app/auth/identity";
import { clearOwnCache } from "@/app/lib/cloud-file-cache";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";

// Aufgabe 1175b: einmalig dismissbarer Hinweis-Banner „Always-Online-Empfehlung"
// beim ersten Mal-Sehen der Geräte-Liste. Nach Schließen kommt er nicht wieder.
const MAIN_DEVICE_BANNER_DISMISSED_KEY = 'aregoland_main_device_banner_dismissed_v1';

interface DevicesTabProps {
  onBack: () => void;
  onNavigateFsk: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function DevicesTab({ onBack, onNavigateFsk, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: DevicesTabProps) {
  const { t } = useTranslation();
  const [devices, setDevices] = useState<LinkedDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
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
  const ownDeviceId = ownIdentity?.deviceId ?? null;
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
    setRenamingId(device.deviceId);
    setRenameValue(device.deviceName ?? "");
  };

  const commitRename = async (device: LinkedDevice) => {
    const name = renameValue.trim().slice(0, 80);
    setBusyId(device.deviceId);
    try {
      await setLinkedDeviceName(device.deviceId, name);
      setRenamingId(null);
      await refresh();
    } catch {
      setError("Umbenennen fehlgeschlagen.");
    } finally {
      setBusyId(null);
    }
  };

  const promoteToPrimary = async (device: LinkedDevice) => {
    setBusyId(device.deviceId);
    try {
      await setPrimaryDevice(device.deviceId);
      await refresh();
    } catch {
      setError("Primary-Wechsel fehlgeschlagen.");
    } finally {
      setBusyId(null);
    }
  };

  const removeDevice = async (device: LinkedDevice) => {
    setBusyId(device.deviceId);
    try {
      await unlinkDevice(device.deviceId);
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
    setMainDeviceTarget(device.deviceId);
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
    setCloudModeTarget({ id: device.deviceId, nextMode });
  };
  const confirmCloudModeChange = async () => {
    if (!cloudModeTarget) return;
    setBusyId(cloudModeTarget.id);
    try {
      await setCloudDeviceMode(cloudModeTarget.id, cloudModeTarget.nextMode);
      // Wechsel auf 'mirror' für das eigene Gerät: Cache räumen (sonst hängen
      // die Bytes weiterhin auf der Disk, obwohl der Modus „nur Abbild" sagt).
      if (cloudModeTarget.id === ownDeviceId && cloudModeTarget.nextMode === 'mirror') {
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
      <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
        <AppHeader
          title="Geräte"
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
        />
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-lg mx-auto space-y-4">
            <div className="bg-warning-soft border border-warning/30 rounded-2xl p-5 space-y-3">
              <div className="flex items-start gap-3">
                <Info size={20} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-fg">
                  Multi-Device braucht eine EUDI-Wallet-Verifikation. Bitte erst die Identität in der FSK-Sektion bestätigen.
                </p>
              </div>
              <Button variant="warn" onClick={onNavigateFsk} block>
                Zur FSK-Sektion
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title="Geräte"
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        rightExtra={
          <button
            onClick={refresh}
            className="w-11 h-11 rounded-full flex items-center justify-center text-fg-muted hover:text-fg hover:bg-fg/10 transition-all focus-visible:ring-2 focus-visible:ring-accent"
            aria-label="Aktualisieren"
            title="Aktualisieren"
          >
            <RefreshCw size={20} aria-hidden="true" />
          </button>
        }
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">

          {error && (
            <NoticeBox tone="danger" className="text-sm">
              {error}
            </NoticeBox>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-8 text-fg-muted">
              <Loader2 size={20} className="animate-spin me-2" />
              <span className="text-sm">Lade Geräte …</span>
            </div>
          ) : devices.length === 0 ? (
            <p className="text-sm text-fg-muted text-center py-6">
              Keine verknüpften Geräte. Dieses Gerät hat noch keine EUDI-Verknüpfung.
            </p>
          ) : (
            <div className="space-y-2">
              {devices.map(device => {
                const isOwn = device.deviceId === ownDeviceId;
                const isRenaming = renamingId === device.deviceId;
                const busy = busyId === device.deviceId;
                return (
                  <SettingsCard key={device.deviceId} highlighted={isOwn}>
                    <div className="flex items-start gap-3">
                      <div className={`p-2 rounded-lg shrink-0 ${device.online ? "bg-accent-soft text-accent" : "bg-surface-2 text-fg-muted"}`}>
                        <Smartphone size={20} aria-hidden="true" />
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
                                className="flex-1 px-2 py-1 bg-background border border-line rounded-lg text-sm text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                              />
                              <button
                                onClick={() => commitRename(device)}
                                disabled={busy}
                                aria-label="Speichern"
                                className="p-1.5 bg-accent hover:brightness-110 rounded-lg text-accent-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                <Check size={14} aria-hidden="true" />
                              </button>
                              <button
                                onClick={() => setRenamingId(null)}
                                aria-label="Abbrechen"
                                className="p-1.5 bg-surface-2 hover:brightness-110 rounded-lg text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                <X size={14} aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <span className="font-medium text-fg">
                                {device.deviceName?.trim() || `Gerät ${idSuffix(device.deviceId)}`}
                              </span>
                              {device.isPrimary && (
                                <span className="inline-flex items-center gap-1 text-xs bg-warning-soft text-warning px-2 py-0.5 rounded-full">
                                  <Crown size={11} aria-hidden="true" /> Primär
                                </span>
                              )}
                              {/* Aufgabe 1175b: Hauptgerät-Chip — Träger der Sender-Keys (1175c). */}
                              {device.isMainDevice && (
                                <span className="inline-flex items-center gap-1 text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full" title="Hauptgerät — trägt die Schlüssel für verschlüsselte Raum-Chats">
                                  <Star size={11} aria-hidden="true" /> Hauptgerät
                                </span>
                              )}
                              {isOwn && (
                                <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full">
                                  Dieses Gerät
                                </span>
                              )}
                              {device.keyMaterial === 'hardware-webauthn' ? (
                                <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full" title="WebAuthn-Hardware-Authenticator (Touch ID / Windows Hello / YubiKey)">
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
                                    <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full inline-flex items-center gap-1" title="Android Keystore — hardware-gebundener Schlüssel">
                                      <span>Android-Keystore</span>
                                      {sub && (
                                        <span className="px-1 rounded bg-accent/20 text-[10px] uppercase tracking-wide">
                                          {sub}
                                        </span>
                                      )}
                                    </span>
                                  );
                                })()
                              ) : device.hasAttestation ? (
                                <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full" title="Hardware-gebundener Schlüssel">
                                  Hardware
                                </span>
                              ) : (
                                <span className="text-xs bg-surface-2 text-fg-muted px-2 py-0.5 rounded-full" title="Software-Schlüssel im Browser-Storage">
                                  Software
                                </span>
                              )}
                              <button
                                onClick={() => startRename(device)}
                                className="p-1 text-fg-muted hover:text-fg"
                                aria-label="Umbenennen"
                              >
                                <Edit2 size={12} aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
                          <Circle size={8} aria-hidden="true" className={device.online ? "text-accent fill-current" : "text-fg-muted fill-current"} />
                          <span>
                            {device.online ? "online" : `zuletzt ${formatLastSeen(device.lastSeenAt)}`}
                          </span>
                          <span className="text-fg-muted">·</span>
                          <span className="font-mono">…{idSuffix(device.deviceId)}</span>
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
                                  className={`text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 border transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                    isStorage
                                      ? 'bg-accent-soft border-accent/40 text-accent hover:brightness-110'
                                      : 'bg-surface-2 border-line text-fg hover:bg-accent-soft hover:border-accent/40 hover:text-accent'
                                  }`}
                                  aria-pressed={isStorage}
                                  aria-label={isStorage
                                    ? `Wolke-Inhalte auf „${device.deviceName?.trim() || idSuffix(device.deviceId)}" speichern — jetzt aktiv. Klick: auf nur Abbild umstellen.`
                                    : `Wolke-Inhalte auf „${device.deviceName?.trim() || idSuffix(device.deviceId)}" speichern — gerade nur Abbild. Klick: aktivieren.`}
                                  title={isStorage
                                    ? "Volle Datei lokal — Wolke-Inhalte werden auf diesem Gerät gespeichert."
                                    : "Nur Vorschau + Metadaten — die Datei liegt anderswo."}
                                >
                                  {isStorage ? <Cloud size={12} aria-hidden="true" /> : <CloudOff size={12} aria-hidden="true" />}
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
                                  ? 'bg-accent-soft border-accent/40 text-accent cursor-default'
                                  : 'bg-surface-2 border-line text-fg hover:bg-accent-soft hover:border-accent/40 hover:text-accent disabled:opacity-50 disabled:hover:bg-surface-2 disabled:hover:border-line'
                              }`}
                              aria-pressed={device.isMainDevice}
                              role="radio"
                              aria-checked={device.isMainDevice}
                              title={device.isMainDevice ? 'Hauptgerät — Träger der Schlüssel für verschlüsselte Raum-Chats' : 'Als Hauptgerät markieren'}
                            >
                              <span
                                className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border ${
                                  device.isMainDevice
                                    ? 'border-accent bg-accent/30'
                                    : 'border-fg-muted bg-transparent'
                                }`}
                              >
                                {device.isMainDevice && <span className="w-1.5 h-1.5 rounded-full bg-accent" />}
                              </span>
                              Als Hauptgerät
                            </button>
                            {!device.isPrimary && (
                              <button
                                onClick={() => promoteToPrimary(device)}
                                disabled={busy}
                                className="text-xs bg-surface-2 hover:brightness-110 disabled:opacity-50 text-fg px-3 py-1.5 rounded-lg flex items-center gap-1"
                              >
                                <Crown size={12} aria-hidden="true" /> Primär machen
                              </button>
                            )}
                            <CenteredAlertDialog
                              trigger={
                                <button
                                  disabled={busy}
                                  className="text-xs bg-danger-soft hover:brightness-110 disabled:opacity-50 text-danger px-3 py-1.5 rounded-lg flex items-center gap-1"
                                >
                                  <Trash2 size={12} aria-hidden="true" /> Entfernen
                                </button>
                              }
                            >
                              <AlertDialogTitle className="text-lg font-bold text-fg mb-2">
                                Gerät entfernen?
                              </AlertDialogTitle>
                              <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed mb-4">
                                {isOwn
                                  ? "Dieses Gerät wird vom EUDI-Hash getrennt. Du kannst dich danach hier nicht mehr automatisch identifizieren."
                                  : `„${device.deviceName?.trim() || idSuffix(device.deviceId)}" wird vom EUDI-Hash getrennt. Bestehende Sessions auf jenem Gerät bleiben aktiv, bis es sich wieder anmeldet — dann fliegt es raus.`}
                              </AlertDialogDescription>
                              <div className="flex gap-2">
                                <AlertDialogAction asChild>
                                  <Button
                                    variant="danger"
                                    onClick={() => removeDevice(device)}
                                    className="flex-1"
                                  >
                                    Entfernen
                                  </Button>
                                </AlertDialogAction>
                                <AlertDialogCancel asChild>
                                  <Button variant="secondary" className="flex-1 border border-line">
                                    Abbrechen
                                  </Button>
                                </AlertDialogCancel>
                              </div>
                            </CenteredAlertDialog>
                          </div>
                        )}
                      </div>
                    </div>
                  </SettingsCard>
                );
              })}
            </div>
          )}

          {/* Hinweis-Text für „Neues Gerät hinzufügen". Aras-Linie 1290:
              Geräte oben, Hinweise unter der Liste. */}
          <NoticeBox tone="accent" icon={<Smartphone size={20} aria-hidden="true" />} className="p-5">
            <div className="space-y-1">
              <p className="text-sm font-medium text-fg">Neues Gerät hinzufügen</p>
              <p className="text-xs leading-relaxed">
                Auf dem neuen Gerät die Aregoland-App öffnen, „Konto wiederherstellen" wählen und denselben EUDI-Hash eingeben. Die Wahl „Dieses Gerät hinzufügen" verknüpft es hier in der Liste.
              </p>
            </div>
          </NoticeBox>

          {/* Aufgabe 1175b: Einmalige Empfehlung „Always-Online-Gerät als Hauptgerät".
              Schließbar via X; nach Dismiss kommt der Banner nicht zurück.
              Aufgabe 1290: unter die Geräte-Liste verschoben. */}
          {mainDeviceBannerVisible && (
            <div className="bg-accent-soft border border-accent/30 rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <Star size={18} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex-1 space-y-1">
                  <p className="text-sm font-medium text-fg">Hauptgerät wählen</p>
                  <p className="text-xs text-fg-muted leading-relaxed">
                    Empfehlung: markiere das Gerät als Hauptgerät, das meistens online ist (z.B. PC zuhause). Das Hauptgerät trägt die Schlüssel für deine verschlüsselten Raum-Chats — wenn es selten online ist, müssen andere Mitglieder länger warten.
                  </p>
                </div>
                <button
                  onClick={dismissMainDeviceBanner}
                  className="p-1 text-fg-muted hover:text-fg"
                  aria-label="Hinweis schließen"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Aufgabe 1175b: Confirmation-Dialog für Hauptgerät-Wechsel.
          Triggert in 1175c eine Neu-Verteilung der Sender Keys an alle Raum-Mitglieder. */}
      <CenteredAlertDialog
        open={mainDeviceTarget !== null}
        onOpenChange={(next) => {
          if (next) return;
          if (busyId === mainDeviceTarget) return;
          setMainDeviceTarget(null);
        }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl">
            <Star size={32} className="text-accent" aria-hidden="true" />
          </div>
        </div>
        {(() => {
          const targetDevice = devices.find(d => d.deviceId === mainDeviceTarget);
          const label = targetDevice?.deviceName?.trim() || (mainDeviceTarget ? `Gerät …${idSuffix(mainDeviceTarget)}` : '');
          const busy = busyId === mainDeviceTarget;
          return (
            <>
              <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
                Hauptgerät wechseln?
              </AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
                „{label}" wird zum neuen Hauptgerät. Beim nächsten Sender-Keys-Refresh werden die Schlüssel für deine verschlüsselten Raum-Chats neu verteilt. Weiter?
              </AlertDialogDescription>
              <div className="flex flex-col gap-2">
                <button
                  onClick={confirmMainDeviceChange}
                  disabled={busy}
                  className="w-full bg-accent hover:brightness-110 disabled:opacity-50 text-accent-fg font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  Hauptgerät wechseln
                </button>
                <AlertDialogCancel asChild>
                  <button
                    disabled={busy}
                    className="w-full bg-surface-2 hover:brightness-110 disabled:opacity-50 text-fg font-medium py-3 px-4 rounded-xl transition-colors border border-line"
                  >
                    Abbrechen
                  </button>
                </AlertDialogCancel>
              </div>
            </>
          );
        })()}
      </CenteredAlertDialog>

      {/* Aufgabe 1226a: Wolke-Modus-Wechsel — Bestätigungsdialog. Beim Wechsel
          auf 'mirror' für das eigene Gerät: lokaler Cache wird geräumt; das
          ist nicht-destruktiv (die Datei liegt weiter in der Cloud), aber der
          Nutzer soll wissen, dass der schnelle Offline-Zugriff dann weg ist. */}
      <CenteredAlertDialog
        open={cloudModeTarget !== null}
        onOpenChange={(next) => {
          if (next) return;
          if (busyId === cloudModeTarget?.id) return;
          setCloudModeTarget(null);
        }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl">
            {cloudModeTarget?.nextMode === 'storage'
              ? <Cloud size={32} className="text-accent" aria-hidden="true" />
              : <CloudOff size={32} className="text-accent" aria-hidden="true" />}
          </div>
        </div>
        {(() => {
          const target = cloudModeTarget;
          const targetDevice = devices.find(d => d.deviceId === target?.id);
          const label = targetDevice?.deviceName?.trim() || (target ? `Gerät …${idSuffix(target.id)}` : '');
          const busy = busyId === target?.id;
          const toStorage = target?.nextMode === 'storage';
          return (
            <>
              <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
                {toStorage ? 'Wolke speichern?' : 'Auf „nur Abbild" umstellen?'}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
                {toStorage
                  ? `„${label}" hält ab jetzt die Wolke-Dateien lokal — beim nächsten Lesen sind sie sofort da, auch ohne Internet.`
                  : `„${label}" zeigt nur noch Vorschau und Metadaten. Die Dateien liegen weiter in der Wolke; sie werden vom Gerät runtergeräumt. Beim nächsten Lesen wird wieder aus der Wolke geholt.`}
              </AlertDialogDescription>
              <div className="flex flex-col gap-2">
                <button
                  onClick={confirmCloudModeChange}
                  disabled={busy}
                  className="w-full bg-accent hover:brightness-110 disabled:opacity-50 text-accent-fg font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {toStorage ? 'Speichern aktivieren' : 'Auf Abbild umstellen'}
                </button>
                <AlertDialogCancel asChild>
                  <button
                    disabled={busy}
                    className="w-full bg-surface-2 hover:brightness-110 disabled:opacity-50 text-fg font-medium py-3 px-4 rounded-xl transition-colors border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fg-muted"
                  >
                    Abbrechen
                  </button>
                </AlertDialogCancel>
              </div>
            </>
          );
        })()}
      </CenteredAlertDialog>

    </div>
  );
}
