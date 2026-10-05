import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Fingerprint, KeyRound, AlertCircle, Timer } from "lucide-react";
import { CenteredDialog, DialogTitle, DialogDescription } from "@/app/components/ui/AppDialog";
import InlineError from "../InlineError";
import { showAppToast } from "@/app/lib/app-toast";
import { loadIdentity } from "@/app/auth/identity";
import {
  canUseBiometric,
  disableBiometric,
  disablePin,
  enableBiometric,
  enablePin,
  isBiometricEnabled,
  isPinEnabled,
  isPlatformAuthenticatorAvailable,
  isValidPinFormat,
  PIN_MIN_DIGITS,
  getAutoLockSettings,
  setAutoLockSettings,
  AUTO_LOCK_MIN_IDLE_MS,
  AUTO_LOCK_MAX_IDLE_MS,
  type AutoLockSettings,
} from "@/app/auth/app-lock";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import DurationInput from "../DurationInput";
import TextField from "../TextField";

/**
 * App-Sperre-Einstellungen (Aufgabe 1258 Sub c).
 *
 * Opt-in für Biometrie und/oder PIN. Beide Faktoren unabhängig — wer nur
 * PIN will, kann nur PIN, wer nur Touch ID will, kann nur Touch ID. Solange
 * mindestens ein Faktor aktiv ist, fragt die App beim Cold-Start.
 *
 * Struktur A (0 App Module.md 0.1.5, Aufgabe 510b): zwei `CollapsibleSection
 * variant="card"` (Biometrie/blau, PIN/amber) mit `SectionTile`, je ein
 * `SettingRow` für den Schalter, Fehler als `NoticeBox`. Referenz ist die
 * Menschen-Einstellungsseite.
 *
 * Aufgabe 514a: Die App-Sperre war eine eigene Top-Level-Seite (AppLockTab) und
 * wurde als Kartengruppe eingehängt — exportiert als
 * `AppLockSettingsSections({ openSection, onToggle })`, die sich den Akkordeon-
 * Zustand der aufnehmenden Seite teilen (nur eine Karte offen, Schlüssel
 * `appLockBio`/`appLockPin`/`appLockAuto`, app-weit eindeutig). Vorbild ist 513b
 * (`ThemeSettingsSections`). PIN-Setup-Modal über AppDialog/CenteredDialog.
 *
 * Aufgabe 1011b: Aufnehmende Seite ist jetzt der Sicherheits-Bereich
 * (`SecuritySettingsTab`, Konto → Sicherheit), nicht mehr die App-Einstellungen
 * — PIN, Biometrie, Untätigkeits-Sperre, Verbindungs-Sperren und Selbst-Sperre
 * stehen dort zusammen. Ein Thema gehört nicht auf zwei Seiten verteilt.
 * Der Schlüssel-Hinweis (`settings.securityKey…`, gewählt nach dem gemessenen
 * Zustand des Geräte-Schlüssels) steht dort direkt über diesen Karten: er sagt,
 * was sie auf diesem Gerät wert sind.
 *
 * Alle sichtbaren Texte, Toasts und aria-Labels liegen unter i18n
 * `appLock.settings*` — nichts steht fest im Code. Das zählt hier so viel wie
 * beim `LockScreen` selbst: wer die Sperre nicht versteht, während er sie
 * einrichtet, sperrt sich damit aus.
 */
interface AppLockSettingsSectionsProps {
  // Geteilter Akkordeon-Zustand der App-Einstellungsseite — app-weit ist immer
  // nur eine Karte gleichzeitig offen (Struktur A).
  openSection: string | null;
  onToggle: (key: string) => void;
}

export function AppLockSettingsSections({ openSection, onToggle }: AppLockSettingsSectionsProps) {
  const { t } = useTranslation();
  const [bioOn, setBioOn] = useState(() => isBiometricEnabled());
  const [pinOn, setPinOn] = useState(() => isPinEnabled());
  const [platformAvail, setPlatformAvail] = useState(false);
  const [pinSetupOpen, setPinSetupOpen] = useState(false);
  const [pinValue, setPinValue] = useState("");
  const [pinValue2, setPinValue2] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [bioError, setBioError] = useState<string | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  const [auto, setAuto] = useState<AutoLockSettings>(() => getAutoLockSettings());

  const webAuthnSupported = canUseBiometric();
  // Auto-Sperre wirkt nur, wenn überhaupt ein Faktor (PIN/Biometrie) aktiv ist.
  const lockConfigured = bioOn || pinOn;

  const updateAuto = (next: AutoLockSettings) => {
    // 2941j: nur umlegen, was wirklich liegt (wie bei PIN/Biometrie, 1445).
    if (!setAutoLockSettings(next)) {
      showAppToast({ text: t("appLock.settingsSaveFailed"), type: "danger" });
      return;
    }
    setAuto(next);
  };

  useEffect(() => {
    let alive = true;
    void isPlatformAuthenticatorAvailable().then((ok) => {
      if (alive) setPlatformAvail(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const toggleBiometric = async () => {
    setBioError(null);
    if (bioOn) {
      // 1445: Nur umlegen, wenn es wirklich abgelegt wurde — sonst zeigte der
      // Schalter „aus" für eine Sperre, die beim nächsten Start noch fragt.
      if (!disableBiometric()) {
        setBioError(t("appLock.settingsSaveFailed"));
        return;
      }
      // Kein Erfolgs-Toast: der Schalter steht sichtbar um (0.1.56).
      setBioOn(false);
      return;
    }
    if (!webAuthnSupported || !platformAvail) {
      setBioError(t("appLock.settingsBioUnavailable"));
      return;
    }
    setBioBusy(true);
    try {
      const me = loadIdentity();
      await enableBiometric({
        userName: me?.deviceId ?? "aregoland-user",
        // 961: `||`, nicht `??` — ein Konto ohne Namen hat hier jetzt einen
        // LEEREN Anzeigenamen, und WebAuthn braucht an dieser Stelle einen
        // nicht-leeren Text (der Schlüsselbund zeigt ihn beim Entsperren).
        displayName: me?.displayName || "Aregoland",
      });
      setBioOn(true);
    } catch (e: any) {
      const code = e?.message ?? "";
      if (code === "biometric_cancelled") {
        setBioError(t("appLock.settingsBioCancelled"));
      } else if (code === "biometric_unavailable") {
        setBioError(t("appLock.settingsBioUnavailable"));
      } else {
        setBioError(t("appLock.settingsBioFailed"));
      }
    } finally {
      setBioBusy(false);
    }
  };

  const togglePin = () => {
    setPinError(null);
    if (pinOn) {
      // 1445: siehe toggleBiometric — „aus" nur, wenn es auch abgelegt ist.
      if (!disablePin()) {
        setPinError(t("appLock.settingsPinSaveFailed"));
        return;
      }
      // Kein Erfolgs-Toast: der Schalter steht sichtbar um (0.1.56).
      setPinOn(false);
      return;
    }
    setPinValue("");
    setPinValue2("");
    setPinSetupOpen(true);
  };

  const savePin = async () => {
    setPinError(null);
    if (!isValidPinFormat(pinValue)) {
      setPinError(t("appLock.settingsPinTooShort", { count: PIN_MIN_DIGITS }));
      return;
    }
    if (pinValue !== pinValue2) {
      setPinError(t("appLock.settingsPinMismatch"));
      return;
    }
    try {
      await enablePin(pinValue);
      setPinOn(true);
      setPinSetupOpen(false);
      setPinValue("");
      setPinValue2("");
    } catch {
      setPinError(t("appLock.settingsPinSaveFailed"));
    }
  };

  return (
    <>
      {/* Biometrie */}
      <CollapsibleSection
        variant="card"
        title={t("appLock.settingsBioTitle")}
        leading={<SectionTile icon={Fingerprint} tone="blue" />}
        isOpen={openSection === "appLockBio"}
        onToggle={() => onToggle("appLockBio")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("appLock.settingsBioIntro")}</p>
          <SettingRow
            title={t("appLock.settingsBioRow")}
            checked={bioOn}
            onChange={() => void toggleBiometric()}
            disabled={bioBusy || (!bioOn && (!webAuthnSupported || !platformAvail))}
          />
          {!webAuthnSupported && (
            <NoticeBox tone="info" icon={<AlertCircle size={14} aria-hidden="true" />}>
              {t("appLock.settingsBioNoWebAuthn")}
            </NoticeBox>
          )}
          {webAuthnSupported && !platformAvail && (
            <NoticeBox tone="info" icon={<AlertCircle size={14} aria-hidden="true" />}>
              {t("appLock.settingsBioNoPlatform")}
            </NoticeBox>
          )}
          {/* Die Absage zum Schalter — eine Form für alle Absagen der App
              (0.1.56); vorher eine getönte Gefahr-Box, die lauter war als die
              beiden Hinweis-Boxen darüber und dieselbe Aussage anders malte. */}
          {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
          <InlineError id="applock-bio-absage">{bioError}</InlineError>
        </div>
      </CollapsibleSection>

      {/* PIN */}
      <CollapsibleSection
        variant="card"
        title={t("appLock.settingsPinTitle")}
        leading={<SectionTile icon={KeyRound} tone="amber" />}
        isOpen={openSection === "appLockPin"}
        onToggle={() => onToggle("appLockPin")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">
            {t("appLock.settingsPinIntro", { count: PIN_MIN_DIGITS })}
          </p>
          <SettingRow
            title={t("appLock.settingsPinRow")}
            checked={pinOn}
            onChange={() => togglePin()}
          />
        </div>
      </CollapsibleSection>

      {/* Automatische Sperre (574d Schalter 3) */}
      <CollapsibleSection
        variant="card"
        title={t("appLock.settingsAutoTitle")}
        leading={<SectionTile icon={Timer} tone="violet" />}
        isOpen={openSection === "appLockAuto"}
        onToggle={() => onToggle("appLockAuto")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("appLock.settingsAutoIntro")}</p>
          {!lockConfigured && (
            <NoticeBox tone="info" icon={<AlertCircle size={14} aria-hidden="true" />}>
              {t("appLock.settingsAutoNeedsFactor")}
            </NoticeBox>
          )}
          <SettingRow
            title={t("appLock.settingsAutoIdleRow")}
            description={t("appLock.settingsAutoIdleRowDesc")}
            checked={auto.idleEnabled}
            onChange={(next) => updateAuto({ ...auto, idleEnabled: next })}
            disabled={!lockConfigured}
          />
          {auto.idleEnabled && lockConfigured && (
            <div className="ps-1">
              <label className="block text-xs text-fg-muted mb-1" htmlFor="autoLockIdle">
                {t("appLock.settingsAutoIdleLabel")}
              </label>
              <DurationInput
                id="autoLockIdle"
                ariaLabel={t("appLock.settingsAutoIdleAria")}
                valueMs={auto.idleMs}
                minMs={AUTO_LOCK_MIN_IDLE_MS}
                maxMs={AUTO_LOCK_MAX_IDLE_MS}
                onChange={(ms) => updateAuto({ ...auto, idleMs: ms })}
              />
            </div>
          )}
          <SettingRow
            title={t("appLock.settingsAutoBgRow")}
            description={t("appLock.settingsAutoBgRowDesc")}
            checked={auto.lockOnBackground}
            onChange={(next) => updateAuto({ ...auto, lockOnBackground: next })}
            disabled={!lockConfigured}
          />
        </div>
      </CollapsibleSection>

      <CenteredDialog
        open={pinSetupOpen}
        onClose={() => {
          setPinSetupOpen(false);
          setPinValue("");
          setPinValue2("");
          setPinError(null);
        }}
        size="sm"
      >
        <DialogTitle className="text-lg font-bold mb-1">
          {t("appLock.settingsPinDialogTitle")}
        </DialogTitle>
        <DialogDescription className="text-sm text-fg-muted mb-4">
          {t("appLock.settingsPinDialogBody", { count: PIN_MIN_DIGITS })}
        </DialogDescription>

        {/* PIN → Passwort-Form des Bausteins (0.1.37): der Augen-Schalter zum
            Anzeigen/Verbergen kommt von dort, ebenso die echte
            `label`-Verbindung. Der Fehler haengt am WIEDERHOLUNGS-Feld — dort
            faellt er auf (beide Felder leeren ihn beim Tippen). */}
        <TextField
          form="password"
          id="pin1"
          value={pinValue}
          onChange={(v) => {
            setPinValue(v.replace(/\D/g, "").slice(0, 12));
            setPinError(null);
          }}
          label={t("appLock.settingsPinLabel")}
          inputMode="numeric"
          autoComplete="new-password"
          className="mb-3"
        />

        <TextField
          form="password"
          id="pin2"
          value={pinValue2}
          onChange={(v) => {
            setPinValue2(v.replace(/\D/g, "").slice(0, 12));
            setPinError(null);
          }}
          label={t("appLock.settingsPinRepeatLabel")}
          inputMode="numeric"
          autoComplete="new-password"
          error={pinError ?? undefined}
          className="mb-3"
        />

        <div className="flex gap-2 mt-2">
          <Button
            variant="secondary"
            onClick={() => {
              setPinSetupOpen(false);
              setPinValue("");
              setPinValue2("");
              setPinError(null);
            }}
            className="flex-1"
          >
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void savePin()} className="flex-1">
            {t("common.save")}
          </Button>
        </div>
      </CenteredDialog>
    </>
  );
}
