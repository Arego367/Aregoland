/**
 * 7170 (cards 6.11, 6.12) — a booking template and an absence belong to the
 * person, on every own device; run by `house.booking-devices`. In a made-up
 * house this device is a further device of a member. `maker`: the whole copy
 * another own device made is led here, and each device of a booked member gets
 * that member's view. `both`: two own devices answered at the same time — both
 * bookings stay, and of two for one slot the earlier one, whichever copy came
 * first. `late`: a booking that arrives after its cancellation does not book
 * again. `member`: a view from any of the maker's devices shows my booking
 * here, an older one is dropped. `absence`: a report made on one own device is
 * mine on the other. The day lies in the past: such a template never travels,
 * and nothing is sent.
 */
import { absenceDistribution } from '@/app/lib/absence-sync';
import { asMembers, devicesOf, houseSide, leadsTemplate, takeOwnBooking, tidyHouseBookings, type HouseSide, type OwnBookingItem } from '@/app/lib/booking-devices';
import { applyCancelSlot, applyIncomingSync, applyRelayAction, bookingViewers, distributionMessages } from '@/app/lib/booking-sync';
import { getRequestsByTemplate, getTemplate, removeTemplate } from '@/app/lib/booking';
import { removeAbsenceStatus, upsertAbsenceStatus } from '@/app/lib/member-absence';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import type { BookingRelayMessage, BookingSlot, BookingTemplate, MemberAbsenceStatus } from '@/app/types';

const HOUSE = 'testlauf-buchung-geraete';
const PERSON = 'testlauf-ich';
const ANNA = 'testlauf-anna';
const ANNA_2 = 'testlauf-anna-zwei';
const BEN = 'testlauf-ben';
const TEMPLATE = 'testlauf-vorlage';
const DAY = '2026-01-05';

export type BookingDevicesStep = 'maker' | 'both' | 'late' | 'member' | 'absence';

function must(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what);
}

const slot = (n: number, more: Partial<BookingSlot> = {}): BookingSlot => ({
  id: `slot-${n}`, templateId: TEMPLATE, startTime: `1${n}:00`, endTime: `1${n}:30`, status: 'free', ...more,
});
const taken = (who: string, minute: number): Partial<BookingSlot> => ({
  status: 'booked', bookedBy: who, bookedAt: `2026-01-02T10:0${minute}:00.000Z`, at: Date.parse('2026-01-02T10:00:00Z') + minute * 60_000, rev: 1,
});

function item(createdBy: string, slots: BookingSlot[], more: Partial<BookingTemplate> = {}): OwnBookingItem {
  return {
    id: TEMPLATE, updatedAt: '2026-01-02T10:09:00.000Z', requests: [],
    template: {
      id: TEMPLATE, spaceId: HOUSE, title: 'Testlauf Sprechtag', createdBy, date: DAY, startTime: '11:00', endTime: '14:00', slotDuration: 30,
      slotFlex: 'flexible', breakBetween: 30, maxBookingsPerMember: 1, createdAt: '2026-01-02T09:00:00.000Z', at: Date.parse('2026-01-02T09:00:00Z'),
      slots, ...more,
    },
  };
}

const held = (n: number): BookingSlot => {
  const s = getTemplate(TEMPLATE)?.slots.find((x) => x.id === `slot-${n}`);
  must(s, 'die Vorlage liegt nicht auf diesem Gerät');
  return s;
};

function clear(): void {
  removeTemplate(TEMPLATE);
}

export function checkBookingDevices(step: BookingDevicesStep, me: string): void {
  dropMadeUpHouse(HOUSE);
  layMadeUpHouse({ id: HOUSE, me, owner: PERSON, role: 'member', others: [{ deviceId: ANNA, devices: [ANNA_2] }, BEN] });
  try {
    clear();
    const side = houseSide(HOUSE);
    must(side, 'keine Identität auf diesem Gerät');
    must(side.me === PERSON, 'dieses Gerät gilt im Haus nicht als Gerät seines Mitglieds');
    ({ maker, both, late, member, absence })[step](side);
  } finally {
    clear();
    dropMadeUpHouse(HOUSE);
  }
}

function maker(side: HouseSide): void {
  takeOwnBooking(item(PERSON, [slot(1, taken(ANNA, 1)), slot(2, taken(BEN, 2)), slot(3)]));
  const here = getTemplate(TEMPLATE);
  must(here && leadsTemplate(side, here), 'die Vorlage vom anderen eigenen Gerät lässt sich hier nicht führen');
  const views = distributionMessages(HOUSE, side.me, bookingViewers(side));
  must([ANNA, ANNA_2, BEN].every((d) => views.some((v) => v.to === d)), `die Sicht geht nur an ${views.map((v) => v.to).join(', ')}`);
  must(!views.some((v) => devicesOf(side, side.me).includes(v.to)), 'eine Mitglieder-Sicht geht an ein eigenes Gerät');
  for (const to of [ANNA, ANNA_2]) {
    const m = views.find((v) => v.to === to)!.message;
    must(m.kind === 'sync' && m.senderId === PERSON, 'die Sicht spricht nicht für das Mitglied');
    const [own, other] = m.templates[0].slots;
    must(own.bookedBy === ANNA, 'ein Gerät des Mitglieds sieht dessen Buchung nicht');
    must(other.status === 'booked' && !other.bookedBy, 'eine fremde Buchung ist nicht anonym');
    must(!/"(acts|rev|mergedAt)"/.test(JSON.stringify(m.templates)), 'interne Stempel gehen an ein Mitglied');
  }
  must(applyRelayAction({ kind: 'submit_request', spaceId: HOUSE, request: { id: 'testlauf-anfrage', templateId: TEMPLATE, requestedBy: BEN, status: 'pending', createdAt: DAY } }, side.me) === 'changed',
    'dieses Gerät nimmt keine Anfrage an');
  must(getRequestsByTemplate(TEMPLATE).length === 1, 'die Anfrage liegt nicht da');
}

function both(): void {
  const a = item(PERSON, [slot(1, taken(ANNA, 1)), slot(2, taken(ANNA, 3)), slot(3)]);
  const b = item(PERSON, [slot(1, taken(BEN, 2)), slot(2), slot(3, taken(BEN, 4))]);
  for (const [first, second] of [[a, b], [b, a]]) {
    clear();
    takeOwnBooking(first);
    must(takeOwnBooking(second).again, 'zwei gleichzeitige Änderungen werden nicht neu verteilt');
    const got = [1, 2, 3].map((n) => held(n).bookedBy ?? 'frei').join(', ');
    must(got === [ANNA, ANNA, BEN].join(', '), `nach dem Zusammenführen steht ${got}`);
    must(!takeOwnBooking({ ...second, template: getTemplate(TEMPLATE)! }).again, 'derselbe Stand löst noch eine Runde aus');
  }
}

function late(side: HouseSide): void {
  takeOwnBooking(item(PERSON, [slot(1)]));
  const act = (kind: 'book_slot' | 'cancel_slot', at: number): BookingRelayMessage => asMembers(side, { kind, spaceId: HOUSE, templateId: TEMPLATE, slotId: 'slot-1', memberId: ANNA_2, at });
  must(applyRelayAction(act('book_slot', 1_000), side.me) === 'changed' && held(1).bookedBy === ANNA, 'das zweite Gerät des Mitglieds bucht nicht für das Mitglied');
  must(applyRelayAction(act('cancel_slot', 2_000), side.me) === 'changed' && held(1).status === 'free', 'die Absage wirkt nicht');
  must(applyRelayAction(act('book_slot', 1_000), side.me) === 'same' && held(1).status === 'free', 'eine verspätete Buchung bucht nach der Absage noch einmal');
}

function member(side: HouseSide): void {
  const view = (who: string | undefined, at: number) => {
    const t = item(BEN, [slot(1, who ? { status: 'booked', bookedBy: who } : {})], { at: undefined }).template;
    applyIncomingSync(HOUSE, BEN, [t], [], side.me, { at });
  };
  view(PERSON, 2_000);
  must(held(1).bookedBy === side.me, 'meine Buchung steht nicht auf diesem Gerät');
  must(!leadsTemplate(side, getTemplate(TEMPLATE)!), 'eine fremde Vorlage gilt als eigene');
  view(undefined, 1_000);
  must(held(1).bookedBy === side.me, 'eine ältere Sicht ersetzt die neuere');
  must(applyCancelSlot(TEMPLATE, 'slot-1', side.me).ok, 'die Buchung lässt sich hier nicht absagen');
  view(side.device, 3_000);
  tidyHouseBookings(side);
  must(held(1).bookedBy === side.me, 'eine Buchung unter der Gerätekennung gilt nicht als meine');
}

function absence(side: HouseSide): void {
  const id = 'testlauf-abwesenheit';
  try {
    upsertAbsenceStatus({ id, memberId: PERSON, reportedBy: PERSON, spaceId: HOUSE, type: 'vacation', startDate: DAY, reportedAt: `${DAY}T08:00:00.000Z` } as MemberAbsenceStatus);
    const space = loadSpaces().find((s) => s.id === HOUSE)!;
    const views = absenceDistribution(HOUSE, space, 'testlauf-niemand', DAY);
    const count = (to: string) => {
      const m = views.find((v) => v.to === to)?.message;
      return m?.kind === 'sync' ? m.absences.length : -1;
    };
    for (const to of [PERSON, side.device]) must(count(to) === 1, 'die eigene Abwesenheit fehlt auf einem eigenen Gerät');
    for (const to of [ANNA, ANNA_2, BEN]) must(count(to) === 0, 'ein anderes Mitglied sieht die Abwesenheit oder bekommt keinen Stand');
  } finally {
    removeAbsenceStatus(id);
  }
}
