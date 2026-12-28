/**
 * 7170 (card 6 6.12): a booking template on every own device of its maker.
 *
 * Before, the full bookings and requests lay only on the device that made the
 * template. Now each of the maker's own devices holds the whole copy: pot
 * `house_booking`, one entry per template with its slots and requests,
 * encrypted between own devices like every pot. Two devices may answer members
 * at the same time, so an entry is merged slot by slot and request by request
 * (the core's `mergeOwn`, `core/src/cards/day/booking_devices.rs`); a merge
 * that joined two changes sends the result out again (`again`).
 *
 * A whole copy carries `at`. A member's view of somebody else's template has
 * none and never enters the pot: each device of a member gets its view from
 * the maker.
 *
 * In a house a person is the member (7167): `houseSide` names the member this
 * device belongs to, and which device id is read as which member.
 */
import type { BookingRequest, BookingTemplate } from "@/app/types";
import { loadIdentity, getOwnDeviceOrder } from "@/app/auth/identity";
import { BOOKING_REQUESTS_KEY, BOOKING_TEMPLATES_KEY, removeTemplate } from "@/app/lib/booking";
import { toDateStr } from "@/app/lib/calendar-grid";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { actDay, askDay } from "@/app/lib/day-core";
import { getDeviceSync } from "@/app/lib/device-sync";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { actingDeviceOf } from "@/app/lib/founder-acting";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { readLocal, readLocalList } from "@/app/lib/local-store";
import { memberDeviceIds, type SpaceMember } from "@/app/lib/spaces-domain";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";

export interface OwnBookingItem {
  /** The template's id. */
  id: string;
  /** The newest stamp in it. */
  updatedAt: string;
  template: BookingTemplate;
  requests: BookingRequest[];
}

const POT_HOUSE_BOOKING = definePot<OwnBookingItem>("house_booking");

/** The days a template stays after its date (`purgeExpiredTemplates`). */
export const BOOKING_KEEP_DAYS = 30;

export interface HouseSide {
  spaceId: string;
  /** This device's id in the house. */
  device: string;
  /** The member it belongs to. */
  me: string;
  /** Every device id of the roster, with its member. */
  memberOf: Record<string, string>;
  members: SpaceMember[];
}

/** Who I am in this house, and who each device is; `null` without an identity. */
export function houseSide(spaceId: string): HouseSide | null {
  const device = hausIdentity(spaceId)?.deviceId;
  if (!device) return null;
  let members: SpaceMember[] = [];
  try {
    const all = JSON.parse(readLocal("aregoland_spaces") ?? "[]") as { id?: unknown; members?: unknown }[];
    const found = Array.isArray(all) ? all.find((s) => s?.id === spaceId)?.members : undefined;
    if (Array.isArray(found)) members = found.filter((m): m is SpaceMember => typeof m?.deviceId === "string" && !!m.deviceId);
  } catch { /* no roster: this device stands for itself */ }
  const memberOf: Record<string, string> = {};
  for (const m of members) {
    for (const id of memberDeviceIds(m)) memberOf[id] ??= m.deviceId;
  }
  return { spaceId, device, me: memberOf[device] ?? device, memberOf, members };
}

/** The devices of a member (named by any of them). */
export function devicesOf(side: HouseSide, id: string): string[] {
  const member = side.memberOf[id] ?? id;
  const all = Object.keys(side.memberOf).filter((d) => side.memberOf[d] === member);
  return all.length > 0 ? all : [member];
}

/** Do I lead this template on this device: it is mine, and the whole copy lies here? */
export function leadsTemplate(side: HouseSide | null, template: Pick<BookingTemplate, "createdBy" | "at">): boolean {
  return !!side && !!template.at && (side.memberOf[template.createdBy] ?? template.createdBy) === side.me;
}

// Read without the cards module: the device sync asks at start, before it stands.
const storedTemplates = () => readLocalList<BookingTemplate>(BOOKING_TEMPLATES_KEY);

function itemOf(template: BookingTemplate, all: BookingRequest[] = readLocalList<BookingRequest>(BOOKING_REQUESTS_KEY)): OwnBookingItem {
  const requests = all.filter((r) => r.templateId === template.id);
  const stamps = [template.at, template.mergedAt, ...(template.slots ?? []).map((s) => s.at), ...requests.map((r) => r.at)];
  return { id: template.id, updatedAt: new Date(Math.max(...stamps.map((n) => n ?? 0))).toISOString(), template, requests };
}

function oldestDay(): string {
  const d = new Date();
  d.setDate(d.getDate() - BOOKING_KEEP_DAYS);
  return toDateStr(d);
}

function ownItems(): OwnBookingItem[] {
  const sides = new Map<string, HouseSide | null>();
  const from = oldestDay();
  const requests = readLocalList<BookingRequest>(BOOKING_REQUESTS_KEY);
  return storedTemplates().filter((t) => {
    if (!t?.at || !(t.date >= from)) return false;
    if (!sides.has(t.spaceId)) sides.set(t.spaceId, houseSide(t.spaceId));
    return leadsTemplate(sides.get(t.spaceId) ?? null, t);
  }).map((t) => itemOf(t, requests));
}

/** A template of mine changed here: its whole copy to my other devices. */
export function sendOwnBooking(templateId: string): void {
  const item = ownItems().find((i) => i.id === templateId);
  if (item) syncUpsert(POT_HOUSE_BOOKING, item);
}

/** A template of mine goes, here and on my other devices, for good. */
export function removeOwnBooking(templateId: string): void {
  removeTemplate(templateId);
  syncRemove(POT_HOUSE_BOOKING, templateId);
}

/**
 * The house's stored bookings under the members' ids; and what this device
 * made before 7170 becomes a whole copy and goes to my other devices.
 * `true` when something was written.
 */
export function tidyHouseBookings(side: HouseSide): boolean {
  const stamped = actDay<string[]>("bookings", "stampOwn", { device: side.device });
  const wrote = actDay<boolean>("bookings", "onePerson", { spaceId: side.spaceId, ids: side.memberOf });
  for (const id of stamped) sendOwnBooking(id);
  return wrote || stamped.length > 0;
}

/** `value` with every device id read as its member (the core's `renamed`). */
export function asMembers<T>(side: HouseSide, value: T): T {
  return askDay<T>("bookings", "renamed", { value, ids: side.memberOf });
}

/**
 * Is it this device that does what every own device could do — a new member's
 * first view, a member's action that reached several of us? The first one of
 * the own order that is there (`founder-acting.ts`). A profile's devices stand
 * in no such order: each acts then, a second view does no harm.
 */
export function actsForOwnDevices(device: string): boolean {
  if (loadIdentity()?.deviceId !== device) return true;
  const acting = actingDeviceOf(getOwnDeviceOrder(), device, new Set(getDeviceSync().presentOwnDeviceIds()));
  return acting === null || acting === device;
}

/** One entry from another own device into the copy held here. */
export function takeOwnBooking(item: OwnBookingItem): { taken: boolean; again: boolean } {
  return actDay("bookings", "mergeOwn", { item });
}

/**
 * The pot. `changed`: something arrived; `again`: this template's joined copy
 * and views are due — also when it was deleted on another own device after
 * members got a later change of it from here.
 */
export function registerBookingPot(on: { changed: () => void; again: (spaceId: string, templateId: string) => void }): void {
  const drop = (id: string): boolean => {
    const held = storedTemplates().find((t) => t.id === id);
    if (!held) return false;
    const later = Date.parse(itemOf(held).updatedAt) >= tombstonedAt(POT_HOUSE_BOOKING, id);
    const go = () => {
      removeTemplate(id);
      on.changed();
      if (later) on.again(held.spaceId, id);
    };
    if (cardsReady()) go(); else void whenCards().then(go);
    return true;
  };
  registerSyncPot<OwnBookingItem>({
    pot: POT_HOUSE_BOOKING,
    idOf: (i) => String(i?.id ?? ""),
    updatedAtOf: (i) => String(i?.updatedAt ?? ""),
    // A deleted template never comes back, whatever a device did to it meanwhile.
    removalFinal: true,
    accept: (i) => !!i?.template?.at && i.template.date >= oldestDay() && tombstonedAt(POT_HOUSE_BOOKING, i.id) === 0,
    async applyUpsert(item) {
      await whenCards();
      const r = takeOwnBooking(item);
      if (r.taken) on.changed();
      if (r.again) on.again(item.template.spaceId, item.id);
      return r.taken;
    },
    applyRemove: drop,
    // In a full state a deletion would lose against a later change (the
    // engine weighs the stamps); here it never does.
    pruneNoted: () => ownItems().filter((i) => tombstonedAt(POT_HOUSE_BOOKING, i.id) > 0 && drop(i.id)).map((i) => i.id),
    readState: ownItems,
  });
}
