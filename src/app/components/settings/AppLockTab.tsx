import { useEffect, useState } from "react";
import { ArrowLeft, Lock, Fingerprint, KeyRound, Check, AlertCircle } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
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
import SettingsHeaderActions from "./SettingsHeaderActions";

/**
 * App-Sperre-Einstellungen (Aufgabe 1258 Sub c).
 *
 * Opt-in für Biometrie und/oder PIN. Beide Faktoren unabhängig — wer nur
 * PIN will, kann nur PIN, wer nur Touch ID will, kann nur Touch ID. Solange
 * mindestens ein Faktor aktiv ist, fragt die App beim Cold-Start.
 */
interface Props {
  onBack: () => void;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

export default function AppLockTab({ onBack, onOpenProfile, onOpenSearch }: Props) {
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
        userName: me?.aregolandId ?? "aregoland-user",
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
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      transition={{ duration: 0.18 }}
      className="min-h-screen bg-gray-950 text-white"
    >
      <div className="sticky top-0 z-10 bg-gray-950/90 backdrop-blur border-b border-gray-800">
        <div className="flex items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Zurück"
            className="p-2 -ml-2 rounded-lg hover:bg-gray-800 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <h1 className="text-lg font-bold flex-1 truncate">App-Sperre</h1>
          <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
        </div>
      </div>

      <div className="px-4 py-4 max-w-xl mx-auto space-y-4">
        <div className="bg-gray-800/60 border border-gray-700/50 rounded-2xl p-4">
          <div className="flex items-start gap-3">
            <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400 mt-0.5" aria-hidden="true">
              <Lock size={20} />
            </div>
            <p className="text-sm text-gray-300 leading-relaxed">
              Standardmäßig fragt Aregoland niemanden — die App geht direkt rein. Wer eine
              zusätzliche Hürde will, kann hier Biometrie oder eine PIN einschalten. Beide
              Faktoren sind freiwillig und nur auf diesem Gerät aktiv.
            </p>
          </div>
        </div>

        <div className="bg-gray-800/50 border border-gray-700/50 rounded-2xl overflow-hidden">
          {/* Biometrie */}
          <div className="p-4 border-b border-gray-700/50">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400 mt-0.5" aria-hidden="true">
                  <Fingerprint size={20} />
                </div>
                <div>
                  <div className="font-medium">Biometrie</div>
                  <div className="text-sm text-gray-400 mt-0.5">
                    Touch ID, Face ID, Windows Hello oder Android-Biometrie. Funktioniert
                    nur, wenn dein Gerät das anbietet.
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={bioOn}
                aria-label={bioOn ? "Biometrie ausschalten" : "Biometrie einschalten"}
                disabled={bioBusy || (!bioOn && (!webAuthnSupported || !platformAvail))}
                onClick={toggleBiometric}
                className={`relative inline-flex items-center w-12 h-7 rounded-full transition-colors min-w-[44px] focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none disabled:opacity-50 ${
                  bioOn ? "bg-blue-500" : "bg-gray-700"
                }`}
              >
                <span
                  className={`inline-block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                    bioOn ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
            {!webAuthnSupported && (
              <p className="text-xs text-gray-500 mt-2 flex items-start gap-1">
                <AlertCircle size={14} aria-hidden="true" className="mt-0.5 flex-shrink-0" />
                Dein Browser unterstützt keine Biometrie-Bestätigung.
              </p>
            )}
            {webAuthnSupported && !platformAvail && (
              <p className="text-xs text-gray-500 mt-2 flex items-start gap-1">
                <AlertCircle size={14} aria-hidden="true" className="mt-0.5 flex-shrink-0" />
                Auf diesem Gerät steht keine eingebaute Biometrie zur Verfügung.
              </p>
            )}
            {bioError && (
              <p role="alert" className="text-xs text-red-400 mt-2">
                {bioError}
              </p>
            )}
          </div>

          {/* PIN */}
          <div className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="bg-amber-500/20 p-2 rounded-lg text-amber-400 mt-0.5" aria-hidden="true">
                  <KeyRound size={20} />
                </div>
                <div>
                  <div className="font-medium">PIN</div>
                  <div className="text-sm text-gray-400 mt-0.5">
                    Mindestens {PIN_MIN_DIGITS} Ziffern. Wird auf deinem Gerät verschlüsselt
                    gespeichert (PBKDF2-Hash, kein Klartext).
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={pinOn}
                aria-label={pinOn ? "PIN ausschalten" : "PIN einschalten"}
                onClick={togglePin}
                className={`relative inline-flex items-center w-12 h-7 rounded-full transition-colors min-w-[44px] focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none ${
                  pinOn ? "bg-blue-500" : "bg-gray-700"
                }`}
              >
                <span
                  className={`inline-block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                    pinOn ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        <AnimatePresence>
          {savedToast && (
            <motion.div
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="bg-green-600/20 border border-green-500/40 text-green-200 rounded-xl px-4 py-2 text-sm flex items-center gap-2"
            >
              <Check size={16} aria-hidden="true" />
              <span>{savedToast}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {pinSetupOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pin-setup-title"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-gray-900 border border-gray-700 rounded-2xl p-6 w-full max-w-sm"
            >
              <h2 id="pin-setup-title" className="text-lg font-bold mb-1">
                PIN vergeben
              </h2>
              <p className="text-sm text-gray-400 mb-4">
                Mindestens {PIN_MIN_DIGITS} Ziffern. Diese PIN brauchst du in Zukunft
                beim Start der App.
              </p>

              <label htmlFor="pin1" className="block text-sm font-medium mb-1">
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
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 mb-3 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none min-h-[44px] text-lg tracking-widest"
              />

              <label htmlFor="pin2" className="block text-sm font-medium mb-1">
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
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 mb-2 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none min-h-[44px] text-lg tracking-widest"
              />

              {pinError && (
                <p role="alert" className="text-sm text-red-400 mb-3">
                  {pinError}
                </p>
              )}

              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setPinSetupOpen(false);
                    setPinValue("");
                    setPinValue2("");
                    setPinError(null);
                  }}
                  className="flex-1 px-4 py-2 bg-gray-800 hover:bg-gray-700 rounded-lg min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  onClick={() => void savePin()}
                  className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg font-medium min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-300 focus-visible:outline-none"
                >
                  Speichern
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
