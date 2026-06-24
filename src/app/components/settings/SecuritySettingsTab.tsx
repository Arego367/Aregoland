import { useState } from "react";
import { ShieldAlert, WifiOff, Smartphone, AlertCircle } from "lucide-react";
import AppHeader from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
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
 * Ehrlichkeit + Kartenliste); dieser Schritt baut Schalter 1 (kein Internet →
 * gesperrt). Schalter 2 (letzter Kontakt zu lange her) und 4 (Selbstlöschung)
 * kommen als eigene Karten in 574f/574g dazu.
 *
 * Abgrenzung zur App-Sperre (`AppLockTab`, PIN/Biometrie): dort gibt es etwas
 * zu entsperren; hier ist die Sperre rein zustandsabhängig und hebt sich von
 * selbst (`SecurityGateScreen`).
 */
interface SecuritySettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function SecuritySettingsTab({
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
        title="Sicherheit"
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: "Einstellungen durchsuchen" }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          <NoticeBox tone="info" icon={<ShieldAlert size={16} aria-hidden="true" />}>
            Zusätzliche Schlösser für den Fall, dass dein Gerät verloren geht oder
            gestohlen wird. Alle freiwillig — schalte ein, was du willst. Nichts
            davon verlässt dein Gerät.
          </NoticeBox>

          {hardwareBacked ? (
            <NoticeBox tone="accent" icon={<Smartphone size={16} aria-hidden="true" />}>
              Auf diesem Handy ist dein Schlüssel im Sicherheits-Chip verwahrt —
              ohne Entsperren des Geräts ist er nicht nutzbar. Echter Schutz.
            </NoticeBox>
          ) : (
            <NoticeBox tone="warning" icon={<AlertCircle size={16} aria-hidden="true" />}>
              Auf Computer und im Browser liegt dein Schlüssel als Software vor —
              diese Schalter schützen hier nur gegen Gelegenheits-Diebe, nicht
              gegen einen technisch versierten Angreifer. Echten Hardware-Schutz
              gibt es nur in der Handy-App.
            </NoticeBox>
          )}

          {/* Schalter 1 — kein Internet → App gesperrt. */}
          <CollapsibleSection
            variant="card"
            title="Kein Internet → App gesperrt"
            leading={<SectionTile icon={WifiOff} tone="cyan" />}
            isOpen={openSection === "offline"}
            onToggle={() => toggleSection("offline")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                Solange dein Gerät keine Verbindung zu Aregoland hat, bleibt die App
                gesperrt. Sobald du wieder online bist, öffnet sie sich von selbst —
                du musst nichts eingeben.
              </p>
              <SettingRow
                title="Bei fehlendem Internet sperren"
                description="Geprüft wird die echte Erreichbarkeit unseres Servers, nicht nur ob WLAN verbunden ist."
                checked={settings.offlineLockEnabled}
                onChange={(next) => update({ ...settings, offlineLockEnabled: next })}
              />
            </div>
          </CollapsibleSection>

        </div>
      </div>
    </div>
  );
}
