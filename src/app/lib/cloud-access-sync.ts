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
 * Schlüssel aus dem KONTO-GEHEIMNIS, `device-sync.ts` → `deriveSyncMaterial`) — der
 * Signaling-Server relayt also nur Ciphertext und sieht den Cloud-Zugang NIE.
 * Reichweite: nur die eigenen Geräte — das Konto-Geheimnis reist ausschließlich über
 * die E2E-Geräte-Kopplung, ein Kontakt hat es nicht.
 *
 * Hier stand bis 1629d „Schlüssel aus dem EUDI-Hash". Das war seit 662 falsch: aus
 * dem EUDI-Hash kommt allein die KANAL-Kennung, das Schlüsselmaterial kommt aus dem
 * Konto-Geheimnis. Der Satz behauptete damit weniger Schutz, als da ist — und nannte
 * ausgerechnet den Wert, den der Server im Klartext kennt (`user_auth.eudi_hash`).
 * Wer ihn liest, entscheidet über diesen Kanal falsch (Befund des Testers, 1628e).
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
 *
 * Since 3835h (card 10) the value's rules run in the core (`core/src/cards/
 * cloud/access.rs`, cards module): this file is the adapter, keeps the key
 * declarations and talks to the sync engine; the value pot registers once the
 * cards module stands.
 */

import { registerSyncedValue, syncValueChanged, defineValuePot } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { getAccountSecretRotatedAt } from "@/app/auth/account-secret";
import { actCard, queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";

export const BACKUP_CLOUD_ACCESS_KEY = localKey("aregoland_backup_cloud_access", { travels: "pot", pot: "cloud_access" });
/** LWW-Stempel (echter Änderungs-Zeitpunkt) — verwaltet die Engine über `atKey`. */
const SYNC_AT_KEY = localKey("aregoland_backup_cloud_access_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_CLOUD_ACCESS = defineValuePot("cloud_access");

/**
 * Cloud-Zugang für den Geräteabgleich (Aufgabe 486k): der Anbieter-Zugang der
 * EIGENEN Cloud des Nutzers, den der Byte-Transfer (486n) nutzt. Wird NUR P2P E2E
 * verteilt; der Server bekommt ihn nie zu sehen. `label` ist optional.
 */
export interface BackupCloudAccessSync {
  provider: string;
  config: Record<string, unknown>;
  label?: string;
}

function act(a: Record<string, unknown>): { stored?: boolean; events: string[] } {
  const done = actCard<{ stored?: boolean; events: string[] }>(CoreCard.Cloud, { access: a });
  for (const name of done.events) window.dispatchEvent(new Event(name));
  return done;
}

/**
 * Liest den lokal hinterlegten Cloud-Zugang (vom Byte-Transfer 486n gelesen).
 * While the cards module loads: none — the backup engine then waits for its
 * next run instead of writing anywhere.
 */
export function getBackupCloudAccess(): BackupCloudAccessSync | null {
  const text = queryCardOr<string | null, null>(CoreCard.Cloud, { access: { q: "get" } }, null);
  return text === null ? null : (JSON.parse(text) as BackupCloudAccessSync);
}

/** Empfangenen Zugang lokal übernehmen (LWW entscheidet die Engine). */
function applyAccess(value: unknown): void {
  act({ op: "apply", value: value ? JSON.stringify(value) : undefined });
}

// ── Schreibseite (lokaler Eintrag → speichern + an eigene Geräte verteilen) ──

/**
 * Trägt den Cloud-Zugang lokal ein UND verteilt ihn P2P E2E an die eigenen
 * verknüpften Geräte. Liegt er lokal nicht (1445), wird er auch nicht verteilt.
 */
export function setBackupCloudAccess(access: BackupCloudAccessSync): void {
  if (!act({ op: "set", value: JSON.stringify(access) }).stored) return;
  syncValueChanged(POT_CLOUD_ACCESS);
}

/** Entfernt den Cloud-Zugang lokal und verteilt die Entfernung an die eigenen Geräte. */
export function clearBackupCloudAccess(): void {
  act({ op: "clear" });
  syncValueChanged(POT_CLOUD_ACCESS);
}

// ── 2949 (E F2): Zugang, den ein entferntes Gerät noch kennt ──────────────────

/**
 * Kennt ein inzwischen ENTFERNTES Gerät diesen Zugang womöglich noch? `true`, wenn
 * ein Zugang hinterlegt ist, dessen letzte echte Änderung VOR der zuletzt
 * übernommenen Geheimnis-Rotation liegt (ohne Stempel: im Zweifel `true`).
 */
export function isBackupCloudAccessKnownToRemovedDevice(): boolean {
  return queryCard<boolean>(CoreCard.Cloud, { access: { q: "knownToRemoved", rotatedAt: getAccountSecretRotatedAt() } });
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────

let cloudAccessSyncWired = false;

/** 3835h: registers once the cards module stands (the value is the core's). */
export function initCloudAccessSync(): Promise<void> {
  if (cloudAccessSyncWired) return Promise.resolve();
  cloudAccessSyncWired = true;
  return whenCards().then(() => {
    registerSyncedValue({
      pot: POT_CLOUD_ACCESS,
      atKey: SYNC_AT_KEY,
      read: () => getBackupCloudAccess(),
      apply: applyAccess,
    });
  });
}
