import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { awaySwitchInstalled, comeBack, stepAway } from '@/app/lib/testmode/away';
import { CHAT_DELETE_FREE_WAIT_MS, CHAT_DELETE_SCENARIO, CHAT_DELETE_STEP_WAIT_MS, chatDeleteNames, chatDeleteNonce } from '@/app/lib/testmode/chat-delete-partner';
import { canSeeChannel, loadSpaces, memberHasDevice, memberRoleList } from '@/app/lib/spaces-domain';
import { askHouseStateOnReturn, requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, testhausInput, testhausDiag, testhausLine, CHAT_DELETE_ROLE } from '@/app/lib/testmode/scenario-shared';

const CHAT_DELETE_AWAY_MS = 60_000;

const CHAT_DELETE_SEE_MS = 60_000;

export default scenarioOf({
  id: 'house.chat-delete',
  texts: {
    title: 'Ein gelöschter Chat verschwindet bei jedem Mitglied',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, seine Leitung ist offen',
      made: 'Der Gründer legt zwei Prüf-Kanäle an, beide kommen hier an',
      online: 'Der Gründer löscht den ersten, er verschwindet hier ohne Neuladen',
      away: 'Dieses Gerät geht eine Minute vom Server',
      back: 'Der zweite, gelöscht während dieses Gerät weg war, verschwindet nach der Rückkehr',
      stays: 'Keiner der beiden Prüf-Kanäle kommt wieder',
      others: 'Die anderen Chats des Testhauses bleiben',
      'founder-back': 'Der Gründer hat alle Prüf-Kanäle wieder gelöscht',
    },
  },
  timeoutMs: CHAT_DELETE_FREE_WAIT_MS + 5 * CHAT_DELETE_STEP_WAIT_MS,
  async run(outer) {
    const steps = ['line', 'made', 'online', 'away', 'back', 'stays', 'others', 'founder-back'];
    if (outer.role !== CHAT_DELETE_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${CHAT_DELETE_ROLE}, a member of the Testhaus; the founder's half answers there`);
      return;
    }
    const th = await testhausInput(outer, 'house.chat-delete', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    if (!awaySwitchInstalled()) {
      for (const step of steps) ctx.skip(step, 'this page cannot step off the server (no test app bundle)');
      return;
    }
    const nonce = newNonce();
    const names = chatDeleteNames(nonce);
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    const sleep = (ms: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, Math.max(0, ms));
      ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('abgebrochen')); }, { once: true });
    });
    const word = async (n: string, ms: number, what: string): Promise<number> => {
      await waitFor(() => partnerSaid(founder.deviceId, n) !== null || founderSaid() !== null, CHAT_EVENTS, ms, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} ${what}`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      return Date.now();
    };
    const house = () => loadSpaces().find((s) => s.id === sp.id);
    const listed = (name: string) => (house()?.channels ?? []).find((c) => c.name === name);
    // Asks the founder every 15 s (the first ask after `firstAskIn`) until `done` holds or the time is up.
    const until = async (done: () => boolean, firstAskIn: number, fail: () => string): Promise<number> => {
      const t0 = Date.now();
      let lastAsk = t0 - 15_000 + firstAskIn;
      for (;;) {
        if (done()) return Date.now() - t0;
        if (Date.now() - t0 >= CHAT_DELETE_SEE_MS) throw new Error(fail());
        if (Date.now() - lastAsk >= 15_000) { lastAsk = Date.now(); void requestSpaceSyncFromFounder(sp.id, sp.founderId); }
        await sleep(1_000);
      }
    };
    const gone = (id: string | undefined, name: string) => () => {
      const h = house();
      return !(h?.channels ?? []).some((c) => c.name === name) && (!id || (h?.listDeletedIds ?? []).includes(id));
    };
    const before = new Set((house()?.channels ?? []).map((c) => c.id));
    let onlineMs: number | null = null;
    let backMs: number | null = null;
    const ids: { online?: string; away?: string } = {};
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      await ctx.step('made', async () => {
        await sendText(founder.deviceId, testText(CHAT_DELETE_SCENARIO, nonce));
        await word(chatDeleteNonce.made(nonce), CHAT_DELETE_FREE_WAIT_MS + 60_000, 'legte die Prüf-Kanäle nicht an');
        await until(() => {
          const row = (house()?.members ?? []).find((m) => memberHasDevice(m, th.me));
          const a = listed(names.online);
          const b = listed(names.away);
          return !!row && !!a && !!b && canSeeChannel(memberRoleList(row), a) && canSeeChannel(memberRoleList(row), b);
        }, 0, () => `„${names.online}" und „${names.away}" stehen nach 60 s nicht beide im Testhaus dieses Mitglieds (oder seine Rolle darf sie nicht lesen)`);
        ids.online = listed(names.online)?.id;
        ids.away = listed(names.away)?.id;
      });
      await ctx.step('online', async () => {
        await sendText(founder.deviceId, trailText(chatDeleteNonce.del(nonce), 'löschen'));
        await word(chatDeleteNonce.deleted(nonce), CHAT_DELETE_STEP_WAIT_MS, 'löschte den Prüf-Kanal nicht');
        onlineMs = await until(gone(ids.online, names.online), 0,
          () => listed(names.online)
            ? `„${names.online}" steht 60 s nach dem Löschen beim Gründer noch hier — ohne Neuladen nicht verschwunden`
            : `„${names.online}" ist weg, aber seine Kennung steht nicht in der Löschliste dieses Mitglieds — ein alter Stand brächte ihn zurück`);
      });
      await ctx.step('away', async () => {
        await sendText(founder.deviceId, trailText(chatDeleteNonce.away(nonce), 'weg'));
        try {
          const closed = stepAway(CHAT_DELETE_AWAY_MS);
          testhausDiag(`chat-delete:away closed=${closed}`, sp.id);
          await sleep(CHAT_DELETE_AWAY_MS);
        } finally {
          comeBack();
        }
        await testhausLine(sp.id, ctx.signal);
      });
      await ctx.step('back', async () => {
        const back = Date.now();
        await word(chatDeleteNonce.deletedAway(nonce), CHAT_DELETE_STEP_WAIT_MS, 'löschte den zweiten Prüf-Kanal nicht, während dieses Gerät weg war');
        // The return's own ask (5922); when its gate is shut the loop below asks at once.
        const asked = askHouseStateOnReturn(sp.id, sp.founderId);
        await until(gone(ids.away, names.away), asked ? 15_000 : 0,
          () => `„${names.away}" steht ${Math.round((Date.now() - back) / 1000)} s nach der Rückkehr noch hier — beim Gründer ist er gelöscht`);
        backMs = Date.now() - back;
      });
      await ctx.step('stays', async () => {
        await sleep(15_000);
        void requestSpaceSyncFromFounder(sp.id, sp.founderId);
        await sleep(15_000);
        const back = [names.online, names.away].filter((n) => listed(n));
        if (back.length) throw new Error(`${back.map((n) => `„${n}"`).join(' und ')} kam nach dem Löschen wieder`);
      });
      await ctx.step('others', async () => {
        const now = new Set((house()?.channels ?? []).map((c) => c.id));
        const lost = [...before].filter((id) => !now.has(id));
        if (lost.length) throw new Error(`${lost.length} andere Chats des Testhauses fehlen nach dem Löschen hier (${lost.slice(0, 3).join(', ')})`);
      });
    } finally {
      comeBack();
      // The founder ends on this word whatever happened: it deletes whichever probe chat still stands.
      await sendText(founder.deviceId, trailText(chatDeleteNonce.end(nonce), 'ende')).catch(() => {});
      ctx.figures?.({ onlineMs, backMs });
    }
    await ctx.step('founder-back', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || founderSaid() !== null, CHAT_EVENTS, 120_000, ctx.signal,
        `${TESTHAUS_FOUNDER_ROLE} gab keine Quittung — ob ein Prüf-Kanal noch steht, sagt Diagnose am Gründer`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
  },
});
