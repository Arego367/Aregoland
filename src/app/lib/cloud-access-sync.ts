/**
 * Cloud-Zugang Geräteabgleich (Aufgabe 486k, Variante C).
 *
 * Verteilt den Anbieter-Zugang der EIGENEN Cloud des Nutzers (z.B. die Hetzner
 * Storage Box als WebDAV/SFTP oder ein eigener S3-Bucket) Ende-zu-Ende zwischen
 * den eigenen verknüpften Geräten desselben EUDI-Hash — über den `device-sync.ts`-
 * Kanal, NIE über den Server. Damit muss der Nutzer den Zugang nur EINMAL auf einem
 * Gerät eintragen; die anderen verknüpften Geräte bekommen ihn automatisch beim
 * nächsten P2P-Treffen, und ein neu verknüpftes Gerät holt ihn sich beim ersten
 * Treffen per Snapshot.
 *
 * EISERNE REGEL: Der device-sync-Umschlag ist bereits E2E-verschlüsselt (AES-GCM,
 * Schlüssel aus dem EUDI-Hash, nur auf den eigenen Geräten) — der Signaling-Server
 * relayt also nur Ciphertext und sieht den Cloud-Zugang NIE. Reichweite: nur die
 * eigenen Geräte (ein Kontakt hat den EUDI-Hash nicht). KEIN Server-Puffer.
 *
 * FALLBACK (Aras' „Variante A bleibt"): Hat ein neues/einziges Gerät keinen Partner
 * zum Treffen (z.B. „PC verbrannt, alle anderen Geräte weg"), trägt der Nutzer den
 * Zugang manuell ein — derselbe lokale Speicher hier ({@link setBackupCloudAccess}),
 * nur ohne Broadcast-Partner. P2P-Verteilung ist der Komfort-Standard, der manuelle
 * Eintrag das immer verfügbare Sicherheitsnetz. Beides ohne Server.
 *
 * ALLGEMEINES PRINZIP (Aras, für künftige Fälle): Jede sensible geräte-übergreifende
 * Information wird so verteilt — Online-Liste prüfen (device-sync seedt sie aus
 * `/identity/list`), P2P E2E teilen, neues Gerät holt sie beim ersten Treffen vom
 * Bestand. Nie über den Server.
 *
 * Konfliktauflösung: Last-Write-Wins über einen eigenen Änderungs-Zeitstempel
 * (`aregoland_backup_cloud_access_at`) — wann der Zugang ZULETZT WIRKLICH GEÄNDERT
 * wurde, nicht wann zuletzt abgeglichen wurde (gleiches Modell wie own-profile-sync).
 *
 * Speicherung lokal: der Zugang liegt unverschlüsselt in `localStorage` — konsistent
 * mit dem Cloud-Master-Key (`cloud-crypto.ts`) und den übrigen lokalen Geheimnissen
 * der App. Auf der Wire ist er durch den device-sync-Umschlag verschlüsselt.
 */

import { getDeviceSync, type DeviceSyncEvent, type BackupCloudAccessSync } from "@/app/lib/device-sync";

const ACCESS_KEY = "aregoland_backup_cloud_access";
const SYNC_AT_KEY = "aregoland_backup_cloud_access_at";

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * LWW-Zeitstempel = wann der Cloud-Zugang ZULETZT WIRKLICH GEÄNDERT wurde, NICHT
 * wann zuletzt abgeglichen/initialisiert wurde. Fehlt der Stempel (Bestandsgerät
 * ohne je gesetzten Zugang), ist der Zeitpunkt unbekannt → `""` (= Epoche), damit
 * jeder eingehende echte Zugang gewinnt statt fälschlich als veraltet abgewiesen
 * zu werden. Bewusst kein Fabrizieren von „jetzt" beim ersten Lesen (vgl. 483).
 */
function readSyncAt(): string {
  return localStorage.getItem(SYNC_AT_KEY) ?? "";
}

function setSyncAt(ts: string): void {
  localStorage.setItem(SYNC_AT_KEY, ts);
}

/** Liest den lokal hinterlegten Cloud-Zugang (vom Byte-Transfer 486n gelesen). */
export function getBackupCloudAccess(): BackupCloudAccessSync | null {
  try {
    const raw = localStorage.getItem(ACCESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BackupCloudAccessSync>;
    if (!parsed || typeof parsed.provider !== "string" || typeof parsed.config !== "object" || !parsed.config) {
      return null;
    }
    return {
      provider: parsed.provider,
      config: parsed.config as Record<string, unknown>,
      label: typeof parsed.label === "string" ? parsed.label : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Schreibt einen empfangenen Zugang per LWW. Gibt `true` zurück, wenn geschrieben
 * wurde (neuer als der lokale Stand). Feuert `aregoland-backup-cloud-access-updated`
 * für die UI. KEIN Re-Broadcast → keine Schleife.
 */
function applyIncoming(access: BackupCloudAccessSync | null, updatedAt: string): boolean {
  if (!updatedAt) return false;
  const cur = readSyncAt();
  if (cur && Date.parse(cur) >= Date.parse(updatedAt)) return false;

  try {
    if (access) localStorage.setItem(ACCESS_KEY, JSON.stringify(access));
    else localStorage.removeItem(ACCESS_KEY);
  } catch {
    return false;
  }
  setSyncAt(updatedAt);
  window.dispatchEvent(new Event("aregoland-backup-cloud-access-updated"));
  return true;
}

// ── Schreibseite (lokaler Eintrag → speichern + an eigene Geräte broadcasten) ────

/**
 * Trägt den Cloud-Zugang lokal ein (manueller Eintrag = Fallback) UND verteilt ihn
 * P2P E2E an die eigenen verknüpften Geräte. Aras' Komfort-Standard: einmal
 * eintragen, alle eigenen Geräte bekommen ihn. Der Server sieht ihn nie.
 */
export function setBackupCloudAccess(access: BackupCloudAccessSync): void {
  const updatedAt = nowIso();
  try {
    localStorage.setItem(ACCESS_KEY, JSON.stringify(access));
  } catch {
    return;
  }
  setSyncAt(updatedAt);
  window.dispatchEvent(new Event("aregoland-backup-cloud-access-updated"));
  getDeviceSync()
    .broadcast({ type: "cloud_access_upsert", access, updatedAt, ts: updatedAt })
    .catch(() => {});
}

/**
 * Entfernt den Cloud-Zugang lokal und verteilt die Entfernung an die eigenen
 * Geräte (leerer Snapshot via LWW). Für „diese Cloud nicht mehr als Abgleich-Ziel".
 */
export function clearBackupCloudAccess(): void {
  const updatedAt = nowIso();
  try {
    localStorage.removeItem(ACCESS_KEY);
  } catch {
    /* ignore */
  }
  setSyncAt(updatedAt);
  window.dispatchEvent(new Event("aregoland-backup-cloud-access-updated"));
  getDeviceSync()
    .broadcast({ type: "cloud_access_snapshot", access: null, updatedAt, ts: updatedAt })
    .catch(() => {});
}

/** Broadcastet den aktuellen lokalen Zugang an die eigenen Geräte (z.B. nach Reconnect). */
export function broadcastBackupCloudAccess(): void {
  const access = getBackupCloudAccess();
  if (!access) return;
  const updatedAt = readSyncAt() || nowIso();
  getDeviceSync()
    .broadcast({ type: "cloud_access_upsert", access, updatedAt, ts: updatedAt })
    .catch(() => {});
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ─────────────

let cloudAccessSyncWired = false;

export function initCloudAccessSync(): void {
  if (cloudAccessSyncWired) return;
  cloudAccessSyncWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event: DeviceSyncEvent) => {
    switch (event.type) {
      case "cloud_access_upsert":
      case "cloud_access_snapshot": {
        applyIncoming(event.access, event.updatedAt);
        break;
      }
      case "request_snapshot": {
        // Auf die Snapshot-Anfrage eines (ggf. neu verknüpften) Geräts mit dem
        // aktuellen Zugang antworten — so bekommt es ihn beim ersten Treffen.
        const access = getBackupCloudAccess();
        if (access) {
          sync.broadcast({
            type: "cloud_access_snapshot",
            access,
            updatedAt: readSyncAt() || nowIso(),
            ts: nowIso(),
          }).catch(() => {});
        }
        break;
      }
    }
  });
}
