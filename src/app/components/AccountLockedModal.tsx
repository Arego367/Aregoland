import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Lock, ShieldCheck, Phone } from "lucide-react";
import { getEudiHash } from "@/app/auth/identity";
import Button from "./Button";

/**
 * Selbst-Lock-Modal (Aufgabe 1070 Sub f; 585ah: Trigger neu in
 * SecuritySettingsTab → „Gerät jetzt sperren").
 *
 * Wird über das `aregoland_self_lock`-localStorage-Flag ausgelöst (gesetzt vom
 * Notknopf im Sicherheit-Tab) und blockiert die ganze App, bis der Nutzer
 * seinen EUDI-Hash lokal bestätigt. Vergleich passiert clientseitig — der Hash
 * wird nicht an den Server gesendet.
 *
 * Privacy: kein Persistenz-Effekt. Lock wird nach erfolgreicher Bestätigung
 * sofort entfernt; Identitätsdaten bleiben unverändert lokal liegen.
 */
interface Props {
  onUnlock: () => void;
  onOpenEmergencyContacts: () => void;
}

export const SELF_LOCK_KEY = "aregoland_self_lock";

export function setSelfLock(): void {
  localStorage.setItem(SELF_LOCK_KEY, new Date().toISOString());
}

export function clearSelfLock(): void {
  localStorage.removeItem(SELF_LOCK_KEY);
}

export function isSelfLocked(): boolean {
  return localStorage.getItem(SELF_LOCK_KEY) !== null;
}

export default function AccountLockedModal({ onUnlock, onOpenEmergencyContacts }: Props) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const tryUnlock = () => {
    const stored = getEudiHash();
    if (!stored) {
      setError(t('settings.accountLockedNoHash'));
      return;
    }
    if (input.trim() !== stored) {
      setError(t('settings.accountLockedHashMismatch'));
      return;
    }
    clearSelfLock();
    onUnlock();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-background flex items-center justify-center safe-area">
      <div className="bg-background border border-warning/30 rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="bg-warning-soft p-2 rounded-lg text-warning">
            <Lock size={22} aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-fg">{t('settings.accountLockedTitle')}</h2>
        </div>
        <p className="text-sm text-fg-muted mb-2 leading-relaxed">
          {t('settings.accountLockedBody')}
        </p>
        <p className="text-xs text-fg-muted mb-4 leading-relaxed">
          {t('settings.accountLockedHint')}
        </p>
        <input aria-label={t('settings.accountLockedHashLabel')}
          type="text"
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(null); }}
          placeholder={t('settings.accountLockedHashLabel')}
          autoFocus
          className="w-full px-3 py-2 bg-background border border-line rounded-lg text-sm text-fg placeholder:text-fg-muted focus:outline-none focus:ring-1 focus:ring-warning mb-3"
        />
        {error && <p role="alert" className="text-sm text-danger mb-3">{error}</p>}
        <div className="flex gap-2">
          <Button
            onClick={tryUnlock}
            disabled={!input.trim()}
            className="flex-1 bg-warning hover:bg-warning disabled:bg-warning disabled:opacity-40 focus-visible:ring-warning"
          >
            <ShieldCheck size={14} aria-hidden="true" /> {t('settings.accountLockedUnlockBtn')}
          </Button>
          <Button
            variant="danger"
            onClick={onOpenEmergencyContacts}
            className="flex-1"
            title={t('settings.accountLockedEmergencyTitle')}
          >
            <Phone size={14} aria-hidden="true" /> {t('settings.accountLockedEmergencyBtn')}
          </Button>
        </div>
      </div>
    </div>
  );
}
