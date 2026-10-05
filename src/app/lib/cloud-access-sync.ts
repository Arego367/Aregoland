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
 */

import { registerSyncedValue, syncValueChanged, defineValuePot } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { getAccountSecretRotatedAt } from "@/app/auth/account-secret";

const ACCESS_KEY = localKey("aregoland_backup_cloud_access", { travels: "pot", pot: "cloud_access" });
/** LWW-Stempel (echter Änderungs-Zeitpunkt) — verwaltet die Engine über `atKey`. */
const SYNC_AT_KEY = localKey("aregoland_backup_cloud_access_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_CLOUD_ACCESS = defineValuePot("cloud_access");

/**
 * Cloud-Zugang für den Geräteabgleich (Aufgabe 486k). Das ist der Anbieter-Zugang
 * der EIGENEN Cloud des Nutzers (z.B. eine Hetzner Storage Box als WebDAV/SFTP, ein
 * eigener S3-Bucket), den der Byte-Transfer (486n) nutzt, um direkt — am Server
 * vorbei — in die eigene Cloud zu schreiben/lesen. `provider` ist der bekannte
 * Anbieter-Schlüssel (`webdav` | `sftp` | `custom-s3` …, vgl. ProviderChainSheet),
 * `config` trägt die anbieter-spezifischen Felder. Wird NUR P2P E2E verteilt; der
 * Server bekommt ihn nie zu sehen. `label` ist optional rein für die Anzeige.
 */
export interface BackupCloudAccessSync {
  provider: string;
  config: Record<string, unknown>;
  label?: string;
}

/** Liest den lokal hinterlegten Cloud-Zugang (vom Byte-Transfer 486n gelesen). */
export function getBackupCloudAccess(): BackupCloudAccessSync | null {
  try {
    const raw = readLocal(ACCESS_KEY);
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

/** Empfangenen Zugang lokal übernehmen (LWW entscheidet die Engine). */
function applyAccess(value: unknown): void {
  if (value) {
    // 1445: nicht abgelegt = nicht übernommen (der Verteiler prüft das zusätzlich
    // über den Ablehnungs-Zähler und trägt den Wert dann nicht in die Historie).
    if (!writeLocal(ACCESS_KEY, JSON.stringify(value))) return;
  } else {
    try { localStorage.removeItem(ACCESS_KEY); } catch { return; }
  }
  window.dispatchEvent(new Event("aregoland-backup-cloud-access-updated"));
}

// ── Schreibseite (lokaler Eintrag → speichern + an eigene Geräte verteilen) ──

/**
 * Trägt den Cloud-Zugang lokal ein (manueller Eintrag = Fallback) UND verteilt ihn
 * P2P E2E an die eigenen verknüpften Geräte. Aras' Komfort-Standard: einmal
 * eintragen, alle eigenen Geräte bekommen ihn. Der Server sieht ihn nie.
 */
export function setBackupCloudAccess(access: BackupCloudAccessSync): void {
  // 1445: Liegt der Zugang lokal nicht, wird er auch nicht verteilt — sonst
  // hätten die anderen Geräte einen Zugang, den dieses Gerät selbst nicht hat.
  if (!writeLocal(ACCESS_KEY, JSON.stringify(access))) return;
  window.dispatchEvent(new Event("aregoland-backup-cloud-access-updated"));
  syncValueChanged(POT_CLOUD_ACCESS);
}

/**
 * Entfernt den Cloud-Zugang lokal und verteilt die Entfernung an die eigenen
 * Geräte (leerer Wert via LWW). Für „diese Cloud nicht mehr als Abgleich-Ziel".
 */
export function clearBackupCloudAccess(): void {
  try {
    localStorage.removeItem(ACCESS_KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event("aregoland-backup-cloud-access-updated"));
  syncValueChanged(POT_CLOUD_ACCESS);
}

/** Verteilt den aktuellen lokalen Zugang an die eigenen Geräte (z.B. nach Reconnect). */
export function broadcastBackupCloudAccess(): void {
  syncValueChanged(POT_CLOUD_ACCESS);
}

// ── 2949 (E F2): Zugang, den ein entferntes Gerät noch kennt ──────────────────

/**
 * Kennt ein inzwischen ENTFERNTES Gerät diesen Zugang womöglich noch?
 *
 * Nach dem Entfernen eines Geräts wechselt das Konto-Geheimnis (685) — neue
 * Sicherungen kann das entfernte Gerät damit nicht mehr öffnen. Den Anbieter-Zugang
 * (S3-Schlüssel, WebDAV-Passwort) hat es aber behalten, und mit ihm kann es im
 * Speicher des Nutzers weiter löschen, überschreiben und Platz verbrauchen. Das
 * kann die App nicht zurückdrehen: der Zugang gehört dem Anbieter, nur dort lässt
 * er sich ersetzen. Sagen kann sie es — das beantwortet diese Frage.
 *
 * `true`, wenn ein Zugang hinterlegt ist, dessen letzte echte Änderung (der
 * LWW-Stempel des Topfs, er reist mit dem Wert) VOR der zuletzt übernommenen
 * Geheimnis-Rotation liegt. Trägt der Nutzer danach einen neuen Zugang ein, ist
 * die Frage erledigt — auf jedem eigenen Gerät, denn der neue Zugang reist nur
 * noch mit dem neuen Geheimnis. Ohne Stempel: im Zweifel `true`.
 */
export function isBackupCloudAccessKnownToRemovedDevice(): boolean {
  if (!getBackupCloudAccess()) return false;
  const rotatedAt = Date.parse(getAccountSecretRotatedAt() ?? "");
  if (!Number.isFinite(rotatedAt)) return false;
  const changedAt = Date.parse(readLocal(SYNC_AT_KEY) ?? "");
  return !Number.isFinite(changedAt) || changedAt < rotatedAt;
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────

let cloudAccessSyncWired = false;

export function initCloudAccessSync(): void {
  if (cloudAccessSyncWired) return;
  cloudAccessSyncWired = true;

  registerSyncedValue({
    pot: POT_CLOUD_ACCESS,
    atKey: SYNC_AT_KEY,
    read: () => getBackupCloudAccess(),
    apply: applyAccess,
  });
}
