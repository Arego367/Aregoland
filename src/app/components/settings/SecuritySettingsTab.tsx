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

          {/* Schalter 2 — letzter Kontakt zu lange her → App gesperrt. */}
          <CollapsibleSection
            variant="card"
            title="Lange ohne Verbindung → App gesperrt"
            leading={<SectionTile icon={Clock} tone="amber" />}
            isOpen={openSection === "lastContact"}
            onToggle={() => toggleSection("lastContact")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                Hatte dein Gerät länger als die eingestellte Zeit keinen Kontakt zu
                Aregoland, sperrt sich die App. Das schützt, falls dein Gerät
                verloren geht und einfach offline weiterläuft. Sobald wieder Kontakt
                besteht, öffnet sie sich von selbst — du musst nichts eingeben.
              </p>
              <SettingRow
                title="Nach langer Verbindungspause sperren"
                description="Gezählt wird der letzte gültige Kontakt zum Server — ganz ohne zusätzliche Abfrage, nur lokal."
                checked={settings.lastContactLockEnabled}
                onChange={(next) => update({ ...settings, lastContactLockEnabled: next })}
              />
              {settings.lastContactLockEnabled && (
                <div className="ps-1">
                  <label className="block text-xs text-fg-muted mb-1" htmlFor="securityLastContact">
                    Erlaubte Zeit ohne Verbindung
                  </label>
                  <DurationInput
                    id="securityLastContact"
                    ariaLabel="Erlaubte Zeit ohne Verbindung bis zur Sperre"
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
            title="Bei Verlust selbst löschen"
            leading={<SectionTile icon={Trash2} tone="pink" />}
            isOpen={openSection === "selfDestruct"}
            onToggle={() => toggleSection("selfDestruct")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                Geht dieses Gerät verloren oder wird gestohlen, kannst du es von
                einem deiner anderen Geräte aus als verloren melden oder ablösen.
                Mit diesem Schalter löscht sich dieses Gerät dann beim nächsten
                Verbindungsaufbau selbst — alle Konto-Daten sind weg.
              </p>
              <SettingRow
                title="Selbstlöschung erlauben"
                description="Nur auf ein echtes, signiertes Lösch-Signal von einem deiner anderen Geräte. Ein ausgefallener oder fremder Server kann das NICHT auslösen."
                checked={settings.selfDestructEnabled}
                onChange={(next) => update({ ...settings, selfDestructEnabled: next })}
              />
              <NoticeBox tone="info" icon={<AlertCircle size={16} aria-hidden="true" />}>
                Das Melden „Gerät verloren" machst du in der Wolke unter „Geräte &
                Sicherung". Diese Selbstlöschung greift nur, wenn du sie hier auf
                dem betroffenen Gerät vorher eingeschaltet hast.
              </NoticeBox>
              {settings.selfDestructEnabled && (
                <NoticeBox tone="warning" icon={<ShieldAlert size={16} aria-hidden="true" />}>
                  Achtung: Wird dieses Gerät von einem anderen Gerät abgelöst oder
                  als verloren gemeldet, löscht es sich endgültig. Das lässt sich
                  danach nicht rückgängig machen.
                </NoticeBox>
              )}
            </div>
          </CollapsibleSection>

        </div>
      </div>
    </div>
  );
}
