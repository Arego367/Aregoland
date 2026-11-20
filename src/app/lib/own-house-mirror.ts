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
import { verifySpaceLeave, type SpaceLeave } from "@/app/lib/space-leave";
import { allowSpaceAgain, DELETED_SPACES_KEY, purgeSpaceData } from "@/app/lib/space-purge";
import { logDiag } from "@/app/lib/diagnostics";
import { houseSync, houseSyncValue, houseText } from "@/app/lib/core/house-core";

// 4459i: the mirror's rules are card 6's (part `sync`, `core/src/cards/house/sync/mirror.rs`,
// start module); this file keeps the identities, the house states, the stores,
// the appliers, the checks with crypto behind them, the purge and the timers.
const own = <T>(op: string, args: Record<string, unknown> = {}): T =>
  houseSyncValue<T>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));

export const POT_OWN_HOUSE = definePot<OwnHouseItem>("own_house");

const MIRROR_KEY = localKey("aregoland_own_house_mirror", { travels: "pot", pot: "own_house" });

/** A burst of saves (one merge writes several times) becomes one entry. */
const SCAN_DEBOUNCE_MS = 1_500;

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

/** cyrb53 — a content fingerprint, not a security check (the core's). */
export function hashText(text: string): string {
  return houseSync<string>("ownHash", { text: houseText(text) });
}

/** The houses cleared on this device (the re-creation guard's list). */
function deletedList(): string[] {
  try {
    const list = JSON.parse(readLocal(DELETED_SPACES_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function deletedHere(spaceId: string): boolean {
  return deletedList().includes(spaceId);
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

// ── Local changes ───────────────────────────────────────────────────────────

const lastReceivedAt = new Map<string, number>();
const echoes = new Map<string, number>();

/**
 * Writes an entry for every house whose state changed since the last one
 * written or received, and sends it to the own devices. Returns how many.
 */
export function scanOwnHouses(now: number = Date.now()): number {
  const meta = readMeta();
  const states = new Map<string, { from: string; hash: string; payload: SpaceSyncPayload }>();
  const houses: { id: string; from: string; hash: string; row: SpaceMember | null }[] = [];
  for (const space of loadSpaces()) {
    const state = buildState(space);
    if (!state) continue;
    states.set(space.id, state);
    houses.push({ id: space.id, from: state.from, hash: state.hash, row: ownRow(space) ?? null });
  }
  const plan = own<{ meta: Record<string, MirrorMeta>; changed: boolean; sends: OwnHouseItem[]; echoes: Record<string, number>; stopped: string[] }>("ownScan", {
    meta, now, houses,
    dead: Object.keys(meta).filter((id) => isSpaceDead(id)),
    deleted: deletedList(),
    received: Object.fromEntries(lastReceivedAt),
    echoes: Object.fromEntries(echoes),
  });
  echoes.clear();
  for (const [id, n] of Object.entries(plan.echoes)) echoes.set(id, n);
  for (const id of plan.stopped) logDiag("sync", "own_house: echo stopped", `space=${id}`);
  if (plan.changed && !writeMeta(plan.meta)) return 0;
  for (const item of plan.sends) syncUpsert(POT_OWN_HOUSE, { ...item, payload: states.get(item.id)?.payload });
  return plan.sends.length;
}

/** The death entry of a house closed here or learnt here (`ended:<died_at>`). */
function endedItem(death: SpaceDeath): OwnHouseItem {
  return own<OwnHouseItem>("ownEnded", { death });
}

/** Deaths still offered to the own devices: the recent ones (as long as a leave). */
function recentDeaths(now: number = Date.now()): SpaceDeath[] {
  return own<SpaceDeath[]>("ownRecent", { deaths: listSpaceDeaths(), now });
}

/**
 * 3386 → 3505: the person left `spaceId` on this device. The signed leave goes
 * to the own devices, so they clear the house too — without waiting for the
 * founder. Called before the house is cleared here.
 */
export function noteOwnHouseLeft(spaceId: string, leave: SpaceLeave, now: number = Date.now()): void {
  const made = own<{ item: OwnHouseItem; meta: MirrorMeta } | null>("ownLeft", { spaceId, leave: leave ?? null, now });
  if (!made) return;
  const meta = readMeta();
  meta[spaceId] = made.meta;
  if (!writeMeta(meta)) return;
  syncUpsert(POT_OWN_HOUSE, made.item);
}

// ── Received entries ────────────────────────────────────────────────────────

function isItem(x: unknown): x is OwnHouseItem {
  return houseSync<boolean>("ownIsItem", { item: houseText(x ?? null) });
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
  const space = loadSpaces().find((s) => s.id === item.id);
  const row = space ? ownRow(space) : undefined;
  const plan = own<{ do: "refuse" | "verify" | "write"; meta: MirrorMeta }>("ownLeftPlan", {
    item, known: readMeta()[item.id] ?? null, row: row ?? null, held: !!space,
  });
  if (plan.do === "refuse") return false;
  if (plan.do === "verify" && space && row) {
    const genuine = await ownHouseHooks.verifyLeave(left, {
      spaceId: item.id, founderId: space.founderId, senderDeviceId: left.device_id, row,
    });
    if (!genuine) return false;
  }
  const meta = readMeta();
  meta[item.id] = plan.meta;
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
  const space = loadSpaces().find((s) => s.id === item.id);
  if (!own<boolean>("ownEndedPlan", { item, dead: isSpaceDead(item.id), held: !!space }) || !space) return false;
  if (!(await ownHouseHooks.verifyDeath(death, { spaceId: item.id, founderId: space.founderId }))) return false;
  if (!recordSpaceDeath(death)) return false;
  logDiag("sync", "own_house: closed on another own device", `space=${item.id}`);
  return true;
}

function applyState(item: OwnHouseItem, payload: SpaceSyncPayload): boolean {
  // No last-writer-wins here: the receive path MERGES (roster union, stamps,
  // tombstones), so an older state still carries what this device lacks —
  // and what it adds here goes back with the next scan. Left on an own
  // device: only a re-join (a membership begun after the leave) brings it back.
  const target = ownTargetFor(item.id, payload);
  const row = target ? findSpaceMember((payload.members ?? []) as SpaceMember[], target) : undefined;
  const plan = own<{ do: "refuse" | "apply" | "again"; meta: MirrorMeta }>("ownStatePlan", {
    item: { ...item, payload: undefined }, known: readMeta()[item.id] ?? null, row: row ?? null, deleted: deletedHere(item.id),
  });
  if (plan.do === "refuse") return false;
  if (plan.do === "again") allowSpaceAgain(item.id);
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
  const states = new Map<string, SpaceSyncPayload>();
  const houses: { id: string; from: string; hash: string }[] = [];
  for (const space of loadSpaces()) {
    const state = buildState(space);
    if (!state) continue;
    states.set(space.id, state.payload);
    houses.push({ id: space.id, from: state.from, hash: state.hash });
  }
  const items = own<OwnHouseItem[]>("ownOffered", { meta: readMeta(), houses, deaths: listSpaceDeaths(), now: Date.now() });
  return items.map((i) => (i.left || i.ended ? i : { ...i, payload: states.get(i.id) }));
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
  const houses: { id: string; hash: string }[] = [];
  for (const space of loadSpaces()) {
    const state = buildState(space);
    if (state) houses.push({ id: space.id, hash: state.hash });
  }
  return own<string[]>("ownNotMirrored", { meta: readMeta(), houses });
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
    volatileItem: (i) => own<boolean>("ownVolatile", { item: { ...i, payload: undefined } }),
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
