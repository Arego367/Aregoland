/**
 * Persistente Sender-Outbox für den Geräte-Abgleich (Aufgabe 483g).
 *
 * Problem (Audit 483e, Ursache A + Befund 4): Der device-sync-Kanal wirft eine
 * Änderung EINMAL in den P2P-Raum und sie ist weg, wenn gerade kein anderes
 * eigenes Gerät online ist; die bisherige Outbox lebte nur im Arbeitsspeicher und
 * ging beim App-Schließen verloren. Eiserne Regel: der Server puffert NICHTS —
 * also muss der SENDER lokal puffern, bis ein anderes Gerät den Empfang bestätigt.
 *
 * Lösung — gleiches Muster wie `contact-outbox.ts` (374) und `absence-pending.ts`
 * (379d): jede zu verteilende Änderung (alles außer den flüchtigen Snapshot-/
 * Anfrage-Events) landet hier in `localStorage` und überlebt das App-Schließen.
 * Sie bleibt liegen, bis ein anderes Gerät sie per Empfangs-Bestätigung quittiert
 * (siehe device-sync.ts, `_dsack`) — dann löscht der Sender sie. Beim WS-Join und
 * beim App-Start werden alle offenen Einträge erneut gesendet. Folge wie gewollt:
 * die Änderung kommt an, sobald beide Geräte mal erreichbar sind — egal ob Minuten
 * oder Wochen später.
 *
 * Rein lokal pro Gerät; `localStorage.clear()` beim Konto-Reset räumt mit.
 */

import type { DeviceSyncEvent } from "@/app/lib/device-sync";

const KEY = "aregoland_device_sync_outbox";
// FIFO-Deckel: Änderungen sind dedupliziert (siehe outboxKey); 200 deckt selbst
// einen großen Offline-Schwung locker ab, ohne localStorage zu sprengen.
const CAP = 200;

export interface DeviceSyncOutboxItem {
  /** Stabile Auftrags-ID = die Ack-ID auf der Wire (`ob`/`_dsack`). */
  id: string;
  /** Dedupe-Schlüssel (Typ + Entitäts-ID) — neuerer Eintrag ersetzt den älteren. */
  key: string;
  event: DeviceSyncEvent;
  /** Unix-ms, wann der Auftrag eingereiht wurde. */
  queuedAt: number;
}

/**
 * Diese Event-Typen sind FLÜCHTIG und kommen NICHT in die Outbox: Snapshots sind
 * Antworten auf eine Live-Anfrage (großer Voll-Zustand, beim nächsten Join eh neu
 * angefordert), die Snapshot-Anfrage selbst wird bei jedem Join frisch gestellt.
 */
function isTransient(event: DeviceSyncEvent): boolean {
  // `snapshot` ist die Kontakt-Voll-Antwort (kein `_snapshot`-Suffix), die
  // übrigen Snapshots enden auf `_snapshot`; `request_snapshot` ist die Anfrage.
  return (
    event.type === "request_snapshot" ||
    event.type === "snapshot" ||
    event.type.endsWith("_snapshot") ||
    // 486t: Cloud-Backup-Manifest ist reine Live-Koordination („was ist neu?") —
    // beim nächsten Abgleich-Lauf eh frisch angefragt, gehört nicht in die Outbox.
    event.type === "backup_manifest_request" ||
    event.type === "backup_manifest" ||
    // 506 Phase 4c: Chat-Snapshots sind Live-Backfill, kommen nie in die Outbox.
    // Ein Chat-Spiegel MIT Datei-Bytes wird ebenfalls NICHT persistiert — eine
    // 5-MB-Base64-Datei würde das localStorage-Kontingent sprengen (gleiche
    // Härtung wie pending-file-store). Datei-Spiegel laufen rein live (best-
    // effort); Text-/Anruf-/Marker-Spiegel überleben offline in der Outbox.
    (event.type === "chat_message_mirror" && !!event.message?.fileData)
  );
}

/**
 * Dedupe-Schlüssel pro Event: gleiche Entität (gleicher Typ + ID) ersetzt den
 * älteren Auftrag, statt sich zu stapeln — passend zur Last-Write-Wins-Semantik
 * des Empfängers. Singletons ohne ID (eigenes Profil, Welt-Einstellungen) tragen
 * den reinen Typ als Schlüssel, sodass der neueste Stand den vorigen verdrängt.
 */
export function outboxKey(event: DeviceSyncEvent): string {
  const a = event as Record<string, any>;
  const id =
    a.contact?.deviceId ?? a.deviceId ??
    a.event?.id ?? a.eventId ??
    a.block?.id ?? a.blockId ??
    a.birthday?.id ?? a.birthdayId ??
    a.layer?.spaceId ??
    a.label?.id ?? a.labelId ??
    a.invitation?.eventId ??
    a.task?.id ?? a.taskId ??
    a.list?.id ?? a.listId ??
    a.fileId ??
    a.filter?.id ?? a.filterId ??
    a.record?.itemId ?? a.itemId ??
    a.record?.deviceId ?? // 577a: Nest-Wahl dedupliziert pro Gerät
    a.childId ??
    a.profile?.auditId ?? a.entry?.auditId ??
    a.spaceId ??
    a.settingKey ??
    // 506 Phase 4c: ein Chat-Spiegel dedupliziert pro Nachricht (msgId) — jede
    // Nachricht ist ein eigener Outbox-Eintrag, nicht ein sich überschreibender.
    a.message?.id ??
    "";
  return `${event.type}:${id}`;
}

export function loadDeviceSyncOutbox(): DeviceSyncOutboxItem[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter(
          (i): i is DeviceSyncOutboxItem =>
            i && typeof i.id === "string" && typeof i.key === "string" && i.event,
        )
      : [];
  } catch {
    return [];
  }
}

function save(items: DeviceSyncOutboxItem[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(items.slice(-CAP)));
  } catch {
    /* Quota — Best-Effort */
  }
}

/**
 * Reiht ein Event ein und gibt die stabile Auftrags-ID zurück (= Ack-ID auf der
 * Wire). Flüchtige Events (Snapshots/Anfragen) werden NICHT gepuffert → Rückgabe
 * `null`. Dedupe pro {@link outboxKey}: ein neuer Stand derselben Entität ersetzt
 * den älteren Auftrag.
 */
export function enqueueDeviceSyncOutbox(event: DeviceSyncEvent, id: string, queuedAt: number): string | null {
  if (isTransient(event)) return null;
  const key = outboxKey(event);
  const items = loadDeviceSyncOutbox().filter((i) => i.key !== key);
  items.push({ id, key, event, queuedAt });
  save(items);
  return id;
}

export function removeDeviceSyncOutbox(id: string): void {
  const items = loadDeviceSyncOutbox();
  const next = items.filter((i) => i.id !== id);
  if (next.length !== items.length) save(next);
}
