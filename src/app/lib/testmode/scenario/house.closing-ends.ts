import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getRoomsWithPending } from '@/app/lib/chats';
import { houseRoles, houseText } from '@/app/lib/core/house-core';
import { STORE_KEY as SEEN_KEY } from '@/app/lib/device-last-seen';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { checkStalledOutboxAccounts, LEDGER_KEY, noteDeviceAnswered } from '@/app/lib/outbox-stall-check';
import { DELETED_ACCOUNTS_KEY } from '@/app/lib/shared-contact-profiles';
import { closingSpaces, createSpaceDeath, getDeathPending, isSpaceDead, SPACE_DEATHS_CHANGED_EVENT, SPACE_DEATHS_KEY, SPACE_DIED_EVENT, type SpaceDeath } from '@/app/lib/space-death';
import { applyIncomingSpaceDeath } from '@/app/lib/space-death-sync';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { newNonce } from '@/app/lib/testmode/peer';
import { newId, turn } from '@/app/lib/testmode/profile-withdrawn-check';

/**
 * 7387 (card 6.87, card 0 0.80): the closing of a house is no longer waited for
 * without an end. Houses, members and the time are made up; the stores lie
 * there as before when a step ends, and nothing leaves the device (the server's
 * answer about a made-up account is made up too).
 *  - `silent`: with the clock moved, a device silent for 30 days leaves the
 *    outbox and the founder's row goes by itself; one seen two days ago and one
 *    waiting 29 days stay, and so do their rows.
 *  - `gone`: the server says the account is gone — that closing ends after
 *    days, a living account's goes on; a contact already marked is not waited for.
 *  - `late`: whoever comes back after that still gets the closing as the answer,
 *    a member's device takes it, and its acknowledgement ends the given-up mark.
 */
export default scenarioOf({
  id: 'house.closing-ends',
  texts: {
    title: 'Ein geschlossenes Haus wartet nicht ewig auf ein Mitglied, das nie antwortet',
    steps: {
      silent: 'Nach 30 Tagen ohne Lebenszeichen verschwindet die Zeile „Haus geschlossen“ beim Gründer',
      gone: 'Ist das Konto des Mitglieds gelöscht, endet das Warten schon vorher',
      late: 'Wer sich später doch meldet, erfährt trotzdem, dass das Haus geschlossen ist',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const me = identity.deviceId;
    const DAY = 86_400_000;
    const now = Date.now();
    const house = (n: string) => `pruef-zu-${n}-${newNonce()}`;
    const record = (id: string, daysAgo: number, pending: string[], death?: SpaceDeath) => ({
      death: death ?? { v: 1, space_id: id, founder_id: me, died_at: now - daysAgo * DAY, founder_identity_public_key_jwk: {}, founder_account_key_jwk: {}, founder_account_key_cert: 'x', account_signature: 'testlauf' },
      forwardedAt: new Date(now - daysAgo * DAY).toISOString(),
      ...(pending.length ? { pending } : {}), closedName: 'Testlauf Haus', closedHere: true,
    });
    const rows = () => closingSpaces(me).map((s) => s.spaceId);

    /** Runs `fn` while the app hears nothing of the made-up deaths and the server's word about `answers` is made up. */
    const apart = async (answers: Record<string, number>, fn: () => Promise<void>) => {
      const quiet = (e: Event) => e.stopImmediatePropagation();
      const real = window.fetch;
      const asked = (input: RequestInfo | URL) => Object.keys(answers).find((id) => String(input instanceof Request ? input.url : input).endsWith(`/whoami/${id}`));
      for (const type of [SPACE_DEATHS_CHANGED_EVENT, SPACE_DIED_EVENT]) window.addEventListener(type, quiet, true);
      const mine: typeof fetch = (input, init) => {
        const id = asked(input);
        return id ? Promise.resolve(new Response('{}', { status: answers[id] })) : real.call(window, input, init);
      };
      window.fetch = mine;
      try { await fn(); } finally {
        if (window.fetch === mine) window.fetch = real;
        for (const type of [SPACE_DEATHS_CHANGED_EVENT, SPACE_DIED_EVENT]) window.removeEventListener(type, quiet, true);
      }
    };

    await ctx.step('silent', async () => {
      const [silent, seen, young] = [newId(), newId(), newId()];
      const [over, both, waits] = [house('a'), house('b'), house('c')];
      await apart({ [silent]: 200, [seen]: 200, [young]: 200 }, async () => {
        const passes: Promise<boolean>[] = [];
        turn([
          [SPACE_DEATHS_KEY, JSON.stringify({ [over]: record(over, 31, [silent]), [both]: record(both, 31, [silent, seen]), [waits]: record(waits, 29, [young]) })],
          [LEDGER_KEY, null], [SEEN_KEY, JSON.stringify({ [seen]: new Date(now - 2 * DAY).toISOString() })],
        ], () => {
          if (rows().length !== 3) throw new Error(`vor der Prüfung stehen ${rows().length} statt 3 Zeilen`);
          passes.push(checkStalledOutboxAccounts([], me, now));
          if (rows().length !== 3) throw new Error('die Zeile geht, bevor die App dem Gerät zehn Minuten Zeit gegeben hat');
          passes.push(checkStalledOutboxAccounts([], me, now + 11 * 60_000));
          if (rows().includes(over)) throw new Error('die Zeile steht noch, obwohl das Gerät 31 Tage geschwiegen hat');
          if (getDeathPending(both).join() !== seen) throw new Error('auf ein vor zwei Tagen gesehenes Gerät wird nicht mehr gewartet, oder auf das stumme noch');
          if (getDeathPending(waits).join() !== young) throw new Error('nach 29 Tagen wird schon aufgegeben');
          if (!isSpaceDead(over)) throw new Error('mit der Zeile ist auch die Schließung vergessen');
        });
        await Promise.all(passes);
      });
    });

    await ctx.step('gone', async () => {
      const [gone, alive, marked] = [newId(), newId(), newId()];
      const [left, stays] = [house('d'), house('e')];
      const edit = (key: typeof SPACE_DEATHS_KEY, change: (book: Record<string, unknown>) => void) => {
        const book = JSON.parse(readLocal(key) ?? '{}') as Record<string, unknown>;
        change(book);
        if (Object.keys(book).length) writeLocal(key, JSON.stringify(book)); else dropLocal(key);
      };
      await apart({ [gone]: 410, [alive]: 200 }, async () => {
        turn([
          [SPACE_DEATHS_KEY, JSON.stringify({ [left]: record(left, 1, [marked]) })], [LEDGER_KEY, null],
          [DELETED_ACCOUNTS_KEY, JSON.stringify([marked])],
        ], () => {
          void checkStalledOutboxAccounts([], me, now);
          if (rows().length) throw new Error('auf ein schon als gelöscht bekanntes Konto wird weiter gewartet');
        });
        // The real book with two houses more: the server's answer comes after this turn.
        const rooms = await getRoomsWithPending();
        const before = readLocal(DELETED_ACCOUNTS_KEY);
        try {
          edit(SPACE_DEATHS_KEY, (b) => { b[left] = record(left, 4, [gone]); b[stays] = record(stays, 4, [alive]); });
          await checkStalledOutboxAccounts(rooms, me);
          if (rows().includes(left)) throw new Error('die Zeile steht noch, obwohl der Server das Konto als gelöscht meldet');
          if (!rows().includes(stays)) throw new Error('auf ein Konto, das es noch gibt, wird nicht mehr gewartet');
        } finally {
          edit(SPACE_DEATHS_KEY, (b) => { delete b[left]; delete b[stays]; });
          edit(LEDGER_KEY, (b) => { delete b[gone]; delete b[alive]; });
          if (before === null) dropLocal(DELETED_ACCOUNTS_KEY); else writeLocal(DELETED_ACCOUNTS_KEY, before);
        }
      });
    });

    await ctx.step('late', async () => {
      const late = newId();
      const id = house('f');
      const death = await createSpaceDeath({ spaceId: id, allowTouch: false });
      if (!death) { ctx.skip('late', 'dieses Konto unterschreibt nur mit einer Berührung'); return; }
      await apart({}, async () => {
        let answer: SpaceDeath | null = null;
        turn([[SPACE_DEATHS_KEY, JSON.stringify({ [id]: record(id, 40, [], death) })], [LEDGER_KEY, JSON.stringify({ [late]: { gaveUp: now - DAY } })]], () => {
          answer = houseRoles<SpaceDeath | null>('answerWithSpaceDeath', { peerDeviceId: houseText(late), spaceId: houseText(id), now: houseText(now) });
          if (!answer) throw new Error('wer spät zurückkommt, bekommt die Schließung nicht als Antwort');
          noteDeviceAnswered(late);
          if (readLocal(LEDGER_KEY)?.includes(late)) throw new Error('das Gerät hat geantwortet und gilt weiter als aufgegeben');
        });
        // The member's half: it still holds the house and takes the answer.
        try {
          layMadeUpHouse({ id, me: late, role: 'member', founder: me });
          if (isSpaceDead(id)) throw new Error('das Haus gilt beim Mitglied schon vorher als geschlossen');
          if (!await applyIncomingSpaceDeath({ kind: 'space-death', space_id: id, death: answer! }, id, late)) throw new Error('das Gerät des Mitglieds nimmt die Schließung nicht an');
          if (!isSpaceDead(id)) throw new Error('das Haus gilt beim Mitglied nicht als geschlossen');
        } finally {
          dropMadeUpHouse(id);
          const book = JSON.parse(readLocal(SPACE_DEATHS_KEY) ?? '{}') as Record<string, unknown>;
          delete book[id];
          if (Object.keys(book).length) writeLocal(SPACE_DEATHS_KEY, JSON.stringify(book)); else dropLocal(SPACE_DEATHS_KEY);
        }
      });
    });
  },
});
