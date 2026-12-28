import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { ownShareableName } from '@/app/lib/app-helpers';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestFetch } from '@/app/lib/nest/nest-auth';
import { inviteToNest, loadNestInvitePending, NEST_INVITES_SENT_EVENT, sentNestInvites, nestInviteId } from '@/app/lib/nest/nest-invite';
import { CIRCLE_PENDING_CHANGED } from '@/app/lib/circle-receipts';
import { getAccountSecret } from '@/app/auth/account-secret';
import { deriveNestByteMaterial } from '@/app/lib/nest/nest-byte-crypto';
import { getEudiHash } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { deriveRoomId } from '@/app/auth/share';
import { whenCards } from '@/app/lib/core/app-core';
import { partnerContact, waitFor } from '@/app/lib/testmode/peer';

/**
 * 5737 (card 10 10.77): a Nest invitation over the pair line. `offer`: this
 * device's own Nest opens a place for the partner (`inviteToNest`, as the
 * owner's form will) — the offer has the carrier's shape and the claim's 7
 * days. The partner's half declines every open invitation from a partner
 * device (partner-half.ts). `declined`: the decline came back and this
 * account withdrew the place — the owner's note is gone. `gone`: the Nest's
 * guest list no longer has the place. `cleared`: the invitation's receipt
 * came, nothing waits for the partner any more. `listed` (5354, 10.83): the
 * „Gäste" card's row „Eingeladen · wartet auf Antwort", its seat, the partner
 * out of „Wen lädst du ein?", „Höchstens" to the Nest and back. No own Nest reachable, or
 * none with room for a guest now: only `partner` and `offer`. A red leaves no
 * open place behind (withdrawn at the end).
 */
export default scenarioOf({
  id: 'connection.nest-invite',
  texts: {
    title: 'Nest-Einladung an einen Kontakt, Absage zieht den Platz zurück',
    steps: {
      partner: 'Partner-Gerät ist Kontakt',
      offer: 'eigenes Nest öffnet einen Platz für den Kontakt',
      listed: 'die Karte „Gäste“ zeigt die Einladung, „Höchstens“ geht zum Nest',
      declined: 'Kontakt lehnt ab, die Absage kommt zurück',
      gone: 'der Platz ist im Nest nicht mehr',
      cleared: 'die Einladung wartet nicht mehr im Ausgang',
    },
  },
  timeoutMs: 300_000,
  async run(ctx) {
    await whenCards();
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    let offered: { nest: string; placeId: string } | null = null;
    await ctx.step('offer', async () => {
      const r = await inviteToNest({
        contactDeviceId: p.deviceId, name: 'Testlauf', child: false, share: null,
        ownerName: ownShareableName(), ownerDeviceId: identity.deviceId,
      });
      if (!r.ok) {
        if (r.reason === 'no_nest' || r.reason === 'full' || r.reason === 'over_limit' || r.reason === 'no_limit' || r.reason === 'no_own_disk') return;
        throw new Error(`das eigene Nest öffnet keinen Platz: ${r.reason}`);
      }
      offered = { nest: r.invite.nest, placeId: r.invite.placeId };
      const left = r.invite.until - Date.now();
      if (left < 6 * 86_400_000 || left > 7 * 86_400_000 + 3_600_000) throw new Error(`die Einladung gilt ${Math.round(left / 3_600_000)} h statt 7 Tage`);
    });
    if (!offered) return;
    const { nest, placeId } = offered as { nest: string; placeId: string };
    // 5354a/g (10.83, 10.76): what the Nest page's „Gäste" card shows of the offer,
    // with the card's own rules — the row, the seat it takes, the partner no
    // longer offered in „Wen lädst du ein?"; „Höchstens so viele Gäste" goes
    // to the Nest and back unchanged (the test Nest keeps its number).
    await ctx.step('listed', async () => {
      const { guestCandidates, guestLine, guestSeats } = await import('@/app/components/cloud/nest-state');
      const view = await getNestByteTransport().fetchNestGuests(nest);
      if (!view) throw new Error('die Gästeliste des eigenen Nests antwortet nicht');
      const row = view.guests.find((g) => g.id === placeId);
      if (!row) throw new Error('der neue Platz fehlt in der Gästeliste');
      const line = guestLine(row, i18n.t.bind(i18n), (b) => `${b}`);
      if (line !== i18n.t('cloud.nestPage.guestInvited')) throw new Error(`die Zeile des Platzes heißt „${line}" statt „Eingeladen · wartet auf Antwort"`);
      if (guestSeats(view) < 1) throw new Error('die Einladung belegt keinen Platz');
      const offeredIds = sentNestInvites().filter((x) => x.nest === nest).map((x) => x.contactDeviceId);
      const left = guestCandidates([{ deviceId: p.deviceId, name: '', child: false }], view, offeredIds, (a, b) => a === b);
      if (left.length) throw new Error('der eingeladene Kontakt stünde in „Wen lädst du ein?" noch einmal');
      const back = await getNestByteTransport().pushNestGuestsMax(nest, view.guestsMax);
      if (!back || back.guestsMax !== view.guestsMax) throw new Error('„Höchstens so viele Gäste" kommt nicht beim Nest an');
    });
    const id = nestInviteId(nest, placeId);
    const room = deriveRoomId(identity.deviceId, p.deviceId);
    const waiting = () => loadNestInvitePending(room).some((x) => x.placeId === placeId);
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const call = async (url: string, method: string) => {
      if (!secret || !eudiHash) throw new Error('dieses Gerät hat kein Konto-Geheimnis');
      const mat = await deriveNestByteMaterial(eudiHash, secret);
      return nestFetch(url, { method, signal: AbortSignal.timeout(15_000) }, mat.authToken);
    };
    const base = nest.replace(/\/+$/, '');
    try {
      await ctx.step('declined', async () => {
        try {
          await waitFor(() => !sentNestInvites().some((s) => s.id === id), [NEST_INVITES_SENT_EVENT], 180_000, ctx.signal,
            `${p.role} hat die Nest-Einladung nicht abgelehnt`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          const failed = err instanceof Error ? err.message : String(err);
          throw new Error(`${failed} — ${waiting() ? 'die Einladung liegt noch im Ausgang (nicht zugestellt)' : 'die Einladung wurde zugestellt, die Absage kam nicht zurück'}`);
        }
      });
      await ctx.step('gone', async () => {
        const res = await call(`${base}/nest/guests`, 'GET');
        if (!res.ok) throw new Error(`die Gästeliste des Nests antwortet ${res.status}`);
        const view = await res.json() as { guests?: { id?: string; state?: string }[] };
        const row = view.guests?.find((g) => g.id === placeId);
        if (row) throw new Error(`der Platz steht nach der Absage noch im Nest (${row.state ?? '?'})`);
      });
      await ctx.step('cleared', () =>
        waitFor(() => !waiting(), [CIRCLE_PENDING_CHANGED], 60_000, ctx.signal, 'die Einladung wartet noch im Ausgang auf ihre Quittung'));
    } finally {
      // Never an open test place left behind: withdraw it (a gone one answers 404).
      if (sentNestInvites().some((s) => s.id === id)) {
        await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE').catch(() => null);
      }
    }
  },
});
