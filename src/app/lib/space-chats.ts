// Räume-Chat Speicher- und Typ-Definitionen (extrahiert aus SpacesScreen.tsx
// für 1160b). Wird sowohl vom Räume-Bildschirm als auch vom Mini-Chat in
// Container-Bubbles benutzt — letzterer routet seinen Verlauf in den passenden
// Raum-Chat, wenn der Container ≥ 2 Mitglieder hat.
//
// 1175a: Authentizitätsschicht. Sender hängt ECDSA-P-256-Signatur + Public-Key
// an die Nachricht; Empfänger verifiziert, dass (a) der Public-Key zur
// Aregoland-ID des Absenders hasht (Spoofing-Block) und (b) die Signatur über
// {senderAregolandId, channelId, timestamp, contentHash} gültig ist. Bestands-
// und WebAuthn-Nachrichten gehen unsigniert durch (Backward-Compat).

import {
  deriveAregolandIdFromJwk,
  signData,
  verifyData,
  type SigningKey,
} from "@/app/auth/crypto";

export interface SpaceChatMessage {
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  text: string;
  /** ISO timestamp. */
  timestamp: string;
  type?: "text" | "image" | "audio" | "file";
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
   * `{senderAregolandId, channelId, timestamp, contentHash}` mit dem
   * Private-Key des Senders. Fehlt bei Bestands-Nachrichten und bei Sendern
   * mit reiner WebAuthn-Identität (UV-pro-Nachricht wäre UX-Killer).
   */
  sig?: string;
  /**
   * 1175a: Public-Key (JWK) des Senders, in jeder signierten Nachricht
   * mitgeschickt. Self-authenticating: `deriveAregolandIdFromJwk` muss
   * `authorId` ergeben — die Aregoland-ID ist SHA-256 des Public-Keys (3.2),
   * Spoofing damit auf Hash-Kollisions-Niveau beschränkt.
   */
  senderPublicKeyJwk?: JsonWebKey;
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

export function saveSpaceChatMessage(channelId: string, msg: SpaceChatMessage): void {
  try {
    const all = readAll();
    const msgs = all[channelId] ?? [];
    msgs.push(msg);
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
 */
function canonicalContent(msg: SpaceChatMessage): string {
  return JSON.stringify({
    text: msg.text ?? "",
    type: msg.type ?? "text",
    fileData: msg.fileData ?? "",
    fileName: msg.fileName ?? "",
    fileMime: msg.fileMime ?? "",
  });
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  let hex = "";
  for (let i = 0; i < hash.length; i++) hex += hash[i].toString(16).padStart(2, "0");
  return hex;
}

function signaturePayload(args: {
  senderAregolandId: string;
  channelId: string;
  timestamp: string;
  contentHash: string;
}): string {
  return JSON.stringify({
    senderAregolandId: args.senderAregolandId,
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
    senderAregolandId: msg.authorId,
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
 *  2. ECDSA-Signatur passt zu `{senderAregolandId, channelId, timestamp,
 *     contentHash}` mit dem mitgelieferten Public-Key.
 *  3. Nachricht ohne `sig` → `unsigned` (Backward-Compat, Bestands- und
 *     WebAuthn-Nachrichten).
 */
export type SpaceChatVerifyResult = "valid" | "invalid" | "unsigned";

export async function verifySpaceChatMessage(msg: SpaceChatMessage): Promise<SpaceChatVerifyResult> {
  if (!msg.sig || !msg.senderPublicKeyJwk) return "unsigned";
  try {
    const derivedId = await deriveAregolandIdFromJwk(msg.senderPublicKeyJwk);
    if (derivedId !== msg.authorId) return "invalid";
    const contentHash = await sha256Hex(canonicalContent(msg));
    const payload = signaturePayload({
      senderAregolandId: msg.authorId,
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
