import { useEffect, useState } from "react";
import { Lock, Fingerprint, KeyRound, Check, AlertCircle, Timer } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { CenteredDialog, DialogTitle, DialogDescription } from "@/app/components/ui/AppDialog";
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

/**
 * App-Sperre-Einstellungen (Aufgabe 1258 Sub c).
 *
 * Opt-in für Biometrie und/oder PIN. Beide Faktoren unabhängig — wer nur
 * PIN will, kann nur PIN, wer nur Touch ID will, kann nur Touch ID. Solange
 * mindestens ein Faktor aktiv ist, fragt die App beim Cold-Start.
 *
 * Struktur A (0 App Modul.md 0.1.5, Aufgabe 510b): zwei `CollapsibleSection
 * variant="card"` (Biometrie/blau, PIN/amber) mit `SectionTile`, je ein
 * `SettingRow` für den Schalter, Fehler als `NoticeBox`. Referenz ist die
 * Menschen-Einstellungsseite.
 *
 * Aufgabe 514a: Die App-Sperre war eine eigene Top-Level-Seite (AppLockTab)
 * und ist nun unter App-Einstellungen (AppSettingsTab) einsortiert — sie wirkt
 * auf die ganze App auf diesem Gerät, gehört also zu den App-weiten Sachen.
 * Exportiert als `AppLockSettingsSections({ openSection, onToggle })`, die sich
 * den Akkordeon-Zustand der App-Einstellungsseite teilen (nur eine Karte offen,
 * Schlüssel `appLockBio`/`appLockPin`, app-weit eindeutig). Vorbild ist 513b
 * (`ThemeSettingsSections`). PIN-Setup-Modal über AppDialog/CenteredDialog.
 */
interface AppLockSettingsSectionsProps {
  // Geteilter Akkordeon-Zustand der App-Einstellungsseite — app-weit ist immer
  // nur eine Karte gleichzeitig offen (Struktur A).
  openSection: string | null;
  onToggle: (key: string) => void;
}

export function AppLockSettingsSections({ openSection, onToggle }: AppLockSettingsSectionsProps) {
  const [bioOn, setBioOn] = useState(() => isBiometricEnabled());
  const [pinOn, setPinOn] = useState(() => isPinEnabled());
  const [platformAvail, setPlatformAvail] = useState(false);
  const [pinSetupOpen, setPinSetupOpen] = useState(false);
  const [pinValue, setPinValue] = useState("");
  const [pinValue2, setPinValue2] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [bioError, setBioError] = useState<string | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [auto, setAuto] = useState<AutoLockSettings>(() => getAutoLockSettings());

  const webAuthnSupported = canUseBiometric();
  // Auto-Sperre wirkt nur, wenn überhaupt ein Faktor (PIN/Biometrie) aktiv ist.
  const lockConfigured = bioOn || pinOn;

  const updateAuto = (next: AutoLockSettings) => {
    setAuto(next);
    setAutoLockSettings(next);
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

  useEffect(() => {
    if (!savedToast) return;
    const t = setTimeout(() => setSavedToast(null), 2400);
    return () => clearTimeout(t);
  }, [savedToast]);

  const toggleBiometric = async () => {
    setBioError(null);
    if (bioOn) {
      disableBiometric();
      setBioOn(false);
      setSavedToast("Biometrie ausgeschaltet.");
      return;
    }
    if (!webAuthnSupported || !platformAvail) {
      setBioError("Dein Gerät unterstützt keine Biometrie für die App-Sperre.");
      return;
    }
    setBioBusy(true);
    try {
      const me = loadIdentity();
      await enableBiometric({
        userName: me?.deviceId ?? "aregoland-user",
        displayName: me?.displayName ?? "Aregoland",
      });
      setBioOn(true);
      setSavedToast("Biometrie eingeschaltet.");
    } catch (e: any) {
      const code = e?.message ?? "";
      if (code === "biometric_cancelled") {
        setBioError("Abgebrochen — die Biometrie blieb aus.");
      } else if (code === "biometric_unavailable") {
        setBioError("Dein Gerät unterstützt keine Biometrie für die App-Sperre.");
      } else {
        setBioError("Biometrie konnte nicht eingerichtet werden.");
      }
    } finally {
      setBioBusy(false);
    }
  };

  const togglePin = () => {
    setPinError(null);
    if (pinOn) {
      disablePin();
      setPinOn(false);
      setSavedToast("PIN ausgeschaltet.");
      return;
    }
    setPinValue("");
    setPinValue2("");
    setPinSetupOpen(true);
  };

  const savePin = async () => {
    setPinError(null);
    if (!isValidPinFormat(pinValue)) {
      setPinError(`PIN braucht mindestens ${PIN_MIN_DIGITS} Ziffern (nur Zahlen).`);
      return;
    }
    if (pinValue !== pinValue2) {
      setPinError("Die beiden PINs stimmen nicht überein.");
      return;
    }
    try {
      await enablePin(pinValue);
      setPinOn(true);
      setPinSetupOpen(false);
      setPinValue("");
      setPinValue2("");
      setSavedToast("PIN eingeschaltet.");
    } catch {
      setPinError("PIN konnte nicht gespeichert werden.");
    }
  };

  return (
    <>
      {/* Struktur A: Bestätigungs-Toast (app-weites Muster, wie Menschen). */}
      <AnimatePresence>
        {savedToast && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 bg-accent text-accent-fg px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium"
          >
            <Check size={16} aria-hidden="true" />
            {savedToast}
          </motion.div>
        )}
      </AnimatePresence>

      <NoticeBox tone="info" icon={<Lock size={16} aria-hidden="true" />}>
        Standardmäßig fragt Aregoland niemanden — die App geht direkt rein. Wer eine
        zusätzliche Hürde will, kann hier Biometrie oder eine PIN einschalten. Beide
        Faktoren sind freiwillig und nur auf diesem Gerät aktiv.
      </NoticeBox>

      {/* Biometrie */}
      <CollapsibleSection
        variant="card"
        title="Biometrie"
        leading={<SectionTile icon={Fingerprint} tone="blue" />}
        isOpen={openSection === "appLockBio"}
        onToggle={() => onToggle("appLockBio")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">
            Touch ID, Face ID, Windows Hello oder Android-Biometrie. Funktioniert nur,
            wenn dein Gerät das anbietet.
          </p>
          <SettingRow
            title="App mit Biometrie sperren"
            checked={bioOn}
            onChange={() => void toggleBiometric()}
            disabled={bioBusy || (!bioOn && (!webAuthnSupported || !platformAvail))}
          />
          {!webAuthnSupported && (
            <NoticeBox tone="info" icon={<AlertCircle size={14} aria-hidden="true" />}>
              Dein Browser unterstützt keine Biometrie-Bestätigung.
            </NoticeBox>
          )}
          {webAuthnSupported && !platformAvail && (
            <NoticeBox tone="info" icon={<AlertCircle size={14} aria-hidden="true" />}>
              Auf diesem Gerät steht keine eingebaute Biometrie zur Verfügung.
            </NoticeBox>
          )}
          {bioError && (
            <NoticeBox tone="danger" icon={<AlertCircle size={14} aria-hidden="true" />}>
              {bioError}
            </NoticeBox>
          )}
        </div>
      </CollapsibleSection>

      {/* PIN */}
      <CollapsibleSection
        variant="card"
        title="PIN"
        leading={<SectionTile icon={KeyRound} tone="amber" />}
        isOpen={openSection === "appLockPin"}
        onToggle={() => onToggle("appLockPin")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">
            Mindestens {PIN_MIN_DIGITS} Ziffern. Wird auf deinem Gerät verschlüsselt
            gespeichert (PBKDF2-Hash, kein Klartext).
          </p>
          <SettingRow
            title="App mit PIN sperren"
            checked={pinOn}
            onChange={() => togglePin()}
          />
        </div>
      </CollapsibleSection>

      {/* Automatische Sperre (574d Schalter 3) */}
      <CollapsibleSection
        variant="card"
        title="Automatische Sperre"
        leading={<SectionTile icon={Timer} tone="violet" />}
        isOpen={openSection === "appLockAuto"}
        onToggle={() => onToggle("appLockAuto")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">
            Sperrt die App von selbst wieder — nach einer Zeit ohne Nutzung oder
            sobald du sie in den Hintergrund schiebst. Greift nur, wenn oben
            Biometrie oder PIN eingeschaltet ist.
          </p>
          {!lockConfigured && (
            <NoticeBox tone="info" icon={<AlertCircle size={14} aria-hidden="true" />}>
              Schalte zuerst Biometrie oder eine PIN ein — sonst gibt es nichts,
              wonach automatisch gefragt werden könnte.
            </NoticeBox>
          )}
          <SettingRow
            title="Nach Inaktivität sperren"
            description="Nach der eingestellten Zeit ohne Tippen oder Wischen fragt die App erneut."
            checked={auto.idleEnabled}
            onChange={(next) => updateAuto({ ...auto, idleEnabled: next })}
            disabled={!lockConfigured}
          />
          {auto.idleEnabled && lockConfigured && (
            <div className="ps-1">
              <label className="block text-xs text-fg-muted mb-1" htmlFor="autoLockIdle">
                Zeit ohne Nutzung
              </label>
              <DurationInput
                id="autoLockIdle"
                ariaLabel="Zeit ohne Nutzung bis zur Sperre"
                valueMs={auto.idleMs}
                minMs={AUTO_LOCK_MIN_IDLE_MS}
                maxMs={AUTO_LOCK_MAX_IDLE_MS}
                onChange={(ms) => updateAuto({ ...auto, idleMs: ms })}
              />
            </div>
          )}
          <SettingRow
            title="Im Hintergrund sofort sperren"
            description="Sobald du die App verlässt, ist sie beim Zurückkommen gesperrt."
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
          PIN vergeben
        </DialogTitle>
        <DialogDescription className="text-sm text-fg-muted mb-4">
          Mindestens {PIN_MIN_DIGITS} Ziffern. Diese PIN brauchst du in Zukunft
          beim Start der App.
        </DialogDescription>

        <label htmlFor="pin1" className="block text-sm font-medium mb-1 text-fg">
          PIN
        </label>
        <input
          id="pin1"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="new-password"
          value={pinValue}
          onChange={(e) => {
            const onlyDigits = e.target.value.replace(/\D/g, "").slice(0, 12);
            setPinValue(onlyDigits);
            setPinError(null);
          }}
          className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 mb-3 text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none min-h-[44px] text-lg tracking-widest"
        />

        <label htmlFor="pin2" className="block text-sm font-medium mb-1 text-fg">
          PIN wiederholen
        </label>
        <input
          id="pin2"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="new-password"
          value={pinValue2}
          onChange={(e) => {
            const onlyDigits = e.target.value.replace(/\D/g, "").slice(0, 12);
            setPinValue2(onlyDigits);
            setPinError(null);
          }}
          className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 mb-2 text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none min-h-[44px] text-lg tracking-widest"
        />

        {pinError && (
          <p role="alert" className="text-sm text-danger mb-3">
            {pinError}
          </p>
        )}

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
            Abbrechen
          </Button>
          <Button onClick={() => void savePin()} className="flex-1">
            Speichern
          </Button>
        </div>
      </CenteredDialog>
    </>
  );
}
