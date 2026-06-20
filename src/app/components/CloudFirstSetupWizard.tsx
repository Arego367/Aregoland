/**
 * Aregoland — Wolke-Erst-Setup-Wizard (Aufgabe 1227e, Card 10.x Phase 1)
 *
 * Beim allerersten Öffnen der Wolke fragt dieser Modal-Dialog:
 * „Wo soll deine Wolke leben?" mit vier Pfaden — PC/Mac (Tauri),
 * OneDrive (OAuth aus 1224c), Google Drive (OAuth aus 1224c), Eigener
 * Server (Provider-Chain-Sheet mit S3/WebDAV/SFTP aus 1224d).
 *
 * Aregoland verkauft seit 1227b keinen Speicher mehr — der Wizard führt
 * den Nutzer einmalig durch die Wahl seiner eigenen Infrastruktur.
 *
 * Abschluss-Flag: `aregoland.cloud.firstSetup.done.v1.<deviceId>` in
 * localStorage. Wird gesetzt, sobald ein Pfad gewählt ist oder der
 * Nutzer den Dialog schließt. Beim nächsten Wolke-Öffnen läuft er nicht
 * mehr — der Nutzer landet direkt im CloudScreen.
 *
 * EAA: aria-Labels, Focus-Ringe, 44 px Touch-Ziele, klare Sprache.
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CenteredDialog, DialogTitle, DialogDescription } from '@/app/components/ui/AppDialog';
import {
  ChevronLeft, Cloud, ExternalLink, HardDrive, Loader2, Monitor, Server, X,
} from 'lucide-react';
import type { SigningKey } from '@/app/auth/crypto';
import {
  getOAuthConfig, rememberPendingOAuth, startOAuthFlow,
  type OAuthConfig,
} from '@/app/lib/cloud-provider-api';
import {
  isGoogleDrivePkceReady, getGoogleDriveClientId,
  generateCodeVerifier, deriveCodeChallenge, generateState, buildGoogleAuthorizeUrl,
  rememberPendingPkce,
} from '@/app/lib/cloud-oauth-pkce';

const FIRST_SETUP_KEY_PREFIX = 'aregoland.cloud.firstSetup.done.v1.';

export function getFirstSetupKey(deviceId: string): string {
  return `${FIRST_SETUP_KEY_PREFIX}${deviceId}`;
}

export function isFirstSetupDone(deviceId: string): boolean {
  if (!deviceId) return true;
  try {
    return localStorage.getItem(getFirstSetupKey(deviceId)) === '1';
  } catch {
    return true;
  }
}

export function markFirstSetupDone(deviceId: string): void {
  if (!deviceId) return;
  try {
    localStorage.setItem(getFirstSetupKey(deviceId), '1');
  } catch {
    // localStorage voll oder Privacy-Mode — kein harter Fehler.
  }
}

// Plattform-Download-Pfade. Hinter den `aregoland.eu/release/<plattform>/latest`-URLs
// steht ein nginx-Rewrite, der auf das jeweils neueste Forgejo-Release-Artefakt
// umleitet. Solange der Rewrite noch nicht live ist, fällt der Aufruf in den
// SPA-Fallback — der pcFooter verweist deshalb auf den Hilfe-Chat als Fallback.
// Sobald der Apps-Ordner (Card 10.13 / 6.10) existiert, kann der pcFooter wieder
// dorthin zeigen.
const DESKTOP_DOWNLOAD_URLS = {
  windows: 'https://aregoland.eu/release/desktop-windows/latest',
  linux: 'https://aregoland.eu/release/desktop-linux/latest',
} as const;

const OWN_SERVER_GUIDE_URL = 'https://aregoland.eu/anleitung/eigener-server';

interface CloudFirstSetupWizardProps {
  open: boolean;
  owner: string;
  signingKey: SigningKey | null;
  onClose: () => void;
  /** Wird gerufen, wenn der Nutzer „Eigener Server" wählt. Der Eltern-
   *  Screen legt einen ersten Top-Ordner an und öffnet das
   *  Provider-Chain-Sheet mit S3/WebDAV/SFTP-Auswahl. */
  onOpenOwnServer: () => void;
}

type WizardStep = 'pick' | 'pc' | 'busy';

export function CloudFirstSetupWizard({
  open, owner, signingKey, onClose, onOpenOwnServer,
}: CloudFirstSetupWizardProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<WizardStep>('pick');
  const [error, setError] = useState<string | null>(null);
  // OAuth-Konfig vom Server — solange `ONEDRIVE_CLIENT_ID` und
  // `GDRIVE_CLIENT_ID` nicht gesetzt sind, lehnt der Server den OAuth-Start
  // mit 503 ab. Der Wizard markiert solche Knöpfe als „Demnächst verfügbar"
  // statt sie tot wirken zu lassen (Aufgabe 1375).
  const [oauthConfig, setOauthConfig] = useState<OAuthConfig | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getOAuthConfig()
      .then((cfg) => { if (!cancelled) setOauthConfig(cfg); })
      .catch(() => { if (!cancelled) setOauthConfig({ providers: { onedrive: false, 'google-drive': false } }); });
    return () => { cancelled = true; };
  }, [open]);

  const onedriveReady = oauthConfig?.providers.onedrive ?? false;
  // 524a A4: Google Drive geht client-seitig per PKCE, sobald eine öffentliche
  // Client-ID konfiguriert ist — dann unabhängig vom Server-OAuth-Status.
  const gdriveReady = isGoogleDrivePkceReady() || (oauthConfig?.providers['google-drive'] ?? false);

  // Schließen = Flag setzen. Der Nutzer hat den Wizard gesehen, egal ob er
  // einen Pfad gewählt oder mit X abgebrochen hat — beim nächsten Öffnen
  // läuft er nicht nochmal an.
  const finishAndClose = useCallback(() => {
    markFirstSetupDone(owner);
    setStep('pick');
    setError(null);
    onClose();
  }, [owner, onClose]);

  const handlePc = useCallback(() => {
    setError(null);
    setStep('pc');
  }, []);

  const handlePcPlatform = useCallback((url: string) => {
    markFirstSetupDone(owner);
    try {
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      // Pop-up-Blocker — der Flag-Setzschritt zählt trotzdem.
    }
    setStep('pick');
    onClose();
  }, [owner, onClose]);

  const handleOAuth = useCallback(async (provider: 'onedrive' | 'google-drive') => {
    if (!owner) return;
    setError(null);
    // 524a A4: Google Drive client-seitig per PKCE — kein Server, kein
    // Geheimnis. Die Rückkehr verarbeitet die globale Callback-Logik in
    // CloudProviderSettingsSheet (über den gemerkten `state`).
    const clientId = getGoogleDriveClientId();
    if (provider === 'google-drive' && clientId) {
      setStep('busy');
      try {
        // Feste, query-freie Redirect-URI (Origin-Wurzel) — exakte Übereinstimmung
        // mit der bei Google registrierten Redirect-URI; Hash-Routing lädt an `/`.
        const redirectUri = window.location.origin + '/';
        const codeVerifier = generateCodeVerifier();
        const codeChallenge = await deriveCodeChallenge(codeVerifier);
        const state = generateState();
        rememberPendingPkce({ state, provider: 'google-drive', label: 'Google Drive', owner, redirectUri, clientId, codeVerifier, createdAt: Date.now() });
        markFirstSetupDone(owner);
        window.location.href = buildGoogleAuthorizeUrl({ clientId, redirectUri, state, codeChallenge });
      } catch (err) {
        setError(err instanceof Error ? err.message : t('cloud.firstSetup.oauthStartFailed'));
        setStep('pick');
      }
      return;
    }
    if (!signingKey) return;
    setStep('busy');
    try {
      const label = provider === 'onedrive' ? 'OneDrive' : 'Google Drive';
      const redirectUri = window.location.origin + window.location.pathname
        + '?cloud_oauth=' + encodeURIComponent(provider);
      const data = await startOAuthFlow(signingKey, owner, { provider, label, redirectUri });
      rememberPendingOAuth({
        state: data.state, provider, label, owner, redirectUri, createdAt: Date.now(),
      });
      // Flag setzen, bevor wir die SPA verlassen. Beim Zurück-Redirect vom
      // Anbieter (siehe CloudProviderSettingsSheet useEffect) ist der Wizard
      // dann nicht mehr im Weg.
      markFirstSetupDone(owner);
      window.location.href = data.authorize_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : t('cloud.firstSetup.oauthStartFailed'));
      setStep('pick');
    }
  }, [signingKey, owner, t]);

  const handleOwnServer = useCallback(() => {
    setError(null);
    markFirstSetupDone(owner);
    onOpenOwnServer();
    setStep('pick');
    onClose();
  }, [owner, onOpenOwnServer, onClose]);

  return (
    <CenteredDialog open={open} onClose={finishAndClose} size="lg">
      <div className="flex items-start justify-between gap-3 mb-2">
        <DialogTitle className="text-lg font-bold text-white">
          {step === 'pc'
            ? t('cloud.firstSetup.pcTitle')
            : t('cloud.firstSetup.title')}
        </DialogTitle>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={finishAndClose}
              className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          {error && (
            <div role="alert" className="text-sm text-red-400 bg-red-950/40 border border-red-900 rounded-lg px-3 py-2 mb-3">
              {error}
            </div>
          )}

          {step === 'pick' && (
            <>
              <DialogDescription className="text-sm text-gray-300 mb-5 leading-relaxed">
                {t('cloud.firstSetup.intro')}
              </DialogDescription>

              <div className="flex flex-col gap-3" role="group" aria-label={t('cloud.firstSetup.optionsAria')}>
                <PathButton
                  icon={<HardDrive size={24} aria-hidden="true" className="text-teal-400" />}
                  title={t('cloud.firstSetup.pcChoice')}
                  hint={t('cloud.firstSetup.pcHint')}
                  onClick={handlePc}
                />
                <PathButton
                  icon={<Cloud size={24} aria-hidden="true" className="text-blue-400" />}
                  title={t('cloud.firstSetup.onedriveChoice')}
                  hint={t('cloud.firstSetup.onedriveHint')}
                  onClick={() => void handleOAuth('onedrive')}
                  disabled={!signingKey || !onedriveReady}
                  comingSoon={!onedriveReady}
                  comingSoonLabel={t('cloud.firstSetup.comingSoon')}
                />
                <PathButton
                  icon={<Cloud size={24} aria-hidden="true" className="text-amber-400" />}
                  title={t('cloud.firstSetup.gdriveChoice')}
                  hint={t('cloud.firstSetup.gdriveHint')}
                  onClick={() => void handleOAuth('google-drive')}
                  disabled={!signingKey || !gdriveReady}
                  comingSoon={!gdriveReady}
                  comingSoonLabel={t('cloud.firstSetup.comingSoon')}
                />
                <PathButton
                  icon={<Server size={24} aria-hidden="true" className="text-purple-400" />}
                  title={t('cloud.firstSetup.ownServerChoice')}
                  hint={t('cloud.firstSetup.ownServerHint')}
                  onClick={handleOwnServer}
                  disabled={!signingKey}
                />
              </div>

              <p className="text-xs text-gray-500 mt-5 leading-relaxed">
                {t('cloud.firstSetup.footer')}
              </p>
            </>
          )}

          {step === 'pc' && (
            <>
              <button
                type="button"
                onClick={() => setStep('pick')}
                aria-label={t('common.back')}
                className="flex items-center gap-1 text-sm text-gray-400 hover:text-white mb-3 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded px-2 py-1 min-h-[44px]"
              >
                <ChevronLeft className="rtl-mirror" size={16} aria-hidden="true" />
                <span>{t('common.back')}</span>
              </button>

              <p className="text-sm text-gray-300 mb-4 leading-relaxed">
                {t('cloud.firstSetup.pcIntro')}
              </p>

              <div className="flex flex-col gap-2" role="group" aria-label={t('cloud.firstSetup.pcPlatformAria')}>
                <PlatformButton
                  title={t('cloud.firstSetup.pcWindows')}
                  onClick={() => handlePcPlatform(DESKTOP_DOWNLOAD_URLS.windows)}
                />
                <PlatformButton
                  title={t('cloud.firstSetup.pcLinux')}
                  onClick={() => handlePcPlatform(DESKTOP_DOWNLOAD_URLS.linux)}
                />
              </div>

              <p className="text-xs text-gray-500 mt-4 leading-relaxed">
                {t('cloud.firstSetup.pcFooter')}
              </p>
            </>
          )}

          {step === 'busy' && (
            <div className="flex items-center gap-2 text-sm text-gray-300 py-6">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>{t('cloud.firstSetup.redirecting')}</span>
            </div>
          )}
    </CenteredDialog>
  );
}

function PathButton({ icon, title, hint, onClick, disabled, comingSoon, comingSoonLabel }: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
  comingSoon?: boolean;
  comingSoonLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-start gap-3 px-4 py-4 bg-gray-900 hover:bg-gray-700 border border-gray-700 hover:border-gray-600 text-start rounded-xl focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-40 disabled:cursor-not-allowed min-h-[44px]"
    >
      <span className="shrink-0 mt-0.5">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2 flex-wrap">
          <span className="block text-white font-medium">{title}</span>
          {comingSoon && comingSoonLabel ? (
            <span className="text-[10px] uppercase tracking-wide font-semibold text-amber-300 bg-amber-900/40 border border-amber-800/60 rounded-full px-2 py-0.5">
              {comingSoonLabel}
            </span>
          ) : null}
        </span>
        <span className="block text-xs text-gray-400 leading-relaxed mt-1">{hint}</span>
      </span>
    </button>
  );
}

function PlatformButton({ title, onClick }: {
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-3 px-4 py-3 bg-gray-900 hover:bg-gray-700 border border-gray-700 text-white rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
    >
      <Monitor size={18} aria-hidden="true" className="text-teal-400" />
      <span className="flex-1 text-start">{title}</span>
      <ExternalLink size={16} aria-hidden="true" className="text-gray-500" />
    </button>
  );
}

export { OWN_SERVER_GUIDE_URL };
