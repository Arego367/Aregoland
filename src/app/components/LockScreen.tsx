import { useState, useEffect, useRef } from "react";
import { Lock, Fingerprint, Delete } from "lucide-react";
import {
  isPinEnabled,
  isBiometricEnabled,
  verifyPin,
  verifyBiometric,
  markUnlocked,
  PIN_MIN_DIGITS,
} from "@/app/auth/app-lock";
import Button from "./Button";

/**
 * App-Sperre-Bildschirm (Aufgabe 1258 Sub c).
 *
 * Blockiert die App nach Cold-Start, solange eine Sperre aktiv ist. Zeigt
 * Biometrie-Button (sofern eingeschaltet) und ein Ziffern-Pad für die PIN
 * (sofern eingeschaltet). Erfolgreiche Entsperrung ruft `onUnlock()`.
 */
interface Props {
  onUnlock: () => void;
}

export default function LockScreen({ onUnlock }: Props) {
  const pinEnabled = isPinEnabled();
  const bioEnabled = isBiometricEnabled();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bioAutoTried = useRef(false);

  const tryBiometric = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const ok = await verifyBiometric();
    setBusy(false);
    if (ok) {
      onUnlock();
    } else {
      setError("Biometrie konnte nicht bestätigt werden.");
    }
  };

  useEffect(() => {
    if (bioEnabled && !bioAutoTried.current) {
      bioAutoTried.current = true;
      tryBiometric();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitPin = async (candidate: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const ok = await verifyPin(candidate);
    setBusy(false);
    if (ok) {
      markUnlocked();
      onUnlock();
    } else {
      setError("Falsche PIN.");
      setPin("");
    }
  };

  const appendDigit = (d: string) => {
    if (busy) return;
    setError(null);
    setPin((cur) => {
      const next = (cur + d).slice(0, 12);
      return next;
    });
  };

  const removeDigit = () => {
    if (busy) return;
    setError(null);
    setPin((cur) => cur.slice(0, -1));
  };

  const onPinSubmit = () => {
    if (pin.length < PIN_MIN_DIGITS) {
      setError(`PIN braucht mindestens ${PIN_MIN_DIGITS} Ziffern.`);
      return;
    }
    void submitPin(pin);
  };

  const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  return (
    <div
      className="fixed inset-0 z-[80] bg-gray-950 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-lock-title"
    >
      <div className="bg-gray-900 border border-gray-700/60 rounded-2xl p-6 w-full max-w-sm shadow-2xl">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="bg-blue-500/20 p-3 rounded-2xl text-blue-400 mb-3" aria-hidden="true">
            <Lock size={26} />
          </div>
          <h2 id="app-lock-title" className="text-lg font-bold text-white">
            App gesperrt
          </h2>
          <p className="text-sm text-gray-400 mt-1">
            Bestätige dich, um Aregoland zu öffnen.
          </p>
        </div>

        {bioEnabled && (
          <Button
            onClick={tryBiometric}
            disabled={busy}
            block
            className="mb-4"
            aria-label="Mit Biometrie entsperren"
          >
            <Fingerprint size={20} aria-hidden="true" />
            <span>Mit Biometrie entsperren</span>
          </Button>
        )}

        {pinEnabled && (
          <>
            {bioEnabled && (
              <div className="my-3 text-center text-xs text-gray-500">oder PIN eingeben</div>
            )}
            <div
              className="flex justify-center gap-2 mb-3"
              role="status"
              aria-live="polite"
              aria-label={`PIN-Eingabe, ${pin.length} Ziffern eingegeben`}
            >
              {Array.from({ length: Math.max(pin.length, PIN_MIN_DIGITS) }).map((_, i) => (
                <span
                  key={i}
                  className={`w-3 h-3 rounded-full ${i < pin.length ? "bg-blue-400" : "bg-gray-700"}`}
                  aria-hidden="true"
                />
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {digits.map((d) => (
                <Button
                  key={d}
                  variant="secondary"
                  size="lg"
                  onClick={() => appendDigit(d)}
                  disabled={busy}
                  className="text-xl"
                  aria-label={`Ziffer ${d}`}
                >
                  {d}
                </Button>
              ))}
              <div />
              <Button
                variant="secondary"
                size="lg"
                onClick={() => appendDigit("0")}
                disabled={busy}
                className="text-xl"
                aria-label="Ziffer 0"
              >
                0
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={removeDigit}
                disabled={busy || pin.length === 0}
                aria-label="Letzte Ziffer löschen"
              >
                <Delete size={20} aria-hidden="true" />
              </Button>
            </div>

            <Button
              onClick={onPinSubmit}
              disabled={busy || pin.length < PIN_MIN_DIGITS}
              block
              className="mt-4"
            >
              Entsperren
            </Button>
          </>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 text-sm text-red-400 text-center"
          >
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
