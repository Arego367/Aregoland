import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { answerOrder, fetchOrder, TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { generateCodeA } from '@/app/lib/nest-pairing';
import { redeemNodePairCode, sendNodePairAnchor } from '@/app/lib/node-pairing';
import { claimSpaceNode } from '@/app/lib/space-nodes';
import { getSigningKey } from '@/app/auth/identity';
import { standingTesthaus, testhausDiag } from '@/app/lib/testmode/scenario-shared';

/**
 * 5794j (card 6.73 „The test house on dev"): pairs the test devices' node
 * with the standing Testhaus — the founder's half of „Knoten hinzufügen",
 * walked on edge-laptop on the tester's order, because Code S stands only
 * on the node's machine and Code A must be typed there (no hand reaches the
 * device). The seat reads Code S off the node (`testknoten code`) and orders
 * `dev-testauftrag edge-laptop house.testhaus-pair.<code s lowercase>`;
 * this run:
 *  - `order`: reads its order's argument (Code S, 12 characters);
 *  - `redeem`: redeems it as the dialog does (`redeemNodePairCode`, the
 *    second half checked against the node's key);
 *  - `claim`: proposes the Testhaus to the node, house-wide (no rooms), as
 *    its founder (`claimSpaceNode`);
 *  - `anchor`: draws Code A, sends it sealed to the node (`sendNodePairAnchor`)
 *    and gives it back as the order's answer (`answerOrder`) — the seat reads
 *    it when ending the order and types it at the node (`testknoten code-a`).
 * The grant follows in `house.testhaus` (step `node`), once the node stands
 * in the house's list. Nothing is held: the run ends after the answer.
 */
const TESTHAUS_PAIR_ID = 'house.testhaus-pair';

export default scenarioOf({
  id: TESTHAUS_PAIR_ID,
  texts: {
    title: 'Testknoten mit dem Testhaus koppeln',
    steps: {
      order: 'Code S aus dem Auftrag lesen',
      redeem: 'Code S einlösen, Schlüssel des Knotens prüfen',
      claim: 'Das Testhaus dem Knoten vorschlagen',
      anchor: 'Code A an den Knoten senden und zurückmelden',
    },
  },
  onOrder: true,
  timeoutMs: 90_000,
  async run(ctx) {
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) throw new Error(`nur ${TESTHAUS_FOUNDER_ROLE} koppelt den Testknoten`);
    const { identity } = getTestBridge();
    const order = await ctx.step('order', async () => {
      const o = await fetchOrder();
      if (!o || o.scenario !== TESTHAUS_PAIR_ID || o.endedAt !== null) throw new Error('kein offener Auftrag für die Kopplung');
      const codeS = (o.arg ?? '').toUpperCase();
      if (codeS.length !== 12) throw new Error(`der Auftrag trägt keinen Code S mit 12 Zeichen (${codeS.length})`);
      return { at: o.at, codeS };
    });
    const house = standingTesthaus(identity.deviceId);
    if (!house) throw new Error('auf diesem Gerät steht kein Testhaus — erst house.testhaus');
    const target = await ctx.step('redeem', async () => {
      const r = await redeemNodePairCode(order.codeS);
      if (r.kind !== 'ok') throw new Error(`Code S: ${r.kind === 'mismatch' ? 'der Schlüssel des Knotens passt nicht zum Code' : 'unbekannt oder abgelaufen'}`);
      return r.info;
    });
    await ctx.step('claim', async () => {
      const r = await claimSpaceNode({
        token: target.token, space_id: house.id, claimed_by: identity.deviceId,
        signingKey: getSigningKey(identity), scoped_rooms: [], label: 'Testknoten',
      });
      if (!r.ok) throw new Error(`der Server nahm den Vorschlag nicht an (${r.error ?? 'ohne Grund'})`);
    });
    await ctx.step('anchor', async () => {
      const codeA = generateCodeA();
      await sendNodePairAnchor(target, codeA, house.id);
      if (!(await answerOrder(order.at, codeA))) throw new Error('der Server nahm Code A als Antwort des Auftrags nicht an');
      testhausDiag('pair-proposed', house.id);
    });
  },
});
