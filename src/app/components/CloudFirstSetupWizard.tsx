/**
 * Aregoland — Wolke-Erst-Setup-Wizard (Aufgabe 1227e, Card 10.x Phase 1)
 *
 * Beim allerersten Öffnen der Wolke fragt dieser Modal-Dialog:
 * „Wo soll deine Wolke leben?" mit vier Pfaden — PC/Mac (Tauri),
 * OneDrive (OAuth aus 1224c), Google Drive (OAuth aus 1224c), Eigener
 * Server (Provider-Chain-Sheet mit S3/WebDAV aus 1224d).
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
import { useCallback, useState } from 'react';
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle, DialogDescription } from '@/app/components/ui/AppDialog';
import LiveRegion from '@/app/components/LiveRegion';
import { OutsideEuBadge, OutsideEuNotice } from '@/app/components/cloud/CredProviderFields';
import {
  ChevronLeft, Cloud, ExternalLink, HardDrive, Loader2, Monitor, Server, X,
} from 'lucide-react';
import type { SigningKey } from '@/app/auth/crypto';
import {
  isGoogleDrivePkceReady, getGoogleDriveClientId,
  generateCodeVerifier, deriveCodeChallenge, generateState, buildGoogleAuthorizeUrl, leaveForGoogleAuthorize,
  rememberPendingPkce,
} from '@/app/lib/cloud-oauth-pkce';
import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

const FIRST_SETUP_KEY_PREFIX = 'aregoland.cloud.firstSetup.done.v1.';

const firstSetupKey = localKeyFamily(FIRST_SETUP_KEY_PREFIX, {
  stays: "marker",
  why: "Einmal-Merker je Gerät: die Wolke-Ersteinrichtung ist auf diesem Gerät erledigt.",
});

export function getFirstSetupKey(deviceId: string): LocalKey {
  return firstSetupKey(deviceId);
}

export function markFirstSetupDone(deviceId: string): void {
  if (!deviceId) return;
  writeLocal(getFirstSetupKey(deviceId), '1');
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
   *  Provider-Chain-Sheet mit S3/WebDAV-Auswahl. */
  onOpenOwnServer: () => void;
}

type WizardStep = 'pick' | 'pc' | 'busy';

export function CloudFirstSetupWizard({
  open, owner, signingKey, onClose, onOpenOwnServer,
}: CloudFirstSetupWizardProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<WizardStep>('pick');
  const [error, setError] = useState<string | null>(null);

  // 524a A4: Google Drive geht client-seitig per PKCE, sobald eine öffentliche
  // Client-ID konfiguriert ist (`VITE_GOOGLE_DRIVE_CLIENT_ID`). Fehlt sie, ist
  // der Knopf inaktiv (kein toter Server-Weg — A6b 548g). OneDrive ist
  // zurückgezogen (kein MS-Konto, kein Direkt-Weg — 524bk/524bq).
  const gdriveReady = isGoogleDrivePkceReady();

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

  const handleGoogleDrive = useCallback(async () => {
    if (!owner) return;
    setError(null);
    // 524a A4: Google Drive client-seitig per PKCE — kein Server, kein
    // Geheimnis. Die Rückkehr verarbeitet die globale Callback-Logik in
    // CloudProviderSettingsSheet (über den gemerkten `state`).
    const clientId = getGoogleDriveClientId();
    if (!clientId) return;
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
      leaveForGoogleAuthorize(buildGoogleAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }));
    } catch {
      // 2949h: a sentence, never the internal code.
      setError(t('cloud.firstSetup.oauthStartFailed'));
      setStep('pick');
    }
  }, [owner, t]);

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
        <DialogTitle className="text-lg font-bold text-fg">
          {step === 'pc'
            ? t('cloud.firstSetup.pcTitle')
            : t('cloud.firstSetup.title')}
        </DialogTitle>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={finishAndClose}
              className="p-2 text-fg-muted hover:text-fg hover:bg-fg/10 rounded-full focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {error && (
              <div className="text-sm text-danger bg-danger-soft border border-danger/30 rounded-lg px-3 py-2 mb-3">
                {error}
              </div>
            )}
          </LiveRegion>

          {step === 'pick' && (
            <>
              <DialogDescription className="text-sm text-fg-muted mb-5 leading-relaxed">
                {t('cloud.firstSetup.intro')}
              </DialogDescription>

              <div className="flex flex-col gap-3" role="group" aria-label={t('cloud.firstSetup.optionsAria')}>
                <PathButton
                  icon={<HardDrive size={24} aria-hidden="true" className="text-icon-teal" />}
                  title={t('cloud.firstSetup.pcChoice')}
                  hint={t('cloud.firstSetup.pcHint')}
                  onClick={handlePc}
                />
                {gdriveReady ? (
                  <PathButton
                    icon={<Cloud size={24} aria-hidden="true" className="text-warning" />}
                    title={t('cloud.firstSetup.gdriveChoice')}
                    hint={t('cloud.firstSetup.gdriveHint')}
                    badge={<OutsideEuBadge provider="google-drive" />}
                    onClick={() => void handleGoogleDrive()}
                    disabled={!signingKey}
                  />
                ) : null}
                <PathButton
                  icon={<Server size={24} aria-hidden="true" className="text-icon-violet" />}
                  title={t('cloud.firstSetup.ownServerChoice')}
                  hint={t('cloud.firstSetup.ownServerHint')}
                  onClick={handleOwnServer}
                  disabled={!signingKey}
                />
              </div>
              {gdriveReady ? <OutsideEuNotice className="mt-3" /> : null}
            </>
          )}

          {step === 'pc' && (
            <>
              <button
                type="button"
                onClick={() => setStep('pick')}
                aria-label={t('common.back')}
                data-device-back
                className="flex items-center gap-1 text-sm text-fg-muted hover:text-fg mb-3 focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded px-2 py-1 min-h-[44px]"
              >
                <ChevronLeft className="rtl-mirror" size={16} aria-hidden="true" />
                <span>{t('common.back')}</span>
              </button>

              <p className="text-sm text-fg-muted mb-4 leading-relaxed">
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

              <p className="text-xs text-fg-muted mt-4 leading-relaxed">
                {t('cloud.firstSetup.pcFooter')}
              </p>
            </>
          )}

          {step === 'busy' && (
            <div className="flex items-center gap-2 text-sm text-fg-muted py-6">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>{t('cloud.firstSetup.redirecting')}</span>
            </div>
          )}
    </CenteredDialog>
  );
}

function PathButton({ icon, title, hint, badge, onClick, disabled, comingSoon, comingSoonLabel }: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  badge?: React.ReactNode;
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
      className="flex items-start gap-3 px-4 py-4 bg-background hover:bg-surface-2 border border-line hover:border-line text-start rounded-xl focus-visible:ring-2 focus-visible:ring-accent focus:outline-none disabled:opacity-40 disabled:cursor-not-allowed min-h-[44px]"
    >
      <span className="shrink-0 mt-0.5">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2 flex-wrap">
          <span className="block text-fg font-medium">{title}</span>
          {badge}
          {comingSoon && comingSoonLabel ? (
            <span className="text-[10px] uppercase tracking-wide font-semibold text-warning bg-warning-soft border border-warning/30 rounded-full px-2 py-0.5">
              {comingSoonLabel}
            </span>
          ) : null}
        </span>
        <span className="block text-xs text-fg-muted leading-relaxed mt-1">{hint}</span>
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
      className="flex items-center gap-3 px-4 py-3 bg-background hover:bg-surface-2 border border-line text-fg rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
    >
      <Monitor size={18} aria-hidden="true" className="text-icon-teal" />
      <span className="flex-1 text-start">{title}</span>
      <ExternalLink size={16} aria-hidden="true" className="text-fg-muted" />
    </button>
  );
}

export { OWN_SERVER_GUIDE_URL };
