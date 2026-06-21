/**
 * Cloud-Ordner-Anbieter-Geheimnisse — client-seitiger kanonischer Speicher (524ax).
 *
 * Die SECRET-Felder der Ordner-Provider-Kette der NUTZER-Wolke (S3 `secretKey`,
 * WebDAV/SFTP `password` / `privateKey` / `passphrase`) lagen bisher verschlüsselt
 * auf dem SERVER (`user_cloud_folder_providers.config` bzw. das Wallet) und kamen
 * client-seitig nur MASKIERT an. Der client-direkte Byte-Transfer (524ay) braucht
 * sie aber LOKAL, um S3 selbst zu signieren bzw. WebDAV/SFTP selbst zu
 * authentifizieren. Dieses Modul ist die nicht-brechende FOUNDATION dafür: ein
 * kanonischer client-seitiger Speicher, der die Secrets P2P E2E zwischen den
 * eigenen verknüpften Geräten desselben EUDI-Hash abgleicht — über den
 * `device-sync.ts`-Kanal, NIE über den Server. Pattern wie `cloud-access-sync.ts`.
 *
 * EISERNE REGEL (CEO 524bc/524aw): Die Secrets laufen NIE über den Server — auch
 * nicht kurz verschlüsselt zwischengepuffert. Der device-sync-Umschlag ist bereits
 * E2E-verschlüsselt (Schlüssel aus dem EUDI-Hash, nur auf den eigenen Geräten); der
 * Signaling-Server relayt nur Ciphertext. Der EINZIGE verbleibende Server-Kontakt
 * mit Secrets im Übergangsfenster ist der BESTEHENDE (das heutige parallele
 * `setFolderProviderChain`-Posting + das Proxy-Lesen) — kein neuer. Dieses Posting
 * baut erst 524ay ab (Posting-Stopp + Maskierung-Abbau), wenn der client-direkte
 * Transfer den Proxy atomar ersetzt.
 *
 * NICHT hier (das ist 524ay/Wiring): Server-Posting stoppen, Server-Maskierung
 * abbauen, die Byte-Wege auf den Direkt-Transfer-Motor ziehen.
 *
 * Speicherung lokal: die Secrets liegen unverschlüsselt in `localStorage` —
 * konsistent mit `cloud-access-sync.ts` und den übrigen lokalen Geheimnissen der
 * App (Cloud-Master-Key, Identitäts-Schlüssel). Auf der Wire schützt sie der
 * device-sync-Umschlag. Konfliktauflösung: Last-Write-Wins via `updatedAt` +
 * Lösch-Notizen (Tombstones, Aufgabe 370), damit ein gelöschtes Geheimnis nicht
 * durch den Schnappschuss eines wieder-erreichbaren Geräts wiederbelebt wird.
 */

import { getDeviceSync, type DeviceSyncEvent, type FolderProviderSecretSync } from "@/app/lib/device-sync";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  exportTombstones,
  mergeTombstones,
} from "@/app/lib/device-sync-tombstones";

const STORE_KEY = "aregoland_cloud_folder_secrets";
const POT = "cloud_folder_secret"; // Lösch-Notiz-Topf (370)
const NOTIFY = "aregoland-cloud-folder-secrets-changed"; // UI-Reaktivität

/** Re-Export für Konsumenten (Wiring 524ay). */
export type FolderProviderSecretRecord = FolderProviderSecretSync;

/**
 * Secret-Felder je Cred-Provider — Client-Spiegel von `CRED_SECRET_FIELDS`
 * (signaling-server/storage.js). Diese Felder sind die einzigen, die client-seitig
 * geheim gehalten werden müssen; alle anderen (endpoint/bucket/accessKey, url/
 * username, host/port/username/basePath) liegen im providerAccountRef-Index.
 *
 * 548g — `nextcloud` kommt hinzu: das zentrale Wallet-Konto (CloudProviderSettings)
 * trägt ein App-Passwort. Es ist KEIN Ordner-Ketten-Provider (die Nutzer-Kette
 * akzeptiert nur custom-s3/webdav/google-drive), also bleibt die Ordner-Kette von
 * diesem Eintrag unberührt; er greift nur über die Wallet-Konten-Helfer unten.
 */
export const FOLDER_PROVIDER_SECRET_FIELDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'custom-s3': ['secretKey'],
  'webdav': ['password'],
  'nextcloud': ['password'],
});

/**
 * 548g — Non-Secret-Felder einer Provider-Config (alle Secret-Felder raus). Spiegel
 * der früheren Server-Maskierung, jetzt rein client-seitig: der Rest wandert in den
 * providerAccountRef-Index (P2P), die Secrets bleiben hier im Geheimnis-Store.
 */
export function stripProviderSecretFields(
  provider: string,
  config: Record<string, unknown>,
): Record<string, unknown> {
  const fields = FOLDER_PROVIDER_SECRET_FIELDS[provider];
  if (!fields) return { ...config };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (!fields.includes(k)) out[k] = v;
  }
  return out;
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

/** Fehlender Zeitstempel → epoch (= verliert immer). */
function ts(updatedAt?: string): number { return updatedAt ? Date.parse(updatedAt) || 0 : 0; }

function safeRead(): FolderProviderSecretRecord[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as FolderProviderSecretRecord[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(list: FolderProviderSecretRecord[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  } catch {
    /* Speicher voll/verweigert — Silent-Fail (wie tombstones). */
  }
}

function dispatch(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTIFY));
}

/** Stabiler Schlüssel — gleiches Schema wie der providerAccountRef-Record. */
export function folderProviderSecretId(folderId: string, position: number): string {
  return `${folderId}:${position}`;
}

/**
 * Extrahiert NUR die geheimen Felder aus einer Provider-Config. Gibt `null`, wenn
 * der Provider keine Secrets kennt ODER kein Secret-Feld befüllt ist (leeres
 * Passwort-Feld im Editor = „bestehendes Secret behalten", analog `mergeCredSecrets`
 * server-seitig — dann NICHT überschreiben).
 */
export function extractProviderSecrets(
  provider: string,
  config: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  const fields = FOLDER_PROVIDER_SECRET_FIELDS[provider];
  if (!fields || !config || typeof config !== "object") return null;
  const out: Record<string, unknown> = {};
  let any = false;
  for (const f of fields) {
    const v = (config as Record<string, unknown>)[f];
    if (v !== undefined && v !== null && v !== "") {
      out[f] = v;
      any = true;
    }
  }
  return any ? out : null;
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

/** True, wenn die lokale Ablage durch diesen Aufruf verändert wurde. */
function internalSave(record: FolderProviderSecretRecord): boolean {
  if (isResurrection(POT, record.id, ts(record.updatedAt))) return false;
  const all = safeRead();
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  clearTombstone(POT, record.id);
  safeWrite(all);
  dispatch();
  return true;
}

function internalRemove(id: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT, id, deletedAtMs);
  const all = safeRead();
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  safeWrite(filtered);
  dispatch();
  return true;
}

function broadcast(event: DeviceSyncEvent): void {
  getDeviceSync().broadcast(event).catch(() => {});
}

// ── Lese-Seite (für das Wiring 524ay) ─────────────────────────────────────────

/** Die geheimen Felder eines Ordner-Provider-Slots, oder `null`. */
export function getFolderProviderSecret(folderId: string, position: number): Record<string, unknown> | null {
  const id = folderProviderSecretId(folderId, position);
  const rec = safeRead().find((r) => r.id === id);
  return rec ? rec.secrets : null;
}

/** Alle gespeicherten Ordner-Provider-Geheimnisse (z.B. für Export/Debug). */
export function readFolderProviderSecrets(): FolderProviderSecretRecord[] {
  return safeRead();
}

// ── Schreib-Seite (User-Action: lokal speichern + an eigene Geräte broadcasten) ─

/**
 * Trägt das Geheimnis eines Ordner-Provider-Slots lokal ein UND verteilt es P2P E2E
 * an die eigenen verknüpften Geräte. Hat der Provider keine Secrets oder ist kein
 * Secret-Feld befüllt (leeres Editor-Feld = behalten), passiert nichts — ein
 * bestehendes Geheimnis bleibt unangetastet.
 */
export function setFolderProviderSecret(
  folderId: string,
  position: number,
  provider: string,
  config: Record<string, unknown> | null | undefined,
): void {
  const secrets = extractProviderSecrets(provider, config);
  if (!secrets) return;
  const record: FolderProviderSecretRecord = {
    id: folderProviderSecretId(folderId, position),
    folderId,
    position,
    provider,
    secrets,
    updatedAt: nowIso(),
  };
  internalSave(record);
  broadcast({ type: "folder_provider_secret_upsert", record, ts: nowIso() });
}

/** Entfernt das Geheimnis eines Slots lokal UND broadcastet die Löschung. */
export function removeFolderProviderSecret(folderId: string, position: number): void {
  const id = folderProviderSecretId(folderId, position);
  internalRemove(id);
  broadcast({ type: "folder_provider_secret_remove", id, ts: nowIso() });
}

/**
 * Entfernt alle Geheimnisse eines Ordners, deren id NICHT in `keepIds` ist — für
 * den Fall, dass die Provider-Kette gekürzt/umsortiert wurde (eine Position fiel
 * weg). Bestehende, nicht neu eingegebene Secrets einer noch vorhandenen Position
 * bleiben erhalten (ihre id steht in `keepIds`). Jede Entfernung wird broadcastet.
 */
export function pruneFolderProviderSecrets(folderId: string, keepIds: Set<string>): void {
  const prefix = `${folderId}:`;
  for (const rec of safeRead()) {
    if (rec.id.startsWith(prefix) && !keepIds.has(rec.id)) {
      removeFolderProviderSecret(rec.folderId, rec.position);
    }
  }
}

// ── Wallet-Konten-Geheimnisse (548g) ──────────────────────────────────────────
//
// Die zentralen Wallet-Konten (NextCloud / custom-s3 / webdav, id-Namensraum
// `account:<uuid>`) halten ihr Geheimnis im SELBEN Store wie die Ordner-Ketten-
// Positionen — gleiche LWW-/Tombstone-/Snapshot-Mechanik, nur mit der Konto-id als
// Schlüssel (folderId = accountId, position 0). So gilt die eiserne Regel ohne
// Sonderweg: das Geheimnis liegt nur lokal und synct nur P2P E2E zwischen den
// eigenen Geräten, NIE über den Server. (Der Google-Drive-PKCE-Weg hält seinen
// refresh_token weiter in `providerAccountRef.config` — unberührt.)

/** Trägt das Geheimnis eines Wallet-Kontos lokal ein + verteilt es P2P E2E. */
export function setWalletAccountSecret(
  accountId: string,
  provider: string,
  config: Record<string, unknown> | null | undefined,
): void {
  const secrets = extractProviderSecrets(provider, config);
  if (!secrets) return;
  const record: FolderProviderSecretRecord = {
    id: accountId,
    folderId: accountId,
    position: 0,
    provider,
    secrets,
    updatedAt: nowIso(),
  };
  internalSave(record);
  broadcast({ type: "folder_provider_secret_upsert", record, ts: nowIso() });
}

/** Die geheimen Felder eines Wallet-Kontos, oder `null`. */
export function getWalletAccountSecret(accountId: string): Record<string, unknown> | null {
  const rec = safeRead().find((r) => r.id === accountId);
  return rec ? rec.secrets : null;
}

/** Entfernt das Geheimnis eines Wallet-Kontos lokal + broadcastet die Löschung. */
export function removeWalletAccountSecret(accountId: string): void {
  internalRemove(accountId);
  broadcast({ type: "folder_provider_secret_remove", id: accountId, ts: nowIso() });
}

// ── Snapshot-Bau (Antwort auf request_snapshot) ───────────────────────────────

function buildSnapshot(): DeviceSyncEvent {
  return {
    type: "folder_provider_secret_snapshot",
    records: safeRead(),
    tombstones: exportTombstones([POT]),
    ts: nowIso(),
  };
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken. */
function pruneTombstoned(): void {
  const all = safeRead();
  const keep = all.filter((r) => !isResurrection(POT, r.id, ts(r.updatedAt)));
  if (keep.length !== all.length) {
    safeWrite(keep);
    dispatch();
  }
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ──────────

let wired = false;

export function initCloudFolderSecretSync(): void {
  if (wired) return;
  wired = true;
  const sync = getDeviceSync();

  sync.onEvent((event: DeviceSyncEvent) => {
    switch (event.type) {
      case "folder_provider_secret_upsert": {
        internalSave(event.record);
        break;
      }
      case "folder_provider_secret_remove": {
        internalRemove(event.id, Date.parse(event.ts) || Date.now());
        break;
      }
      case "folder_provider_secret_snapshot": {
        mergeTombstones(event.tombstones);
        for (const rec of event.records) internalSave(rec);
        pruneTombstoned();
        break;
      }
      case "request_snapshot": {
        // Nur antworten, wenn es überhaupt etwas zu teilen gibt — leere Snapshots
        // erzeugen sonst bei jedem Geräte-Beitritt unnötigen Wire-Verkehr (vgl.
        // cloud-access-sync `if (access)`).
        if (safeRead().length > 0 || Object.keys(exportTombstones([POT])).length > 0) {
          sync.broadcast(buildSnapshot()).catch(() => {});
        }
        break;
      }
    }
  });
}
