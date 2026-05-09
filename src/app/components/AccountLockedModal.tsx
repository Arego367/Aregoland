import { useState } from "react";
import { Lock, ShieldCheck, Phone } from "lucide-react";
import { getEudiHash } from "@/app/auth/identity";

/**
 * Selbst-Lock-Modal (Aufgabe 1070, Sub f).
 *
 * Wird vom IntrusionAlertBanner via `aregoland_self_lock`-localStorage-Flag
 * ausgelöst und blockiert die ganze App, bis der Nutzer seinen EUDI-Hash
 * lokal bestätigt. Vergleich passiert clientseitig — der Hash wird nicht
 * an den Server gesendet (entspricht der Sub-d-Unhide-Logik).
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
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const tryUnlock = () => {
    const stored = getEudiHash();
    if (!stored) {
      setError("Auf diesem Gerät ist kein EUDI-Hash hinterlegt — bitte über die EUDI-Wiederherstellung wieder reinkommen.");
      return;
    }
    if (input.trim() !== stored) {
      setError("EUDI-Hash stimmt nicht überein.");
      return;
    }
    clearSelfLock();
    onUnlock();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-gray-950 flex items-center justify-center p-4">
      <div className="bg-gray-900 border border-amber-500/40 rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="bg-amber-500/20 p-2 rounded-lg text-amber-400">
            <Lock size={22} />
          </div>
          <h2 className="text-lg font-bold text-white">Konto gesperrt</h2>
        </div>
        <p className="text-sm text-gray-400 mb-2 leading-relaxed">
          Du hast diese Aregoland-Identität wegen eines Übernahme-Versuchs auf diesem Gerät gesperrt. Zur Reaktivierung bitte deinen EUDI-Hash eingeben — der Vergleich passiert lokal, nichts wird an den Server gesendet.
        </p>
        <p className="text-xs text-gray-500 mb-4 leading-relaxed">
          Solange das Konto gesperrt ist, kann niemand auf deine Daten zugreifen — auch du selbst nicht, ohne EUDI-Wallet.
        </p>
        <input
          type="text"
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(null); }}
          placeholder="EUDI-Hash"
          autoFocus
          className="w-full px-3 py-2 bg-gray-950 border border-gray-700 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-amber-500 mb-3"
        />
        {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
        <div className="flex gap-2">
          <button
            onClick={tryUnlock}
            disabled={!input.trim()}
            className="flex-1 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-medium py-3 rounded-xl flex items-center justify-center gap-2"
          >
            <ShieldCheck size={14} /> Konto entsperren
          </button>
          <button
            onClick={onOpenEmergencyContacts}
            className="flex-1 bg-red-600 hover:bg-red-500 text-white font-medium py-3 rounded-xl flex items-center justify-center gap-2"
            title="Notfall-Anlaufstellen aus dem Hilfe-Bereich"
          >
            <Phone size={14} /> Notfall
          </button>
        </div>
      </div>
    </div>
  );
}
