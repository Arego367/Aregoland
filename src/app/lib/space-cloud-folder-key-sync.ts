/**
 * Aregoland — Ordner-Schlüssel-Verteilung über die Haus-Sync
 * (Aufgabe 418f, Wolke-Krypto Schritt 2/5, Card 6.74 / 10.7).
 *
 * Baut auf Schritt 1 auf (`space-cloud-folder-key.ts`): pro eingeschränktem
 * Ordner gibt es einen AES-256-Zufalls-Schlüssel (`FolderKey`), den der Gründer
 * per ECIES für jeden berechtigten Leser einzeln „verpackt".
 *
 * Dieser Schritt verteilt diese verpackten Schlüssel:
 *
 *  1. LIVE über die bestehende Haus-Sync — der Gründer schickt jedem Empfänger
 *     einzeln einen `CloudFolderKeyMessage` über `sendSpaceSync` (1:1-libsignal-
 *     Session, gleicher opaker `SpaceSyncEnvelope` wie der Voll-Sync). Der
 *     Server routet nur Ciphertext, sieht weder Schlüssel noch wer-darf-was.
 *  2. PERSISTENT in der server-seitigen Blob-Ablage (`POST /space-cloud-folder-key`,
 *     Schritt 1) — damit ein Leser nach Offline-Phase / Neuinstallation seine
 *     Blobs über `fetchFolderKeysFromServer` nachholt (die Haus-Sync puffert
 *     offline nicht, Grundsatz 379a).
 *
 * „An eine Rolle" = der Aufrufer (UI, Schritt 4) löst die Rolle in die aktuellen
 * Mitglieder-DeviceIds auf und übergibt sie als `recipientDeviceIds`; „an einen
 * einzelnen Nutzer" = eine einelementige Liste.
 *
 * Recht entziehen: der Aufrufer erzeugt einen NEUEN `FolderKey` (neue `keyId`,
 * `generateFolderKey()`) und ruft `distributeFolderKey` nur mit der verbleibenden
 * Menge auf. Alte Dateien bleiben für den Entzogenen lesbar (er hat den alten
 * Schlüssel gecacht) — „wirkt für künftige Daten".
 *
 * Empfänger entpackt (`unwrapFolderKey`) und cached den Ordner-Schlüssel lokal
 * (`space-cloud-folder-key-cache.ts`, analog MLS-Epoch-Cache). Schritt 3 zieht
 * daraus beim Up-/Download den passenden Schlüssel.
 */
import type { SigningKey } from '@/app/auth/crypto';
import {
  wrapFolderKeyForRecipient,
  unwrapFolderKey,
  generateFolderKey,
  SPACE_NAME_FOLDER_ID,
  type FolderKey,
} from '@/app/lib/space-cloud-folder-key';
import { cacheFolderKey, loadLatestFolderKey, loadLatestFolderKeysForSpace } from '@/app/lib/space-cloud-folder-key-cache';
import { storeFolderKeyBlobs, fetchFolderKeyBlobs, fetchAllFolderKeyBlobs, type WrappedFolderKeyEntry } from '@/app/lib/space-cloud-api';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadFolderSharePolicy } from '@/app/lib/space-cloud-folder-share-policy';

/**
 * Nutzlast, die über den Haus-Sync-Envelope reist. `kind` unterscheidet sie vom
 * Voll-Sync (der kein `kind` trägt); `space_id` ist die Klartext-Routing-Hilfe,
 * die der Envelope ohnehin braucht.
 */
export interface CloudFolderKeyMessage {
  kind: 'cloud-folder-key';
  space_id: string;
  folder_id: string;
  key_id: string;
  /** Genau für diesen Empfänger gewrappter Schlüssel (Base64-PWv1-Blob). */
  wrapped_blob: string;
  recipient_device_id: string;
  set_by: string;
  set_at: string;
}

/** True, wenn ein entschlüsselter Sync-Payload ein Ordner-Schlüssel ist. */
export function isCloudFolderKeyMessage(payload: unknown): payload is CloudFolderKeyMessage {
  return !!payload && typeof payload === 'object' && (payload as { kind?: unknown }).kind === 'cloud-folder-key';
}

export interface DistributeFolderKeyResult {
  /** Empfänger, an die der Schlüssel verteilt wurde (Blob abgelegt + live gepusht). */
  delivered: string[];
  /** Empfänger ohne gelernten P-256-Schlüssel (nie zusammen online) — Freigabe
   *  folgt automatisch, sobald sie einmal online waren. Die UI (Schritt 4) zeigt
   *  das an, statt einen Fehler zu werfen. */
  skippedNoKey: string[];
}

/**
 * Gründer-Pfad. Wrappt `folderKey` für jeden Empfänger, legt die Blobs
 * persistent ab (`POST /space-cloud-folder-key`) und pusht jeden Schlüssel live
 * über die Haus-Sync. Cached den Schlüssel zusätzlich lokal beim Gründer
 * selbst, damit er eingeschränkte Ordner ver-/entschlüsseln kann (Schritt 3).
 */
export async function distributeFolderKey(args: {
  spaceId: string;
  folderId: string;
  folderKey: FolderKey;
  recipientDeviceIds: string[];
  signingKey: SigningKey;
  founderDeviceId: string;
}): Promise<DistributeFolderKeyResult> {
  const { spaceId, folderId, folderKey, signingKey, founderDeviceId } = args;
  const setAt = new Date().toISOString();

  // Gründer cached den eigenen Schlüssel direkt — er muss nicht für sich selbst
  // wrappen und bleibt auch ohne Server-Roundtrip lesefähig.
  await cacheFolderKey({ spaceId, folderId, folderKey, setBy: founderDeviceId, setAt });

  // Empfänger-Liste dedupliziert + ohne den Gründer selbst.
  const recipients = Array.from(new Set(args.recipientDeviceIds)).filter(
    (id) => id && id !== founderDeviceId,
  );

  const entries: WrappedFolderKeyEntry[] = [];
  const wrappedByRecipient = new Map<string, string>();
  const skippedNoKey: string[] = [];

  for (const recipient of recipients) {
    try {
      const info = await lookupRecipientPublicKey(recipient);
      const wrapped = await wrapFolderKeyForRecipient(folderKey, recipient, info.public_key_jwk);
      entries.push({ recipient_device_id: recipient, wrapped_blob: wrapped });
      wrappedByRecipient.set(recipient, wrapped);
    } catch (err) {
      // Schlüssel des Mitglieds noch nicht gelernt (nie zusammen online) — Freigabe
      // zurückhalten, kein harter Fehler (gleiche Semantik wie der Cross-Owner-Upload).
      if (err instanceof Error && err.message === 'cross_owner_recipient_key_not_learned') {
        skippedNoKey.push(recipient);
        continue;
      }
      skippedNoKey.push(recipient);
    }
  }

  // Persistente Ablage in einem Rutsch (idempotent, INSERT OR REPLACE).
  if (entries.length > 0) {
    try {
      await storeFolderKeyBlobs(signingKey, founderDeviceId, spaceId, folderId, folderKey.keyId, entries);
    } catch (err) {
      // Persistenz fehlgeschlagen — Live-Push trotzdem versuchen, der Catch-up
      // holt später nach. Nicht abbrechen (fire-and-forget-Charakter).
      console.warn('[folder-key] persistente Ablage fehlgeschlagen', err);
    }
  }

  // Live-Push pro Empfänger über die Haus-Sync (fire-and-forget; offline wird
  // über fetchFolderKeysFromServer nachgeholt).
  const delivered: string[] = [];
  for (const [recipient, wrapped] of wrappedByRecipient) {
    const message: CloudFolderKeyMessage = {
      kind: 'cloud-folder-key',
      space_id: spaceId,
      folder_id: folderId,
      key_id: folderKey.keyId,
      wrapped_blob: wrapped,
      recipient_device_id: recipient,
      set_by: founderDeviceId,
      set_at: setAt,
    };
    sendSpaceSync(recipient, message).catch(() => {});
    delivered.push(recipient);
  }

  return { delivered, skippedNoKey };
}

/**
 * 418m — Stellt sicher, dass für einen kleinen Raum (ohne MLS-Gruppe) ein
 * Space-Namens-Schlüssel existiert und an alle Mitglieder verteilt ist, bevor
 * ein Datei-/Ordner-Name verschlüsselt wird (`encryptSpaceCloudName` zieht ihn
 * dann aus dem Cache). In MLS-Räumen deckt der Per-Epoch-Schlüssel die Namen
 * (`enc:sn1:`) — dort ist diese Funktion ein No-op (der Aufrufer ruft sie nur
 * für kleine Räume, ohne MLS-Group-State).
 *
 * Idempotent: liegt schon ein Namens-Schlüssel im Cache, passiert nichts (keine
 * erneute Verteilung). Erst-Aufruf erzeugt eine Generation und verteilt sie über
 * `distributeFolderKey` an alle aktuellen Mitglieder. Nur der Gründer (einziger
 * Schreiber im kleinen Raum, Sofort-Riegel) ruft das im Schreibpfad auf.
 */
export async function ensureSpaceNameKey(args: {
  spaceId: string;
  recipientDeviceIds: string[];
  signingKey: SigningKey;
  founderDeviceId: string;
}): Promise<FolderKey> {
  const { spaceId, recipientDeviceIds, signingKey, founderDeviceId } = args;
  const existing = await loadLatestFolderKey(spaceId, SPACE_NAME_FOLDER_ID);
  if (existing) return existing;
  const nameKey = generateFolderKey();
  await distributeFolderKey({
    spaceId,
    folderId: SPACE_NAME_FOLDER_ID,
    folderKey: nameKey,
    recipientDeviceIds,
    signingKey,
    founderDeviceId,
  });
  return nameKey;
}

export interface RedistributeToMemberResult {
  /** Ordner-Ids, deren geltender Schlüssel an das neue Mitglied verteilt wurde. */
  folderIds: string[];
  /** Eingeschränkte Ordner (Freigabe-Merker `mode === 'restricted'`, 418h), die
   *  bewusst übersprungen wurden — ein Beitritt gewährt sie NICHT automatisch,
   *  das bleibt die ausdrückliche Freigabe-Entscheidung des Gründers. */
  skippedRestricted: string[];
  /** Mindestens ein Schlüssel konnte noch nicht verteilt werden, weil der
   *  P-256-Schlüssel des Neuen noch nicht gelernt ist (nie zusammen online). Die
   *  Verteilung folgt automatisch, sobald er einmal online war. */
  skippedNoKey: boolean;
}

/**
 * 418n — Nachverteilung bei Beitritt. Tritt ein neues Mitglied einem kleinen Raum
 * (ohne MLS-Gruppe) bei, bekommt es die geltenden RAUM-WEITEN Ordner-Schlüssel
 * nachgereicht, damit es bereits abgelegte verschlüsselte Dateien (und Namen,
 * 418m) lesen kann. Konsistent mit dem MLS-Welcome großer Räume, das den
 * Gruppen-Schlüssel beim Beitritt selbst zustellt — beim Klein-Raum-Pfad fehlte
 * dieses Nachreichen bisher (der Neue blieb ausgesperrt, bis der Gründer erneut
 * freigab).
 *
 * Verteilt wird die JÜNGSTE Generation jedes raum-weiten Ordner-Schlüssels, den
 * der Annehmende gecacht hat — inklusive Space-Namens-Schlüssel
 * (`SPACE_NAME_FOLDER_ID`, 418m). KEIN Schlüssel-Wechsel: der bestehende
 * `folderKey` wird nur zusätzlich für das neue Mitglied gewrappt (über
 * `distributeFolderKey`), nicht rotiert — der Neue soll ja die ALTEN Dateien
 * lesen.
 *
 * EINGESCHRÄNKTE Ordner (`mode === 'restricted'`, 418h) werden ÜBERSPRUNGEN: ein
 * Beitritt gewährt keine eingeschränkten Ordner automatisch. Großer Raum (MLS
 * deckt Inhalt + Namen) oder Annehmender ohne gecachte Schlüssel → No-op.
 */
export async function redistributeFolderKeysToMember(args: {
  spaceId: string;
  newMemberDeviceId: string;
  signingKey: SigningKey;
  founderDeviceId: string;
}): Promise<RedistributeToMemberResult> {
  const { spaceId, newMemberDeviceId, signingKey, founderDeviceId } = args;
  const result: RedistributeToMemberResult = { folderIds: [], skippedRestricted: [], skippedNoKey: false };
  if (!newMemberDeviceId || newMemberDeviceId === founderDeviceId) return result;

  const keysByFolder = await loadLatestFolderKeysForSpace(spaceId);
  for (const [folderId, folderKey] of keysByFolder) {
    // Eingeschränkte Ordner überspringen — Beitritt gewährt sie nicht (der
    // Namens-Schlüssel ist nie eingeschränkt und wird immer nachgereicht).
    if (folderId !== SPACE_NAME_FOLDER_ID && loadFolderSharePolicy(spaceId, folderId)?.mode === 'restricted') {
      result.skippedRestricted.push(folderId);
      continue;
    }
    const dist = await distributeFolderKey({
      spaceId,
      folderId,
      folderKey,
      recipientDeviceIds: [newMemberDeviceId],
      signingKey,
      founderDeviceId,
    });
    if (dist.skippedNoKey.includes(newMemberDeviceId)) result.skippedNoKey = true;
    else result.folderIds.push(folderId);
  }
  return result;
}

/**
 * Empfänger-Pfad (Live). Entpackt einen über die Haus-Sync zugestellten
 * Ordner-Schlüssel und cached ihn lokal. `myPrivateKeyJwk` ist der eigene
 * P-256-Identitäts-Schlüssel (`identity.privateKeyJwk`).
 */
export async function applyIncomingCloudFolderKey(
  message: CloudFolderKeyMessage,
  myDeviceId: string,
  myPrivateKeyJwk: JsonWebKey,
): Promise<boolean> {
  if (!message || message.recipient_device_id !== myDeviceId) return false;
  if (!message.space_id || !message.folder_id || !message.wrapped_blob) return false;
  try {
    const folderKey = await unwrapFolderKey(message.wrapped_blob, myPrivateKeyJwk, myDeviceId);
    await cacheFolderKey({
      spaceId: message.space_id,
      folderId: message.folder_id,
      folderKey,
      setBy: message.set_by,
      setAt: message.set_at,
    });
    return true;
  } catch (err) {
    console.warn('[folder-key] Entpacken/Cachen fehlgeschlagen', err);
    return false;
  }
}

/**
 * Empfänger-Pfad (Catch-up). Holt alle gewrappten Ordner-Schlüssel-Blobs aus
 * der persistenten Server-Ablage (für den Fall, dass der Live-Push während einer
 * Offline-Phase verpasst wurde), entpackt sie und cached sie lokal. Liefert die
 * Anzahl neu gecachter `keyId`-Generationen.
 */
export async function fetchFolderKeysFromServer(args: {
  spaceId: string;
  folderId: string;
  recipientDeviceId: string;
  myPrivateKeyJwk: JsonWebKey;
  signingKey: SigningKey;
}): Promise<number> {
  const { spaceId, folderId, recipientDeviceId, myPrivateKeyJwk, signingKey } = args;
  let cached = 0;
  let blobs;
  try {
    blobs = await fetchFolderKeyBlobs(signingKey, recipientDeviceId, spaceId, folderId);
  } catch (err) {
    console.warn('[folder-key] Catch-up-Abruf fehlgeschlagen', err);
    return 0;
  }
  for (const blob of blobs) {
    try {
      const folderKey = await unwrapFolderKey(blob.wrapped_blob, myPrivateKeyJwk, recipientDeviceId);
      await cacheFolderKey({
        spaceId,
        folderId,
        folderKey,
        setBy: blob.set_by,
        setAt: blob.set_at,
      });
      cached += 1;
    } catch (err) {
      console.warn('[folder-key] Catch-up-Entpacken fehlgeschlagen', err);
    }
  }
  return cached;
}

/**
 * 418i (Riegel-Abbau Catch-up). Holt in EINEM Abruf ALLE gewrappten Ordner-
 * Schlüssel-Blobs des Raums aus der persistenten Server-Ablage — über alle Ordner
 * hinweg, inklusive Namens-Sentinel (`SPACE_NAME_FOLDER_ID`). Nach dem Riegel-
 * Abbau zieht ein Mitglied damit nach Offline-Phase / Neuinstallation die
 * Inhalts- UND Namens-Schlüssel auf einmal, ohne pro Ordner einzeln abzufragen.
 * Entpackt jeden Blob und cached ihn unter seinem `folder_id`. Liefert die Anzahl
 * neu gecachter `(folderId, keyId)`-Generationen. Best-effort: einzelne Fehl-
 * Entpackungen werden übersprungen.
 */
export async function fetchAllFolderKeysFromServer(args: {
  spaceId: string;
  recipientDeviceId: string;
  myPrivateKeyJwk: JsonWebKey;
  signingKey: SigningKey;
}): Promise<number> {
  const { spaceId, recipientDeviceId, myPrivateKeyJwk, signingKey } = args;
  let cached = 0;
  let blobs;
  try {
    blobs = await fetchAllFolderKeyBlobs(signingKey, recipientDeviceId, spaceId);
  } catch (err) {
    console.warn('[folder-key] Catch-up-Sammelabruf fehlgeschlagen', err);
    return 0;
  }
  for (const blob of blobs) {
    try {
      const folderKey = await unwrapFolderKey(blob.wrapped_blob, myPrivateKeyJwk, recipientDeviceId);
      await cacheFolderKey({
        spaceId,
        folderId: blob.folder_id,
        folderKey,
        setBy: blob.set_by,
        setAt: blob.set_at,
      });
      cached += 1;
    } catch (err) {
      console.warn('[folder-key] Catch-up-Entpacken fehlgeschlagen', err);
    }
  }
  return cached;
}
