/**
 * Aregoland — MediaStore-Observer-Koordinator (Aufgabe 577s).
 *
 * Es gibt nur EINEN nativen MediaStore-ContentObserver (`photo-backup-bridge`),
 * aber inzwischen ZWEI Nutzer davon: das Foto-Backup in die Wolke
 * (`photo-backup-manager.ts`, Schicht 2) UND die automatische Nest-Aufnahme
 * (`nest-capture-manager.ts`, Schicht 1). Würde jeder den Observer direkt
 * ein-/ausschalten, schaltete das Abschalten des einen den Observer ab, den der
 * andere noch braucht.
 *
 * Darum dieser kleine Zähl-Koordinator: jeder Nutzer „belegt" den Observer mit
 * einem Namen und gibt ihn wieder frei. Der native Observer läuft genau dann,
 * wenn mindestens ein Nutzer ihn belegt — eingeschaltet beim ersten Beleger,
 * abgeschaltet beim letzten Freigeber. Der native `enable` ist idempotent
 * (mehrfaches Einschalten schadet nicht).
 */

import {
  enablePhotoBackup,
  disablePhotoBackup,
  hasMediaPermissions,
  isPhotoBackupAvailable,
  type EnableResult,
} from "@/app/lib/native/photo-backup-bridge";

const owners = new Set<string>();

/**
 * Den Observer für `owner` belegen + sicherstellen, dass er läuft. Prüft die
 * Medien-Berechtigung; ohne sie wird der Observer nicht eingeschaltet, der
 * Beleg bleibt aber bestehen (so dass ein späterer erneuter Versuch — nach
 * erteilter Berechtigung — ihn einschaltet). Gibt das Einschalt-Ergebnis zurück.
 */
export async function acquireMediaObserver(owner: string): Promise<EnableResult> {
  owners.add(owner);
  if (!isPhotoBackupAvailable()) return { ok: false, error: "unavailable" };
  if (!(await hasMediaPermissions())) return { ok: false, error: "no_media_permission" };
  // includeExisting=false: nur neu hinzukommende Aufnahmen, kein Alt-Bestand.
  return await enablePhotoBackup(false);
}

/**
 * Den Beleg von `owner` zurückgeben. Schaltet den nativen Observer NUR ab, wenn
 * danach niemand mehr belegt.
 */
export async function releaseMediaObserver(owner: string): Promise<EnableResult> {
  owners.delete(owner);
  if (owners.size > 0) return { ok: true };
  if (!isPhotoBackupAvailable()) return { ok: true };
  return await disablePhotoBackup();
}
