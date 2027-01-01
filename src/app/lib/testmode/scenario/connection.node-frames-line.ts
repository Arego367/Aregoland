import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { newNonce } from '@/app/lib/testmode/peer';
import { sendSpaceSync } from '@/app/lib/spaces-api';

/**
 * 5645c (card 6.73 „The node's own frames over the house line", 6.136 the
 * node's Wünsche, 6.67 the page's reports): the house's node and a member
 * hand each other Wünsche packets, Olm messages and page reports straight
 * over the house line and nowhere else (`house-node-line.ts`, 5530ac). There is no test node rig
 * (Aras 3299at), so this runs the app's half on a made-up house in memory —
 * nothing is stored, nothing leaves the device:
 *  - `no-line`: a house without a line sends nothing at all — no packet, no Olm
 *    message, no sealed envelope, and no request goes to our server instead;
 *  - `stamp`: a Wünsche packet and a page report from a line are taken as the
 *    frames the server builds, stamped with the node at the other end of THAT
 *    line, never with the node the frame names; one naming another house, or
 *    a kind the node never writes to a member, is not taken; a page report for
 *    a house this device did not found is not kept;
 */
export default scenarioOf({
  id: 'connection.node-frames-line',
  texts: {
    title: 'Knoten-Rahmen über die Haus-Leitung',
    steps: {
      'no-line': 'Ohne Leitung geht nichts hinaus',
      stamp: 'Rahmen tragen den Knoten der Leitung',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const lineFrames = await import('@/app/lib/house-node-line');
    const { applyIncomingPageReport } = await import('@/app/lib/page-reports');
    const nonce = newNonce();
    const spaceId = `testlauf-knotenrahmen-${nonce}`;
    const lineNode = `node-line-${nonce}`;
    await ctx.step('no-line', async () => {
      const me = loadIdentity()?.deviceId ?? '';
      const since = performance.now();
      if (await lineFrames.sendPacketToNode(spaceId, lineNode, `enc-${nonce}`, 'wishes')) throw new Error('a packet went for a house that has no line');
      if (await lineFrames.sendOlmToNode(spaceId, lineNode, me, { type: 1, body: `olm-${nonce}` })) throw new Error('an Olm message went for a house that has no line');
      const sent = await sendSpaceSync(me, { space_id: spaceId });
      if (sent.ok || sent.reason !== 'network') throw new Error(`a house envelope without a line ended as ${JSON.stringify(sent)}`);
      const asked = performance.getEntriesByType('resource')
        .filter((r) => r.startTime >= since && /\/space-(sync|sync-request|sender-key-share|node-send|node\/olm)(\?|$)/.test(r.name));
      if (asked.length) throw new Error(`our server was asked: ${asked.map((r) => r.name.replace(/^https?:\/\/[^/]+/, '')).join(', ')}`);
    });
    await ctx.step('stamp', async () => {
      const wishes = lineFrames.nodeFrameFromLine(spaceId, lineNode, { type: 'node_wishes', space_id: spaceId, node_id: 'node-forged', enc: `w-${nonce}` });
      if (wishes?.type !== 'node_wishes' || wishes.node_id !== lineNode || wishes.enc !== `w-${nonce}`) throw new Error(`the Wünsche packet was taken as ${JSON.stringify(wishes)}`);
      const report = lineFrames.nodeFrameFromLine(spaceId, lineNode, { type: 'node_report', space_id: spaceId, node_id: 'node-forged', enc: `r-${nonce}` });
      if (report?.type !== 'node_report' || report.node_id !== lineNode) throw new Error(`the page report was taken as ${JSON.stringify(report)}`);
      if (lineFrames.nodeFrameFromLine(`${spaceId}-other`, lineNode, { type: 'node_report', space_id: spaceId, enc: 'x' })) throw new Error('a frame naming another house than the line\'s was taken');
      if (lineFrames.nodeFrameFromLine(spaceId, lineNode, { type: 'node_site', space_id: spaceId, enc: 'x' })) throw new Error('a kind the node never writes to a member was taken');
      if (await applyIncomingPageReport(report)) throw new Error('a page report for a house this device did not found was kept');
    });
  },
});
