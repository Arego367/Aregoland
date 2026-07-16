// Räume-Chat Speicher- und Typ-Definitionen (extrahiert aus SpacesScreen.tsx
// für 1160b). Wird sowohl vom Räume-Bildschirm als auch vom Mini-Chat in
// Container-Bubbles benutzt — letzterer routet seinen Verlauf in den passenden
// Raum-Chat, wenn der Container ≥ 2 Mitglieder hat.
//
// 1175a: Authentizitätsschicht. Sender hängt ECDSA-P-256-Signatur + Public-Key
// an die Nachricht; Empfänger verifiziert, dass (a) der Public-Key zur
// Aregoland-ID des Absenders hasht (Spoofing-Block) und (b) die Signatur über
// {senderDeviceId, channelId, timestamp, contentHash} gültig ist. Bestands-
// und WebAuthn-Nachrichten gehen unsigniert durch (Backward-Compat).

import {
  deriveDeviceIdFromJwk,
  signData,
  verifyData,
  encryptWithSenderKey,
  decryptWithSenderKey,
  type SigningKey,
} from "@/app/auth/crypto";
import {
  loadOwnSenderKey,
  loadReceivedSenderKey,
} from "./sender-keys";
import { externalizeMedia } from "./chat-media";

export interface SpaceChatMessage {
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  text: string;
  /** ISO timestamp. */
  timestamp: string;
  type?: "text" | "image" | "audio" | "file";
  /**
   * Verweis auf die Bytes im Medien-Speicher (`chat-media.ts`, IndexedDB) —
   * so liegt die Nachricht LOKAL. Rein lokales Feld: es reist nie über den
   * Relay und gehört darum weder in `canonicalContent` noch in
   * `EncryptedPayload` — die Bytes sind auf dem anderen Gerät andere Bytes mit
   * einer anderen Id.
   *
   * Durchgesetzt von `stripLocalFields`, und zwar auf BEIDEN Seiten: das Feld
   * ist weder von der Signatur noch vom Ciphertext gedeckt, ein Wert von
   * draußen ist also nie vertrauenswürdig.
   */
  mediaId?: string;
  /**
   * Die Bytes selbst. Im WIRE-FORMAT unverändert der Träger (verschlüsselt in
   * `enc.ct`, gedeckt vom `contentHash` der Signatur); lokal ausgelagert nach
   * `mediaId`, sobald `saveSpaceChatMessage` die Nachricht ablegt.
   */
  fileData?: string;
  fileName?: string;
  fileMime?: string;
  mentions?: string[];
  /**
   * 1160b: wenn gesetzt, gehört diese Nachricht zu einem Container-Mini-Chat.
   * Im Raum-Chat-Verlauf rendert die Nachricht als Pille (analog zur 1:1-Pille
   * aus 1155d) und im Mini-Chat unter dem Container als kompakter Kommentar.
   */
  relatedTaskId?: string;
  relatedTaskTitle?: string;
  /**
   * 1175a: ECDSA-P-256-Signatur (Base64, raw IEEE-P1363) über
   * `{senderDeviceId, channelId, timestamp, contentHash}` mit dem
   * Private-Key des Senders. Fehlt bei Bestands-Nachrichten und bei Sendern
   * mit reiner WebAuthn-Identität (UV-pro-Nachricht wäre UX-Killer).
   */
  sig?: string;
  /**
   * 1175a: Public-Key (JWK) des Senders, in jeder signierten Nachricht
   * mitgeschickt. Self-authenticating: `deriveDeviceIdFromJwk` muss
   * `authorId` ergeben — die Aregoland-ID ist SHA-256 des Public-Keys (3.2),
   * Spoofing damit auf Hash-Kollisions-Niveau beschränkt.
   */
  senderPublicKeyJwk?: JsonWebKey;
  /**
   * 1175c: E2E-Verschluesselung mit dem Sender-Key des Absenders. Wenn `enc`
   * gesetzt ist, sind `text`, `type`, `fileData`, `fileName`, `fileMime`,
   * `mentions` und related-task-Felder im Ciphertext gekapselt — alles, was
   * den Channel-Inhalt ausmacht. Empfaenger entschluesselt mit dem zuvor
   * empfangenen Sender-Key des Absenders, dann verifiziert er die Signatur
   * gegen den Klartext-`contentHash` (selbe Logik wie Sub a).
   */
  enc?: {
    /** Algo-Marker fuer Forward-Compat; aktuell ausschliesslich AES-GCM-256. */
    algo: "aes-gcm-v1";
    iv: string;
    ct: string;
  };
  /**
   * 1215 (Foundation): MLS-Verschluesselung (RFC 9420) fuer Raeume ueber der
   * konfigurierten Mitglieder-Schwelle. Genau eine der beiden Verschluesselungs-
   * Varianten ist gesetzt: `enc` (Sender Keys, < Schwelle) ODER `mls` (MLS,
   * >= Schwelle). Der Empfaenger wertet `mls` aus, holt sich den Group-State
   * des Raums und entschluesselt mit dem MLS-Epoch-Key.
   *
   * Foundation 1215 reserviert das Wire-Feld; produktiv geschrieben wird es
   * erst von der Voll-Impl (KeyPackage-/Welcome-/Commit-Flow, Group-State-
   * Persistenz) — Folgeaufgabe sobald ein realer Raum sich der Schwelle
   * naehert. Wire-Format bewusst minimal: `msg` ist die per
   * `encodeMlsMessage({ wireformat: 'mls_private_message', ... })` serialisierte
   * Application Message (Base64), `epoch` der MLS-Group-Epoch zur Identifikation
   * des passenden Schluessel-Materials.
   */
  mls?: {
    /** Algo-Marker fuer Forward-Compat; aktuell RFC 9420 / MLS 1.0. */
    algo: "mls-rfc9420-v1";
    /** Base64 der `mls_private_message`-Wire-Form (ts-mls.encodeMlsMessage). */
    msg: string;
    /** MLS-Group-Epoch beim Versenden — Empfaenger erkennt damit, ob der
     *  passende Epoch-Key noch bereitsteht oder ob er erst Commits nachholen
     *  muss. */
    epoch: number;
  };
}

const SPACE_CHATS_KEY = "aregoland_space_chats";
const SPACE_CHATS_CHANGED_EVENT = "aregoland:space-chats-changed";

function readAll(): Record<string, SpaceChatMessage[]> {
  try {
    return JSON.parse(localStorage.getItem(SPACE_CHATS_KEY) ?? "{}") as Record<
      string,
      SpaceChatMessage[]
    >;
  } catch {
    return {};
  }
}

export function loadSpaceChatMessages(channelId: string): SpaceChatMessage[] {
  return readAll()[channelId] ?? [];
}

/**
 * Legt eine Nachricht im Verlauf ab. Die EINZIGE Stelle, an der eine Haus-Chat-
 * Nachricht in den localStorage geht — darum wird hier ausgelagert: die Bytes
 * wandern in den Medien-Speicher, im Verlauf bleibt nur die `mediaId`. Ein
 * einziges Bild hätte den ~5-MB-Speicher sonst allein füllen können, und der
 * `catch` unten hätte den Quota-Fehler still geschluckt — der Verlauf wäre
 * einfach nicht mehr gewachsen, ohne dass es jemand merkt.
 *
 * Das WIRE-Format bleibt unberührt: `msg` kommt hier mit `fileData` an (so ist
 * es signiert und verschlüsselt), erst die lokale Fassung trägt `mediaId`.
 */
export async function saveSpaceChatMessage(channelId: string, msg: SpaceChatMessage): Promise<void> {
  const stored = await externalizeMedia(msg, "space");
  try {
    const all = readAll();
    const msgs = all[channelId] ?? [];
    msgs.push(stored);
    all[channelId] = msgs.slice(-500);
    localStorage.setItem(SPACE_CHATS_KEY, JSON.stringify(all));
    dispatchSpaceChatsChanged(channelId);
  } catch {
    /* ignore */
  }
}

export function dispatchSpaceChatsChanged(channelId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(SPACE_CHATS_CHANGED_EVENT, { detail: { channelId } }),
  );
}

export function subscribeSpaceChatsChanged(
  handler: (channelId: string | null) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = (e: Event) => {
    const detail = (e as CustomEvent<{ channelId?: string }>).detail;
    handler(detail?.channelId ?? null);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === SPACE_CHATS_KEY || e.key === null) handler(null);
  };
  window.addEventListener(SPACE_CHATS_CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SPACE_CHATS_CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Liefert den globalen Channel des Raums — der Single-Channel-Default für
 * implizit erzeugte Räume (Mini-Chat-Recycling). Fällt auf den ersten
 * Channel zurück, falls kein `isGlobal`-Flag gesetzt ist.
 */
export function getGlobalChannelId(channels: { id: string; isGlobal?: boolean }[]): string | null {
  if (channels.length === 0) return null;
  const global = channels.find((ch) => ch.isGlobal);
  return (global ?? channels[0]).id;
}

// ── 1175a: Nachrichten-Signatur (ECDSA-P-256) ────────────────────────────────

/**
 * Kanonische Inhalts-Repräsentation, über die `contentHash` gebildet wird.
 * Bewusst flach + null-stabil — gleiche Reihenfolge auf Sender- und
 * Empfängerseite ist die einzige Anforderung an die Verifikations-Sicherheit.
 *
 * Deckt dieselben Klartext-Felder ab wie `extractPayload` (`EncryptedPayload`):
 * so sind `mentions` + related-task auch in unverschlüsselten Channels von der
 * ECDSA-Signatur gedeckt, nicht nur in verschlüsselten durch das AES-GCM-Tag.
 * Manipuliert das Relay/ein Peer eines dieser Felder (anhängen, ändern,
 * entfernen), weicht der Empfänger-`contentHash` ab → `verifySpaceChatMessage`
 * meldet `invalid`. Wer hier ein Feld ergänzt, ergänzt parallel `extractPayload`.
 *
 * Die drei Felder werden nur angehängt, wenn gesetzt — so bleibt der Hash einer
 * Nachricht ohne mentions/related-task bit-identisch zur Alt-Form (5 Felder).
 * Bestands-Signaturen ohne diese Felder verifizieren dadurch unverändert weiter.
 */
function canonicalContent(msg: SpaceChatMessage): string {
  const content: Record<string, unknown> = {
    text: msg.text ?? "",
    type: msg.type ?? "text",
    fileData: msg.fileData ?? "",
    fileName: msg.fileName ?? "",
    fileMime: msg.fileMime ?? "",
  };
  if (msg.mentions && msg.mentions.length > 0) content.mentions = msg.mentions;
  if (msg.relatedTaskId) content.relatedTaskId = msg.relatedTaskId;
  if (msg.relatedTaskTitle) content.relatedTaskTitle = msg.relatedTaskTitle;
  return JSON.stringify(content);
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  let hex = "";
  for (let i = 0; i < hash.length; i++) hex += hash[i].toString(16).padStart(2, "0");
  return hex;
}

function signaturePayload(args: {
  senderDeviceId: string;
  channelId: string;
  timestamp: string;
  contentHash: string;
}): string {
  return JSON.stringify({
    senderDeviceId: args.senderDeviceId,
    channelId: args.channelId,
    timestamp: args.timestamp,
    contentHash: args.contentHash,
  });
}

/**
 * Signiert eine Raum-Channel-Nachricht und gibt eine neue Message-Kopie mit
 * `sig` + `senderPublicKeyJwk` zurück. Bei WebAuthn-Identitäten (kein
 * Software-Private-Key, kein Android-Keystore) bleibt die Nachricht
 * unsigniert — UV-pro-Nachricht wäre UX-Killer.
 */
export async function signSpaceChatMessage(
  msg: SpaceChatMessage,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
): Promise<SpaceChatMessage> {
  if (signingKey.keyType === "webauthn") return msg;
  const contentHash = await sha256Hex(canonicalContent(msg));
  const payload = signaturePayload({
    senderDeviceId: msg.authorId,
    channelId: msg.channelId,
    timestamp: msg.timestamp,
    contentHash,
  });
  const sig = await signData(signingKey, payload);
  return { ...msg, sig, senderPublicKeyJwk: publicKeyJwk };
}

/**
 * Verifiziert eine signierte Raum-Channel-Nachricht. Drei Stufen:
 *  1. Public-Key ist mitgeschickt und ergibt via SHA-256 die `authorId`
 *     (sonst lügt der Absender über seine Identität).
 *  2. ECDSA-Signatur passt zu `{senderDeviceId, channelId, timestamp,
 *     contentHash}` mit dem mitgelieferten Public-Key.
 *  3. Nachricht ohne `sig` → `unsigned` (Backward-Compat, Bestands- und
 *     WebAuthn-Nachrichten).
 */
export type SpaceChatVerifyResult = "valid" | "invalid" | "unsigned";

export async function verifySpaceChatMessage(msg: SpaceChatMessage): Promise<SpaceChatVerifyResult> {
  if (!msg.sig || !msg.senderPublicKeyJwk) return "unsigned";
  try {
    const derivedId = await deriveDeviceIdFromJwk(msg.senderPublicKeyJwk);
    if (derivedId !== msg.authorId) return "invalid";
    const contentHash = await sha256Hex(canonicalContent(msg));
    const payload = signaturePayload({
      senderDeviceId: msg.authorId,
      channelId: msg.channelId,
      timestamp: msg.timestamp,
      contentHash,
    });
    const ok = await verifyData(msg.senderPublicKeyJwk, msg.sig, payload);
    return ok ? "valid" : "invalid";
  } catch {
    return "invalid";
  }
}

/** True wenn die Nachricht ohne `sig` ankam (Bestands- oder WebAuthn-Absender). */
export function isUnsignedMessage(msg: SpaceChatMessage): boolean {
  return !msg.sig || !msg.senderPublicKeyJwk;
}

// ── 1175c: Sender-Keys-Verschluesselung ─────────────────────────────────────

/**
 * Klartext-Felder, die unter dem Sender-Key in `enc.ct` gekapselt werden. Wenn
 * du hier ein Feld ergaenzt, ergaenze parallel `stripPlaintextContent` und
 * `applyDecryptedContent`, damit Wire- und Plaintext-Form synchron bleiben.
 */
interface EncryptedPayload {
  text: string;
  /** Absender-Klarname — mitversiegelt, damit der Relay keine Klarnamen sieht. */
  authorName?: string;
  type?: SpaceChatMessage["type"];
  fileData?: string;
  fileName?: string;
  fileMime?: string;
  mentions?: string[];
  relatedTaskId?: string;
  relatedTaskTitle?: string;
}

function extractPayload(msg: SpaceChatMessage): EncryptedPayload {
  return {
    text: msg.text ?? "",
    authorName: msg.authorName,
    type: msg.type,
    fileData: msg.fileData,
    fileName: msg.fileName,
    fileMime: msg.fileMime,
    mentions: msg.mentions,
    relatedTaskId: msg.relatedTaskId,
    relatedTaskTitle: msg.relatedTaskTitle,
  };
}

/**
 * Wirft die rein LOKALEN Felder weg — die, die beschreiben, wie die Nachricht
 * auf DIESEM Gerät liegt. Sie haben auf der Leitung in keiner Richtung etwas
 * verloren, und beide Seiten räumen selbst durch, statt sich auf die andere zu
 * verlassen:
 *
 *  * **Ausgehend** gäbe `mediaId` dem Relay einen stabilen Korrelator: gleiche
 *    Id heißt gleiches Bild, quer über Nachrichten und Kanäle. (Dass überhaupt
 *    ein Medium dranhängt, verrät ihm die Länge von `enc.ct` ohnehin — der
 *    Korrelator ist der Gewinn, nicht die Verdeckung des Anhangs.) Betroffen
 *    ist nur der Backfill: er versiegelt die GESPEICHERTE Form neu, und die
 *    trägt die Id — der Live-Sendepfad baut die Wire-Form vor dem Auslagern,
 *    dort gibt es sie noch gar nicht.
 *  * **Eingehend** ist eine Id von draußen bestenfalls wertlos — es ist die
 *    LOKALE Id des Absenders, und hier vergibt `externalizeMedia` beim
 *    Auslagern seine eigene. Schlimmstenfalls ist sie untergeschoben: das Feld
 *    ist von Signatur (`canonicalContent`) und Ciphertext (`extractPayload`)
 *    ungedeckt, jeder Peer kann es also an eine fremde, gültig signierte
 *    Nachricht hängen und weiterfluten. Käme sie neben `fileData` an, stiege
 *    `externalizeMedia` aus (`if (!msg.fileData || msg.mediaId) return msg;`):
 *    die Bytes blieben als Base64 im localStorage liegen — die Quota-Bombe,
 *    gegen die die Medien-Trennung gebaut wurde, geschluckt vom stillen `catch`
 *    in `saveSpaceChatMessage` — und `resolveMediaUrl` zeigte statt des Bildes
 *    das Medium, auf das die untergeschobene Id zeigt.
 */
export function stripLocalFields<T extends SpaceChatMessage>(msg: T): T {
  const stripped = { ...msg };
  delete stripped.mediaId;
  return stripped;
}

// Klartext bleibt im Wire nur, was der Transport wirklich braucht:
//   * `channelId` — WS-Raum-Routing
//   * `authorId`  — Sender-Key-Lookup beim Entschluesseln (+ Signatur-Bindung)
//   * `id`        — Gossip-/SeenSet-Dedup
//   * `timestamp` — Backfill-Abgleich; der Relay sieht die Sende-Zeit ohnehin live
//   * `sig`/`senderPublicKeyJwk` — Authentizitaet (Public-Key ist kein Geheimnis)
// Alles andere — auch Klarname (`authorName`) und Nachrichten-Typ (`type`) —
// reist im Ciphertext. Die rein lokalen Felder reisen gar nicht: die wirft
// `stripLocalFields` weg.
function stripPlaintextContent(msg: SpaceChatMessage): SpaceChatMessage {
  const stripped: SpaceChatMessage = {
    ...stripLocalFields(msg),
    text: "",
    authorName: "",
  };
  delete stripped.type;
  delete stripped.fileData;
  delete stripped.fileName;
  delete stripped.fileMime;
  delete stripped.mentions;
  delete stripped.relatedTaskId;
  delete stripped.relatedTaskTitle;
  return stripped;
}

function applyDecryptedContent(msg: SpaceChatMessage, payload: EncryptedPayload): SpaceChatMessage {
  return {
    ...msg,
    text: payload.text ?? "",
    // Bestands-Ciphertexte tragen den Klarnamen noch im Wire — Fallback.
    authorName: payload.authorName ?? msg.authorName,
    type: payload.type ?? msg.type,
    fileData: payload.fileData,
    fileName: payload.fileName,
    fileMime: payload.fileMime,
    mentions: payload.mentions,
    relatedTaskId: payload.relatedTaskId,
    relatedTaskTitle: payload.relatedTaskTitle,
  };
}

/**
 * Fail-closed (664, analog `MlsNoGroupStateError`): Fehlt der eigene
 * Sender-Key fuer den Channel, wirft `encryptSpaceChatMessage` diesen Fehler
 * statt die Nachricht als Klartext zurueckzugeben. Der Aufrufer blockiert das
 * Senden und warnt sichtbar — es geht nie Klartext ueber den Relay.
 */
export class SenderKeyMissingError extends Error {
  constructor(channelId: string) {
    super(`no own sender key for channel ${channelId}`);
    this.name = "SenderKeyMissingError";
  }
}

/**
 * Verschluesselt eine Channel-Nachricht mit einem konkreten Sender-Key
 * (Base64). Liefert die Wire-Form: Plaintext-Inhalte sind in `enc.ct`
 * gekapselt, `text`/`authorName` werden geleert, `type` entfernt. Wird vom
 * Sende-Pfad (eigener Key) und vom Backfill (Key des Original-Autors)
 * gemeinsam genutzt.
 */
export async function encryptSpaceChatMessageWithKey(
  msg: SpaceChatMessage,
  keyBase64: string,
): Promise<SpaceChatMessage> {
  const payload = extractPayload(msg);
  const { iv, ct } = await encryptWithSenderKey(keyBase64, JSON.stringify(payload));
  const stripped = stripPlaintextContent(msg);
  return { ...stripped, enc: { algo: "aes-gcm-v1", iv, ct } };
}

/**
 * Verschluesselt eine Channel-Nachricht mit dem eigenen Sender-Key fuer den
 * Channel. Fail-closed (664): ohne eigenen Sender-Key wird
 * `SenderKeyMissingError` geworfen — kein Klartext-Rueckfall mehr.
 */
export async function encryptSpaceChatMessage(
  msg: SpaceChatMessage,
): Promise<SpaceChatMessage> {
  const own = loadOwnSenderKey(msg.channelId);
  if (!own) throw new SenderKeyMissingError(msg.channelId);
  return encryptSpaceChatMessageWithKey(msg, own.keyBase64);
}

// ── 664: Warte-Puffer fuer noch nicht entschluesselbare Nachrichten ─────────
//
// Eine verschluesselte Nachricht, deren Sender-Key noch fehlt (`missing_key`),
// wurde frueher endgueltig verworfen. Jetzt wartet die Wire-Form lokal, bis der
// Key-Share des Absenders eintrifft (subscribeSenderKeysChanged) — dann wird
// sie normal verarbeitet. Pro Channel gedeckelt, aelteste fliegen zuerst raus.

const PENDING_DECRYPT_KEY = "aregoland_space_chat_pending_decrypt";
const PENDING_DECRYPT_MAX_PER_CHANNEL = 200;

function readPendingDecrypt(): Record<string, SpaceChatMessage[]> {
  try {
    return JSON.parse(localStorage.getItem(PENDING_DECRYPT_KEY) ?? "{}") as Record<
      string,
      SpaceChatMessage[]
    >;
  } catch {
    return {};
  }
}

function writePendingDecrypt(all: Record<string, SpaceChatMessage[]>): void {
  try { localStorage.setItem(PENDING_DECRYPT_KEY, JSON.stringify(all)); } catch { /* quota */ }
}

export function loadPendingDecrypt(channelId: string): SpaceChatMessage[] {
  return readPendingDecrypt()[channelId] ?? [];
}

export function addPendingDecrypt(channelId: string, msg: SpaceChatMessage): void {
  const all = readPendingDecrypt();
  const list = (all[channelId] ?? []).filter(m => m.id !== msg.id);
  list.push(msg);
  all[channelId] = list.slice(-PENDING_DECRYPT_MAX_PER_CHANNEL);
  writePendingDecrypt(all);
}

/**
 * Entfernt Eintraege und liefert die Anzahl tatsaechlich entfernter. Der
 * Rueckgabewert ist das Claim-Token gegen ueberlappende Retry-Laeufe: zwei
 * parallele Laeufe mit demselben Snapshot verarbeiten eine Nachricht nur,
 * wenn IHR remove sie wirklich entfernt hat (0 = ein anderer Lauf war
 * schneller — nicht erneut verarbeiten, sonst Doppel im Verlauf).
 */
export function removePendingDecrypt(channelId: string, ids: string[]): number {
  const idSet = new Set(ids);
  const all = readPendingDecrypt();
  const before = (all[channelId] ?? []).length;
  const remaining = (all[channelId] ?? []).filter(m => !idSet.has(m.id));
  if (remaining.length === 0) delete all[channelId];
  else all[channelId] = remaining;
  writePendingDecrypt(all);
  return before - remaining.length;
}

export type SpaceChatDecryptResult = "decrypted" | "not_encrypted" | "missing_key" | "failed";

/**
 * Entschluesselt eine empfangene Channel-Nachricht. Schlaegt nur dann fehl,
 * wenn der Sender-Key des Absenders unbekannt ist (`missing_key` — Empfaenger
 * hatte noch keinen Share von diesem Absender) oder das AES-GCM-Auth-Tag
 * nicht passt (`failed` — Tampering oder Key-Mismatch).
 *
 * 664: Fehlt der empfangene Key, wird zusaetzlich der EIGENE Sender-Key des
 * Channels probiert — Backfill liefert auch die eigenen Nachrichten zurueck
 * (Verlaufs-Wiederherstellung), und die sind mit dem eigenen Key versiegelt.
 * Schlaegt der Eigen-Key-Versuch fehl, bleibt es bei `missing_key` (nicht
 * `failed`), damit der Warte-Puffer die Nachricht weiter haelt.
 */
export async function decryptSpaceChatMessage(
  msg: SpaceChatMessage,
): Promise<{ msg: SpaceChatMessage; result: SpaceChatDecryptResult }> {
  if (!msg.enc) return { msg, result: "not_encrypted" };
  const received = loadReceivedSenderKey(msg.authorId, msg.channelId);
  if (!received) {
    const own = loadOwnSenderKey(msg.channelId);
    if (own) {
      try {
        return { msg: await decryptWithKey(msg, own.keyBase64), result: "decrypted" };
      } catch {
        return { msg, result: "missing_key" };
      }
    }
    return { msg, result: "missing_key" };
  }
  try {
    return { msg: await decryptWithKey(msg, received.keyBase64), result: "decrypted" };
  } catch {
    return { msg, result: "failed" };
  }
}

async function decryptWithKey(msg: SpaceChatMessage, keyBase64: string): Promise<SpaceChatMessage> {
  const json = await decryptWithSenderKey(keyBase64, msg.enc!.iv, msg.enc!.ct);
  const payload = JSON.parse(json) as EncryptedPayload;
  const hydrated = applyDecryptedContent({ ...msg }, payload);
  delete hydrated.enc;
  return hydrated;
}

// ── 1216: MLS-Verschluesselung fuer Raeume ueber der Schwelle ───────────────

/**
 * Verschluesselt eine Channel-Nachricht als MLS-Application-Message
 * (RFC 9420 §6). Wird verwendet, wenn der Raum auf MLS gelockt ist
 * (`encryptionProtocol === 'mls'`) und das eigene Geraet einen lokalen
 * Group-State fuer den Raum hat.
 *
 * Fail-closed (204d): Hat dieses Geraet KEINEN Group-State fuer den Raum,
 * wirft die Funktion `MlsNoGroupStateError` statt die Klartext-Nachricht
 * zurueckzugeben. In einem als verschluesselt markierten Raum darf nie
 * Klartext ueber den Relay gehen — der Aufrufer blockiert das Senden und
 * warnt sichtbar.
 *
 * Liefert die Wire-Form mit gesetztem `mls`-Feld; `text` und sensible Felder
 * werden wie bei der Sender-Keys-Verschluesselung entfernt (664: auch
 * `authorName` und `type` reisen im Ciphertext).
 */
export class MlsNoGroupStateError extends Error {
  constructor(spaceId: string) {
    super(`no local MLS group state for space ${spaceId}`);
    this.name = "MlsNoGroupStateError";
  }
}

export async function encryptSpaceChatMessageMls(args: {
  msg: SpaceChatMessage;
  spaceId: string;
  registrationId: number;
}): Promise<SpaceChatMessage> {
  const mls = await import("./mls");
  if (!(await mls.hasGroupForSpace(args.spaceId, args.registrationId))) {
    throw new MlsNoGroupStateError(args.spaceId);
  }
  const payload = extractPayload(args.msg);
  const { messageBytes, epoch } = await mls.encryptApplicationMessage({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    plaintext: JSON.stringify(payload),
  });
  const stripped = stripPlaintextContent(args.msg);
  return {
    ...stripped,
    mls: {
      algo: "mls-rfc9420-v1",
      msg: mls.bytesToBase64(messageBytes),
      epoch,
    },
  };
}

export type SpaceChatMlsDecryptResult = "decrypted" | "not_mls" | "missing_state" | "failed";

/**
 * Entschluesselt eine empfangene MLS-Application-Message und stellt den
 * Klartext-Payload wieder in die Wire-Form ein. Verhalten analog zu
 * `decryptSpaceChatMessage`: `missing_state` heisst, dieses Geraet hat noch
 * keinen Group-State fuer den Raum (Welcome noch nicht verarbeitet).
 */
export async function decryptSpaceChatMessageMls(args: {
  msg: SpaceChatMessage;
  spaceId: string;
  registrationId: number;
}): Promise<{ msg: SpaceChatMessage; result: SpaceChatMlsDecryptResult }> {
  if (!args.msg.mls) return { msg: args.msg, result: "not_mls" };
  const mls = await import("./mls");
  if (!(await mls.hasGroupForSpace(args.spaceId, args.registrationId))) {
    return { msg: args.msg, result: "missing_state" };
  }
  const result = await mls.decryptApplicationMessage({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    encodedMessage: args.msg.mls.msg,
  });
  if (!result) return { msg: args.msg, result: "failed" };
  try {
    const payload = JSON.parse(result.plaintext) as EncryptedPayload;
    const hydrated = applyDecryptedContent({ ...args.msg }, payload);
    delete hydrated.mls;
    return { msg: hydrated, result: "decrypted" };
  } catch {
    return { msg: args.msg, result: "failed" };
  }
}
