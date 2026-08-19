/**
 * Aregoland — Ordner-Schlüssel-Verteilung über die Haus-Sync
 * (Aufgabe 418f, Wolke-Krypto Schritt 2/5, Card 6.74 / 10.7).
 *
 * Baut auf Schritt 1 auf (`space-cloud-folder-key.ts`): pro eingeschränktem
 * Ordner gibt es einen AES-256-Zufalls-Schlüssel (`FolderKey`), den der Gründer
 * per ECIES für jeden berechtigten Leser einzeln „verpackt".
 *
 * Dieser Schritt verteilt diese verpackten Schlüssel — REIN P2P, der Server
 * hält NICHTS (eiserne Regel; die frühere server-seitige Blob-Ablage
 * `space_cloud_folder_keys` ist ausgebaut):
 *
 *  1. LIVE über die bestehende Haus-Sync — der Verteiler schickt jedem Empfänger
 *     einzeln einen `CloudFolderKeyMessage` über `sendSpaceSync` (1:1-libsignal-
 *     Session, gleicher opaker `SpaceSyncEnvelope` wie der Voll-Sync). Der
 *     Server routet nur Ciphertext, sieht weder Schlüssel noch wer-darf-was.
 *  2. CATCH-UP per P2P-Anfrage (Muster wie die Anbieter-Geheimnisse,
 *     `space-cloud-folder-secret-sync.ts`): ein Mitglied, das beim Verteilen
 *     offline war oder neu installiert hat, bittet beim Raum-Öffnen die
 *     Verteiler-Geräte (Gründer + Admins) um seine Schlüssel
 *     (`requestSpaceCloudFolderKeys`). Ein Verteiler antwortet NUR mit
 *     Generationen, die er selbst gesetzt hat, und NUR wenn der Anfrager nach
 *     seinem lokalen Freigabe-Merker berechtigt ist — frisch per ECIES für den
 *     Anfrager gewrappt. Ist gerade kein Verteiler online, wartet der Catch-up
 *     aufs nächste Öffnen (gewollte Regel-Folge: zugestellt wird, wenn beide
 *     mal gleichzeitig erreichbar sind).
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
import {
  wrapFolderKeyForRecipient,
  unwrapFolderKey,
  generateFolderKey,
  SPACE_NAME_FOLDER_ID,
  type FolderKey,
} from '@/app/lib/space-cloud-folder-key';
import {
  cacheFolderKey,
  loadLatestFolderKey,
  loadLatestFolderKeysForSpace,
  loadAllFolderKeyGenerationsForSpace,
} from '@/app/lib/space-cloud-folder-key-cache';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { loadSpaces, memberRoleList, memberHasDevice } from '@/app/lib/spaces-domain';
import { loadIdentity } from '@/app/auth/identity';
import { loadFolderSharePolicy } from '@/app/lib/space-cloud-folder-share-policy';

/** UI-Reaktivität: feuert, wenn ein empfangener Ordner-Schlüssel gecacht wurde —
 *  die offene Wolke-Ansicht liest dann neu (verschlüsselte Namen erscheinen). */
export const FOLDER_KEYS_CHANGED_EVENT = 'aregoland-space-cloud-folder-keys-changed';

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

/**
 * Catch-up-Anfrage (Ersatz der früheren Server-Blob-Ablage): ein Mitglied, das
 * beim Verteilen offline war oder neu installiert hat, bittet die Verteiler-
 * Geräte um seine Ordner-Schlüssel. Trägt KEINEN Inhalt — nur Routing-Felder.
 * Der Verteiler gated die Antwort (`respondToFolderKeyRequest`); die Antwort
 * ist ohnehin nur für den `requester_id`-Pubkey gewrappt, ein gefälschtes
 * `requester_id` liefert dem Fälscher also nichts Lesbares.
 */
export interface CloudFolderKeyRequestMessage {
  kind: 'cloud-folder-key';
  op: 'request';
  space_id: string;
  requester_id: string;
  ts: string;
}

export type CloudFolderKeySyncMessage = CloudFolderKeyMessage | CloudFolderKeyRequestMessage;

/** True, wenn ein entschlüsselter Sync-Payload ein Ordner-Schlüssel (oder eine
 *  Schlüssel-Anfrage) ist. */
export function isCloudFolderKeyMessage(payload: unknown): payload is CloudFolderKeySyncMessage {
  return !!payload && typeof payload === 'object' && (payload as { kind?: unknown }).kind === 'cloud-folder-key';
}

export interface DistributeFolderKeyResult {
  /** Empfänger, an die der Schlüssel verteilt wurde (live P2P gepusht). */
  delivered: string[];
  /** Empfänger ohne gelernten P-256-Schlüssel (nie zusammen online) — Freigabe
   *  folgt automatisch, sobald sie einmal online waren. Die UI (Schritt 4) zeigt
   *  das an, statt einen Fehler zu werfen. */
  skippedNoKey: string[];
}

/**
 * Verteiler-Pfad (Gründer/Admin). Wrappt `folderKey` für jeden Empfänger und
 * pusht jeden Schlüssel live über die Haus-Sync — KEINE Server-Ablage (eiserne
 * Regel); wer offline ist, holt per `requestSpaceCloudFolderKeys` nach. Cached
 * den Schlüssel zusätzlich lokal beim Verteiler selbst, damit er eingeschränkte
 * Ordner ver-/entschlüsseln kann (Schritt 3) und Catch-up-Anfragen beantworten
 * kann (`respondToFolderKeyRequest` filtert auf `setBy === eigenes Gerät`).
 */
export async function distributeFolderKey(args: {
  spaceId: string;
  folderId: string;
  folderKey: FolderKey;
  recipientDeviceIds: string[];
  founderDeviceId: string;
}): Promise<DistributeFolderKeyResult> {
  const { spaceId, folderId, folderKey, founderDeviceId } = args;
  const setAt = new Date().toISOString();

  // Verteiler cached den eigenen Schlüssel direkt — er muss nicht für sich selbst
  // wrappen und bleibt auch ohne Netz lesefähig.
  await cacheFolderKey({ spaceId, folderId, folderKey, setBy: founderDeviceId, setAt });

  // Empfänger-Liste dedupliziert + ohne den Verteiler selbst.
  const recipients = Array.from(new Set(args.recipientDeviceIds)).filter(
    (id) => id && id !== founderDeviceId,
  );

  const wrappedByRecipient = new Map<string, string>();
  const skippedNoKey: string[] = [];

  for (const recipient of recipients) {
    try {
      const info = await lookupRecipientPublicKey(recipient);
      const wrapped = await wrapFolderKeyForRecipient(folderKey, recipient, info.public_key_jwk);
      wrappedByRecipient.set(recipient, wrapped);
    } catch {
      // Schlüssel des Mitglieds noch nicht gelernt (nie zusammen online) — Freigabe
      // zurückhalten, kein harter Fehler (gleiche Semantik wie der Cross-Owner-Upload).
      skippedNoKey.push(recipient);
    }
  }

  // Live-Push pro Empfänger über die Haus-Sync (fire-and-forget; wer offline ist,
  // holt beim nächsten Raum-Öffnen über requestSpaceCloudFolderKeys nach).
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
  founderDeviceId: string;
}): Promise<FolderKey> {
  const { spaceId, recipientDeviceIds, founderDeviceId } = args;
  const existing = await loadLatestFolderKey(spaceId, SPACE_NAME_FOLDER_ID);
  if (existing) return existing;
  const nameKey = generateFolderKey();
  await distributeFolderKey({
    spaceId,
    folderId: SPACE_NAME_FOLDER_ID,
    folderKey: nameKey,
    recipientDeviceIds,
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
  founderDeviceId: string;
}): Promise<RedistributeToMemberResult> {
  const { spaceId, newMemberDeviceId, founderDeviceId } = args;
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
      founderDeviceId,
    });
    if (dist.skippedNoKey.includes(newMemberDeviceId)) result.skippedNoKey = true;
    else result.folderIds.push(folderId);
  }
  return result;
}

/**
 * Empfänger-Pfad (Live + Anfrage). Entpackt einen über die Haus-Sync
 * zugestellten Ordner-Schlüssel und cached ihn lokal; eine Catch-up-Anfrage
 * (`op:'request'`) wird stattdessen beantwortet (`respondToFolderKeyRequest`).
 * `myPrivateKeyJwk` ist der eigene P-256-Identitäts-Schlüssel
 * (`identity.privateKeyJwk`).
 */
export async function applyIncomingCloudFolderKey(
  message: CloudFolderKeySyncMessage,
  myDeviceId: string,
  myPrivateKeyJwk: JsonWebKey,
): Promise<boolean> {
  if (!message || !message.space_id) return false;
  if ('op' in message) {
    if (message.op !== 'request') return false;
    await respondToFolderKeyRequest(message.space_id, message.requester_id, myDeviceId);
    return true;
  }
  if (message.recipient_device_id !== myDeviceId) return false;
  if (!message.folder_id || !message.wrapped_blob) return false;
  try {
    const folderKey = await unwrapFolderKey(message.wrapped_blob, myPrivateKeyJwk, myDeviceId);
    await cacheFolderKey({
      spaceId: message.space_id,
      folderId: message.folder_id,
      folderKey,
      setBy: message.set_by,
      setAt: message.set_at,
    });
    try { window.dispatchEvent(new Event(FOLDER_KEYS_CHANGED_EVENT)); } catch { /* SSR */ }
    return true;
  } catch (err) {
    console.warn('[folder-key] Entpacken/Cachen fehlgeschlagen', err);
    return false;
  }
}

/**
 * Requester-Seite (Catch-up, Ersatz der früheren Server-Blob-Ablage): bittet
 * die Verteiler-Geräte des Hauses (Gründer + Admin-Rollen — nur die verteilen
 * Ordner-Schlüssel) um die eigenen Schlüssel. Beim Öffnen der Haus-Wolke
 * aufrufen (analog `requestSpaceCloudIndex`). Fire-and-forget: sind die
 * Verteiler gerade offline, folgt der Catch-up beim nächsten Öffnen.
 */
export async function requestSpaceCloudFolderKeys(spaceId: string): Promise<void> {
  const me = loadIdentity()?.deviceId ?? '';
  if (!me) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const targets = new Set<string>();
  if (space.founderId) targets.add(space.founderId);
  for (const m of space.members ?? []) {
    if (m.deviceId && memberRoleList(m).includes('admin')) targets.add(m.deviceId);
  }
  targets.delete(me);
  targets.delete('aregoland');
  if (targets.size === 0) return;
  const message: CloudFolderKeyRequestMessage = {
    kind: 'cloud-folder-key',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: new Date().toISOString(),
  };
  for (const target of targets) {
    try { await sendSpaceSync(target, message); } catch { /* offline — nächstes Öffnen */ }
  }
}

/**
 * Responder-Seite: ein Verteiler-Gerät beantwortet die Schlüssel-Anfrage eines
 * Mitglieds. Sicherheits-Gating (die Rechte-Notiz liegt NUR beim Verteiler,
 * Aras-Linie 418 — der Server führt keine Liste):
 *  - beantwortet werden NUR Generationen, die dieses Gerät SELBST gesetzt hat
 *    (`setBy === myDeviceId`) — fremde Verteilungen beantwortet ihr Setzer;
 *  - der Anfrager muss aktuelles Haus-Mitglied sein;
 *  - eingeschränkte Ordner (`mode === 'restricted'`, lokaler Freigabe-Merker)
 *    nur, wenn der Anfrager laut Merker berechtigt ist (Rolle oder Person).
 * Jeder berechtigte Schlüssel wird frisch per ECIES für den Anfrager gewrappt
 * und als normaler `CloudFolderKeyMessage` zugestellt — `set_at` bleibt das
 * Original, damit die Generations-Ordnung (jüngste zuerst) erhalten bleibt.
 * Best-effort, nie brechend.
 */
async function respondToFolderKeyRequest(
  spaceId: string,
  requesterId: string,
  myDeviceId: string,
): Promise<void> {
  if (!requesterId || requesterId === myDeviceId || requesterId === 'aregoland') return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const requester = (space.members ?? []).find(m => memberHasDevice(m, requesterId));
  if (!requester) return; // kein aktuelles Mitglied — keine Schlüssel
  const requesterRoles = memberRoleList(requester);

  const generations = (await loadAllFolderKeyGenerationsForSpace(spaceId)).filter(
    (g) => g.setBy === myDeviceId,
  );
  if (generations.length === 0) return;

  let publicKeyJwk: JsonWebKey;
  try {
    publicKeyJwk = (await lookupRecipientPublicKey(requesterId)).public_key_jwk;
  } catch {
    // P-256-Schlüssel des Anfragers noch nicht gelernt — Catch-up folgt beim
    // nächsten Versuch, sobald beide einmal zusammen online waren.
    return;
  }

  for (const gen of generations) {
    // Eingeschränkte Ordner nur an laut Merker Berechtigte (der Namens-Schlüssel
    // ist nie eingeschränkt). Ohne Merker (mode 'all' oder verloren) gilt die
    // Freigabe für alle Mitglieder — wie bei der Beitritts-Nachverteilung (418n).
    if (gen.folderId !== SPACE_NAME_FOLDER_ID) {
      const policy = loadFolderSharePolicy(spaceId, gen.folderId);
      if (policy?.mode === 'restricted') {
        const allowed =
          policy.memberDeviceIds.includes(requesterId) ||
          policy.roles.some((r) => requesterRoles.includes(r));
        if (!allowed) continue;
      }
    }
    try {
      const wrapped = await wrapFolderKeyForRecipient(gen.folderKey, requesterId, publicKeyJwk);
      const message: CloudFolderKeyMessage = {
        kind: 'cloud-folder-key',
        space_id: spaceId,
        folder_id: gen.folderId,
        key_id: gen.folderKey.keyId,
        wrapped_blob: wrapped,
        recipient_device_id: requesterId,
        set_by: gen.setBy,
        set_at: gen.setAt,
      };
      await sendSpaceSync(requesterId, message);
    } catch {
      /* best-effort pro Generation */
    }
  }
}
