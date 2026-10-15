/**
 * Gruppen-Anruf (11.12) — Kreis-Karten und Chat-Gruppen, Mesh bis 8, MIT
 * Klingeln. Baut komplett auf dem Haus-Call-Stack auf (SpaceCallManager,
 * SpaceCallOverlay, Frame-E2EE): der Call-Raum bekommt die VIRTUELLE Space-Id
 * `group:<callId>` — Raum-String (`space-call:group:<callId>`) und die
 * Signal-Relay-Handler am Server funktionieren unverändert; nur das
 * Beitritts-Gate läuft über eine vom Ersteller mitgeschickte Geräte-Id-
 * Allowlist, die NUR im RAM am Call-Objekt lebt (eiserne Regel: der Server
 * speichert nichts — reine Ids, sterben mit dem Call).
 *
 * Unterschiede zum Haus-Call:
 * - KEIN Haus, KEIN SFU-Knoten → immer Mesh, Cap 8 (Server-Gate `call_full`).
 * - Klingeln statt Beitritts-Discovery: der Rufende schickt jedem Ziel-Gerät
 *   ein `group_call_ring` über die versiegelte 1:1-Leitung — live-only mit
 *   Weck-Ruf und kurzem Wiederholen, KEINE Outbox (ein Klingeln Stunden
 *   später wäre sinnlos).
 * - E2EE-Sender-Keys reisen P2P über die 1:1-Leitungen (`group_call_key`),
 *   NICHT über den Space-Schlüssel-Briefkasten des Servers — der Schlüssel
 *   ist flüchtig und wird nach Call-Ende lokal gelöscht.
 */
import type { SpaceCallE2EE } from "@/app/lib/space-call-manager";
import type { GroupCallKeyMessage } from "@/app/lib/p2p-manager";
import {
  loadOwnSenderKey, saveOwnSenderKey, deleteOwnSenderKey,
  loadReceivedSenderKey, saveReceivedSenderKey, deleteReceivedSenderKeysForChannel,
  dispatchSenderKeysChanged, subscribeSenderKeysChanged,
  type OwnSenderKey,
} from "@/app/lib/sender-keys";
import { ownShareableName, ownShareableNameAs } from "@/app/lib/app-helpers";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { NO_NAME } from "@/app/lib/shareable-name";
import { memberListMayCarryMyName } from "@/app/lib/shared-contact-profiles";
import { fileOrParkHouseCallKey, rememberCallPeerName } from "@/app/lib/house-call-guest";

/** Personen-Deckel je Gruppen-Anruf (Mesh-Grenze, deckt sich mit dem Server-Cap). */
export const MAX_GROUP_CALL_MEMBERS = 8;

/** Virtuelle Space-Id eines Gruppen-Calls: `group:<24hex>`, je Call frisch. */
export function generateGroupCallSpaceId(): string {
  const random = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("");
  return `group:${hex}`;
}

export function isGroupCallSpaceId(id: string): boolean {
  return id.startsWith("group:");
}

/** Muss `callChannelId()` des SpaceCallManagers entsprechen (`call:<spaceId>`). */
export function groupCallChannelId(callSpaceId: string): string {
  return `call:${callSpaceId}`;
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function freshKey(channelId: string): OwnSenderKey {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const b of raw) binary += String.fromCharCode(b);
  return { channelId, keyBase64: btoa(binary), generatedAt: new Date().toISOString() };
}

function ensureOwnKey(channelId: string): OwnSenderKey {
  const existing = loadOwnSenderKey(channelId);
  if (existing) return existing;
  const entry = freshKey(channelId);
  saveOwnSenderKey(entry);
  return entry;
}

/**
 * E2EE-Brücke für einen Gruppen-Call — gleiches Interface wie beim Haus-Call
 * (der Manager merkt keinen Unterschied), aber der Schlüssel-TRANSPORT ist
 * injiziert: `sendKeyToPeer` schickt den eigenen Sender-Key P2P über die
 * versiegelte 1:1-Leitung an einen Teilnehmer (der App-Layer kümmert sich um
 * Verbindungsaufbau + Wiederholen). Speicher-Seite und Change-Event sind
 * dieselben wie beim Haus-Call, damit Worker-Keying und `refreshAllPeerKeys`
 * unverändert greifen.
 */
export function buildGroupCallE2EE(
  callSpaceId: string,
  myDeviceId: string,
  sendKeyToPeer: (peerDeviceId: string, msg: GroupCallKeyMessage) => void,
): SpaceCallE2EE {
  const channelId = groupCallChannelId(callSpaceId);
  ensureOwnKey(channelId);
  const sendTo = (peerIds: string[], own: OwnSenderKey) => {
    for (const peerId of peerIds) {
      if (!peerId || peerId === myDeviceId) continue;
      sendKeyToPeer(peerId, {
        _t: "group_call_key",
        channelId,
        senderDeviceId: myDeviceId,
        keyBase64: own.keyBase64,
        generatedAt: own.generatedAt,
        // 2956 (0.1.93): the name travels with the key — a guest in a house
        // call knows nobody's roster, and the members do not know his.
        // 3005 (security review, 87104f61): but only to a peer who may see
        // my „Persönliche Daten" (the profile rule, per peer); else none, and
        // he resolves me like anybody without one.
        // 3301 (H5c): as a profile its nickname — the name it is in that group.
        senderName: furtherIdentityOfDevice(myDeviceId) ? ownShareableNameAs(myDeviceId)
          : memberListMayCarryMyName([peerId]) ? ownShareableName() : NO_NAME,
      });
    }
  };
  return {
    loadOwnKey: async () => {
      const own = loadOwnSenderKey(channelId);
      return own ? b64ToBytes(own.keyBase64) : null;
    },
    loadPeerKey: async (peerDeviceId) => {
      const rec = loadReceivedSenderKey(peerDeviceId, channelId);
      return rec ? b64ToBytes(rec.keyBase64) : null;
    },
    distribute: async (peerIds) => {
      sendTo(peerIds, ensureOwnKey(channelId));
    },
    rotateAndDistribute: async (remainingPeerIds) => {
      // Forward Secrecy wie beim Haus-Call: Verlassende hören ab jetzt nichts
      // mehr. Das Change-Event zieht den eigenen Verschlüsselungs-Worker nach.
      const fresh = freshKey(channelId);
      saveOwnSenderKey(fresh);
      dispatchSenderKeysChanged(channelId);
      sendTo(remainingPeerIds, fresh);
    },
    subscribeKeyChanges: (handler) => subscribeSenderKeysChanged((changed) => handler(changed)),
  };
}

/**
 * Empfangener Gruppen-Call-Sender-Key eines Teilnehmers — speichern + Event.
 *
 * 2956: also the key of a HOUSE call, along the guest line only — a guest's
 * key on a member's device, a member's key on the guest's device, and only for
 * the house call running here right now (`mayFileHouseCallKey`).
 */
export function applyIncomingGroupCallKey(msg: GroupCallKeyMessage): void {
  if (typeof msg.channelId !== "string") return;
  const file = () => {
    rememberCallPeerName(msg.senderDeviceId, msg.senderName);
    saveReceivedSenderKey({
      senderDeviceId: msg.senderDeviceId,
      channelId: msg.channelId,
      keyBase64: msg.keyBase64,
      receivedAt: new Date().toISOString(),
    });
  };
  if (msg.channelId.startsWith("call:group:")) { file(); return; }
  fileOrParkHouseCallKey(msg.channelId, msg.senderDeviceId, file);
}

/** Nach Call-Ende: die flüchtigen Schlüssel dieses Calls lokal wegräumen. */
export function cleanupGroupCallKeys(callSpaceId: string): void {
  const channelId = groupCallChannelId(callSpaceId);
  deleteOwnSenderKey(channelId);
  deleteReceivedSenderKeysForChannel(channelId);
}
