import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { houseInviteText, isTestHouseName, testHouseName } from '@/app/lib/testmode/test-text';
import { holdLeaveProbe, houseLeaveLines } from '@/app/lib/testmode/house-partner';
import { probeMark } from '@/app/lib/diagnostics';
import { checkCodeDead, type CodedHouse } from '@/app/lib/testmode/virtual-accounts';
import { issueHouseInvite, newHouseRecord, tryOwnerAuth } from '@/app/lib/house-actions';
import { getTemplate, loadSpaces, saveSpaces, type Space } from '@/app/lib/spaces-domain';
import { initSpaceSubscription } from '@/app/lib/spaces-api';
import { isSpaceDead } from '@/app/lib/space-death';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';
import { CHAT_EVENTS, hasReceipt, isContact, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { serverFsk, VIRTUAL_SERVER, virtualWorld, partnerSaid, approveWhenAsked, houseNotSaved, closeTestHouseTidy } from '@/app/lib/testmode/scenario-shared';

/**
 * 3511 (Aras): one of our devices at 18 founds a house, a parent comes in and
 * his child too, then another adult — and the house is gone through.
 *
 * Founder: this device (the elternteil test device — it keeps the scenario
 * accounts), through the app's own steps (house-actions.ts) and the founder's
 * approval the request toast runs (`approveJoinRequestFromStore`). Parent and
 * child: the scenario guardian and his linked child (below 12), as server
 * requests their app would send. The other adult: a real partner device
 * (freund, else grosseltern), whose partner half redeems the code, knocks and
 * leaves again through its app (house-partner.ts).
 *
 * The steps: found (anchored at the server) · code issued · the parent looks
 * the code up and knocks · a stranger (the standing test house's founder)
 * cannot answer for this house · the founder takes the parent in, the
 * server's answer reaches him · the child gets „over the guardian" and is
 * refused alone · the guardian says yes, the founder gets the request without
 * learning that (R4) · the founder takes the child in · the adult knocks from
 * its device · the house stands on its device with it in the roster, the
 * founder's roster holds all four · the adult leaves, the founder's roster
 * loses it · the founder closes the house, its code opens nothing.
 *
 * Every run ends with the house closed, also a red one. The scenario accounts
 * run no app and never take the death notice; the founder takes them off its
 * delivery list instead of resending to nobody for ever. Once an hour: each
 * run anchors a house at the server and asks the guardian path, which has its
 * hourly budget (5 consents, 20 guardian actions).
 */
const HOUSE_ADULT_ROLES = ['freund', 'grosseltern'] as const;

/** What the partner said about `nonce` when it could not do it (`[Testlauf-Spur]`), or null. */
/** 5063: how long a red leave waits for the partner's own leave lines. */
const LEAVE_TRAIL_WAIT_MS = 30_000;

/** 5063: the partner's `house leave` lines (`house.leave-trail`), or why none came. */
async function leaveTrailOf(peerId: string, signal: AbortSignal): Promise<string> {
  const nonce = newNonce();
  try {
    await sendText(peerId, testText('house.leave-trail', nonce));
    await waitFor(() => partnerSaid(peerId, nonce) !== null, CHAT_EVENTS, LEAVE_TRAIL_WAIT_MS, signal, 'keine Spur');
    return partnerSaid(peerId, nonce) ?? 'keine Spur';
  } catch {
    return `keine Spur (${LEAVE_TRAIL_WAIT_MS / 1000} s gewartet)`;
  }
}

/**
 * 3511, 6527 (cards 6.53, 6.87, 6.7, 6.14, 6.98, 6.138): a house's own life —
 * founded, its code redeemed by a partner's app, that partner in and out
 * again, closed. A short throwaway house per run, on purpose beside the
 * standing Testhaus (6.73): founding and closing are what is checked, and
 * every adult role already stands in the Testhaus — to join it a device would
 * have to leave first, and leaving ends a standing member's place. The
 * guardian and the child below 12 join the Testhaus in `house.guardian-join`.
 */
export default scenarioOf({
  id: 'house.family',
  texts: {
    title: 'Ein Haus von der Gründung bis zum Schließen',
    steps: {
      world: 'Szenario-Konten anmelden',
      found: 'Dieses Gerät gründet ein Haus',
      invite: 'Einladungscode ausstellen',
      adult: 'Erwachsenes Partner-Gerät fragt an, Gründer nimmt auf',
      adultIn: 'Haus steht beim Partner, beide in der Mitgliederliste',
      leave: 'Partner verlässt das Haus',
      close: 'Gründer schließt das Haus, der Code ist tot',
    },
  },
  timeoutMs: 600_000,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    const { identity } = getTestBridge();
    let space: Space | null = null;
    try {
      // A run cut off before (time up, app restarted) left its house open.
      for (const old of loadSpaces().filter((s) => s.founderId === identity.deviceId && isTestHouseName(s.name) && !isSpaceDead(s.id))) {
        await closeTestHouseTidy(identity, old);
      }
      const founded = await ctx.step('found', async () => {
        const fsk = await serverFsk(identity);
        if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Haus gründet ein Gerät der Stufe 18`);
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const tmpl = getTemplate('community');
        const sp = await newHouseRecord({
          founderId: identity.deviceId, name: testHouseName(newNonce()), description: '', template: 'community',
          color: tmpl.gradient, tags: [],
          // Never in the public directory: a test house is found by its code only.
          features: { ...tmpl.defaultFeatures, publicVisibility: false },
        });
        if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
        space = sp;
        const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return sp;
      });
      const h: CodedHouse = await ctx.step('invite', async () => {
        const r = await issueHouseInvite(identity, founded, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
        if (!r.ok) throw new Error(`kein Einladungscode (${r.error})`);
        if (r.qrOnly) throw new Error('ein Haus der Stufe 18 bekam den Vor-Ort-QR statt des Kurzcodes');
        return { spaceId: founded.id, founderId: identity.deviceId, code: r.code };
      });
      const adult = await ctx.step('adult', async () => {
        const list = await partners();
        const p = HOUSE_ADULT_ROLES.map((role) => list.find((x) => x.role === role && isContact(x.deviceId))).find(Boolean);
        if (!p) throw new Error(`kein erwachsenes Partner-Gerät (${HOUSE_ADULT_ROLES.join(', ')}) ist Kontakt`);
        const nonce = newNonce();
        await sendText(p.deviceId, houseInviteText(nonce, h.code));
        await approveWhenAsked(identity, h.spaceId, p.deviceId, 150_000, ctx.signal, p.role, () => partnerSaid(p.deviceId, nonce));
        return { ...p, nonce };
      });
      await ctx.step('adultIn', async () => {
        try {
          await waitFor(() => hasReceipt(adult.deviceId, adult.nonce) || partnerSaid(adult.deviceId, adult.nonce) !== null,
            CHAT_EVENTS, 120_000, ctx.signal, `das Haus kam bei ${adult.role} nicht an`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`das Haus kam bei ${adult.role} nicht an oder es steht dort nicht in der Mitgliederliste (120 s gewartet)`);
        }
        const said = partnerSaid(adult.deviceId, adult.nonce);
        if (!hasReceipt(adult.deviceId, adult.nonce)) throw new Error(`${adult.role}: ${said}`);
        const ids = loadSpaces().find((s) => s.id === h.spaceId)?.members.map((m) => m.deviceId) ?? [];
        const missing = [[identity.deviceId, 'Gründer'], [adult.deviceId, adult.role]]
          .filter(([id]) => !ids.includes(id)).map(([, name]) => name);
        if (missing.length) throw new Error(`in der Mitgliederliste des Gründers fehlt: ${missing.join(', ')}`);
      });
      await ctx.step('leave', async () => {
        const nonce = newNonce();
        // 5063: the leave's lines on both sides go into a red (house-partner.ts holdLeaveProbe).
        const since = probeMark();
        holdLeaveProbe();
        await sendText(adult.deviceId, testText('house.leave', nonce));
        const gone = () => !loadSpaces().find((s) => s.id === h.spaceId)?.members.some((m) => m.deviceId === adult.deviceId);
        try {
          await waitFor(() => (hasReceipt(adult.deviceId, nonce) && gone()) || partnerSaid(adult.deviceId, nonce) !== null,
            [...CHAT_EVENTS, SPACES_CHANGED_EVENT], 120_000, ctx.signal, 'kein Austritt');
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          if (!hasReceipt(adult.deviceId, nonce)) throw new Error(`${adult.role} hat das Verlassen nicht bestätigt (120 s gewartet)`);
          throw new Error(`${adult.role} hat das Haus verlassen, beim Gründer steht es noch in der Mitgliederliste (120 s gewartet)`
            + `; Gründer: ${houseLeaveLines(since)}; ${adult.role}: ${await leaveTrailOf(adult.deviceId, ctx.signal)}`);
        }
        const said = partnerSaid(adult.deviceId, nonce);
        if (said !== null) throw new Error(`${adult.role}: ${said}`);
      });
      await ctx.step('close', async () => {
        const r = await closeTestHouseTidy(identity, founded);
        if (r !== 'closed') throw new Error(`das Haus ließ sich nicht schließen (${r})`);
        space = null;
        if (!isSpaceDead(h.spaceId)) throw new Error('das Haus steht nach dem Schließen nicht als geschlossen da');
        await checkCodeDead(VIRTUAL_SERVER, w, h, 60_000);
      });
    } finally {
      const open: Space | null = space;
      if (open) await closeTestHouseTidy(identity, open).catch(() => {});
      w.close();
    }
  },
});
