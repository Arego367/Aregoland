/**
 * 3505: a house between the person's OWN devices — over the device sync (mesh
 * and Nest), not only over the house relay.
 *
 * Aras: „Auf Handy habe ich ein Haus verlassen, aber im anderen Gerät bin ich
 * immer noch drin. Auch die Aktualisierung von einem Haus war auf dem PC erst
 * zu sehen, als ich das Handy aufgemacht habe — obwohl ich ein Nest habe."
 *
 * WHY IT WAS SO. A house travels over `/space-sync`, and the server relays a
 * house packet only to a device that is online right now (S2, it buffers
 * nothing). A change reached the other own device only while both were up at
 * the same moment — and a change made on the member's anchor device not even
 * then, because the senders skip their own roster row. The rest came when the
 * first device started again and pushed its houses to its siblings. The leave
 * (3386) told the other own devices nothing at all: they learnt it only from
 * the founder's removal notice, and that again only if founder and device were
 * online together. The Nest carried none of it: no house module stood at the
 * device sync (`DELIVERY_RULES.space.mirror` said so).
 *
 * WHAT TRAVELS NOW: one entry per house in the pot `own_house` — the house
 * state exactly as a sibling would get it over `/space-sync`
 * (`buildSyncPayload` for the own member id), or, once the person left on one
 * device, the signed leave (`space-leave.ts`). The pot goes to every own device
 * live and to the Nest, and the Nest hands it to a device that was off at the
 * time. Encrypted between own devices like every pot; the server sees nothing.
 *
 * HOW IT IS APPLIED: a house state goes into the SAME receive path as a house
 * sync from that sibling (`use-inbox-listener.ts`, `space_sync` with the
 * sibling's house identity as sender) — admission, founder anchor, role and
 * device proofs are checked there as for every sync; this module decides
 * nothing about the content. A leave is checked against the local roster (it
 * must be MY membership, signed during it) and clears the house here as on the
 * device that left (card 6.99 purge, re-creation guard included).
 *
 * WHEN AN ENTRY IS WRITTEN: after every change of the stored houses, per house
 * whose state differs from the last one written or received (content hash). A
 * received state is noted with its hash first, so the save that follows the
 * merge sends nothing back unless the merge added something the sender lacks.
 */

import { definePot, potTravels, registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { buildSyncPayload, findSpaceMember, loadSpaces, memberDeviceIds, type Space, type SpaceMember } from "@/app/lib/spaces-domain";
import type { SpaceSyncPayload } from "@/app/lib/spaces-api";
import { hausIdentity, ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { isSpaceDead, listSpaceDeaths, recordSpaceDeath, SPACE_DIED_EVENT, verifySpaceDeath, type SpaceDeath } from "@/app/lib/space-death";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import { leaveIsCurrent, verifySpaceLeave, type SpaceLeave } from "@/app/lib/space-leave";
import { allowSpaceAgain, DELETED_SPACES_KEY, purgeSpaceData } from "@/app/lib/space-purge";
import { logDiag } from "@/app/lib/diagnostics";

export const POT_OWN_HOUSE = definePot<OwnHouseItem>("own_house");

const MIRROR_KEY = localKey("aregoland_own_house_mirror", { travels: "pot", pot: "own_house" });

/** A burst of saves (one merge writes several times) becomes one entry. */
const SCAN_DEBOUNCE_MS = 1_500;
/** A leave record is offered on for this long, then it goes. */
const LEFT_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** Saves this soon after a received state count as its echo. */
const ECHO_WINDOW_MS = 30_000;
/** So many echoes in a row, then this house waits for a quiet moment. */
const MAX_ECHOES = 3;

export interface OwnHouseItem {
  /** The house id. */
  id: string;
  /** When the writing device last changed or received this house. */
  updatedAt: string;
  /** The writing device's identity in that house — the sender of the state. */
  from: string;
  /** Content hash of `payload` (or `left:<left_at>`). */
  hash: string;
  /** The house state as a sibling gets it over `/space-sync`. */
  payload?: SpaceSyncPayload;
  /** The person left this house on `from` — the signed leave. */
  left?: SpaceLeave;
  /**
   * 3505s: the house was closed — the founder's signed death notice. The
   * notice itself goes only to the OTHER members (`otherMembers` skips the
   * closing device's own row), so the founder's own second device never got
   * it and kept the house as if alive.
   */
  ended?: SpaceDeath;
}

interface MirrorMeta {
  updatedAt: string;
  from: string;
  hash: string;
  left?: SpaceLeave;
}

/** Applies one received house state as a house sync from `senderDeviceId`. */
export type OwnHouseApplier = (payload: SpaceSyncPayload, spaceId: string, senderDeviceId: string) => void;

/** One applier per own identity (page identity and every Haus profile). */
const appliers = new Map<string, OwnHouseApplier>();

/** Received states for an identity whose applier is not registered yet. */
const waiting = new Map<string, OwnHouseItem[]>();

/** The inbox line registers how a state is applied for each own identity. */
export function registerOwnHouseApplier(deviceId: string, apply: OwnHouseApplier): () => void {
  if (!deviceId) return () => undefined;
  appliers.set(deviceId, apply);
  const held = waiting.get(deviceId) ?? [];
  waiting.delete(deviceId);
  for (const item of held) {
    try { if (item.payload) handOver(apply, item, item.payload); } catch (err) { console.warn("[own-house] held entry not applied", item.id, err); }
  }
  return () => { if (appliers.get(deviceId) === apply) appliers.delete(deviceId); };
}

/**
 * 3510dm: the applier of an own identity — the same receive path a house sync
 * takes (`node-member-line.ts` hands it the house's node's sync), or null
 * while that identity's inbox line is not up.
 */
export function houseSyncApplierFor(deviceId: string): OwnHouseApplier | null {
  return appliers.get(deviceId) ?? null;
}

/** The two steps with crypto and IndexedDB behind them. Tests replace them; the app never does. */
export const ownHouseHooks = {
  verifyLeave: verifySpaceLeave,
  verifyDeath: verifySpaceDeath,
  purge: (spaceId: string): Promise<void> => purgeSpaceData(spaceId),
};

// ── Store ───────────────────────────────────────────────────────────────────

function readMeta(): Record<string, MirrorMeta> {
  try {
    const parsed = JSON.parse(readLocal(MIRROR_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeMeta(meta: Record<string, MirrorMeta>): boolean {
  return writeLocal(MIRROR_KEY, JSON.stringify(meta));
}

/** cyrb53 — a content fingerprint, not a security check. */
export function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function deletedHere(spaceId: string): boolean {
  try {
    const list = JSON.parse(readLocal(DELETED_SPACES_KEY) ?? "[]");
    return Array.isArray(list) && list.includes(spaceId);
  } catch {
    return false;
  }
}

/** My roster row in this house, by the identity this device has there. */
function ownRow(space: Pick<Space, "id" | "members">): SpaceMember | undefined {
  const me = hausIdentity(space.id);
  return me?.deviceId ? findSpaceMember(space.members ?? [], me.deviceId) : undefined;
}

/** The current state of one house as this device would offer it, or null. */
function buildState(space: Space): { from: string; hash: string; payload: SpaceSyncPayload } | null {
  if (!space?.id || isSpaceDead(space.id)) return null;
  const me = hausIdentity(space.id);
  const row = ownRow(space);
  if (!me?.deviceId || !row) return null;
  const payload = buildSyncPayload(space, row.deviceId);
  if (!payload) return null;
  return { from: me.deviceId, hash: hashText(JSON.stringify(payload)), payload };
}

/** Was the leave overtaken by a re-join (a membership that began after it)? */
function rejoinedSince(left: SpaceLeave, row: { joinedAt?: string } | undefined): boolean {
  return !!row && !leaveIsCurrent(left, row);
}

// ── Local changes ───────────────────────────────────────────────────────────

const lastReceivedAt = new Map<string, number>();
const echoes = new Map<string, number>();

/**
 * Writes an entry for every house whose state changed since the last one
 * written or received, and sends it to the own devices. Returns how many.
 */
export function scanOwnHouses(now: number = Date.now()): number {
  const meta = readMeta();
  const sends: OwnHouseItem[] = [];
  let changed = false;
  for (const [id, m] of Object.entries(meta)) {
    // A leave is offered on for a while; the mark of a house that ended or was
    // cleared here goes at once (3606: one stayed behind per closed house). A
    // later state of it is refused by the death book and the deleted list.
    const gone = m.left ? now - m.left.left_at > LEFT_KEEP_MS : isSpaceDead(id) || deletedHere(id);
    if (gone) { delete meta[id]; changed = true; }
  }
  for (const space of loadSpaces()) {
    const state = buildState(space);
    if (!state) continue;
    const prev = meta[space.id];
    if (prev?.hash === state.hash) continue;
    if (prev?.left) {
      // Left here (the clearing may still run) — only a re-join sends it again.
      if (!rejoinedSince(prev.left, ownRow(space))) continue;
    }
    const received = lastReceivedAt.get(space.id);
    if (received !== undefined && now - received < ECHO_WINDOW_MS) {
      const n = (echoes.get(space.id) ?? 0) + 1;
      echoes.set(space.id, n);
      if (n > MAX_ECHOES) {
        if (n === MAX_ECHOES + 1) logDiag("sync", "own_house: echo stopped", `space=${space.id}`);
        continue;
      }
    } else {
      echoes.delete(space.id);
    }
    const updatedAt = new Date(now).toISOString();
    meta[space.id] = { updatedAt, from: state.from, hash: state.hash };
    changed = true;
    sends.push({ id: space.id, updatedAt, from: state.from, hash: state.hash, payload: state.payload });
  }
  if (changed && !writeMeta(meta)) return 0;
  for (const item of sends) syncUpsert(POT_OWN_HOUSE, item);
  return sends.length;
}

/** The death entry of a house closed here or learnt here (`ended:<died_at>`). */
function endedItem(death: SpaceDeath): OwnHouseItem {
  return {
    id: death.space_id,
    updatedAt: new Date(death.died_at).toISOString(),
    from: death.founder_id,
    hash: `ended:${death.died_at}`,
    ended: death,
  };
}

/** Deaths still offered to the own devices: the recent ones (as long as a leave). */
function recentDeaths(now: number = Date.now()): SpaceDeath[] {
  return listSpaceDeaths().filter((d) => now - d.died_at <= LEFT_KEEP_MS);
}

/**
 * 3386 → 3505: the person left `spaceId` on this device. The signed leave goes
 * to the own devices, so they clear the house too — without waiting for the
 * founder. Called before the house is cleared here.
 */
export function noteOwnHouseLeft(spaceId: string, leave: SpaceLeave, now: number = Date.now()): void {
  if (!spaceId || leave?.space_id !== spaceId) return;
  const meta = readMeta();
  const item: OwnHouseItem = {
    id: spaceId,
    updatedAt: new Date(now).toISOString(),
    from: leave.device_id,
    hash: `left:${leave.left_at}`,
    left: leave,
  };
  meta[spaceId] = { updatedAt: item.updatedAt, from: item.from, hash: item.hash, left: leave };
  if (!writeMeta(meta)) return;
  syncUpsert(POT_OWN_HOUSE, item);
}

// ── Received entries ────────────────────────────────────────────────────────

function isItem(x: unknown): x is OwnHouseItem {
  const i = x as OwnHouseItem | null;
  return !!i && typeof i === "object" && typeof i.id === "string" && !!i.id
    && typeof i.from === "string" && !!i.from && typeof i.hash === "string"
    && (!!i.left || !!i.ended || (!!i.payload && typeof i.payload === "object"));
}

/** Which own identity of THIS device the house state is for. */
function ownTargetFor(spaceId: string, payload: SpaceSyncPayload): string | null {
  const local = loadSpaces().find((s) => s.id === spaceId);
  if (local) return hausIdentity(spaceId)?.deviceId ?? null;
  for (const m of payload.members ?? []) {
    for (const id of memberDeviceIds(m as SpaceMember)) {
      if (ownIdentityForDevice(id)) return id;
    }
  }
  return null;
}

async function applyLeft(item: OwnHouseItem, left: SpaceLeave): Promise<boolean> {
  if (left.space_id !== item.id) return false;
  const known = readMeta()[item.id];
  if (known?.left && known.left.left_at >= left.left_at) return false;
  const space = loadSpaces().find((s) => s.id === item.id);
  if (space) {
    const row = ownRow(space);
    // Only MY membership, and only one the leave was signed during.
    if (!row || row.deviceId !== left.member_id || !leaveIsCurrent(left, row)) return false;
    const genuine = await ownHouseHooks.verifyLeave(left, {
      spaceId: item.id, founderId: space.founderId, senderDeviceId: left.device_id, row,
    });
    if (!genuine) return false;
  }
  const meta = readMeta();
  meta[item.id] = { updatedAt: item.updatedAt, from: item.from, hash: item.hash, left };
  if (!writeMeta(meta)) return false;
  if (space) {
    logDiag("sync", "own_house: left on another own device, house cleared", `space=${item.id}`);
    await ownHouseHooks.purge(item.id);
  }
  return true;
}

/**
 * 3505s: a house closed on an own device. Checked against the founder THIS
 * device knows for the house, like every death notice; the house then stands
 * as closed here too. A house this device does not hold has nothing to end.
 */
async function applyEnded(item: OwnHouseItem, death: SpaceDeath): Promise<boolean> {
  if (death.space_id !== item.id || isSpaceDead(item.id)) return false;
  const space = loadSpaces().find((s) => s.id === item.id);
  if (!space) return false;
  if (!(await ownHouseHooks.verifyDeath(death, { spaceId: item.id, founderId: space.founderId }))) return false;
  if (!recordSpaceDeath(death)) return false;
  logDiag("sync", "own_house: closed on another own device", `space=${item.id}`);
  return true;
}

function applyState(item: OwnHouseItem, payload: SpaceSyncPayload): boolean {
  const meta = readMeta();
  const known = meta[item.id];
  // No last-writer-wins here: the receive path MERGES (roster union, stamps,
  // tombstones), so an older state still carries what this device lacks —
  // and what it adds here goes back with the next scan.
  if (known?.hash === item.hash) return false;
  if (known?.left) {
    // Left on an own device: only a re-join (a membership begun after the leave) brings it back.
    const target = ownTargetFor(item.id, payload);
    const row = target ? findSpaceMember((payload.members ?? []) as SpaceMember[], target) : undefined;
    if (!rejoinedSince(known.left, row)) return false;
    allowSpaceAgain(item.id);
  } else if (deletedHere(item.id)) {
    return false;
  }
  const target = ownTargetFor(item.id, payload);
  if (!target) return false;
  const apply = appliers.get(target);
  if (!apply) {
    // The inbox line is not up yet (the Nest answers early at start): the
    // state waits here and goes in when its identity registers.
    waiting.set(target, [...(waiting.get(target) ?? []).filter((w) => w.id !== item.id), item]);
    return true;
  }
  return handOver(apply, item, payload);
}

function handOver(apply: OwnHouseApplier, item: OwnHouseItem, payload: SpaceSyncPayload): boolean {
  const meta = readMeta();
  meta[item.id] = { updatedAt: item.updatedAt, from: item.from, hash: item.hash };
  if (!writeMeta(meta)) return false;
  lastReceivedAt.set(item.id, Date.now());
  apply(payload, item.id, item.from);
  return true;
}

/** One entry from another own device (live, delta or the Nest). */
export async function applyOwnHouseItem(item: unknown): Promise<boolean> {
  if (!isItem(item)) return false;
  try {
    if (item.ended) return await applyEnded(item, item.ended);
    if (item.left) return await applyLeft(item, item.left);
    return applyState(item, item.payload!);
  } catch (err) {
    console.warn("[own-house] entry not applied", item.id, err);
    return false;
  }
}

/** What this device offers its own devices: every house it holds, and its recent leaves. */
function readState(): OwnHouseItem[] {
  const meta = readMeta();
  const out: OwnHouseItem[] = [];
  const here = new Set<string>();
  for (const space of loadSpaces()) {
    const state = buildState(space);
    if (!state) continue;
    const m = meta[space.id];
    if (m?.left) continue;
    here.add(space.id);
    out.push({ id: space.id, updatedAt: m?.hash === state.hash ? m.updatedAt : "", from: state.from, hash: state.hash, payload: state.payload });
  }
  const ended = new Set<string>();
  for (const death of recentDeaths()) {
    ended.add(death.space_id);
    out.push(endedItem(death));
  }
  for (const [id, m] of Object.entries(meta)) {
    if (!m.left || here.has(id) || ended.has(id)) continue;
    out.push({ id, updatedAt: m.updatedAt, from: m.from, hash: m.hash, left: m.left });
  }
  return out;
}

/** What the own devices get from this one right now (the pot's full state). */
export function offeredOwnHouseItems(): OwnHouseItem[] {
  return readState();
}

/** Does a house entry leave this device (pot registered, not kept here by „Nur dieses Gerät")? */
export function ownHouseTravels(): boolean {
  return potTravels(POT_OWN_HOUSE);
}

/** Houses on this device whose current state the own devices were not offered yet. */
export function housesNotMirrored(): string[] {
  const meta = readMeta();
  const out: string[] = [];
  for (const space of loadSpaces()) {
    const state = buildState(space);
    if (state && !meta[space.id]?.left && meta[space.id]?.hash !== state.hash) out.push(space.id);
  }
  return out;
}

let wired = false;
let scanTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleScan(): void {
  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    scanTimer = null;
    try { scanOwnHouses(); } catch (err) { console.warn("[own-house] scan failed", err); }
  }, SCAN_DEBOUNCE_MS);
}

export function initOwnHouseMirror(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<OwnHouseItem>({
    pot: POT_OWN_HOUSE,
    idOf: (i) => i.id,
    updatedAtOf: (i) => i.updatedAt ?? "",
    applyUpsert: (item) => applyOwnHouseItem(item),
    // A house leaves the list by a leave, a removal or its end — each carries
    // its own notice. A bare removal of the entry says nothing.
    applyRemove: () => false,
    readState,
    // The house state is big and is offered whole at every meeting and by the
    // Nest; only the small leave and death wait in the outbox for a device that is off.
    volatileItem: (i) => !i.left && !i.ended,
  });
  subscribeSpacesChanged(scheduleScan);
  // 3505s: deaths from before this entry existed (or from the last run) are
  // offered once per start — a delta carries only what entered the history.
  for (const death of recentDeaths()) syncUpsert(POT_OWN_HOUSE, endedItem(death));
  // 3505s: a house that ends here (closed on this device, or a death learnt
  // from a member) goes to the own devices at once.
  try {
    window.addEventListener(SPACE_DIED_EVENT, (e: Event) => {
      const id = (e as CustomEvent<{ spaceId?: string }>).detail?.spaceId;
      const death = id ? listSpaceDeaths().find((d) => d.space_id === id) : undefined;
      if (death) syncUpsert(POT_OWN_HOUSE, endedItem(death));
    });
  } catch { /* no window (tests) */ }
  scheduleScan();
}
