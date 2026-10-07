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
 *  - Verteilung an weitere Geräte nur Ende-zu-Ende: über die Geräte-Kopplung
 *    (QR, `device-pairing.ts`): der Anker-Umschlag ist per ECDH gegen den
 *    Public-Key des neuen Geräts verschlüsselt — diesen Kanal kann der Server
 *    NICHT öffnen (er kennt den privaten Geräte-Schlüssel nicht). Dazu, gleich
 *    dicht (2941cc): der Nest-Kopplungs-Umschlag (`nest-pairing.ts`) und der
 *    Wiederherstellungs-Tresor beim Nest, verschlossen mit einem Schlüssel aus
 *    dem EUDI-Nachweis (`nest/nest-recovery.ts`, im Onboarding zurückgeholt).
 *    NIEMALS über den Geräte-Sync-Kanal verteilen.
 *  - ROTATION nach Geräte-Entfernung (685): Wird ein Gerät aus dem Konto
 *    entfernt, wechseln die VERBLEIBENDEN Geräte auf ein frisches Geheimnis.
 *    Auch die Rotation reist NIE sync-verschlüsselt (das entfernte Gerät kennt
 *    den alten Schlüssel ja noch!), sondern pro Ziel-Gerät in einem ECDH-Umschlag
 *    gegen einen frisch erzeugten, signierten Einmal-Schlüssel des Ziels
 *    (`account-secret-rotation.ts`). Das alte Geheimnis bleibt als reine
 *    LESE-Gnadenfrist erhalten (`aregoland_account_secret_prev`), damit
 *    Umschläge noch nicht rotierter Geschwister lesbar bleiben; gesendet wird
 *    immer mit dem aktuellen.
 *    WIE WEIT DAS TRÄGT (gemessen, 1531 — hier stand „damit das entfernte an
 *    nichts Neues mehr herankommt"): Sofort wechselt nur der Entferner, die
 *    übrigen erst bei ihrem nächsten Treffen mit ihm. Und die Gnadenfrist ist
 *    genau die Kehrseite: solange sie steht, nimmt dieses Gerät Umschläge an,
 *    die mit dem Geheimnis von VOR der Entfernung verschlossen sind — und das
 *    hat das entfernte Gerät noch. Sie muss darum enden, siehe PREV_GRACE_MS.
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

import { writeLocal, localKey } from "@/app/lib/local-store";
import { repeatAfterActiveCloudRun } from "@/app/lib/cloud-backup-state";
const ACCOUNT_SECRET_KEY = localKey("aregoland_account_secret", {
  stays: "secret",
  why: "Das Konto-Geheimnis kommt nur über die Geräte-Kopplung oder den Rotations-Handschlag aufs Gerät, nie über den Abgleich.",
});

/**
 * 685: Vorgänger-Geheimnis nach einer Rotation — reine LESE-Gnadenfrist für den
 * Geräte-Abgleich (Umschläge von Geschwistern, die die Rotation noch nicht
 * übernommen haben). Wird NIE zum Senden benutzt.
 */
const ACCOUNT_SECRET_PREV_KEY = localKey("aregoland_account_secret_prev", {
  stays: "secret",
  why: "Das vorige Konto-Geheimnis als befristete Lese-Gnadenfrist dieses Geräts nach einer Rotation.",
});

/**
 * Wann das Vorgänger-Geheimnis abgelegt wurde — LOKALE Uhr (ms), nicht der
 * `rotatedAt` des Ausstellers. Der kommt von einem fremden Gerät; eine falsch
 * gestellte Uhr dort würde die Frist hier beliebig verlängern (dieselbe Sorte
 * Fremd-Zeitstempel, die `clampFutureTimestamps` im Abgleich einfängt).
 */
const ACCOUNT_SECRET_PREV_AT_KEY = localKey("aregoland_account_secret_prev_at", {
  stays: "secret",
  why: "Beginn der Gnadenfrist nach der Uhr dieses Geräts; gehört zum lokalen Vorgänger-Geheimnis.",
});

/**
 * Wie lange die Lese-Gnadenfrist längstens steht (Befund des Testers, 1531c).
 *
 * WARUM SIE ÜBERHAUPT ENDEN MUSS: Das entfernte Gerät kennt das Geheinis von vor
 * der Rotation — genau das, was hier als `prev` liegt. Solange `prev` gilt, nimmt
 * dieses Gerät Umschläge an, die damit verschlossen sind; der Absender kann also
 * ein Gerät sein, das längst nicht mehr zum Konto gehört. Bis 1531 wurde `prev`
 * NIRGENDS gelöscht, nur von der nächsten Rotation überschrieben — aus dem kurzen
 * Übergangsfenster, als das es gedacht war (685), wurde ein dauerhafter Zustand.
 *
 * WARUM 14 TAGE: dieselbe Frist, die die Entfernungs-Notiz in `removed-devices.ts`
 * trägt — beides gehört zum Übergang um EIN Entfernen herum. Sie ist der Riegel
 * für den Fall, dass die Rotation nie fertig wird; der Normalfall endet früher und
 * genau: sobald alle Ziele quittiert haben, räumt `account-secret-rotation.ts`
 * `prev` selbst weg (`clearPrevAccountSecret`).
 *
 * Läuft sie ab, während ein Geschwister noch nicht rotiert hat, werden dessen
 * Umschläge unlesbar — das zeigt der Abgleich als Störung an (662p) statt es still
 * zu schlucken, und es heilt in dem Moment, in dem dieses Geschwister den Entferner
 * trifft und den neuen Schlüssel übernimmt.
 */
const PREV_GRACE_MS = 14 * 24 * 60 * 60_000;

/**
 * 685: Zeitstempel (ISO) der zuletzt übernommenen Rotation — LWW-Wächter, damit
 * eine ältere/wiederholte Rotation eine neuere nie überschreibt.
 */
const ACCOUNT_SECRET_ROTATED_AT_KEY = localKey("aregoland_account_secret_rotated_at", {
  stays: "secret",
  why: "Wächter der hier übernommenen Rotation; kommt mit dem Handschlag, nicht über den Abgleich.",
});

/**
 * Cloud-Sicherungs-Upload-Zustand (UPLOAD_STATE_KEY aus cloud-backup-engine.ts,
 * hier als Literal gegen einen Import-Zyklus engine → cloud-crypto → hier).
 * Wird bei jedem Geheimnis-Wechsel gelöscht, damit der nächste Sicherungs-Lauf
 * ALLE Pakete mit dem neuen Schlüssel neu verschlüsselt hochlädt — sonst blieben
 * die alten (mit dem alten Schlüssel bzw. dem eudi_hash-Schlüssel verschlossenen)
 * Pakete liegen und der Hash-Vergleich würde den Re-Upload überspringen.
 */
const CLOUD_UPLOAD_STATE_KEY = "aregoland_cloud_backup_upload_state";

/**
 * 2949 (E F2): The binary-item state of the cloud backup (BINARY_STATE_KEY in
 * cloud-backup-engine.ts, literal for the same import-cycle reason). Photos,
 * voice notes, files and chat media are sealed with the backup key derived from
 * THIS secret. Until 2949 only the package state above was dropped on a secret
 * change, so every binary item kept counting as "unchanged" while its only cloud
 * copy stayed sealed with the OLD key — unreadable for every device once the
 * secret moved on (`decryptBackupBlob` only knows the current key). A resumed
 * chunk upload (`pending`) would even have continued an old-key object with
 * new-key parts.
 *
 * Dropping it makes the next backup run upload every item again, from part 0,
 * with the new key (same chunk path, overwritten in place; the marker goes first,
 * see `uploadChunkedBinary`). It also carries the invariant
 * {@link ownBinaryItemsSealedWithCurrentSecret} relies on: every entry in this
 * state was written under the secret that is current now.
 *
 * Price, accepted: the state also remembered superseded/half-uploaded objects
 * (`stale`, `pending`) and objects of items deleted before the next run; those
 * stay in the user's own cloud as orphans. Rewriting the state instead of
 * dropping it would need the engine's key (held there, see the 2949 report).
 */
const CLOUD_BINARY_STATE_KEY = "aregoland_cloud_backup_binary_state";

/**
 * 2949: One-time catch-up for devices that rotated BEFORE the binary state was
 * dropped on a secret change — their state still lists items sealed with a
 * secret that is gone. Set once the catch-up ran (or was not needed).
 */
const BINARY_REKEY_DONE_KEY = localKey("aregoland_cloud_backup_binary_rekey_v1", {
  stays: "transport",
  why: "Merker dieses Geräts, dass seine Buchhaltung der großen Sicherungs-Elemente einmal auf das aktuelle Konto-Geheimnis gezogen wurde.",
});

/** Counts the drops below; see {@link cloudBackupStateGeneration}. */
let backupStateGeneration = 0;

/**
 * 2949 (E F2): Changes on every drop of the backup state. A backup run started
 * before writes its copy of the state back only while this is unchanged
 * (cloud-backup-engine.ts). It persists AS IT GOES: waiting for its end alone
 * ({@link repeatAfterActiveCloudRun}) left the dropped old-key entries on disk
 * until then — an app closed in that window kept them for good, those items
 * counted as backed up and were never sealed with the new secret.
 */
export function cloudBackupStateGeneration(): number {
  return backupStateGeneration;
}

/**
 * Everything the cloud backup remembers about what it sealed with the previous
 * secret goes — packages and binary items alike. Called on EVERY secret change.
 */
function dropCloudBackupStateForNewSecret(): void {
  backupStateGeneration++;
  try { localStorage.removeItem(CLOUD_UPLOAD_STATE_KEY); } catch { /* Speicher gesperrt */ }
  try { localStorage.removeItem(CLOUD_BINARY_STATE_KEY); } catch { /* Speicher gesperrt */ }
  writeLocal(BINARY_REKEY_DONE_KEY, "1");
  // 2912w: a backup run in flight holds its own copy of both states and writes it
  // back whole at its end — that would bring the old-key entries back. Drop again
  // once the run is over.
  // (The generation above already keeps that run from writing; the repeat stays as
  // the second lock for a state written by anything else.)
  repeatAfterActiveCloudRun(dropCloudBackupStateForNewSecret);
}

/**
 * 2949: The catch-up above. Only a device that ever ADOPTED a rotation can hold
 * old-key entries (pairing lands on a fresh device, whose state is empty); for all
 * others the marker is simply set. Cheap enough for every key derivation.
 */
function catchUpBinaryRekey(): void {
  try {
    if (localStorage.getItem(BINARY_REKEY_DONE_KEY) === "1") return;
    if (localStorage.getItem(ACCOUNT_SECRET_ROTATED_AT_KEY)) {
      backupStateGeneration++;
      localStorage.removeItem(CLOUD_BINARY_STATE_KEY);
    }
  } catch { return; /* Speicher gesperrt — nächster Zugriff */ }
  writeLocal(BINARY_REKEY_DONE_KEY, "1");
}

/**
 * 2949 (E F2): Which own binary items of `category` THIS device uploaded under the
 * current secret — i.e. which own cloud copies the current backup key opens. A
 * cloud listing only says a path exists; after a rotation that path still holds an
 * old-key object until the item went up again. Whoever replaces a local original
 * by its preview because "the own cloud copy exists" must intersect with this.
 *
 * Holds because the binary state is dropped on every secret change
 * ({@link dropCloudBackupStateForNewSecret}) and the engine writes an entry's
 * `updatedAt` only after the upload of that version completed. An entry that is
 * only `pending` (never finished) does not count.
 */
export function ownBinaryItemsSealedWithCurrentSecret(
  category: string,
  store: { getItem(key: string): string | null } = localStorage,
): Set<string> {
  const out = new Set<string>();
  catchUpBinaryRekey();
  let state: unknown;
  try { state = JSON.parse(store.getItem(CLOUD_BINARY_STATE_KEY) ?? "{}"); } catch { return out; }
  const known = state && typeof state === "object" ? (state as Record<string, unknown>)[category] : null;
  if (!known || typeof known !== "object") return out;
  for (const [id, entry] of Object.entries(known as Record<string, unknown>)) {
    if (entry && typeof entry === "object" && typeof (entry as { updatedAt?: unknown }).updatedAt === "string") {
      out.add(id);
    }
  }
  return out;
}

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
 * Wert, wird der Cloud-Upload-Zustand verworfen — Pakete UND große Elemente
 * (2949) —, damit alles mit dem neuen Schlüssel neu hochgeladen wird.
 */
export function setAccountSecret(secret: string): void {
  const normalized = secret.trim();
  if (!normalized) return;
  if (getAccountSecret() === normalized) return;
  memoryFallbackSecret = normalized;
  // 1445: `writeLocal` wirft nicht mehr — scheitert es, trägt der Sitzungs-
  // Fallback oben, und der nächste Zugriff versucht es erneut.
  writeLocal(ACCOUNT_SECRET_KEY, normalized);
  dropCloudBackupStateForNewSecret();
}

/**
 * Liefert das Konto-Geheimnis; existiert noch keines, wird es erzeugt (das
 * ist der „erstes Gerät des Kontos"-Fall — oder ein Bestandsgerät direkt nach
 * dem Update, siehe Datei-Kopf). Auch die Erst-Erzeugung verwirft den
 * Cloud-Upload-Zustand: Bestands-Sicherungen liegen noch mit dem alten
 * eudi_hash-Schlüssel in der Cloud und müssen neu verschlüsselt werden.
 */
/**
 * 685: Vorgänger-Geheimnis (Lese-Gnadenfrist nach Rotation), oder null.
 *
 * 1531: Abgelaufenes wird beim Lesen weggeräumt — kein eigener Aufräum-Takt für
 * so etwas Kleines (gleiche Bauart wie `getRemovedDeviceNotes`). Fehlt der
 * Zeitstempel (Bestandsgerät, das vor 1531 rotiert hat), gilt die Frist ab JETZT:
 * ein fehlender Stempel ist kein Freibrief, aber auch kein Grund, einem
 * Geschwister mitten im Übergang den Schlüssel unter den Füßen wegzuziehen.
 */
export function getPrevAccountSecret(): string | null {
  try {
    const v = localStorage.getItem(ACCOUNT_SECRET_PREV_KEY);
    if (!v || !v.trim()) return null;
    const at = Number(localStorage.getItem(ACCOUNT_SECRET_PREV_AT_KEY) ?? "");
    if (!Number.isFinite(at) || at <= 0) {
      writeLocal(ACCOUNT_SECRET_PREV_AT_KEY, String(Date.now()));
      return v;
    }
    // Eine Uhr, die zurückgestellt wurde, darf die Frist nicht verlängern.
    // Liegt der Stempel in der Zukunft (Uhr sprang vor und wurde danach
    // korrigiert), wird er auf JETZT zurückgeholt — sonst liefe die Frist nicht
    // etwa ab jetzt, sondern erst, wenn die echte Zeit den Stempel eingeholt hat,
    // also praktisch nie. Einmal 14 Tage zu viel ist der Preis; „nie" wäre der
    // Zustand, den 1531 gerade abschafft.
    const now = Date.now();
    if (at > now) {
      writeLocal(ACCOUNT_SECRET_PREV_AT_KEY, String(now));
      return v;
    }
    if (now - at > PREV_GRACE_MS) {
      clearPrevAccountSecret();
      return null;
    }
    return v;
  } catch { /* Storage nicht lesbar */ }
  return null;
}

/**
 * 1531: Die Lese-Gnadenfrist beenden. Zwei Anlässe, beide in
 * `account-secret-rotation.ts`:
 *  - alle Ziele haben quittiert (die Pendenz ist leer) — dann sendet niemand mehr
 *    mit dem alten Geheimnis, und `prev` ist nur noch eine offene Tür;
 *  - es gab nie ein Ziel (Zwei-Geräte-Konto) — dann war sie nie nötig.
 * Dazu der Ablauf-Fall in `getPrevAccountSecret`.
 *
 * DEN SPEICHER ZU LEEREN GENÜGT NICHT: Aus dem Geheimnis wird beim Aufsetzen ein
 * CryptoKey abgeleitet, der danach im Arbeitsspeicher des Abgleichs liegt
 * (`device-sync.ts`, `prevKey`). Wer nur hier abräumt, lässt ihn bis zum nächsten
 * App-Start scharf. Beide Wege ziehen ihn darum auch dort: die Pendenz über
 * `dropPrevKey()`, der Ablauf an der Benutzungs-Stelle selbst.
 */
export function clearPrevAccountSecret(): void {
  try {
    localStorage.removeItem(ACCOUNT_SECRET_PREV_KEY);
    localStorage.removeItem(ACCOUNT_SECRET_PREV_AT_KEY);
  } catch { /* Speicher gesperrt — der nächste Anlauf räumt weg */ }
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
    // 1531: Die Frist zählt ab HIER, nach der lokalen Uhr — siehe
    // ACCOUNT_SECRET_PREV_AT_KEY. `rotatedAt` taugt dafür nicht, der stammt vom
    // Aussteller.
    writeLocal(ACCOUNT_SECRET_PREV_AT_KEY, String(Date.now()));
  }
  setAccountSecret(normalized);
  writeLocal(ACCOUNT_SECRET_ROTATED_AT_KEY, rotatedAt);
}

export function ensureAccountSecret(): string {
  const existing = getAccountSecret();
  if (existing) {
    catchUpBinaryRekey();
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
  dropCloudBackupStateForNewSecret();
  return fresh;
}
