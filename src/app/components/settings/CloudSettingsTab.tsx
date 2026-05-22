/**
 * CloudSettingsTab — Sub-Seite „Wolke" in den Einstellungen (Aufgabe 1228b,
 * Card 10.14).
 *
 * Bislang war der Wolke-Eintrag ein Stub-Placeholder. Mit dieser Aufgabe gibt
 * es eine erste echte Sektion: den Toggle „Fotos und Videos automatisch
 * sichern" für die native Hülle.
 *
 * Pro nicht-nativen Browser bleibt die Sektion sichtbar, der Toggle ist aber
 * deaktiviert und erklärt warum — der Nutzer versteht trotzdem, was die App
 * kann, und weiß, wo der Schalter sitzt, wenn er später die APK installiert.
 */

import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Cloud, Camera, Smartphone, AlertTriangle, Check, History } from "lucide-react";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { getShellInfo } from "@/app/lib/native/bridge";
import {
  isPhotoBackupAvailable,
  hasMediaPermissions,
  requestMediaPermissions,
  addPermissionResultListener,
} from "@/app/lib/native/photo-backup-bridge";
import {
  isPhotoBackupEnabledPref,
  setPhotoBackupEnabled,
  markAsPrompted,
} from "@/app/lib/photo-backup-manager";
import {
  getCloudSettings, setCloudSettings, type CloudSettings, type RetentionMode,
} from "@/app/lib/cloud-api";
import SettingsHeaderActions from "./SettingsHeaderActions";

interface Props {
  onBack: () => void;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

export default function CloudSettingsTab({ onBack, onOpenProfile, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [identity, setIdentity] = useState<UserIdentity | null>(null);
  const [enabled, setEnabled] = useState<boolean>(false);
  const [available, setAvailable] = useState<boolean>(false);
  const [permitted, setPermitted] = useState<boolean>(false);
  const [permissionDeniedSeen, setPermissionDeniedSeen] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // 1243: Versions-Default-Retention.
  const [retentionMode, setRetentionMode] = useState<RetentionMode>('all');
  const [retentionValue, setRetentionValue] = useState<string>('10');
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionError, setRetentionError] = useState<string | null>(null);
  const [retentionSaved, setRetentionSaved] = useState(false);

  useEffect(() => {
    const id = loadIdentity();
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const s: CloudSettings = await getCloudSettings(id.aregolandId);
        if (cancelled) return;
        setRetentionMode(s.default_retention_mode);
        setRetentionValue(String(s.default_retention_value ?? (s.default_retention_mode === 'days' ? 30 : 10)));
      } catch (err) {
        if (!cancelled) setRetentionError(err instanceof Error ? err.message : 'load_failed');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleSaveRetention = useCallback(async () => {
    const id = loadIdentity();
    const signingKey = await getSigningKey();
    if (!id || !signingKey) return;
    setRetentionBusy(true);
    setRetentionError(null);
    setRetentionSaved(false);
    try {
      let value: number | null = null;
      if (retentionMode !== 'all') {
        const v = Number.parseInt(retentionValue, 10);
        if (!Number.isFinite(v) || v < 1) {
          setRetentionError(t('cloud.versions.settings.invalidValue'));
          setRetentionBusy(false);
          return;
        }
        value = v;
      }
      await setCloudSettings(signingKey, id.aregolandId, retentionMode, value);
      setRetentionSaved(true);
    } catch (err) {
      setRetentionError(err instanceof Error ? err.message : 'save_failed');
    } finally {
      setRetentionBusy(false);
    }
  }, [retentionMode, retentionValue, t]);

  const refreshState = useCallback(() => {
    const id = loadIdentity();
    setIdentity(id);
    setAvailable(isPhotoBackupAvailable());
    setPermitted(hasMediaPermissions());
    if (id) setEnabled(isPhotoBackupEnabledPref(id.aregolandId));
  }, []);

  useEffect(() => {
    refreshState();
    const unlisten = addPermissionResultListener((granted) => {
      setPermitted(granted);
      if (!granted) setPermissionDeniedSeen(true);
      // Sobald die Berechtigung kommt UND der Nutzer den Toggle vorher
      // bereits aktivieren wollte, ziehen wir den Wunsch nach.
      const id = loadIdentity();
      if (granted && id && isPhotoBackupEnabledPref(id.aregolandId)) {
        void setPhotoBackupEnabled(id, true);
      }
    });
    return unlisten;
  }, [refreshState]);

  const shell = getShellInfo();
  const isIos = shell?.platform === "ios";

  const handleToggle = useCallback(async () => {
    if (!identity) return;
    setBusy(true);
    setError(null);
    try {
      const next = !enabled;
      if (next && available && !permitted) {
        // Erst Permissions anfragen — das Ergebnis kommt über den Listener,
        // dort wird dann der Pref-Schalter scharf geschaltet.
        // Den Wunsch-Status setzen wir trotzdem schon, damit der Listener
        // weiß, dass er nachziehen soll.
        const id = identity.aregolandId;
        // Pref vorab setzen, damit die UI „on" anzeigt + der Listener weiß,
        // dass nach erteilter Permission tatsächlich aktiviert werden soll.
        const { setPhotoBackupEnabledPref } = await import("@/app/lib/photo-backup-manager");
        setPhotoBackupEnabledPref(id, true);
        setEnabled(true);
        requestMediaPermissions();
        markAsPrompted(id);
        return;
      }
      const result = await setPhotoBackupEnabled(identity, next);
      if (!result.ok) {
        setError(result.error || "toggle_failed");
        // Pref zurücksetzen, damit UI ehrlich bleibt.
        setEnabled(isPhotoBackupEnabledPref(identity.aregolandId));
        return;
      }
      setEnabled(next);
      markAsPrompted(identity.aregolandId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "toggle_threw");
    } finally {
      setBusy(false);
    }
  }, [enabled, identity, available, permitted]);

  const handleGrantPermission = useCallback(() => {
    requestMediaPermissions();
  }, []);

  const toggleLabel = enabled ? t("cloud.photoBackup.toggleOn") : t("cloud.photoBackup.toggleOff");
  const canFlip = available && !!identity && !busy;

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          aria-label={t("common.back")}
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold flex-1 flex items-center gap-2 truncate">
          <Cloud size={20} className="text-teal-400 shrink-0" aria-hidden="true" />
          {t("dashboard.cloud")}
        </h1>
        <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">
          <div className="bg-gray-800/60 border border-gray-700 rounded-2xl p-5">
            <div className="flex items-start gap-3 mb-3">
              <div className="bg-teal-500/15 text-teal-300 p-2 rounded-xl shrink-0">
                <Camera size={20} aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-base">{t("cloud.photoBackup.settingsHeading")}</h2>
                <p className="text-gray-400 text-sm mt-1 leading-relaxed">
                  {t("cloud.photoBackup.settingsDescription")}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t("cloud.photoBackup.toggleAria")}
              onClick={canFlip ? handleToggle : undefined}
              disabled={!canFlip}
              className={[
                "w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-all",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                canFlip
                  ? enabled
                    ? "bg-teal-500/15 border-teal-500/50 hover:bg-teal-500/20"
                    : "bg-gray-900 border-gray-700 hover:bg-gray-800"
                  : "bg-gray-900/60 border-gray-800 text-gray-500 cursor-not-allowed",
                "min-h-[44px]",
              ].join(" ")}
            >
              <span className="font-medium">{toggleLabel}</span>
              <span
                className={[
                  "inline-flex items-center justify-center w-11 h-6 rounded-full p-1 transition-colors",
                  enabled ? "bg-teal-500" : "bg-gray-700",
                ].join(" ")}
                aria-hidden="true"
              >
                <span
                  className={[
                    "block w-4 h-4 rounded-full bg-white transition-transform",
                    enabled ? "translate-x-5" : "translate-x-0",
                  ].join(" ")}
                />
              </span>
            </button>

            {available && enabled && permitted && (
              <p className="text-xs text-teal-300/90 mt-3 flex items-start gap-1.5">
                <Check size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{t("cloud.photoBackup.folderHint")}</span>
              </p>
            )}

            {available && enabled && !permitted && (
              <div className="mt-3 bg-amber-500/10 border border-amber-500/40 rounded-xl p-3 text-sm">
                <p className="text-amber-200 mb-2 flex items-start gap-1.5">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{t("cloud.photoBackup.permissionNeeded")}</span>
                </p>
                <button
                  type="button"
                  onClick={handleGrantPermission}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-gray-900 rounded-lg font-medium text-sm min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {t("cloud.photoBackup.permissionGrant")}
                </button>
                {permissionDeniedSeen && (
                  <p className="text-xs text-amber-200/80 mt-2">{t("cloud.photoBackup.permissionDeniedHint")}</p>
                )}
              </div>
            )}

            {error && (
              <p className="text-xs text-red-300 mt-3" role="alert">
                {error}
              </p>
            )}
          </div>

          {!available && (
            <div className="bg-gray-800/40 border border-gray-700/50 rounded-2xl p-5">
              <div className="flex items-start gap-3">
                <Smartphone size={20} className="text-gray-400 mt-1 shrink-0" aria-hidden="true" />
                <div className="text-sm text-gray-300 leading-relaxed">
                  <h3 className="font-medium text-white mb-1">{t("cloud.photoBackup.unavailableTitle")}</h3>
                  <p>{t("cloud.photoBackup.unavailableBody")}</p>
                  {isIos && (
                    <p className="text-gray-400 mt-2">{t("cloud.photoBackup.iosComingSoon")}</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 1243: Default-Aufbewahrung der Versionen */}
          <div className="bg-gray-800/60 border border-gray-700 rounded-2xl p-5">
            <div className="flex items-start gap-3 mb-3">
              <div className="bg-blue-500/15 text-blue-300 p-2 rounded-xl shrink-0">
                <History size={20} aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-base">{t("cloud.versions.settings.heading")}</h2>
                <p className="text-gray-400 text-sm mt-1 leading-relaxed">
                  {t("cloud.versions.settings.description")}
                </p>
              </div>
            </div>
            <label className="block text-sm mb-3">
              <span className="block mb-1 text-gray-300">{t("cloud.versions.modeLabel")}</span>
              <select
                value={retentionMode}
                onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
                className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                <option value="all">{t("cloud.versions.modeAll")}</option>
                <option value="count">{t("cloud.versions.modeCount")}</option>
                <option value="days">{t("cloud.versions.modeDays")}</option>
              </select>
            </label>
            {(retentionMode === 'count' || retentionMode === 'days') && (
              <label className="block text-sm mb-3">
                <span className="block mb-1 text-gray-300">
                  {retentionMode === 'count'
                    ? t("cloud.versions.valueLabelCount")
                    : t("cloud.versions.valueLabelDays")}
                </span>
                <input
                  type="number"
                  min={1}
                  value={retentionValue}
                  onChange={(e) => setRetentionValue(e.target.value)}
                  className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                />
              </label>
            )}
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void handleSaveRetention()}
                disabled={retentionBusy}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg font-medium text-sm min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {t("cloud.versions.settings.save")}
              </button>
              {retentionSaved && (
                <span className="text-xs text-teal-300 flex items-center gap-1">
                  <Check size={14} aria-hidden="true" />
                  {t("cloud.versions.settings.saved")}
                </span>
              )}
            </div>
            {retentionError && (
              <p className="text-xs text-red-300 mt-3" role="alert">{retentionError}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
