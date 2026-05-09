import { useEffect, useState } from "react";
import { ShieldAlert, X, Lock, Phone } from "lucide-react";

/**
 * Intrusion-Alert-Banner (Aufgabe 1070, Sub f).
 *
 * Lauscht auf 'aregoland-intrusion-alert'-CustomEvents (gefeuert vom WS-Listener
 * in App.tsx, sobald der Server einen `intrusion_alert` pusht).
 *
 * Privacy: das Event wird nicht persistiert. Der Banner verschwindet beim
 * Schließen oder bei Page-Reload — passend zur Server-Garantie „kein Log".
 */

interface IntrusionAlert {
  targetAregolandId: string | null;
  timestamp: string;
  reason: string;
  ip: string | null;
  userAgent: string | null;
}

interface Props {
  onSelfLock: () => void;
  onOpenEmergencyContacts: () => void;
}

function describeIp(ip: string | null): string {
  if (!ip) return "unbekannte Quelle";
  // IPv4-mapped IPv6 wie "::ffff:1.2.3.4" säubern
  if (ip.startsWith("::ffff:")) ip = ip.slice("::ffff:".length);
  return ip;
}

function formatTime(ts: string): string {
  try {
    const d = new Date(ts);
    return d.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
  } catch { return ts; }
}

export default function IntrusionAlertBanner({ onSelfLock, onOpenEmergencyContacts }: Props) {
  const [alert, setAlert] = useState<IntrusionAlert | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<IntrusionAlert>).detail;
      if (detail) setAlert(detail);
    };
    window.addEventListener("aregoland-intrusion-alert", handler);
    return () => window.removeEventListener("aregoland-intrusion-alert", handler);
  }, []);

  if (!alert) return null;

  return (
    <div className="fixed inset-x-0 top-0 z-[60] p-3">
      <div className="max-w-2xl mx-auto bg-red-950/95 backdrop-blur-md border-2 border-red-500/60 rounded-2xl shadow-2xl">
        <div className="p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="bg-red-500/20 p-2 rounded-lg shrink-0">
              <ShieldAlert size={22} className="text-red-300" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-red-100">
                Anmelde-Versuch von <span className="font-mono">{describeIp(alert.ip)}</span> blockiert
              </p>
              <p className="text-xs text-red-200/80 mt-1 leading-relaxed">
                Jemand hat versucht, sich mit deiner Aregoland-ID anzumelden, aber nicht den richtigen privaten Schlüssel besessen. Aregoland hat den Versuch automatisch abgewiesen — {formatTime(alert.timestamp)}.
              </p>
            </div>
            <button
              onClick={() => setAlert(null)}
              className="p-1 text-red-300 hover:text-white hover:bg-white/10 rounded-full"
              aria-label="Schließen"
            >
              <X size={18} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <button
              onClick={() => setAlert(null)}
              className="bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium py-2.5 px-3 rounded-lg border border-gray-700 transition-colors"
            >
              Ignorieren
            </button>
            <button
              onClick={() => { onSelfLock(); setAlert(null); }}
              className="bg-amber-600 hover:bg-amber-500 text-white text-sm font-medium py-2.5 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-colors"
              title="Sperrt deine Identität auf diesem Gerät — Reaktivierung über EUDI-Wallet"
            >
              <Lock size={14} /> Selbst-Lock
            </button>
            <button
              onClick={() => { onOpenEmergencyContacts(); setAlert(null); }}
              className="bg-red-600 hover:bg-red-500 text-white text-sm font-medium py-2.5 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-colors"
            >
              <Phone size={14} /> Notfall-Kontakte
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
