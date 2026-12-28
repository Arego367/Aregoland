import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { blockNonce, POST_BLOCK_FREE_WAIT_MS, POST_BLOCK_SCENARIO, POST_BLOCK_STEP_WAIT_MS, postBlockChannelName } from '@/app/lib/testmode/post-block-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { tryOwnerAuth } from '@/app/lib/house-actions';
import { canSeeChannel, loadSpaces, memberHasDevice, memberRoleList } from '@/app/lib/spaces-domain';
import { findActiveBlock, listSoftBlocks } from '@/app/lib/soft-blocks';
import { requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, testhausInput, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 6525bp (card 6.65/6.73, P36; 4012ce, 5725): a posting block blocks
 * writing, not receiving — measured between two devices of the standing
 * Testhaus with a real block on the server. Runs on {@link POST_BLOCK_ROLE}
 * (Prüf-C, the blocked member); the founder edge-laptop (Prüf-A) is the
 * moderator and answers in post-block-partner.ts:
 *  - `line`: C's house line to the node stands open;
 *  - `set`: the founder adds „Prüf-Kanal <nonce>" (readable by C's role) and
 *    sets „Posten in diesem Haus", 1 day, on C's row;
 *  - `closed`: within 20 s of the founder's word, without a reload, the
 *    server's push (`soft_block_set` → `aregoland-soft-blocks-changed` for
 *    this house) reached C and C's own signed list holds the running posting
 *    block for this house — what closes C's input („Du kannst hier bis …
 *    nichts schreiben.", `myPostBlock`), about one day long, no call block;
 *  - `channel`: the blocked C still gets the house state — within 60 s
 *    (asking the founder every 15 s, as a return does) C's copy of the
 *    Testhaus lists „Prüf-Kanal <nonce>" and C's role may read it;
 *  - `row`: on the founder the block stands, running, under the report in
 *    the moderator's kept map — what the report row reads after a reload
 *    („SOFT-BLOCK AKTIV" with „Soft-Block widerrufen");
 *  - `lift`: the founder lifts it; within 20 s, without a reload, the push
 *    came and C's list holds no running posting block — the input is back;
 *  - `again`: set again while C sits in the house; within 20 s C is blocked again;
 *  - `founder-back`: the founder lifted every block it set, took the chat out
 *    again and answered with its receipt — the standing house keeps nothing.
 * Not here: posts in „Prüf-Kanal" and „Global" reaching the blocked member
 * (live and by the ask back) — a house post is sent only from the house
 * screen's channel line, which no scenario drives; they stay with the person
 * in P36. Once a day — the block lives a few minutes on C. Figures:
 * `closeMs`, `openMs`, `againMs` (founder's word → C's list), `channelMs`.
 */
const POST_BLOCK_ROLE: TestRoleName = 'android-erwachsen';

const POST_BLOCK_LIVE_MS = 20_000;

export default scenarioOf({
  id: 'house.post-block',
  texts: {
    title: 'Eine Sperre zum Posten sperrt das Schreiben, nicht das Empfangen',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, seine Leitung ist offen',
      set: 'Der Gründer legt einen Prüf-Kanal an und sperrt dieses Gerät einen Tag fürs Posten',
      closed: 'Die Sperre kommt ohne Neuladen an, die Eingabe schließt sich',
      channel: 'Trotz Sperre kommt der neue Prüf-Kanal an',
      row: 'Beim Gründer steht die Sperre auch nach dem Neuladen an der Meldung',
      lift: 'Der Gründer hebt die Sperre auf, die Eingabe ist ohne Neuladen wieder da',
      again: 'Eine neue Sperre schließt die Eingabe, während dieses Gerät im Haus sitzt',
      'founder-back': 'Der Gründer hat alles aufgehoben und den Prüf-Kanal wieder gelöscht',
    },
  },
  timeoutMs: POST_BLOCK_FREE_WAIT_MS + 4 * POST_BLOCK_STEP_WAIT_MS,
  async run(outer) {
    const steps = ['line', 'set', 'closed', 'channel', 'row', 'lift', 'again', 'founder-back'];
    if (outer.role !== POST_BLOCK_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${POST_BLOCK_ROLE}, the blocked member of the Testhaus; the founder's half answers there`);
      return;
    }
    const th = await testhausInput(outer, 'house.post-block', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    const me = hausIdentity(sp.id) ?? getTestBridge().identity;
    const owner = tryOwnerAuth(me);
    if (!owner) throw new Error('dieses Gerät kann für seine Haus-Identität nicht unterschreiben');
    const nonce = newNonce();
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    const word = async (n: string, ms: number, what: string): Promise<number> => {
      await waitFor(() => partnerSaid(founder.deviceId, n) !== null || founderSaid() !== null, CHAT_EVENTS, ms, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} ${what}`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      return Date.now();
    };
    // The server's wake-ups for this house, as the house screen listens to them.
    const pushes: number[] = [];
    const onPush = (ev: Event) => {
      const target = (ev as CustomEvent<{ space_id?: string | null }>).detail?.space_id;
      if (!target || target === sp.id) pushes.push(Date.now());
    };
    window.addEventListener('aregoland-soft-blocks-changed', onPush);
    const myPostBlock = async () => {
      const { blocks, failed } = await listSoftBlocks(me.deviceId, { callerId: me.deviceId, ...owner }, { opener: me });
      if (failed) return undefined;
      return { post: findActiveBlock(blocks, 'space-post', sp.id), call: findActiveBlock(blocks, 'space-call', sp.id) };
    };
    // After the founder's word at `from`: a push since the ask went out (`since`), and C's own list as `want`.
    const live = async (since: number, from: number, want: boolean, what: string): Promise<number> => {
      const until = from + POST_BLOCK_LIVE_MS;
      let seen: Awaited<ReturnType<typeof myPostBlock>>;
      for (;;) {
        const pushed = pushes.some((t) => t >= since);
        seen = pushed ? await myPostBlock() : undefined;
        if (seen && !!seen.post === want) return Date.now() - from;
        if (Date.now() >= until) break;
        await new Promise((r) => setTimeout(r, 1_000));
      }
      if (!pushes.some((t) => t >= since)) throw new Error(`${what}: der Server weckte dieses Gerät nicht (kein soft_block-Hinweis in ${POST_BLOCK_LIVE_MS / 1000} s) — die Eingabe bliebe bis zum Neuladen, wie sie war`);
      if (seen === undefined) throw new Error(`${what}: die eigene Sperrliste ließ sich nicht abfragen`);
      throw new Error(`${what}: die eigene Sperrliste zeigt ${want ? 'keinen laufenden' : 'noch einen laufenden'} Block zum Posten (${POST_BLOCK_LIVE_MS / 1000} s nach dem Wort des Gründers)`);
    };
    let closeMs: number | null = null;
    let openMs: number | null = null;
    let againMs: number | null = null;
    let channelMs: number | null = null;
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      let setAt = 0;
      let askedAt = 0;
      await ctx.step('set', async () => {
        askedAt = Date.now();
        await sendText(founder.deviceId, testText(POST_BLOCK_SCENARIO, nonce));
        setAt = await word(blockNonce.set(nonce), POST_BLOCK_FREE_WAIT_MS + 60_000, 'setzte keinen Block');
      });
      await ctx.step('closed', async () => {
        closeMs = await live(askedAt, setAt, true, 'Sperre');
        const now = await myPostBlock();
        if (now?.call) throw new Error('der Block zum Posten sperrt auch Anrufe');
        const left = now?.post ? Date.parse(now.post.expires_at) - Date.now() : 0;
        if (left < 22 * 3_600_000 || left > 25 * 3_600_000) throw new Error(`der Block läuft ${Math.round(left / 3_600_000)} h statt eines Tages`);
      });
      await ctx.step('channel', async () => {
        const t0 = Date.now();
        const name = postBlockChannelName(nonce);
        const has = () => {
          const house = loadSpaces().find((s) => s.id === sp.id);
          const ch = (house?.channels ?? []).find((c) => c.name === name);
          const row = (house?.members ?? []).find((m) => memberHasDevice(m, me.deviceId));
          return !!ch && !!row && canSeeChannel(memberRoleList(row), ch);
        };
        let lastAsk = 0;
        for (;;) {
          if (has()) { channelMs = Date.now() - t0; return; }
          if (Date.now() - t0 >= 60_000) throw new Error(`„${name}" steht nach 60 s nicht im Testhaus dieses gesperrten Mitglieds (oder seine Rolle darf ihn nicht lesen)`);
          if (Date.now() - lastAsk >= 15_000) { lastAsk = Date.now(); void requestSpaceSyncFromFounder(sp.id, sp.founderId); }
          await new Promise((r) => setTimeout(r, 1_000));
        }
      });
      await ctx.step('row', async () => {
        await word(blockNonce.row(nonce), 60_000, 'sagte nichts zur Meldungs-Zeile');
        const row = partnerSaid(founder.deviceId, blockNonce.row(nonce));
        if (row !== 'ok') throw new Error(`Meldungs-Zeile beim Gründer: ${row}`);
      });
      await ctx.step('lift', async () => {
        const asked = Date.now();
        await sendText(founder.deviceId, trailText(blockNonce.lift(nonce), 'aufheben'));
        const at = await word(blockNonce.lifted(nonce), POST_BLOCK_STEP_WAIT_MS, 'hob den Block nicht auf');
        openMs = await live(asked, at, false, 'Aufheben');
      });
      await ctx.step('again', async () => {
        const asked = Date.now();
        await sendText(founder.deviceId, trailText(blockNonce.again(nonce), 'nochmal'));
        const at = await word(blockNonce.setAgain(nonce), POST_BLOCK_STEP_WAIT_MS, 'setzte den Block nicht noch einmal');
        againMs = await live(asked, at, true, 'Neue Sperre im Sitzen');
      });
    } finally {
      window.removeEventListener('aregoland-soft-blocks-changed', onPush);
      // The founder ends on this word whatever happened: it lifts every block and takes the chat out.
      await sendText(founder.deviceId, trailText(blockNonce.end(nonce), 'ende')).catch(() => {});
      ctx.figures?.({ closeMs, openMs, againMs, channelMs });
    }
    await ctx.step('founder-back', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || founderSaid() !== null, CHAT_EVENTS, 120_000, ctx.signal,
        `${TESTHAUS_FOUNDER_ROLE} gab keine Quittung — ob der Block noch steht, sagt Diagnose am Gründer`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
  },
});
