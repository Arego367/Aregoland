/**
 * Cloud-Backup-Manifest — „was ist neu?" P2P statt Server-Index (Aufgabe 486t).
 *
 * Aras' verschärfte eiserne Regel: der Server führt KEINE Liste / keinen Index über
 * die Existenz von Backup-Paketen. Stattdessen läuft die Frage „was liegt in der
 * eigenen Cloud, was ist neu?" P2P zwischen den eigenen verknüpften Geräten — über
 * denselben E2E-verschlüsselten `device-sync.ts`-Kanal wie der übrige Geräteabgleich
 * (483g). Der Server relayt nur Ciphertext und sieht nie, WAS gefragt/geantwortet
 * wird.
 *
 * MODELL (486t):
 *  - ANTWORTSEITE ({@link initCloudBackupManifest}): Jedes Gerät beantwortet ein
 *    `backup_manifest_request` aus seiner LOKALEN Upload-Historie
 *    (`getLocalBackupManifest`) — welche Pakete es selbst in die eigene Cloud gelegt
 *    hat. Das Hauptgerät ist in der Praxis das vollständigste, aber JEDES online
 *    Gerät antwortet (Fallback „Hauptgerät offline → nächstes online Gerät").
 *  - FRAGESEITE ({@link requestBackupManifest}): Ein abgleichendes/wiederherstellendes
 *    Gerät broadcastet die Anfrage, sammelt die Antworten ein kurzes Zeitfenster lang
 *    und führt sie pro Paket-Pfad zusammen (neuester Zeitstempel gewinnt). Antwortet
 *    KEIN Gerät, gibt es `null` zurück — dann fällt der Aufrufer (die Engine) auf das
 *    direkte Cloud-Listing zurück („gar kein anderes Gerät da").
 *
 * Es werden NUR Pfade + Metadaten getauscht, nie Bytes — die holt der Frager danach
 * client-direkt aus der eigenen Cloud (`cloud-backup-transfer.ts`, 486l).
 */

import { getDeviceSync, type DeviceSyncEvent, type BackupManifestEntry } from '@/app/lib/device-sync';
import { getLocalBackupManifest, type BackupObjectMeta } from '@/app/lib/cloud-backup-engine';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';

/** Sammelzeit für P2P-Antworten, bevor wir auf Cloud-Listing zurückfallen. */
const COLLECT_WINDOW_MS = 2500;

function nowIso(): string {
  return new Date().toISOString();
}

// ── Antwortseite: auf Anfragen anderer eigener Geräte antworten ────────────────

let manifestWired = false;

/** Registriert den Antwort-Listener (idempotent, in der `startDeviceSync`-Kette). */
export function initCloudBackupManifest(): void {
  if (manifestWired) return;
  manifestWired = true;
  const sync = getDeviceSync();

  sync.onEvent(async (event: DeviceSyncEvent) => {
    if (event.type !== 'backup_manifest_request') return;
    const since = event.since;
    // Das Manifest liest der Kern (3835ay); früh nach dem Start wartet die Antwort auf ihn.
    if (!cardsReady()) await whenCards();
    const local = getLocalBackupManifest();
    const entries: BackupManifestEntry[] = local
      .filter((m) => !since || Date.parse(m.updatedAt) > Date.parse(since))
      .map((m) => ({
        storageKey: m.storageKey,
        category: m.category,
        deviceId: m.deviceId,
        updatedAt: m.updatedAt,
        sizeBytes: m.sizeBytes,
      }));
    // Auch eine LEERE Antwort senden — so weiß der Frager „ein Gerät war da, hat aber
    // nichts Neueres", statt fälschlich aufs Cloud-Listing zu fallen.
    sync.broadcast({ type: 'backup_manifest', entries, ts: nowIso() }).catch(() => {});
  });
}

// ── Frageseite: andere eigene Geräte nach dem Manifest fragen ──────────────────

/**
 * Fragt die eigenen Geräte P2P „was liegt in der Cloud, was ist neu seit `since`?"
 * und gibt die zusammengeführten Pakete zurück (neuester Zeitstempel je Pfad).
 * Gibt `null` zurück, wenn im Sammelfenster KEIN Gerät geantwortet hat — Signal an
 * die Engine, auf das direkte Cloud-Listing zurückzufallen.
 */
export function requestBackupManifest(
  since: string | null,
  timeoutMs: number = COLLECT_WINDOW_MS,
): Promise<BackupObjectMeta[] | null> {
  const sync = getDeviceSync();
  return new Promise((resolve) => {
    const byKey = new Map<string, BackupObjectMeta>();
    let answered = false;

    const off = sync.onEvent((event: DeviceSyncEvent) => {
      if (event.type !== 'backup_manifest') return;
      answered = true;
      for (const e of event.entries) {
        if (!e?.storageKey) continue;
        const cur = byKey.get(e.storageKey);
        if (!cur || Date.parse(e.updatedAt) > Date.parse(cur.updatedAt)) {
          byKey.set(e.storageKey, {
            storageKey: e.storageKey,
            category: e.category,
            deviceId: e.deviceId,
            updatedAt: e.updatedAt,
            sizeBytes: e.sizeBytes ?? 0,
          });
        }
      }
    });

    sync.broadcast({ type: 'backup_manifest_request', since, ts: nowIso() }).catch(() => {});

    setTimeout(() => {
      off();
      resolve(answered ? Array.from(byKey.values()) : null);
    }, timeoutMs);
  });
}
