import { useEffect, useState } from "react";
import { ShieldAlert, X, Lock, Phone } from "lucide-react";
import Button from "./Button";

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
  targetDeviceId: string | null;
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
    <div className="fixed inset-x-0 top-0 z-[60] px-3 pb-3 pt-[calc(0.75rem_+_env(safe-area-inset-top))]">
      <div className="max-w-2xl mx-auto bg-red-950/95 backdrop-blur-md border-2 border-red-500/60 rounded-2xl shadow-2xl">
        <div className="p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="bg-red-500/20 p-2 rounded-lg shrink-0">
              <ShieldAlert size={22} className="text-red-300" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-red-100">
                Anmelde-Versuch von <span className="font-mono">{describeIp(alert.ip)}</span> blockiert
              </p>
              <p className="text-xs text-red-200/80 mt-1 leading-relaxed">
                Jemand hat versucht, sich mit deiner AL-ID anzumelden, aber nicht den richtigen privaten Schlüssel besessen. Aregoland hat den Versuch automatisch abgewiesen — {formatTime(alert.timestamp)}.
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setAlert(null)}
              className="text-red-300"
              aria-label="Schließen"
            >
              <X size={18} aria-hidden="true" />
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <Button variant="secondary" size="sm" onClick={() => setAlert(null)} className="border border-gray-700">
              Ignorieren
            </Button>
            <Button
              onClick={() => { onSelfLock(); setAlert(null); }}
              size="sm"
              className="bg-amber-600 hover:bg-amber-500 focus-visible:ring-amber-500"
              title="Sperrt deine Identität auf diesem Gerät — Reaktivierung über EUDI-Wallet"
            >
              <Lock size={14} aria-hidden="true" /> Selbst-Lock
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => { onOpenEmergencyContacts(); setAlert(null); }}
            >
              <Phone size={14} aria-hidden="true" /> Notfall-Kontakte
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
