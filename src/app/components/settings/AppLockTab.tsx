import { useEffect, useState } from "react";
import { Lock, Fingerprint, KeyRound, Check, AlertCircle } from "lucide-react";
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
} from "@/app/auth/app-lock";
import AppHeader from "../AppHeader";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import { useTranslation } from "react-i18next";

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
 * PIN-Setup-Modal über AppDialog/CenteredDialog (Welle 4b, 1358) — vorher
 * eigene Motion-Animation auf z-[60], jetzt zentrale Tokens.
 */
interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function AppLockTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: Props) {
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
  const [savedToast, setSavedToast] = useState<string | null>(null);
  // Struktur A: Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<"bio" | "pin" | null>(null);
  const toggleSection = (key: "bio" | "pin") =>
    setOpenSection((cur) => (cur === key ? null : key));

  const webAuthnSupported = canUseBiometric();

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
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title="App-Sperre"
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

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

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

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
            isOpen={openSection === "bio"}
            onToggle={() => toggleSection("bio")}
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
            isOpen={openSection === "pin"}
            onToggle={() => toggleSection("pin")}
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

        </div>
      </div>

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
    </div>
  );
}
