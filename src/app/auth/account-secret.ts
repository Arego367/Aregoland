/**
 * Konto-Geheimnis — client-only Seed für alles E2E-Schlüsselmaterial der
 * eigenen Geräte (Geräte-Abgleich `device-sync.ts` + Cloud-Sicherung
 * `cloud-crypto.ts`).
 *
 * WARUM ES DIESES GEHEIMNIS GIBT (660-Krypto-Audit): Früher wurden Sync- und
 * Backup-Schlüssel per HKDF allein aus dem eudi_hash abgeleitet. Der eudi_hash
 * ist aber der ÖFFENTLICHE Konto-Anker — er geht im Klartext an den Server
 * (`/eudi/register`) und liegt dort dauerhaft (user_auth / eudi_identity_link).
 * Der Server hätte also beide Schlüssel jederzeit selbst nachrechnen und den
 * kompletten Geräte-Abgleich (inkl. privatem Konto-Schlüssel, Cloud-Zugangsdaten)
 * sowie die Cloud-Sicherung entschlüsseln können. Mit echtem EUDI (~2027) MUSS
 * der Anker sogar zum Server — er taugt darum NIE als Schlüssel-Seed.
 *
 * DAS MODELL SEITDEM (Aras-Entscheidung, 662):
 *  - eudi_hash  = reiner Server-Anker (Konto-Treffpunkt: Geräte-Registry,
 *    Recovery-Suche, Bann-Liste). Kein Schlüsselmaterial.
 *  - Konto-Geheimnis (diese Datei) = 32 Zufalls-Bytes, erzeugt auf dem ersten
 *    Gerät des Kontos, gespeichert NUR lokal. Es geht NIE zum Server — auch
 *    nicht verschlüsselt, auch nicht in die Cloud-Sicherung (die ist ja mit
 *    einem daraus abgeleiteten Schlüssel verschlossen — zirkulär und damit
 *    nutzlos, siehe ACCOUNT_KEYS in cloud-backup-engine.ts).
 *  - Verteilung an weitere Geräte AUSSCHLIESSLICH über die saubere
 *    Geräte-Kopplung (QR, `device-pairing.ts`): der Anker-Umschlag ist per
 *    ECDH gegen den Public-Key des neuen Geräts verschlüsselt — diesen Kanal
 *    kann der Server NICHT öffnen (er kennt den privaten Geräte-Schlüssel
 *    nicht). NIEMALS über den Geräte-Sync-Kanal verteilen.
 *  - ROTATION nach Geräte-Entfernung (685): Wird ein Gerät aus dem Konto
 *    entfernt, wechseln die VERBLEIBENDEN Geräte auf ein frisches Geheimnis,
 *    damit das entfernte an nichts Neues mehr herankommt. Auch die Rotation
 *    reist NIE sync-verschlüsselt (das entfernte Gerät kennt den alten
 *    Schlüssel ja noch!), sondern pro Ziel-Gerät in einem ECDH-Umschlag gegen
 *    einen frisch erzeugten, signierten Einmal-Schlüssel des Ziels
 *    (`account-secret-rotation.ts`). Das alte Geheimnis bleibt als reine
 *    LESE-Gnadenfrist erhalten (`aregoland_account_secret_prev`), damit
 *    Umschläge noch nicht rotierter Geschwister lesbar bleiben; gesendet wird
 *    immer mit dem aktuellen.
 *
 * WIEDERHERSTELLUNG (Code-Notiz, Aras 662d):
 *  (a) ZIEL: Die Konto-Wiederherstellung verlangt künftig eine
 *      EUDI-Identifikation über die EUDI-Wallet — die Wallet ersetzt dann den
 *      heutigen selbst-gewürfelten Hash als Nachweis (identity.ts,
 *      recoverByEudiHash / Server `/eudi/recover`).
 *  (b) INTERIM-GRENZE (Testphase, bewusst): Wer NUR den eudi_hash kennt, kann
 *      das Konto zwar am Server wiederfinden und ein Gerät anhängen — aber die
 *      E2E-Daten (Geräte-Abgleich, Cloud-Sicherung) NICHT lesen, weil das
 *      Konto-Geheimnis fehlt. Ohne ein Bestandsgerät zum Koppeln ist die
 *      E2E-Sicherung also noch nicht wiederherstellbar. Genau das ist echtes
 *      E2E: auch wir können es nicht.
 *
 * Ein Gerät, das per Hash-Recovery (ohne Kopplung) in ein Konto kommt, erzeugt
 * hier lazy ein EIGENES frisches Geheimnis — es sieht die Alt-Daten nicht und
 * seine Uploads sind für die anderen Geräte unlesbar, bis es einmal sauber
 * gekoppelt wurde (dann übernimmt es das Geheimnis des scannenden Geräts und
 * alles wird neu verschlüsselt).
 */

import { writeLocal } from "@/app/lib/local-store";
const ACCOUNT_SECRET_KEY = "aregoland_account_secret";

/**
 * 685: Vorgänger-Geheimnis nach einer Rotation — reine LESE-Gnadenfrist für den
 * Geräte-Abgleich (Umschläge von Geschwistern, die die Rotation noch nicht
 * übernommen haben). Wird NIE zum Senden benutzt.
 */
const ACCOUNT_SECRET_PREV_KEY = "aregoland_account_secret_prev";

/**
 * 685: Zeitstempel (ISO) der zuletzt übernommenen Rotation — LWW-Wächter, damit
 * eine ältere/wiederholte Rotation eine neuere nie überschreibt.
 */
const ACCOUNT_SECRET_ROTATED_AT_KEY = "aregoland_account_secret_rotated_at";

/**
 * Cloud-Sicherungs-Upload-Zustand (UPLOAD_STATE_KEY aus cloud-backup-engine.ts,
 * hier als Literal gegen einen Import-Zyklus engine → cloud-crypto → hier).
 * Wird bei jedem Geheimnis-Wechsel gelöscht, damit der nächste Sicherungs-Lauf
 * ALLE Pakete mit dem neuen Schlüssel neu verschlüsselt hochlädt — sonst blieben
 * die alten (mit dem alten Schlüssel bzw. dem eudi_hash-Schlüssel verschlossenen)
 * Pakete liegen und der Hash-Vergleich würde den Re-Upload überspringen.
 */
const CLOUD_UPLOAD_STATE_KEY = "aregoland_cloud_backup_upload_state";

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** Erzeugt ein frisches Konto-Geheimnis (32 Zufalls-Bytes, base64url). */
export function generateAccountSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * In-Memory-Halt für den Fall, dass localStorage nicht schreibbar ist (Quota):
 * Ohne ihn würde `ensureAccountSecret` bei JEDEM Aufruf ein anderes Geheimnis
 * würfeln — Sync- und Backup-Schlüssel wären dann sogar innerhalb einer Sitzung
 * instabil. So bleibt der Schlüssel wenigstens pro Sitzung stabil; persistiert
 * wird beim nächsten erfolgreichen Zugriff.
 */
let memoryFallbackSecret: string | null = null;

/** Das gespeicherte Konto-Geheimnis, oder null. */
export function getAccountSecret(): string | null {
  try {
    const v = localStorage.getItem(ACCOUNT_SECRET_KEY);
    if (v && v.trim()) return v;
  } catch { /* Storage nicht lesbar → Sitzungs-Fallback */ }
  return memoryFallbackSecret;
}

/**
 * Setzt das Konto-Geheimnis (aus der Geräte-Kopplung übernommen). Wechselt der
 * Wert, wird der Cloud-Upload-Zustand verworfen, damit alle Sicherungs-Pakete
 * mit dem neuen Schlüssel neu hochgeladen werden.
 */
export function setAccountSecret(secret: string): void {
  const normalized = secret.trim();
  if (!normalized) return;
  if (getAccountSecret() === normalized) return;
  memoryFallbackSecret = normalized;
  // 1445: `writeLocal` wirft nicht mehr — scheitert es, trägt der Sitzungs-
  // Fallback oben, und der nächste Zugriff versucht es erneut.
  writeLocal(ACCOUNT_SECRET_KEY, normalized);
  try { localStorage.removeItem(CLOUD_UPLOAD_STATE_KEY); } catch { /* Speicher gesperrt */ }
}

/**
 * Liefert das Konto-Geheimnis; existiert noch keines, wird es erzeugt (das
 * ist der „erstes Gerät des Kontos"-Fall — oder ein Bestandsgerät direkt nach
 * dem Update, siehe Datei-Kopf). Auch die Erst-Erzeugung verwirft den
 * Cloud-Upload-Zustand: Bestands-Sicherungen liegen noch mit dem alten
 * eudi_hash-Schlüssel in der Cloud und müssen neu verschlüsselt werden.
 */
/** 685: Vorgänger-Geheimnis (Lese-Gnadenfrist nach Rotation), oder null. */
export function getPrevAccountSecret(): string | null {
  try {
    const v = localStorage.getItem(ACCOUNT_SECRET_PREV_KEY);
    if (v && v.trim()) return v;
  } catch { /* Storage nicht lesbar */ }
  return null;
}

/** 685: ISO-Zeitstempel der zuletzt übernommenen Rotation, oder null. */
export function getAccountSecretRotatedAt(): string | null {
  try {
    const v = localStorage.getItem(ACCOUNT_SECRET_ROTATED_AT_KEY);
    if (v && v.trim()) return v;
  } catch { /* Storage nicht lesbar */ }
  return null;
}

/**
 * 685: Übernimmt ein rotiertes Konto-Geheimnis. Das bisherige wandert als reine
 * Lese-Gnadenfrist nach `aregoland_account_secret_prev` (Umschläge noch nicht
 * rotierter Geschwister bleiben lesbar), der Rotations-Zeitstempel wird als
 * LWW-Wächter persistiert. `setAccountSecret` verwirft dabei wie immer den
 * Cloud-Upload-Zustand, damit die Sicherung mit dem neuen Schlüssel neu hochlädt.
 */
export function applyRotatedAccountSecret(newSecret: string, rotatedAt: string): void {
  const normalized = newSecret.trim();
  if (!normalized || !rotatedAt) return;
  const current = getAccountSecret();
  if (current && current !== normalized) {
    writeLocal(ACCOUNT_SECRET_PREV_KEY, current);
  }
  setAccountSecret(normalized);
  writeLocal(ACCOUNT_SECRET_ROTATED_AT_KEY, rotatedAt);
}

export function ensureAccountSecret(): string {
  const existing = getAccountSecret();
  if (existing) {
    // Sitzungs-Fallback nachpersistieren, falls der Storage inzwischen wieder
    // schreibbar ist (Quota-Erholung).
    if (memoryFallbackSecret === existing) {
      writeLocal(ACCOUNT_SECRET_KEY, existing); // klappt es nicht, bleibt der Sitzungs-Fallback
    }
    return existing;
  }
  const fresh = generateAccountSecret();
  memoryFallbackSecret = fresh;
  // 1445: wie oben — scheitert das Ablegen, hält der Sitzungs-Fallback den
  // Schlüssel pro Sitzung stabil.
  writeLocal(ACCOUNT_SECRET_KEY, fresh);
  try { localStorage.removeItem(CLOUD_UPLOAD_STATE_KEY); } catch { /* Speicher gesperrt */ }
  return fresh;
}
