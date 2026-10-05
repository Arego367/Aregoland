/**
 * Aregoland — Ordner-Freigabe-Merker (Aufgabe 418h, Wolke-Krypto Schritt 4/5,
 * Card 6.74 / 10.7).
 *
 * Der Server ist blind (Aras-Linie 418): er hält keine „wer-darf"-Liste. Welche
 * Rollen/Personen ein Gründer für einen Ordner freigegeben hat, ist deshalb
 * SEINE eigene Notiz — sie lebt lokal beim Gründer, nicht am Server. Das ist
 * reine Anzeige-/Bedien-Hilfe: die echte Durchsetzung steckt allein im
 * Ordner-Schlüssel (wer den Schlüssel hat, kann lesen — Schritt 1-3).
 *
 * Wozu der Merker:
 *  - Beim erneuten Öffnen des Freigabe-Dialogs die zuletzt gewählte Auswahl
 *    vorbelegen.
 *  - Eine einzelne Person/Rolle entziehen, OHNE die übrige Auswahl neu zusammen-
 *    klicken zu müssen (der Dialog kennt den bisherigen Stand).
 *  - Einen kleinen „eingeschränkt"-Marker am Ordner zeigen.
 *
 * Bewusst KEIN Schlüsselmaterial — nur die Klartext-Auswahl (Rollen-Namen,
 * Geräte-IDs) plus die zuletzt verteilte `keyId`. localStorage genügt; geht der
 * Merker verloren (anderes Gerät, Neuinstallation), bleibt die Verschlüsselung
 * intakt — nur der Dialog startet dann ohne Vorbelegung.
 */

import { writeLocal, readLocal, dropLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

export interface FolderSharePolicy {
  /** `all` = alle Mitglieder dürfen (kein Einschränken); `restricted` = nur die
   *  unten gelisteten Rollen/Personen. */
  mode: 'all' | 'restricted';
  /** Freigegebene Rollen-Namen (built-in oder Custom-Rollen-Name). */
  roles: string[];
  /** Zusätzlich freigegebene einzelne Personen (Geräte-IDs). */
  memberDeviceIds: string[];
  /** Zuletzt für diese Auswahl verteilte Schlüssel-Generation. */
  keyId: string;
  /** ISO-Datum der letzten Freigabe. */
  setAt: string;
}

const folderShareKey = localKeyFamily("aregoland_space_folder_share:", {
  stays: "unserved",
  why: "Die Ordner-Freigabe-Auswahl des Gründers reist zu keinem seiner anderen Geräte.",
});

function storageKey(spaceId: string, folderId: string): LocalKey {
  return folderShareKey(`${spaceId}:${folderId}`);
}

/** Liest den Freigabe-Merker eines Ordners (oder `null`, wenn keiner da ist). */
export function loadFolderSharePolicy(spaceId: string, folderId: string): FolderSharePolicy | null {
  try {
    // Through the shelf like the write: a marker that could only be shelved
    // (storage full) still counts on this device.
    const raw = readLocal(storageKey(spaceId, folderId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FolderSharePolicy>;
    if (parsed.mode !== 'all' && parsed.mode !== 'restricted') return null;
    return {
      mode: parsed.mode,
      roles: Array.isArray(parsed.roles) ? parsed.roles.filter((r) => typeof r === 'string') : [],
      memberDeviceIds: Array.isArray(parsed.memberDeviceIds)
        ? parsed.memberDeviceIds.filter((m) => typeof m === 'string')
        : [],
      keyId: typeof parsed.keyId === 'string' ? parsed.keyId : '',
      setAt: typeof parsed.setAt === 'string' ? parsed.setAt : '',
    };
  } catch {
    return null;
  }
}

/** Speichert den Freigabe-Merker eines Ordners. `false` = only shelved in
 *  memory (storage full) — it holds for this session, the storage-full notice
 *  of the local store is up, and the next successful write persists it. */
export function saveFolderSharePolicy(
  spaceId: string,
  folderId: string,
  policy: FolderSharePolicy,
): boolean {
  return writeLocal(storageKey(spaceId, folderId), JSON.stringify(policy));
}

/** Entfernt den Freigabe-Merker (z. B. wenn der Ordner gelöscht wird) — auch
 *  eine nur zurückgelegte Kopie. */
export function clearFolderSharePolicy(spaceId: string, folderId: string): void {
  dropLocal(storageKey(spaceId, folderId));
}
