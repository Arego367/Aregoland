import { useState } from "react";
import { ShieldAlert, WifiOff, Smartphone, AlertCircle, Clock, Trash2 } from "lucide-react";
import AppHeader from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import DurationInput from "../DurationInput";
import { hasTauriAndroidShell } from "@/app/lib/native/bridge";
import {
  getSecurityLockSettings,
  setSecurityLockSettings,
  type SecurityLockSettings,
} from "@/app/auth/security-lock";

/**
 * Sicherheit-Einstellungen (Aufgabe 574e).
 *
 * Eigene Top-Level-Seite (Struktur A, 0 App Modul.md 0.1.5) für die nutzer-
 * wählbaren Schalter gegen Geräteverlust/Diebstahl — jeder optional, Default
 * AUS, alles rein lokal. Trägt das gemeinsame Gerüst (NoticeBox-Plattform-
 * Ehrlichkeit + Kartenliste): Schalter 1 (kein Internet → gesperrt, 574e),
 * Schalter 2 (letzter Kontakt zu lange her, 574f) und Schalter 4 (Selbstlöschung
 * bei Verlust, 574g — Mechanik in `auth/device-revocation.ts`; das Melden
 * „Gerät verloren" sitzt in `CloudDeviceBackupTab`).
 *
 * Abgrenzung zur App-Sperre (`AppLockTab`, PIN/Biometrie): dort gibt es etwas
 * zu entsperren; hier ist die Sperre rein zustandsabhängig und hebt sich von
 * selbst (`SecurityGateScreen`).
 */
interface SecuritySettingsTabProps {
  t: (key: string, opts?: Record<string, unknown>) => string;
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function SecuritySettingsTab({
  t,
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onOpenSearch,
}: SecuritySettingsTabProps) {
  // Struktur A: Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<string | null>(null);
  const toggleSection = (key: string) =>
    setOpenSection(prev => (prev === key ? null : key));

  const [settings, setSettings] = useState<SecurityLockSettings>(() => getSecurityLockSettings());
  const update = (next: SecurityLockSettings) => {
    setSettings(next);
    setSecurityLockSettings(next);
  };

  // Plattform-Ehrlichkeit: nur auf der Android-Hülle liegt der private Schlüssel
  // im Hardware-Keystore (unlockedDeviceRequired). Im Browser/Desktop ist er ein
  // Software-Schlüssel — die Schalter sind dort nur Software-Schutz.
  const hardwareBacked = hasTauriAndroidShell();

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.securityLockTitle')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          <NoticeBox tone="info" icon={<ShieldAlert size={16} aria-hidden="true" />}>
            {t('settings.securityLockIntro')}
          </NoticeBox>

          {hardwareBacked ? (
            <NoticeBox tone="accent" icon={<Smartphone size={16} aria-hidden="true" />}>
              {t('settings.securityLockHardwareBacked')}
            </NoticeBox>
          ) : (
            <NoticeBox tone="warning" icon={<AlertCircle size={16} aria-hidden="true" />}>
              {t('settings.securityLockSoftwareOnly')}
            </NoticeBox>
          )}

          {/* Schalter 1 — kein Internet → App gesperrt. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.securityLockOfflineTitle')}
            leading={<SectionTile icon={WifiOff} tone="cyan" />}
            isOpen={openSection === "offline"}
            onToggle={() => toggleSection("offline")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                {t('settings.securityLockOfflineDesc')}
              </p>
              <SettingRow
                title={t('settings.securityLockOfflineRow')}
                description={t('settings.securityLockOfflineRowDesc')}
                checked={settings.offlineLockEnabled}
                onChange={(next) => update({ ...settings, offlineLockEnabled: next })}
              />
            </div>
          </CollapsibleSection>

          {/* Schalter 2 — letzter Kontakt zu lange her → App gesperrt. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.securityLockLastContactTitle')}
            leading={<SectionTile icon={Clock} tone="amber" />}
            isOpen={openSection === "lastContact"}
            onToggle={() => toggleSection("lastContact")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                {t('settings.securityLockLastContactDesc')}
              </p>
              <SettingRow
                title={t('settings.securityLockLastContactRow')}
                description={t('settings.securityLockLastContactRowDesc')}
                checked={settings.lastContactLockEnabled}
                onChange={(next) => update({ ...settings, lastContactLockEnabled: next })}
              />
              {settings.lastContactLockEnabled && (
                <div className="ps-1">
                  <label className="block text-xs text-fg-muted mb-1" htmlFor="securityLastContact">
                    {t('settings.securityLockLastContactWindowLabel')}
                  </label>
                  <DurationInput
                    id="securityLastContact"
                    ariaLabel={t('settings.securityLockLastContactWindowAria')}
                    valueMs={settings.lastContactWindowMs}
                    onChange={(ms) => update({ ...settings, lastContactWindowMs: ms })}
                  />
                </div>
              )}
            </div>
          </CollapsibleSection>

          {/* Schalter 4 — Selbstlöschung bei Verlust (signiertes Entkopplungs-Signal). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.securityLockSelfDestructTitle')}
            leading={<SectionTile icon={Trash2} tone="pink" />}
            isOpen={openSection === "selfDestruct"}
            onToggle={() => toggleSection("selfDestruct")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                {t('settings.securityLockSelfDestructDesc')}
              </p>
              <SettingRow
                title={t('settings.securityLockSelfDestructRow')}
                description={t('settings.securityLockSelfDestructRowDesc')}
                checked={settings.selfDestructEnabled}
                onChange={(next) => update({ ...settings, selfDestructEnabled: next })}
              />
              <NoticeBox tone="info" icon={<AlertCircle size={16} aria-hidden="true" />}>
                {t('settings.securityLockSelfDestructNotice')}
              </NoticeBox>
              {settings.selfDestructEnabled && (
                <NoticeBox tone="warning" icon={<ShieldAlert size={16} aria-hidden="true" />}>
                  {t('settings.securityLockSelfDestructWarning')}
                </NoticeBox>
              )}
            </div>
          </CollapsibleSection>

        </div>
      </div>
    </div>
  );
}
