import { writeLocal, localKey } from "@/app/lib/local-store";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";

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

/*
 * 4930b: which threshold holds — the device's override, then the build's, then
 * the default, each read as `Number.parseInt(text, 10)` when finite and above 0
 * — is the core's (`core/src/cards/house/mls_group.rs`, `mlsThreshold`). The
 * web only reads the two texts where they stand.
 */
function readLocal(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(MLS_THRESHOLD_STORAGE_KEY);
  } catch {
    return null;
  }
}

function readEnv(): string | null {
  const raw = (import.meta as any).env?.VITE_MLS_THRESHOLD_MEMBERS;
  return raw === undefined || raw === null ? null : String(raw);
}

/** Aktuell geltende Schwelle. Wird bei jedem Aufruf neu gelesen — Override per
 *  localStorage greift ohne Reload. */
export function getMlsThreshold(): number {
  const local = readLocal();
  const env = readEnv();
  return houseRoles<number>('mlsThreshold', {
    ...(local === null ? {} : { local: T(local) }),
    ...(env === null ? {} : { env: T(env) }),
  });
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
