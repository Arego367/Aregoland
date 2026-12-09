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
import { houseRoles, houseText } from "@/app/lib/core/house-core";

// 4014a (N2, 3642s): the ids, to whom the own key goes and what it carries,
// where a received key goes and the record it is filed as are the core's
// (`core/src/cards/house/call_ring.rs`, part `roles`). The randomness, the key
// material, the names, the sending and the key stores stay here.
function ask<T>(op: string, args: Record<string, unknown>, rules?: Record<string, (...a: never[]) => unknown>): T {
  return houseRoles<T>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])), rules as never);
}

/**
 * People per group call at most (the mesh limit, the same as the server's
 * cap) — 5984k: the core's number (`groupCallLiveTimes().max`, `call_ring.rs`).
 */
let maxMembers: number | null = null;
export function maxGroupCallMembers(): number {
  return (maxMembers ??= ask<{ max: number }>("groupCallLiveTimes", {}).max);
}

/** Virtuelle Space-Id eines Gruppen-Calls: `group:<24hex>`, je Call frisch. */
export function generateGroupCallSpaceId(): string {
  const random = crypto.getRandomValues(new Uint8Array(12));
  return ask<string>("groupCallSpaceIdOf", { random: Array.from(random) });
}

export function isGroupCallSpaceId(id: string): boolean {
  return ask<boolean>("isGroupCallSpaceId", { id });
}

/** Muss `callChannelId()` des SpaceCallManagers entsprechen (`call:<spaceId>`). */
export function groupCallChannelId(callSpaceId: string): string {
  return ask<string>("groupCallChannelId", { callSpaceId });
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
 * Which name a key message carries (4014a): `as` — this device is a further
 * identity (a profile) and sends its nickname; `own` — the peer may see my
 * „Persönliche Daten"; `none` — no name.
 */
export interface KeyNameFacts {
  further: (myDeviceId: string) => boolean;
  mayCarry: (peerDeviceId: string) => boolean;
}

const NAME_FACTS: KeyNameFacts = {
  further: (me) => !!furtherIdentityOfDevice(me),
  mayCarry: (peer) => memberListMayCarryMyName([peer]),
};

export type KeyMessageBody = Omit<GroupCallKeyMessage, "senderName">;

/** To whom the own key goes and what each message carries besides the name (the vectors' seam). */
export function groupCallKeyPlan(
  channelId: string,
  myDeviceId: string,
  peerIds: string[],
  own: { keyBase64: string; generatedAt: string },
  f: KeyNameFacts,
): { to: string; name: "as" | "own" | "none"; msg: KeyMessageBody }[] {
  return ask("groupCallKeyPlan", { channelId, myDeviceId, peerIds, own }, {
    further: (me: string) => f.further(me),
    mayCarry: (peer: string) => f.mayCarry(peer),
  });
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
    for (const { to, name, msg } of groupCallKeyPlan(channelId, myDeviceId, peerIds, own, NAME_FACTS)) {
      sendKeyToPeer(to, {
        ...msg,
        // 2956 (0.1.93): the name travels with the key — a guest in a house
        // call knows nobody's roster, and the members do not know his.
        // 3005 (security review, 87104f61): but only to a peer who may see
        // my „Persönliche Daten" (the profile rule, per peer); else none, and
        // he resolves me like anybody without one.
        // 3301 (H5c): as a profile its nickname — the name it is in that group.
        senderName: name === "as" ? ownShareableNameAs(myDeviceId) : name === "own" ? ownShareableName() : NO_NAME,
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
  const route = groupCallKeyRoute(msg);
  if (route === "drop") return;
  const file = () => {
    rememberCallPeerName(msg.senderDeviceId, msg.senderName);
    saveReceivedSenderKey(receivedGroupCallKey(msg, new Date().toISOString()));
  };
  if (route === "group") { file(); return; }
  fileOrParkHouseCallKey(msg.channelId, msg.senderDeviceId, file);
}

/** Where a key that came over a 1:1 line goes: nowhere, a group call's channel, or a house call's. */
export function groupCallKeyRoute(msg: GroupCallKeyMessage): "drop" | "group" | "house" {
  return ask("groupCallKeyRoute", { msg });
}

/** The record a received key is filed as. */
export function receivedGroupCallKey(msg: GroupCallKeyMessage, receivedAt: string): { senderDeviceId: string; channelId: string; keyBase64: string; receivedAt: string } {
  return ask("receivedGroupCallKey", { msg, receivedAt });
}

/** Nach Call-Ende: die flüchtigen Schlüssel dieses Calls lokal wegräumen. */
export function cleanupGroupCallKeys(callSpaceId: string): void {
  const channelId = groupCallChannelId(callSpaceId);
  deleteOwnSenderKey(channelId);
  deleteReceivedSenderKeysForChannel(channelId);
}
