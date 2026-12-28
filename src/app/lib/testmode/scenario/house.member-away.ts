import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { TESTHAUS_FOUNDER_ROLE, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { loadRoomTaskComments, loadRoomTasks } from '@/app/lib/room-tasks';
import { heardFromHouseNode } from '@/app/lib/node-room-tasks';
import { comeBack, stepAway } from '@/app/lib/testmode/away';
import { MEMBER_AWAY_FOUNDER_AT_MS, MEMBER_AWAY_FOUNDER_MS, MEMBER_AWAY_FREE_WAIT_MS, MEMBER_AWAY_MEMBER_MS, MEMBER_AWAY_SCENARIO, memberAwayComment, memberAwayReadyNonce, memberAwayTitle } from '@/app/lib/testmode/member-away-partner';
import { requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, testhausInput, testhausDiag, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 6525f (card 6.73 „A task reaches a member who was away", P185, 3510ef): a
 * task the founder made while a member was away reaches that member from the
 * house's node while the founder is away too — measured in the standing
 * Testhaus against the laptop test node, no stand-in. Runs on
 * {@link MEMBER_AWAY_ROLE} (a member, Prüf-B); the founder edge-laptop
 * (Prüf-A) does its half in member-away-partner.ts:
 *  - `line`: this device's house line to the node stands open (as `house.testhaus`);
 *  - `order`: the founder is asked (`[Testlauf] house.member-away <nonce>`) and
 *    says „frei" once its own round is free;
 *  - `away`: this device steps off the server (away.ts — every socket closed,
 *    none opened) for {@link MEMBER_AWAY_MEMBER_MS}; meanwhile the founder
 *    makes „Prüf-Fenster putzen <nonce>" for another member with the comment
 *    „Prüf-Kommentar <nonce>", hands both to the node and steps off itself;
 *    back, the house line must stand open again;
 *  - `node`: with no founder device on, this device asks for the house
 *    (`requestSpaceSyncFromFounder`, again every 15 s) — the server hands the
 *    ask to the node, the node answers with what it kept (`room_tasks`). Green
 *    when the task AND its comment stand here and the node handed both
 *    (`heardFromHouseNode`), before the founder is back; the diag line of the
 *    probe `sync` reads „node tasks: … comments in, … taken, …";
 *  - `founder-back`: the founder is back, removed the probe task (for the
 *    members and the node) and answers with its receipt.
 * The node's own lines („[aufgaben] Kommentar von … übernommen", „[aufgaben] …
 * Aufgaben an … nachgereicht (n Kommentare)") are read with
 * `kz-device nest start <folder> testknoten log [n]` (devices/testknoten.sh),
 * no root. Once a day (the founder is off the server for 70 s, its partners'
 * scenarios in that window may wait). Figures: `nodeMs` (from this device's
 * return to the node's task and comment), `asks`.
 */
const MEMBER_AWAY_ROLE: TestRoleName = 'freund';

export default scenarioOf({
  id: 'house.member-away',
  texts: {
    title: 'Eine Aufgabe erreicht ein Mitglied, das weg war, über den Knoten',
    steps: {
      line: 'Die Leitung dieses Geräts zum Knoten steht',
      order: 'Der Gründer ist bereit',
      away: 'Dieses Gerät geht vom Server und kommt zurück',
      node: 'Der Knoten reicht Aufgabe und Kommentar nach, während der Gründer weg ist',
      'founder-back': 'Der Gründer ist zurück und hat die Prüf-Aufgabe gelöscht',
    },
  },
  timeoutMs: MEMBER_AWAY_FREE_WAIT_MS + 6 * 60_000,
  async run(outer) {
    const steps = ['line', 'order', 'away', 'node', 'founder-back'];
    if (outer.role !== MEMBER_AWAY_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${MEMBER_AWAY_ROLE}, a member of the Testhaus; the founder's half answers there`);
      return;
    }
    const th = await testhausInput(outer, 'house.member-away', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    const nonce = newNonce();
    const sleep = (ms: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, Math.max(0, ms));
      ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('abgebrochen')); }, { once: true });
    });
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
    await ctx.step('order', async () => {
      await sendText(founder.deviceId, testText(MEMBER_AWAY_SCENARIO, nonce));
      await waitFor(() => partnerSaid(founder.deviceId, memberAwayReadyNonce(nonce)) !== null || founderSaid() !== null,
        CHAT_EVENTS, MEMBER_AWAY_FREE_WAIT_MS + 30_000, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} hat nicht geantwortet`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
    const readyAt = Date.now();
    await ctx.step('away', async () => {
      try {
        const closed = stepAway(MEMBER_AWAY_MEMBER_MS);
        testhausDiag(`member-away:away closed=${closed}`, sp.id);
        await sleep(readyAt + MEMBER_AWAY_MEMBER_MS - Date.now());
      } finally {
        comeBack();
      }
      await testhausLine(sp.id, ctx.signal);
    });
    let asks = 0;
    let nodeMs: number | null = null;
    try {
      await ctx.step('node', async () => {
        const back = Date.now();
        // The founder comes back at readyAt + FOUNDER_AT + FOUNDER_MS; the node's answer must come before.
        const until = readyAt + MEMBER_AWAY_FOUNDER_AT_MS + MEMBER_AWAY_FOUNDER_MS - 5_000;
        let lastAsk = 0;
        const state = () => {
          const task = loadRoomTasks(sp.id).find((t) => t.title === memberAwayTitle(nonce));
          const comment = task ? loadRoomTaskComments(sp.id).find((c) => c.roomTaskId === task.id && c.text === memberAwayComment(nonce)) : undefined;
          const heard = heardFromHouseNode(sp.id);
          return { task, comment, taskFromNode: !!task && heard.tasks.includes(task.id), commentFromNode: !!comment && heard.comments.includes(comment.id) };
        };
        for (;;) {
          const said = founderSaid();
          if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
          const s = state();
          if (s.task && s.comment && s.taskFromNode && s.commentFromNode) {
            nodeMs = Date.now() - back;
            testhausDiag(`member-away:node ${Math.round(nodeMs / 1000)}s`, sp.id);
            return;
          }
          if (Date.now() >= until) {
            const missing = [
              !s.task ? 'die Aufgabe steht hier nicht' : !s.taskFromNode ? 'die Aufgabe kam nicht vom Knoten' : null,
              !s.comment ? 'der Kommentar steht hier nicht' : !s.commentFromNode ? 'der Kommentar kam nicht vom Knoten' : null,
            ].filter(Boolean).join('; ');
            testhausDiag('member-away:node-missing', sp.id);
            throw new Error(`${missing} (${Math.round((Date.now() - back) / 1000)} s nach der Rückkehr, ${asks} Nachfragen; Knoten-Log: testknoten log)`);
          }
          if (Date.now() - lastAsk >= 15_000) {
            lastAsk = Date.now();
            asks++;
            void requestSpaceSyncFromFounder(sp.id, sp.founderId);
          }
          await sleep(1_000);
        }
      });
    } finally {
      ctx.figures?.({ nodeMs, asks });
    }
    await ctx.step('founder-back', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || founderSaid() !== null, CHAT_EVENTS, 180_000, ctx.signal,
        `${TESTHAUS_FOUNDER_ROLE} meldete sich nach seiner Abwesenheit nicht zurück`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
  },
});
