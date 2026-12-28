import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { formatIsoDateIn } from '@/app/lib/date-field-format';
import { addTemplate as addBookingTemplate, getRequestsByTemplate, getTemplate as getBookingTemplate, removeTemplate as removeBookingTemplate, updateRequestStatus as setBookingRequest } from '@/app/lib/booking';
import { applyBookSlot, applyCancelSlot, cancelRequestOfSlot, changedMembers, filterTemplateForMember, settleCounterRequest, upsertRequest } from '@/app/lib/booking-sync';
import { newNonce } from '@/app/lib/testmode/peer';
import { storeNotSaved, testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 4882f (card 6.12): Buchungs-Slots on this device's core. The date reads
 * like the form, a booking can be cancelled and frees its slot, the
 * moderator's view names who booked while another member sees it anonymous,
 * a Gegenvorschlag taken by booking its slot is „angenommen", and a new
 * member or a changed role is due for the view.
 * 6525: in the standing Testhaus (card 6.73) — a „Prüf-Buchung" Vorlage of
 * the Testhaus' founder on this device's shelf, booked by this device's row
 * and seen by another member's; it is not distributed and is removed at the
 * end whatever happens (its requests go with it). The new member of `join`
 * is a probe row (the Testhaus takes nobody in for it).
 */
export default scenarioOf({
  id: 'house.booking',
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.booking', ['date', 'book', 'cancel', 'counter', 'join']);
    if (!th) return;
    const { ctx } = th;
    const F = th.founder;
    const me = th.me;
    const other = th.others.find((id) => id !== me) ?? `pruef-mitglied-${newNonce()}`;
    const fresh = `pruef-neu-${newNonce()}`;
    await ctx.step('date', async () => {
      const de = formatIsoDateIn('2026-11-20', 'de');
      if (de !== '20.11.2026') throw new Error(`das Datum steht als ${de}`);
    });
    const tmpl = addBookingTemplate({
      spaceId: th.sp.id, title: 'Prüf-Buchung', createdBy: F, date: '2026-11-20',
      startTime: '17:00', endTime: '18:00', slotDuration: 30, slotFlex: 'flexible', breakBetween: 0, maxBookingsPerMember: 1,
    });
    try {
      const [a, b] = tmpl.slots;
      if (!a || !b) throw new Error('die Vorlage hat keine zwei Slots');
      await ctx.step('book', async () => {
        const booked = applyBookSlot(tmpl.id, a.id, me);
        // 5341c: no_template = the Vorlage's write was refused (a full store, 5348).
        if (!booked.ok && booked.reason === 'no_template') throw storeNotSaved('die Buchungs-Vorlage', 'aregoland_booking_templates');
        if (!booked.ok) throw new Error(`Buchen schlug fehl (${booked.reason ?? 'ohne Grund'})`);
        const full = getBookingTemplate(tmpl.id);
        if (full?.slots.find((x) => x.id === a.id)?.bookedBy !== me) throw new Error('der Moderator sieht nicht, wer gebucht hat');
        const seen = filterTemplateForMember(full!, other).slots.find((x) => x.id === a.id);
        if (seen?.status !== 'booked' || seen.bookedBy) throw new Error('ein anderes Mitglied sieht, wer gebucht hat');
      });
      await ctx.step('cancel', async () => {
        if (applyCancelSlot(tmpl.id, a.id, other).ok) throw new Error('eine fremde Buchung ließ sich absagen');
        if (!applyCancelSlot(tmpl.id, a.id, me).ok) throw new Error('die eigene Buchung ließ sich nicht absagen');
        if (getBookingTemplate(tmpl.id)?.slots.find((x) => x.id === a.id)?.status !== 'free') throw new Error('der Slot ist nach der Absage nicht frei');
      });
      await ctx.step('counter', async () => {
        const req = { id: `pruef-anfrage-${newNonce()}`, templateId: tmpl.id, requestedBy: me, status: 'pending' as const, createdAt: new Date().toISOString() };
        upsertRequest(req);
        setBookingRequest(req.id, 'counter', b.id);
        if (!applyBookSlot(tmpl.id, b.id, me).ok) throw new Error('der Gegenvorschlag ließ sich nicht buchen');
        if (!settleCounterRequest(tmpl.id, b.id, me)) throw new Error('die Anfrage wurde nicht angenommen');
        const now = getRequestsByTemplate(tmpl.id).find((r) => r.id === req.id)?.status;
        if (now !== 'accepted') throw new Error(`die Anfrage steht auf ${now}`);
        // 4913e: sagt sie die Buchung ab, ist die Anfrage abgesagt — nicht mehr „Angenommen".
        if (!applyCancelSlot(tmpl.id, b.id, me).ok) throw new Error('die Buchung aus der Anfrage ließ sich nicht absagen');
        if (!cancelRequestOfSlot(tmpl.id, b.id, me)) throw new Error('die Absage fand ihre Anfrage nicht');
        const gone = getRequestsByTemplate(tmpl.id).find((r) => r.id === req.id)?.status;
        if (gone !== 'cancelled') throw new Error(`nach der Absage steht die Anfrage auf ${gone}`);
      });
      await ctx.step('join', async () => {
        const changed = me === F ? other : me;
        const before = new Map([[F, 'founder|founder'], [changed, 'guest|guest']]);
        const after = new Map([[F, 'founder|founder'], [changed, 'Spieler|Spieler'], [fresh, 'guest|guest']]);
        const due = [...changedMembers(before, after, F)].sort();
        if (JSON.stringify(due) !== JSON.stringify([changed, fresh].sort())) throw new Error(`falsch fällig: ${JSON.stringify(due)}`);
        if (changedMembers(undefined, after, F).length !== 0) throw new Error('der erste Blick hat schon verteilt');
      });
    } finally {
      removeBookingTemplate(tmpl.id);
    }
  },
});
