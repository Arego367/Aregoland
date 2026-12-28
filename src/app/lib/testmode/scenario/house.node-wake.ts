import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { isNativeShell } from '@/app/lib/native/bridge';
import { awaySwitchInstalled, comeBack, stepAway } from '@/app/lib/testmode/away';
import { NODE_WAKE_AWAY_MS, NODE_WAKE_SCENARIO, nodeWakeReadyNonce } from '@/app/lib/testmode/node-wake-partner';
import { housePushKept, pushAllowed as housePushAllowed } from '@/app/lib/house-push';
import { housePullsSince, houseWakesSince } from '@/app/lib/house-wake-pull';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { emulatorWakeSkip, partnerSaid, testhausInput, testhausDiag, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 5526f (card 6.73 „The node wakes a member its line misses" … „The woken
 * phone", P352–P355): a member off its line is woken by the Testhaus' node and
 * pulls from it — measured in the standing Testhaus against the laptop test
 * node. Runs on every member but the founder (not on an Android emulator, whose
 * FCM link is held, 6462); the founder edge-laptop does its half in
 * node-wake-partner.ts:
 *  - `line`: this device's house line to the node stands open;
 *  - `subscribed`: in a browser, the node kept this browser's push
 *    subscription for the house (`push_subscribe_ok kept`, house-push.ts) —
 *    skipped in a native app (woken by FCM/APNs through our server) and where
 *    the browser's push permission is not granted (a device precondition);
 *  - `order`: the founder is asked (`[Testlauf] house.node-wake <nonce>`) and
 *    says „frei";
 *  - `away`: this device steps off the server (away.ts — every socket closed,
 *    none opened) for {@link NODE_WAKE_AWAY_MS}; meanwhile the founder sends it
 *    the house state (our server and the node's line), the node's line misses
 *    it and the node wakes this device;
 *  - `wake`: a wake reached the page while it was away or right after: in a
 *    browser the node's OWN Web Push (the house's push worker, `sw-house`) —
 *    our server's keyless wake to the app's own worker does not count; in a
 *    native app any house or keyless wake (until the cut our server's own
 *    `/space-sync` wake and the node's `node_wake` share one gap per minute,
 *    so either may be the one that came);
 *  - `pull`: back on its line, the page asked the Testhaus for its state after
 *    the wake (`house-wake:pull` — „gefragt", or „schon gefragt" inside the
 *    ask's five-minute gate);
 *  - `founder`: the founder's receipt (it sent the state).
 * The notice a person sees (the page is in front, so none shows) stays with
 * the hand points P352/P354/P355. Once a day per device. Figures: `wakeMs`
 * (from „frei" to the first counted wake), `pullMs`.
 */
const NODE_WAKE_FOUNDER_WAIT_MS = 60_000;

const NODE_WAKE_AFTER_MS = 30_000;

export default scenarioOf({
  id: NODE_WAKE_SCENARIO,
  texts: {
    title: 'Der Knoten weckt ein Mitglied, das seine Leitung verpasst, und es holt nach',
    steps: {
      line: 'Die Leitung dieses Geräts zum Knoten steht',
      subscribed: 'Der Knoten hält das Push-Abo dieses Browsers für das Haus',
      order: 'Der Gründer ist bereit',
      away: 'Dieses Gerät geht vom Server und kommt zurück',
      wake: 'Ein Weckruf kam an (im Browser: vom Knoten selbst)',
      pull: 'Nach dem Weckruf fragt die Seite das Testhaus nach seinem Stand',
      founder: 'Der Gründer hat den Hausstand geschickt',
    },
  },
  timeoutMs: 5 * 60_000,
  async run(outer) {
    const steps = ['line', 'subscribed', 'order', 'away', 'wake', 'pull', 'founder'];
    if (outer.role === TESTHAUS_FOUNDER_ROLE) {
      for (const step of steps) outer.skip(step, 'the founder sends the house state; its members are woken');
      return;
    }
    const onEmulator = emulatorWakeSkip();
    if (onEmulator) { for (const step of steps) outer.skip(step, onEmulator); return; }
    if (!awaySwitchInstalled()) {
      for (const step of steps) outer.skip(step, 'this page cannot step off the server (no test app bundle)');
      return;
    }
    const th = await testhausInput(outer, NODE_WAKE_SCENARIO, steps);
    if (!th) return;
    const { ctx, sp } = th;
    const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    const native = isNativeShell();
    const nonce = newNonce();
    const sleep = (ms: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, Math.max(0, ms));
      ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('abgebrochen')); }, { once: true });
    });
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
    if (native) ctx.skip('subscribed', 'native app: woken by FCM/APNs through our server (node_wake), no subscription with the node');
    else if (!housePushAllowed()) ctx.skip('subscribed', 'push is not allowed in this browser (permission not granted or push off) — a device precondition');
    else {
      await ctx.step('subscribed', async () => {
        const until = Date.now() + 20_000;
        while (housePushKept(sp.id) === null && Date.now() < until) await sleep(1_000);
        const kept = housePushKept(sp.id);
        if (kept !== true) throw new Error(kept === false ? 'der Knoten nahm das Push-Abo dieses Browsers nicht (kept=false)' : 'der Knoten antwortete 20 s nicht auf das Push-Abo (push_subscribe_ok)');
      });
    }
    const webWake = !native && housePushAllowed();
    await ctx.step('order', async () => {
      await sendText(founder.deviceId, testText(NODE_WAKE_SCENARIO, nonce));
      await waitFor(() => partnerSaid(founder.deviceId, nodeWakeReadyNonce(nonce)) !== null || founderSaid() !== null,
        CHAT_EVENTS, NODE_WAKE_FOUNDER_WAIT_MS, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} hat nicht geantwortet`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
    const readyAt = Date.now();
    const counted = () => houseWakesSince(readyAt).filter((w) => (webWake ? w.source.startsWith('sw-house') : true));
    let wakeMs: number | null = null;
    let pullMs: number | null = null;
    try {
      await ctx.step('away', async () => {
        try {
          const closed = stepAway(NODE_WAKE_AWAY_MS);
          testhausDiag(`node-wake:away closed=${closed}`, sp.id);
          await sleep(readyAt + NODE_WAKE_AWAY_MS - Date.now());
        } finally {
          comeBack();
        }
        await testhausLine(sp.id, ctx.signal);
      });
      await ctx.step('wake', async () => {
        const until = Date.now() + NODE_WAKE_AFTER_MS;
        while (!counted().length && Date.now() < until) await sleep(1_000);
        const first = counted()[0];
        if (!first) {
          const other = houseWakesSince(readyAt).map((w) => w.source).join(', ');
          testhausDiag('node-wake:no-wake', sp.id);
          throw new Error(`${webWake ? 'kein Weckruf vom Knoten selbst (Push-Worker des Hauses)' : 'kein Weckruf'} ${Math.round((Date.now() - readyAt) / 1000)} s nach „frei"${other ? ` — angekommen nur: ${other}` : ''} (Knoten-Log: testknoten log)`);
        }
        wakeMs = first.at - readyAt;
        testhausDiag(`node-wake:wake ${first.source} ${Math.round(wakeMs / 1000)}s`, sp.id);
      });
      await ctx.step('pull', async () => {
        const until = Date.now() + NODE_WAKE_AFTER_MS;
        while (!housePullsSince(sp.id, readyAt).length && Date.now() < until) await sleep(1_000);
        const pull = housePullsSince(sp.id, readyAt)[0];
        if (!pull) throw new Error(`nach dem Weckruf fragte die Seite das Testhaus nicht nach seinem Stand (${Math.round((Date.now() - readyAt) / 1000)} s nach „frei"; Diagnose: house-wake:pull)`);
        pullMs = pull.at - readyAt;
      });
    } finally {
      ctx.figures?.({ wakeMs, pullMs });
    }
    await ctx.step('founder', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || founderSaid() !== null, CHAT_EVENTS, 60_000, ctx.signal,
        `${TESTHAUS_FOUNDER_ROLE} bestätigte das Senden des Hausstands nicht`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
  },
});
