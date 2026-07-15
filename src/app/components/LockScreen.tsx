import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Lock, Fingerprint, Delete, ShieldCheck, ArrowLeft } from "lucide-react";
import {
  isPinEnabled,
  isBiometricEnabled,
  verifyPin,
  verifyBiometric,
  PIN_MIN_DIGITS,
} from "@/app/auth/app-lock";
import { recoverAppLockByEudiHash } from "@/app/auth/app-lock-recovery";
import Button from "./Button";

/**
 * App-Sperre-Bildschirm (Aufgabe 1258 Sub c).
 *
 * Blockiert die App nach Cold-Start, solange eine Sperre aktiv ist. Zeigt
 * Biometrie-Button (sofern eingeschaltet) und ein Ziffern-Pad für die PIN
 * (sofern eingeschaltet). Erfolgreiche Entsperrung ruft `onUnlock()`.
 *
 * Alle sichtbaren Texte und aria-Labels liegen unter i18n `appLock.*`.
 */
interface Props {
  onUnlock: () => void;
}

export default function LockScreen({ onUnlock }: Props) {
  const { t } = useTranslation();
  const pinEnabled = isPinEnabled();
  const bioEnabled = isBiometricEnabled();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bioAutoTried = useRef(false);

  // Aufgabe 316b: Wiederherstellungs-Pfad für Aussperrer (PIN vergessen, keine
  // Biometrie). Eigentümer-Nachweis über den EUDI-Hash hebt die Sperre auf.
  const [recovery, setRecovery] = useState(false);
  const [recoveryHash, setRecoveryHash] = useState("");
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const tryBiometric = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const ok = await verifyBiometric();
    setBusy(false);
    if (ok) {
      onUnlock();
    } else {
      setError(t("appLock.biometricFailed"));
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
      onUnlock();
    } else {
      setError(t("appLock.wrongPin"));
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
      setError(t("appLock.pinTooShort", { count: PIN_MIN_DIGITS }));
      return;
    }
    void submitPin(pin);
  };

  const submitRecovery = async () => {
    if (recoveryBusy) return;
    if (!recoveryHash.trim()) return;
    setRecoveryBusy(true);
    setRecoveryError(null);
    const result = await recoverAppLockByEudiHash(recoveryHash);
    setRecoveryBusy(false);
    if (result === "ok") {
      onUnlock();
      return;
    }
    if (result === "not_found") {
      setRecoveryError(t("appLock.recoveryNotFound"));
    } else if (result === "wrong_account") {
      setRecoveryError(t("appLock.recoveryWrongAccount"));
    } else {
      setRecoveryError(t("appLock.recoveryError"));
    }
  };

  const openRecovery = () => {
    setRecovery(true);
    setRecoveryHash("");
    setRecoveryError(null);
  };

  const closeRecovery = () => {
    setRecovery(false);
    setRecoveryHash("");
    setRecoveryError(null);
  };

  const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  if (recovery) {
    return (
      <div
        className="fixed inset-0 z-[80] bg-background flex items-center justify-center safe-area"
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-lock-recovery-title"
      >
        <div className="bg-background border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl">
          <div className="flex flex-col items-center text-center mb-5">
            <div className="bg-accent-soft p-3 rounded-2xl text-accent mb-3" aria-hidden="true">
              <ShieldCheck size={26} />
            </div>
            <h2 id="app-lock-recovery-title" className="text-lg font-bold text-fg">
              {t("appLock.recoveryTitle")}
            </h2>
            <p className="text-sm text-fg-muted mt-1">
              {t("appLock.recoveryBody")}
            </p>
          </div>

          <label htmlFor="app-lock-recovery-hash" className="block text-sm font-medium text-fg-muted mb-1">
            {t("appLock.recoveryHashLabel")}
          </label>
          <input
            id="app-lock-recovery-hash"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={recoveryHash}
            onChange={(e) => {
              setRecoveryHash(e.target.value);
              setRecoveryError(null);
            }}
            disabled={recoveryBusy}
            placeholder={t("appLock.recoveryHashPlaceholder")}
            className="w-full bg-surface border border-line rounded-lg px-3 py-2 mb-3 min-h-[44px] text-sm placeholder:text-fg-muted focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          />

          {recoveryError && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {recoveryError}
            </p>
          )}

          <Button
            onClick={() => void submitRecovery()}
            disabled={recoveryBusy || !recoveryHash.trim()}
            block
          >
            <ShieldCheck size={18} aria-hidden="true" />
            <span>{recoveryBusy ? t("appLock.recoveryChecking") : t("appLock.recoverySubmit")}</span>
          </Button>

          <Button
            variant="ghost"
            onClick={closeRecovery}
            disabled={recoveryBusy}
            block
            className="mt-2"
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{t("appLock.recoveryBack")}</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[80] bg-background flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-lock-title"
    >
      <div className="bg-background border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="bg-accent-soft p-3 rounded-2xl text-accent mb-3" aria-hidden="true">
            <Lock size={26} />
          </div>
          <h2 id="app-lock-title" className="text-lg font-bold text-fg">
            {t("appLock.title")}
          </h2>
          <p className="text-sm text-fg-muted mt-1">
            {t("appLock.subtitle")}
          </p>
        </div>

        {bioEnabled && (
          <Button
            onClick={tryBiometric}
            disabled={busy}
            block
            className="mb-4"
            aria-label={t("appLock.unlockBiometric")}
          >
            <Fingerprint size={20} aria-hidden="true" />
            <span>{t("appLock.unlockBiometric")}</span>
          </Button>
        )}

        {pinEnabled && (
          <>
            {bioEnabled && (
              <div className="my-3 text-center text-xs text-fg-muted">{t("appLock.orEnterPin")}</div>
            )}
            <div
              className="flex justify-center gap-2 mb-3"
              role="status"
              aria-live="polite"
              aria-label={t("appLock.pinInputAria", { count: pin.length })}
            >
              {Array.from({ length: Math.max(pin.length, PIN_MIN_DIGITS) }).map((_, i) => (
                <span
                  key={i}
                  className={`w-3 h-3 rounded-full ${i < pin.length ? "bg-accent" : "bg-surface-2"}`}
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
                  aria-label={t("appLock.digitAria", { digit: d })}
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
                aria-label={t("appLock.digitAria", { digit: "0" })}
              >
                0
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={removeDigit}
                disabled={busy || pin.length === 0}
                aria-label={t("appLock.deleteDigitAria")}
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
              {t("appLock.unlock")}
            </Button>
          </>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 text-sm text-danger text-center"
          >
            {error}
          </p>
        )}

        <Button
          variant="ghost"
          size="sm"
          onClick={openRecovery}
          disabled={busy}
          block
          className="mt-4 text-fg-muted"
        >
          {t("appLock.lockedOut")}
        </Button>
      </div>
    </div>
  );
}
