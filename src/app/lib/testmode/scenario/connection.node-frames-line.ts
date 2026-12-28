import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 5645c (card 6.73 „The node's own frames over the house line", 6.136 the
 * node's Wünsche, 6.67 the page's reports): the house's node and a member
 * hand each other Wünsche packets, Olm messages and page reports straight
 * over the house line too (`house-node-line.ts`). There is no test node rig
 * (Aras 3299at), so this runs the app's half on a made-up house in memory —
 * nothing is stored, nothing leaves the device:
 *  - `no-line`: a house without an open line takes nothing on it — the packet
 *    keeps its server way (false), and so does an Olm message;
 *  - `stamp`: a Wünsche packet and a page report from a line are taken as the
 *    frames the server builds, stamped with the node at the other end of THAT
 *    line, never with the node the frame names; one naming another house, or
 *    a kind the node never writes to a member, is not taken; a page report for
 *    a house this device did not found is not kept;
 *  - `once`: the same frame over both ways is opened once, whichever came
 *    first; a repeat over the same way passes.
 */
export default scenarioOf({
  id: 'connection.node-frames-line',
  texts: {
    title: 'Knoten-Rahmen über die Haus-Leitung',
    steps: {
      'no-line': 'Ohne Leitung bleibt der Server-Weg',
      stamp: 'Rahmen tragen den Knoten der Leitung',
      once: 'Jeder Rahmen wird nur einmal geöffnet',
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
      if (lineFrames.copyPacketToHouseLine(spaceId, lineNode, `enc-${nonce}`, 'wishes')) throw new Error('a packet went on a line of a house that has none');
      const body = JSON.stringify({ olm_message: { type: 1, body: `olm-${nonce}` } });
      if (lineFrames.copyOlmToHouseLine(spaceId, lineNode, loadIdentity()?.deviceId ?? '', body)) throw new Error('an Olm message went on a line of a house that has none');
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
    await ctx.step('once', async () => {
      const a = { type: 'node_wishes', enc: `once-a-${nonce}` };
      if (!lineFrames.nodeFramePasses('server', a) || lineFrames.nodeFramePasses('house', a)) throw new Error('the line\'s copy after the server\'s was opened again');
      const b = { type: 'node_report', enc: `once-b-${nonce}` };
      if (!lineFrames.nodeFramePasses('house', b) || lineFrames.nodeFramePasses('server', b)) throw new Error('the server\'s copy after the line\'s was opened again');
      const c = { type: 'node_olm_from', olm_message: { type: 1, body: `once-c-${nonce}` } };
      if (!lineFrames.nodeFramePasses('server', c) || !lineFrames.nodeFramePasses('server', c)) throw new Error('a repeat over the same way was dropped');
    });
  },
});
