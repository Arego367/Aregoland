/**
 * 2956 — A guest in a house call (`0 App Module.md` 0.1.93, card 6.25): in the
 * call, not in its house.
 *
 * A participant with the invite right lets a contact into the RUNNING call of a
 * house. The server gives that person a call-only seat (RAM on the call, never
 * the roster, gone with the call); the guest's device rings exactly like a
 * group call (`group_call_ring` over the 1:1 line, row `group-call`) and runs
 * the call through the App's group-call stack — the house never exists there.
 *
 * Two things the house normally carries cannot reach a guest, and travel here
 * instead, peer to peer over the 1:1 lines (`group_call_key`, both directions):
 *  - the call keys: a house call key goes through the house's key mailbox,
 *    which a guest never has;
 *  - the names: a guest knows nobody's roster name, and the members do not
 *    know his.
 *
 * Nothing in here is stored. The state is the running call, held in memory,
 * and it ends with it.
 *
 * Between the two screens (the house call lives in SpacesScreen, the ringing
 * and the guest's call in App.tsx) this module is the meeting point: App
 * registers what only it can do (send over the 1:1 line, ring), SpacesScreen
 * reports what only it knows (who is a guest in its call).
 *
 * Since 4014a the decisions are the core's (`core/src/cards/house/call_ring.rs`):
 * the house call's channel, whether a key over the guest line may be filed,
 * filed / parked for 30 seconds / dropped, and the fate of the parked keys.
 */
import type { GroupCallKeyMessage } from "@/app/lib/p2p-manager";
import type { CallMediaType } from "@/app/lib/space-call-manager";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

// ── The running house call on this device ───────────────────────────────────

interface ActiveHouseCall {
  spaceId: string;
  /** Guests in the call as the server reports them (`guestIds`). */
  guestIds: Set<string>;
  /** This device is itself the guest (it joined through a guest ring). */
  asGuest: boolean;
}

let active: ActiveHouseCall | null = null;

/** SpacesScreen (member) or App (guest) reports its running house call; `null` = over. */
export function setActiveHouseCall(call: { spaceId: string; guestIds: string[]; asGuest: boolean } | null): void {
  if (!call) {
    active = null;
    callPeerNames.clear();
    parkedKeys.clear();
    return;
  }
  if (active && active.spaceId !== call.spaceId) callPeerNames.clear();
  active = { spaceId: call.spaceId, guestIds: new Set(call.guestIds), asGuest: call.asGuest };
  if (!call.asGuest) noteHouseCallLinePeers(call.guestIds);
  flushParkedKeys();
}

export function houseCallChannelId(spaceId: string): string {
  return ask<string>("houseCallChannelId", { spaceId });
}

// 4014a (N2, 3642s): the channel, whether a key may be filed, filed / parked /
// dropped and the fate of the parked keys are the core's
// (`core/src/cards/house/call_ring.rs`, part `roles`); the running call, the
// parked keys with their filing, the names and the registries stay here, in
// memory.
function ask<T>(op: string, args: Record<string, unknown>): T {
  return houseRoles<T>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));
}

/** The running call as the decisions read it (`guestIds` as a list). */
export interface HouseCallState {
  spaceId: string;
  guestIds: string[];
  asGuest: boolean;
}

function state(): HouseCallState | null {
  return active ? { spaceId: active.spaceId, guestIds: [...active.guestIds], asGuest: active.asGuest } : null;
}

/** {@link mayFileHouseCallKey} over the call handed in (the vectors' seam). */
export function mayFileHouseCallKeyIn(call: HouseCallState | null, channelId: string, senderDeviceId: string): boolean {
  return ask<boolean>("mayFileHouseCallKeyIn", { call, channelId, senderDeviceId });
}

/**
 * May a call key that came over a 1:1 line be filed for a HOUSE call channel?
 * Only for the call running here right now, and only along the guest line:
 * on a member's device from a guest in this call, on the guest's device from
 * anyone in it. A member's own key reaches members through the house mailbox,
 * never this way. The transport check (`isSenderAccountProven`) is the
 * caller's — here only the call.
 */
export function mayFileHouseCallKey(channelId: string, senderDeviceId: string): boolean {
  return mayFileHouseCallKeyIn(state(), channelId, senderDeviceId);
}

/**
 * A guest's key can overtake the server's word that he is a guest (the 1:1
 * line is faster than the call's roster frame). Such a key for the house call
 * running here waits a short moment, and is filed once the roster names its
 * sender a guest — or dropped. Memory only; the newest key per sender wins.
 */
const parkedKeys = new Map<string, { channelId: string; file: () => void; until: number }>();

/** What happens to a key for a house call channel: filed now, parked until a moment, or dropped (the vectors' seam). */
export function houseCallKeyRouteIn(call: HouseCallState | null, channelId: string, senderDeviceId: string, now: number): { route: "file" } | { route: "park"; until: number } | { route: "drop" } {
  return ask("houseCallKeyRouteIn", { call, channelId, senderDeviceId, now });
}

export function fileOrParkHouseCallKey(channelId: string, senderDeviceId: string, file: () => void): void {
  const r = houseCallKeyRouteIn(state(), channelId, senderDeviceId, Date.now());
  if (r.route === "file") { file(); return; }
  if (r.route === "park") parkedKeys.set(senderDeviceId, { channelId, file, until: r.until });
}

/** For each parked key, in order: dropped (its moment passed), filed, or kept waiting (the vectors' seam). */
export function parkedKeyFates(call: HouseCallState | null, parked: [string, { channelId: string; until: number }][], now: number): [string, "drop" | "file" | "keep"][] {
  return ask("parkedKeyFates", { call, parked, now });
}

function flushParkedKeys(): void {
  const fates = parkedKeyFates(state(), [...parkedKeys].map(([s, p]) => [s, { channelId: p.channelId, until: p.until }]), Date.now());
  for (const [sender, fate] of fates) {
    const parked = parkedKeys.get(sender);
    if (!parked || fate === "keep") continue;
    parkedKeys.delete(sender);
    if (fate === "file") parked.file();
  }
}

export function isActiveHouseCallGuest(deviceId: string): boolean {
  return !!active && active.guestIds.has(deviceId);
}

// ── Peers of the guest line, for the people list (2956an) ───────────────────

/**
 * Devices this one meets over a 1:1 line only because of a house call: on a
 * member's device its guests, on the guest's device everyone in the call. The
 * line's id handshake must not make them a stranger row in „Menschen" — that
 * would leave the guest a lasting entry, with name, for every member he heard
 * (0.1.93: nothing of the house comes to his device), and the members one for
 * him. A real message still makes the row (onMessage). Memory only and for
 * the whole session: the line can shake hands again after the call ended.
 */
const houseCallLinePeers = new Set<string>();

export function noteHouseCallLinePeers(deviceIds: Iterable<string>): void {
  for (const id of deviceIds) if (id) houseCallLinePeers.add(id);
}

export function isHouseCallLinePeer(deviceId: string): boolean {
  return houseCallLinePeers.has(deviceId);
}

// ── Names that travel with the key ──────────────────────────────────────────

/** deviceId → the name its owner sent with his call key (`ownShareableName`). */
const callPeerNames = new Map<string, ShareableName>();

export function rememberCallPeerName(deviceId: string, name: unknown): void {
  const snapshot = wireName(name);
  if (snapshot) callPeerNames.set(deviceId, snapshot);
}

/** The wire name for `resolvePeerLabel(deviceId, wireName)`; nickname/contact still win there. */
export function callPeerName(deviceId: string): ShareableName | undefined {
  return callPeerNames.get(deviceId);
}

/** Group calls use the same names; they end with that call. */
export function forgetCallPeerNames(): void {
  callPeerNames.clear();
}

// ── What only App.tsx can do ────────────────────────────────────────────────

type CallKeySender = (peerDeviceId: string, msg: GroupCallKeyMessage, stillActive: () => boolean) => void;
let keySender: CallKeySender | null = null;

export function registerCallKeySender(fn: CallKeySender | null): void {
  keySender = fn;
}

/** A member's own call key to a guest, over the 1:1 line (with retry). */
export function sendCallKeyToGuest(peerDeviceId: string, msg: GroupCallKeyMessage, stillActive: () => boolean): void {
  keySender?.(peerDeviceId, msg, stillActive);
}

export interface GuestInvite {
  spaceId: string;
  /** The house name — the guest's only source for it (designer 0.1.93). */
  spaceName: string;
  /** Any device of the chosen person; the ring goes to all of them. */
  anchorDeviceId: string;
  mediaType: CallMediaType;
  /** Asks the server for the seats — the house call's `admitGuest`. */
  admit: (deviceIds: string[]) => Promise<{ admitted: string[] } | { refused: string }>;
}

/** `null` = admitted and ringing, else the refusal sentence for the sheet. */
type GuestInviter = (invite: GuestInvite) => Promise<string | null>;
let inviter: GuestInviter | null = null;

export function registerHouseCallGuestInviter(fn: GuestInviter | null): void {
  inviter = fn;
}

export function inviteHouseCallGuest(invite: GuestInvite): Promise<string | null> {
  if (!inviter) return Promise.resolve("");
  return inviter(invite);
}

// ── Roster changes, for the ringing side ────────────────────────────────────

type RosterListener = (spaceId: string, participantIds: string[] | null) => void;
const rosterListeners = new Set<RosterListener>();

export function subscribeHouseCallRoster(fn: RosterListener): () => void {
  rosterListeners.add(fn);
  return () => { rosterListeners.delete(fn); };
}

/** SpacesScreen: who is in its call now; `null` = the call is over. */
export function reportHouseCallRoster(spaceId: string, participantIds: string[] | null): void {
  for (const fn of rosterListeners) fn(spaceId, participantIds);
}
