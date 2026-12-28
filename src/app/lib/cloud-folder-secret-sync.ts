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
 *
 * Since 3835h (card 10) the store and its rules run in the core
 * (`core/src/cards/cloud/secrets.rs`, cards module): this file is the adapter,
 * keeps the key declaration and hands the records to the sync engine; the pot
 * registers once the cards module stands. The table of secret fields stays
 * here as the house cloud's copy
 * (`space-cloud-folder-secret-sync.ts`, its own cover) — `cloud-providers.json`
 * holds them equal to the core's.
 */

import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

export const CLOUD_FOLDER_SECRETS_KEY = localKey("aregoland_cloud_folder_secrets", { travels: "pot", pot: "cloud_folder_secret" });
const POT = definePot<FolderProviderSecretRecord>("cloud_folder_secret"); // Topf-Name (zugleich Lösch-Notiz-Topf)

/**
 * Ein Ordner-Anbieter-Geheimnis für den Geräteabgleich (Aufgabe 524ax). Trägt NUR
 * die geheimen Felder einer Cred-Provider-Config (S3 `secretKey`, WebDAV/SFTP
 * `password`/`privateKey`/`passphrase`). `id = ${folderId}:${position}` bzw. die
 * Wallet-Konto-id. Wird NUR P2P E2E verteilt; der Server sieht ihn nie.
 */
export interface FolderProviderSecretSync {
  id: string;
  folderId: string;
  position: number;
  provider: string;
  secrets: Record<string, unknown>;
  updatedAt: string;
}

/** Alias für Konsumenten (Wiring 524ay). */
export type FolderProviderSecretRecord = FolderProviderSecretSync;

/**
 * Secret-Felder je Cred-Provider — the house cloud's copy of the core's table
 * (`secrets.rs`); `cloud-providers.json` holds the two equal.
 */
export const FOLDER_PROVIDER_SECRET_FIELDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'custom-s3': ['secretKey'],
  'webdav': ['password'],
  'nextcloud': ['password'],
});

/** A TypeError the store code throws stays a TypeError for the caller. */
function core<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
}

const ask = <T>(q: Record<string, unknown>): T => core(() => queryCard<T>(CoreCard.Cloud, { secrets: q }));

/** One action of the store; its window events are fired in the core's order. */
function act<T extends { events: string[] }>(a: Record<string, unknown>): T {
  const done = core(() => actCard<T>(CoreCard.Cloud, { secrets: a }));
  if (typeof window !== "undefined") for (const name of done.events) window.dispatchEvent(new Event(name));
  return done;
}

const configText = (config: unknown): string | undefined => (config === null || config === undefined ? undefined : JSON.stringify(config));

/** Stabiler Schlüssel — gleiches Schema wie der providerAccountRef-Record. */
export function folderProviderSecretId(folderId: string, position: number): string {
  return `${folderId}:${position}`;
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

/** True, wenn die lokale Ablage durch diesen Aufruf verändert wurde. */
function internalSave(record: FolderProviderSecretRecord): boolean {
  return act<{ ret: boolean; events: string[] }>({ op: "save", record: JSON.stringify(record) }).ret;
}

function internalRemove(id: string): boolean {
  return act<{ ret: boolean; events: string[] }>({ op: "remove", id }).ret;
}

/** A secret by its id: undefined when the record has none, null when there is no record. */
function secretsOf(id: string): Record<string, unknown> | null | undefined {
  const a = ask<{ found: boolean; secrets?: string | null }>({ q: "get", id });
  if (!a.found) return null;
  return a.secrets === null || a.secrets === undefined ? undefined : (JSON.parse(a.secrets) as Record<string, unknown>);
}

// ── Lese-Seite (für das Wiring 524ay) ─────────────────────────────────────────

/** Die geheimen Felder eines Ordner-Provider-Slots, oder `null`. */
export function getFolderProviderSecret(folderId: string, position: number): Record<string, unknown> | null {
  return secretsOf(folderProviderSecretId(folderId, position)) as Record<string, unknown> | null;
}

/** Alle gespeicherten Ordner-Provider-Geheimnisse (z.B. für Export/Debug). */
export function readFolderProviderSecrets(): FolderProviderSecretRecord[] {
  return JSON.parse(ask<string>({ q: "list" })) as FolderProviderSecretRecord[];
}

// ── Schreib-Seite (User-Action: lokal speichern + an eigene Geräte broadcasten) ─

/**
 * Trägt das Geheimnis eines Ordner-Provider-Slots lokal ein UND verteilt es P2P E2E
 * an die eigenen verknüpften Geräte. Hat der Provider keine Secrets oder ist kein
 * Secret-Feld befüllt (leeres Editor-Feld = behalten), passiert nichts.
 */
export function setFolderProviderSecret(
  folderId: string,
  position: number,
  provider: string,
  config: Record<string, unknown> | null | undefined,
): void {
  const done = act<{ record: string | null; events: string[] }>({ op: "set", folderId, position, provider, config: configText(config) });
  if (done.record) syncUpsert(POT, JSON.parse(done.record) as FolderProviderSecretRecord);
}

/** Entfernt das Geheimnis eines Slots lokal UND verteilt die Löschung. */
export function removeFolderProviderSecret(folderId: string, position: number): void {
  const id = folderProviderSecretId(folderId, position);
  internalRemove(id);
  syncRemove(POT, id);
}

/**
 * Entfernt alle Geheimnisse eines Ordners, deren id NICHT in `keepIds` ist — für
 * den Fall, dass die Provider-Kette gekürzt/umsortiert wurde. Jede Entfernung wird
 * broadcastet.
 */
export function pruneFolderProviderSecrets(folderId: string, keepIds: Set<string>): void {
  const done = act<{ removed: string[]; events: string[] }>({ op: "prune", folderId, keep: [...keepIds] });
  for (const id of done.removed) syncRemove(POT, id);
}

// ── Wallet-Konten-Geheimnisse (548g) ──────────────────────────────────────────
// The wallet accounts (`account:<uuid>`) keep their secret in the SAME store
// (folderId = accountId, position 0) — same LWW, notes and snapshot.

/** Die geheimen Felder eines Wallet-Kontos, oder `null`. */
export function getWalletAccountSecret(accountId: string): Record<string, unknown> | null {
  return secretsOf(accountId) as Record<string, unknown> | null;
}

/** The wallet's records (`cloud-provider-api.ts`): the secret the core saved goes to the siblings. */
export function broadcastSecretRecord(text: string | null): void {
  if (text) syncUpsert(POT, JSON.parse(text) as FolderProviderSecretRecord);
}

/** The wallet removed an account's secret in the core: the removal goes out. */
export function broadcastSecretRemoval(id: string): void {
  syncRemove(POT, id);
}

// ── Registrierung am Verteiler (idempotent) ───────────────────────────────────

let wired = false;

/**
 * 3835h: the pot reads and writes through card 10 in the cards module, so it
 * registers once that stands; an entry that arrives before is „missed" and
 * comes again with the next exchange (3630f).
 */
export function initCloudFolderSecretSync(): Promise<void> {
  if (wired) return Promise.resolve();
  wired = true;
  return whenCards().then(() => {
    registerSyncPot<FolderProviderSecretRecord>({
      pot: POT,
      idOf: (r) => r.id,
      updatedAtOf: (r) => r.updatedAt ?? "",
      applyUpsert: internalSave,
      applyRemove: internalRemove,
      readState: readFolderProviderSecrets,
    });
  });
}
