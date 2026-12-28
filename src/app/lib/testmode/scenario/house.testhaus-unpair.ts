import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { answerOrder, fetchOrder, TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { readSpaceNodes, revokeSpaceNode } from '@/app/lib/space-nodes';
import { maintainNodeGrants } from '@/app/lib/node-grant-duty';
import { setWishNode, wishNodeGrant } from '@/app/lib/space-wishes';
import { getSigningKey } from '@/app/auth/identity';
import { standingTesthaus, testhausDiag } from '@/app/lib/testmode/scenario-shared';

/**
 * 6598e (card 6.73 „The test devices' node on NestHaus"): takes a node off the
 * standing Testhaus — the founder's „Knoten entfernen", walked on edge-laptop
 * on the tester's order, when the test node moves to another machine (the
 * laptop VM's node after the NestHaus one is paired). The seat orders
 * `dev-testauftrag edge-laptop house.testhaus-unpair.<node key>` — the
 * order door takes only a–z, 0–9, `.` and `-`, so the node is named by its id
 * without `node-`, lowercased, with only its letters and digits
 * (`node-_GWcH…_lg` → `gwch…lg`, `unpairKey`); one match exactly. This run:
 *  - `order`: reads the argument and finds that one node in the Testhaus' list;
 *    refused when it is the house's only active house-wide node (the Testhaus
 *    would be left without its node);
 *  - `revoke`: removes it as the house screen does (`revokeSpaceNode`), and a
 *    wish-moderating grant of it is switched off with it;
 *  - `grant`: the founder's grant duty runs forced (`maintainNodeGrants`) and
 *    signs the withdrawal; the node no longer stands active in the list.
 * Gives back the removed node's id as the order's answer.
 */
const TESTHAUS_UNPAIR_ID = 'house.testhaus-unpair';

/** How an order names a node: its id without `node-`, lowercase letters and digits only. */
const unpairKey = (id: string) => id.toLowerCase().replace(/^node-/, '').replace(/[^a-z0-9]/g, '');

export default scenarioOf({
  id: TESTHAUS_UNPAIR_ID,
  onOrder: true,
  timeoutMs: 90_000,
  async run(ctx) {
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) throw new Error(`nur ${TESTHAUS_FOUNDER_ROLE} entfernt einen Knoten des Testhauses`);
    const { identity } = getTestBridge();
    const house = standingTesthaus(identity.deviceId);
    if (!house) throw new Error('auf diesem Gerät steht kein Testhaus — erst house.testhaus');
    const read = () => readSpaceNodes(house.id, identity.deviceId, getSigningKey(identity), identity.publicKeyJwk);
    const houseWide = (list: Awaited<ReturnType<typeof read>>) => (list ?? []).filter((n) => n.status === 'active' && (n.kind ?? 'main') === 'main' && !n.scoped_rooms?.length);
    const target = await ctx.step('order', async () => {
      const o = await fetchOrder();
      if (!o || o.scenario !== TESTHAUS_UNPAIR_ID || o.endedAt !== null) throw new Error('kein offener Auftrag zum Entfernen');
      const want = unpairKey(o.arg ?? '');
      if (want.length < 8) throw new Error('der Auftrag nennt keinen Knoten');
      const list = await read();
      if (list === null) throw new Error('die Knotenliste des Testhauses war nicht lesbar');
      const hits = list.filter((n) => n.status === 'active' && unpairKey(n.id) === want);
      if (hits.length !== 1) throw new Error(`im Testhaus steht ${hits.length ? 'mehr als ein' : 'kein'} aktiver Knoten ${want}`);
      const node = hits[0];
      if (houseWide(list).every((n) => n.id === node.id)) throw new Error('das ist der einzige Knoten des Testhauses — erst den neuen koppeln (house.testhaus-pair)');
      return { at: o.at, nodeId: node.id };
    });
    await ctx.step('revoke', async () => {
      if (!(await revokeSpaceNode(target.nodeId, identity.deviceId, getSigningKey(identity)))) throw new Error('der Server nahm das Entfernen nicht an');
      const wish = wishNodeGrant(house.id, target.nodeId);
      if (wish?.moderates) void setWishNode(house.id, { nodeId: wish.nodeId, nodeKeyJwk: wish.nodeKeyJwk, label: wish.label, moderates: false });
      testhausDiag('node-removed', house.id);
    });
    await ctx.step('grant', async () => {
      const duty = await maintainNodeGrants(house.id, identity, { force: true });
      if (duty.unread) throw new Error('die Vollmacht-Pflicht konnte die Knotenliste nicht lesen');
      const after = await read();
      if (after === null) throw new Error('die Knotenliste war danach nicht lesbar');
      if (after.some((n) => n.id === target.nodeId && n.status === 'active')) throw new Error('der Knoten steht noch aktiv in der Liste');
      if (!(await answerOrder(target.at, target.nodeId))) throw new Error('der Server nahm die Antwort des Auftrags nicht an');
    });
  },
});
