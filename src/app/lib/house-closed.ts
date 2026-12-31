/**
 * Whom a house has shut out (7197x, card 6 6.71, Vision#133).
 *
 * A house ban leaves the person in the member list. The server and the house's
 * node turn them away at their doors, but what goes from device to device — a
 * chat post, a task, a booking, an absence, points — passes neither. So the
 * sending device asks the server whom the ban catches ({@link houseClosed})
 * before anything of the house goes out, the first time and every later one.
 *
 * NO ANSWER IS NOT „OPEN": what waits keeps waiting and is asked for again
 * ({@link HOUSE_DOORS_KNOWN} sends it on).
 * SHUT OUT: what waits for that person ends, for their every device in the
 * house, and what I have waiting in the house ends when it is me. After a lift
 * the channel's catch-up brings what was missed.
 *
 * An answer holds {@link FRESH_MS}; the server's word that a ban was set or
 * lifted (`house_doors_changed`) ends it at once.
 */
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { whenCards } from "@/app/lib/core/app-core";
import { houseServer, houseText } from "@/app/lib/core/house-core";
import { houseSide } from "@/app/lib/booking-devices";
import { dropHouseOrdersOfSpace } from "@/app/lib/circle-pot";
import type { DeliveryWire } from "@/app/lib/delivery-pipeline";
import { loadOrdersOfFamily, targetDevice, targetOfRoom } from "@/app/lib/delivery-queue";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { hausSessionToken } from "@/app/lib/identities/haus-identity";
import { houseFetchRule } from "@/app/lib/space-bans";
import { copiesOfHouse } from "@/app/lib/send-withdraw";
import { loadSpaces } from "@/app/lib/spaces-domain";

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? "";

/** The server set or lifted a ban in this house (`detail.space_id`). */
export const HOUSE_DOORS_CHANGED = "aregoland-house-doors-changed";

const FRESH_MS = 60_000;
/** After a question without an answer the next one waits this long: a queue asks once per entry. */
const PAUSE_MS = 5_000;
const ANSWER_MS = 8_000;

const known = new Map<string, { closed: ReadonlySet<string> | null; at: number }>();
const asking = new Map<string, Promise<ReadonlySet<string> | null>>();

function fresh(spaceId: string): { closed: ReadonlySet<string> | null } | null {
  const k = known.get(spaceId);
  return k && Date.now() - k.at < (k.closed ? FRESH_MS : PAUSE_MS - 500) ? k : null;
}

function closedDevices(spaceId: string): Promise<ReadonlySet<string> | null> {
  const has = fresh(spaceId);
  if (has) return Promise.resolve(has.closed);
  const running = asking.get(spaceId);
  if (running) return running;
  const run: Promise<ReadonlySet<string> | null> = ask(spaceId).catch(() => null).then((closed) => {
    // Something was heard meanwhile: that is newer than this answer.
    if (asking.get(spaceId) !== run) return closedDevices(spaceId);
    asking.delete(spaceId);
    known.set(spaceId, { closed, at: Date.now() });
    return closed;
  });
  asking.set(spaceId, run);
  return run;
}

async function ask(spaceId: string): Promise<ReadonlySet<string> | null> {
  await whenCards();
  const token = hausSessionToken(spaceId);
  if (!token) return null;
  const late = new Promise<null>((r) => { setTimeout(() => r(null), ANSWER_MS); });
  const ids = await Promise.race([late, houseServer<string[] | null>(
    "houseClosedDevices", { at: houseText(Date.now()), spaceId: houseText(spaceId), token: houseText(token) }, { fetch: houseFetchRule(BASE) },
  )]);
  return ids && new Set(ids);
}

/**
 * The ban names one device of a person in the house; it holds for each of them.
 * A queue's target may carry the mark of a further identity of mine
 * (`<device>@<identity>`); the member list knows the plain device.
 */
function catches(spaceId: string, closed: ReadonlySet<string>, device: string | null): boolean {
  if (!closed.size) return false;
  const side = houseSide(spaceId);
  const memberOf = (id: string) => side?.memberOf[id] ?? id;
  const out = new Set([...closed].map(memberOf));
  return (!!side && out.has(side.me)) || (!!device && out.has(memberOf(targetDevice(device))));
}

/** A question that found no answer has one now: what waited for it goes out (`detail.space_id`). */
export const HOUSE_DOORS_KNOWN = "aregoland-house-doors-known";
const AGAIN_MAX_MS = 300_000;
const again = new Set<string>();

/** Something waits for an answer. Nothing else would ask on a standing line, so it is asked again here, more and more rarely. */
function askAgain(spaceId: string, ms = PAUSE_MS): void {
  if (again.has(spaceId)) return;
  again.add(spaceId);
  setTimeout(() => {
    if (!waits(spaceId)) { again.delete(spaceId); return; }
    void closedDevices(spaceId).then((closed) => {
      again.delete(spaceId);
      if (closed) window.dispatchEvent(new CustomEvent(HOUSE_DOORS_KNOWN, { detail: { space_id: spaceId } }));
      else askAgain(spaceId, Math.min(ms * 2, AGAIN_MAX_MS));
    });
  }, ms);
}

/** The question before a sending: without an answer it is asked again by itself. */
async function mayNotGo(spaceId: string, device: string | null): Promise<boolean | null> {
  const closed = await houseClosed(spaceId, device);
  if (closed === null) askAgain(spaceId);
  return closed;
}

/** Has the house shut out this device's person, or me? `null`: it could not be learned. */
export async function houseClosed(spaceId: string, device: string | null): Promise<boolean | null> {
  const closed = await closedDevices(spaceId);
  return closed && catches(spaceId, closed, device);
}

/** What is known without asking. */
export function houseClosedKnown(spaceId: string, device: string | null): boolean {
  const closed = fresh(spaceId)?.closed;
  return !!closed && catches(spaceId, closed, device);
}

/**
 * The wire of a house's sending at the delivery door: parked first, so that
 * nothing is lost while the question is open, then sent only to who is let in.
 */
export function houseWire(spaceId: string, wire: DeliveryWire): DeliveryWire {
  const { wake } = wire;
  return {
    ...wire,
    send: async (t, ack) => {
      const closed = await mayNotGo(spaceId, t.deviceId);
      if (closed) wire.unpark?.(t, ack);
      return closed === false && wire.send(t, ack);
    },
    ...(wake ? { wake: (t, how) => { if (!houseClosedKnown(spaceId, t.deviceId)) wake(t, how); } } : {}),
  };
}

/** The same for an entry of a queue that goes out once more; `end` takes it off. */
export async function houseResend<R>(spaceId: string, roomId: string, end: () => void, send: () => Promise<R>): Promise<R | "skip"> {
  const closed = await mayNotGo(spaceId, targetOfRoom(roomId));
  if (closed) end();
  return closed === false ? send() : "skip";
}

const enders = new Set<(spaceId: string, isOut: (device: string) => boolean) => void>();
/** A kind that has more to end than its orders (copies outside this device). */
export function onHouseClosed(end: (spaceId: string, isOut: (device: string) => boolean) => void): void {
  enders.add(end);
}

/** Ends what waits for whom the house has shut out. */
async function settle(spaceId: string): Promise<void> {
  const closed = await closedDevices(spaceId);
  if (!closed?.size) return;
  const isOut = (device: string) => catches(spaceId, closed, device);
  for (const end of enders) end(spaceId, isOut);
  const n = dropHouseOrdersOfSpace(spaceId, isOut);
  logDiag("delivery", "house orders ended, shut out", `space=${shortId(spaceId)} orders=${n}`);
}

const waits = (spaceId: string): boolean => copiesOfHouse(spaceId)
  || deliveryAsk<unknown[]>({ q: "circleSpace", orders: JSON.stringify(loadOrdersOfFamily("house")), spaceId }).length > 0;

/** For the scenario: an answer of the server that was never asked. */
export function layHouseClosed(spaceId: string, devices: readonly string[] | null): Promise<void> { // test seam (2943l)
  asking.delete(spaceId);
  if (devices) known.set(spaceId, { closed: new Set(devices), at: Date.now() });
  else known.delete(spaceId);
  return devices ? settle(spaceId) : Promise.resolve();
}

let wired = false;
/** App start: a ban set while this device was away, or now, ends what waited for that person. */
export function initHouseClosed(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  const look = (spaceId: string) => { if (waits(spaceId)) void settle(spaceId); };
  const all = () => { void whenCards().then(() => { for (const s of loadSpaces()) look(s.id); }); };
  window.addEventListener(HOUSE_DOORS_CHANGED, (e) => {
    const spaceId = (e as CustomEvent<{ space_id?: string | null }>).detail?.space_id;
    if (!spaceId) return;
    asking.delete(spaceId);
    known.delete(spaceId);
    void whenCards().then(() => look(spaceId));
  });
  window.addEventListener("online", all);
  all();
}
