import { writeLocal, localKey } from "@/app/lib/local-store";

// 1215: konfigurierbare Schwelle, ab der ein Raum auf MLS (RFC 9420) statt
// Sender Keys schaltet. Hartkodiert wäre fragil — bei realem Test kann sich
// zeigen, dass MLS schon bei 500 Mitgliedern sinnvoller wird, oder erst bei
// 2000. Drei Override-Quellen (Priorität absteigend):
//   1. localStorage `aregoland_mls_threshold` (Number, pro Gerät — Dev/Test)
//   2. Build-Env `VITE_MLS_THRESHOLD_MEMBERS`
//   3. Default `DEFAULT_MLS_THRESHOLD_MEMBERS`

export const MLS_THRESHOLD_STORAGE_KEY = localKey("aregoland_mls_threshold", {
  stays: "device",
  why: "Test-Schalter für die MLS-Schwelle, bewusst je Gerät.",
});
export const DEFAULT_MLS_THRESHOLD_MEMBERS = 1000;

function readLocalOverride(): number | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(MLS_THRESHOLD_STORAGE_KEY);
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function readEnvOverride(): number | null {
  const raw = (import.meta as any).env?.VITE_MLS_THRESHOLD_MEMBERS;
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Aktuell geltende Schwelle. Wird bei jedem Aufruf neu gelesen — Override per
 *  localStorage greift ohne Reload. */
export function getMlsThreshold(): number {
  return readLocalOverride() ?? readEnvOverride() ?? DEFAULT_MLS_THRESHOLD_MEMBERS;
}

/** Setzt den lokalen Override (Dev/Test). `null` löscht den Override. */
export function setLocalMlsThreshold(value: number | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (value === null) localStorage.removeItem(MLS_THRESHOLD_STORAGE_KEY);
    else writeLocal(MLS_THRESHOLD_STORAGE_KEY, String(value));
  } catch {
    /* quota / private mode */
  }
}
