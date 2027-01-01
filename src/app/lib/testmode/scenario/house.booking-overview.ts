import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse, NOBODY } from '@/app/lib/testmode/made-up-house';
import { NO_CALL_WAIT_MS, withoutCalls } from '@/app/lib/testmode/no-call';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';
import { removeTemplate } from '@/app/lib/booking';
import { applyIncomingSync } from '@/app/lib/booking-sync';
import { houseSide } from '@/app/lib/booking-devices';
import { whenCards } from '@/app/lib/core/app-core';
import i18n from '@/i18n/i18n';
import type { BookingRelayMessage, BookingSlot, BookingTemplate } from '@/app/types';

/**
 * 7170 (card 6.52 „Booking member view"): the booking list a member sees in the
 * overview of a house, tapped on the app's own house screen. The house is made
 * up and its founder, who offers both templates, is nobody:
 *  - `list`: both templates with their free slots, „Termin anfragen" only on the
 *    flexible one;
 *  - `book`: a slot taken by another reads „Gebucht" without a name and cannot
 *    be tapped; a free one is booked, the card counts it and offers no more;
 *  - `cancel`: my booking is called off on the card, its slot is free again;
 *  - `full`: every slot of a fixed template taken reads „Alle Slots belegt";
 *  - `request`: a wish sent for the flexible one stands there as waiting at
 *    once, not only when something else draws the page anew.
 * The booking messages are caught on their way to the line and read there.
 */
const LOOK_MS = 15_000;
const SHOWN_MS = 2_000;
const HOUSE = 'testlauf-termine-uebersicht';
const FIXED = 'testlauf-termine-fest';
const FLEXIBLE = 'testlauf-termine-flexibel';
const FIXED_NAME = 'Testlauf Sprechtag';
const FLEXIBLE_NAME = 'Testlauf Wunschtag';
const WISH = 'Testlauf Mo 14:00';
const TIMES = [['11:00', '11:30'], ['11:30', '12:00'], ['12:00', '12:30']] as const;
const RELAY = 'aregoland-send-booking-relay';

export default scenarioOf({
  id: 'house.booking-overview',
  texts: {
    title: 'Haus: Termine in der Übersicht buchen, absagen und anfragen',
    steps: {
      list: 'Beide Vorlagen stehen mit ihren freien Slots da, „Termin anfragen“ nur bei der flexiblen',
      book: 'Ein freier Slot lässt sich buchen, ein vergebener zeigt keinen Namen, danach ist das Maximum erreicht',
      cancel: 'Die eigene Buchung lässt sich absagen, der Slot ist wieder frei',
      full: 'Sind alle Slots vergeben, steht „Alle Slots belegt“ da',
      request: 'Eine Anfrage mit Wunschzeit steht danach als wartend da',
    },
  },
  timeoutMs: NO_CALL_WAIT_MS + 120_000,
  async run(ctx) {
    await whenCards();
    const { way, identity } = getTestBridge();
    const sent: { to: string; message: BookingRelayMessage }[] = [];
    const caught = (e: Event) => {
      const d = (e as CustomEvent<{ targetUserId: string; message: BookingRelayMessage }>).detail;
      if (d?.message?.spaceId !== HOUSE) return;
      e.stopImmediatePropagation();
      sent.push({ to: d.targetUserId, message: d.message });
    };
    const until = async <T>(get: () => T | null | undefined | false, what: () => string, ms = LOOK_MS): Promise<T> => {
      const end = Date.now() + ms;
      for (;;) {
        const got = get();
        if (got) return got;
        ctx.signal.throwIfAborted();
        if (Date.now() > end) throw new Error(what());
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const words = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const shown = (el: Element) => el.getClientRects().length > 0;
    const say = (key: string, more?: Record<string, unknown>) => i18n.t(`spaces.${key}`, more) as string;
    /** The card of a template in the list under „Verfügbare Termine". */
    const card = (name: string): HTMLElement | undefined => {
      const head = [...document.querySelectorAll('h4')].find((h) => shown(h) && words(h) === say('bookingAvailableTitle'));
      return [...(head?.parentElement?.children ?? [])].find((c): c is HTMLElement => c !== head && words(c).includes(name));
    };
    const button = (within: Element | undefined, label: string) => [...(within?.querySelectorAll('button') ?? [])].find((b) => words(b) === label);
    const sheet = (label: string) => openDialogs().find((d) => button(d, label));
    const reads = (name: string, texts: string[], ms?: number) => until(() => {
      const c = card(name);
      return c && texts.every((t) => words(c).includes(t)) ? c : null;
    }, () => {
      const c = card(name);
      return c ? `„${name}“ zeigt nicht „${texts.join('“ und „')}“, sondern: ${words(c)}` : `„${name}“ steht nicht in der Übersicht`;
    }, ms);
    const tap = async (within: () => Element | undefined, label: string) => {
      const b = await until(() => { const x = button(within(), label); return x && !x.disabled ? x : null; }, () => `kein Knopf „${label}“`);
      b.click();
    };
    const gone = (label: string) => until(() => !sheet(label), () => `das Blatt mit „${label}“ ging nicht zu`);
    const told = (kind: BookingRelayMessage['kind']) => until(() => sent.find((s) => s.message.kind === kind), () => `an den Anbieter ging kein „${kind}“`);
    const none = (c: Element, label: string) => { if (button(c, label)) throw new Error(`der Knopf „${label}“ steht da, obwohl er es nicht darf`); };

    // A week ahead: never cleared away as past while the scenario runs.
    const day = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const template = (id: string, title: string, slotFlex: BookingTemplate['slotFlex'], taken: readonly boolean[]): BookingTemplate => ({
      id, spaceId: HOUSE, title, createdBy: NOBODY, date: day, startTime: '11:00', endTime: '12:30', slotDuration: 30, slotFlex, breakBetween: 0,
      maxBookingsPerMember: 1, createdAt: new Date().toISOString(),
      slots: TIMES.map(([startTime, endTime], i): BookingSlot => ({ id: `${id}-${i}`, templateId: id, startTime, endTime, status: taken[i] ? 'booked' : 'free' })),
    });
    /** The view the one who offers them sends this member. */
    const view = (taken: readonly boolean[]) => {
      const side = houseSide(HOUSE);
      if (!side) throw new Error('keine Identität auf diesem Gerät');
      applyIncomingSync(HOUSE, NOBODY, [template(FIXED, FIXED_NAME, 'fixed', taken), template(FLEXIBLE, FLEXIBLE_NAME, 'flexible', [false, false, false])], [], side.me, { at: Date.now() });
    };
    const clear = () => { for (const id of [FIXED, FLEXIBLE]) removeTemplate(id); dropMadeUpHouse(HOUSE); };

    window.addEventListener(RELAY, caught, { capture: true });
    try {
      await withoutCalls(ctx.signal, async () => {
        await ctx.step('list', async () => {
          if (!way) throw new Error('diese App bietet den Weg durch ihre Seiten nicht an');
          clear();
          layMadeUpHouse({ id: HOUSE, me: identity.deviceId, role: 'admin' });
          view([true, false, false]);
          way.link(HOUSE, 'overview');
          const fixed = await reads(FIXED_NAME, [say('bookingFreeSlots', { count: 2 }), '11:00 – 12:30']);
          const flexible = await reads(FLEXIBLE_NAME, [say('bookingFreeSlots', { count: 3 })]);
          for (const c of [fixed, flexible]) if (!button(c, say('bookingBookSlot'))) throw new Error(`kein Knopf „${say('bookingBookSlot')}“: ${words(c)}`);
          none(fixed, say('bookingRequestSlot'));
          if (!button(flexible, say('bookingRequestSlot'))) throw new Error('die flexible Vorlage bietet keine Anfrage an');
        });
        await ctx.step('book', async () => {
          await tap(() => card(FIXED_NAME), say('bookingBookSlot'));
          const go = say('bookingConfirmBook');
          const open = await until(() => sheet(go), () => 'die Auswahl der Slots ging nicht auf');
          const slots = [...open.querySelectorAll('button')].filter((b) => TIMES.some(([from, to]) => words(b).startsWith(`${from} – ${to}`)));
          if (slots.length !== TIMES.length) throw new Error(`die Auswahl zeigt ${slots.length} statt ${TIMES.length} Slots`);
          if (!slots[0].disabled || words(slots[0]) !== `11:00 – 11:30${say('bookingBooked')}`) throw new Error(`der vergebene Slot zeigt „${words(slots[0])}“ oder lässt sich wählen`);
          if (!button(open, go)?.disabled) throw new Error('ohne gewählten Slot lässt sich schon buchen');
          slots[1].click();
          await tap(() => sheet(go), go);
          await gone(go);
          const c = await reads(FIXED_NAME, [say('bookingMyBookings', { count: 1 }), say('bookingMaxReached'), say('bookingFreeSlots', { count: 1 }), say('bookingMySlotsTitle')]);
          none(c, say('bookingBookSlot'));
          const { to, message } = await told('book_slot');
          if (to !== NOBODY || message.kind !== 'book_slot' || message.slotId !== `${FIXED}-1`) throw new Error('die Buchung ging nicht mit dem gewählten Slot an den Anbieter');
        });
        await ctx.step('cancel', async () => {
          const off = say('bookingCancel');
          await tap(() => card(FIXED_NAME), off);
          await tap(() => sheet(off), off);
          await gone(off);
          const c = await reads(FIXED_NAME, [say('bookingFreeSlots', { count: 2 })]);
          if (words(c).includes(say('bookingMySlotsTitle'))) throw new Error('die abgesagte Buchung steht noch da');
          if (!button(c, say('bookingBookSlot'))) throw new Error('nach der Absage lässt sich nicht wieder buchen');
          await told('cancel_slot');
        });
        await ctx.step('full', async () => {
          view([true, true, true]);
          none(await reads(FIXED_NAME, [say('bookingAllBooked'), say('bookingFreeSlots', { count: 0 })]), say('bookingBookSlot'));
        });
        await ctx.step('request', async () => {
          const go = say('bookingRequestSubmit');
          await tap(() => card(FLEXIBLE_NAME), say('bookingRequestSlot'));
          const open = await until(() => sheet(go), () => 'das Blatt für die Anfrage ging nicht auf');
          const field = [...open.querySelectorAll('input')].find((f) => f.getAttribute('aria-label') === say('bookingPreferredTimes'));
          if (!field) throw new Error('kein Feld für die Wunschzeit');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, WISH);
          field.dispatchEvent(new Event('input', { bubbles: true }));
          await tap(() => sheet(go), go);
          const done = await until(() => openDialogs().find((d) => words(d).includes(say('bookingRequestSent'))), () => `nach dem Senden steht nirgends „${say('bookingRequestSent')}“`);
          // The card lies behind the sheet already drawn: right after sending, never up to the next redraw.
          await reads(FLEXIBLE_NAME, [say('bookingMyRequestsTitle'), WISH, say('bookingRequestWaiting')], SHOWN_MS);
          await until(() => [...done.querySelectorAll('button')].filter((b) => words(b) === i18n.t('common.close')).pop(), () => 'das Blatt hat keinen Knopf zum Schließen').then((b) => b.click());
          const { to, message } = await told('submit_request');
          if (to !== NOBODY || message.kind !== 'submit_request' || message.request.preferredTimes?.[0] !== WISH) throw new Error('die Anfrage ging nicht mit der Wunschzeit an den Anbieter');
        });
      });
    } finally {
      way?.open('dashboard');
      await new Promise((r) => setTimeout(r, 500));
      clear();
      window.removeEventListener(RELAY, caught, { capture: true });
    }
  },
});
