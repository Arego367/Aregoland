import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { isNodeOnline, readSpaceNodes, type SpaceNode } from '@/app/lib/space-nodes';
import { getSigningKey } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { testhausInput, testhausDiag } from '@/app/lib/testmode/scenario-shared';

/**
 * 5528g (card 6.73 „The node checks itself" … „On the screen", checklist
 * P367/P368): house monitoring as the founder reads it.
 *  - `words` (any device, in memory): made-up node rows in every state the
 *    screen shows — offline, not reachable (port closed at its address),
 *    certificate unreadable / untrusted / renewal late, the node's own line
 *    unstable, member devices that could not connect, the reach check old, a
 *    node that told nothing — give their notices in the designer's order
 *    (5528p/r), each a whole sentence in this device's language (no key, no
 *    `{{…}}` left), the reach check as information last, not counted at the
 *    header; a well node gives none, an offline one only „offline";
 *  - `tally` (any device, in memory): what a member's app tells the node
 *    after failed tries (`line_trouble`) — nothing when nothing went wrong,
 *    else the three counts and two ISO times;
 *  - `health` (the Testhaus founder): the standing Testhaus' main node tells
 *    its health through our server (`GET /space-nodes` → `health`) within
 *    three minutes and in its fixed words; the findings it gives are named in
 *    the diagnosis (`node-monitoring:found <keys>`), never judged — the test
 *    node sits behind the app server's path address, which the outside check
 *    cannot ask (card 6.73).
 */
export default scenarioOf({
  id: 'house.node-monitoring',
  timeoutMs: 90_000,
  async run(outer) {
    const { nodeNotices, nodeNoticeCount } = await import('@/app/components/spaces/NodeHealth');
    const { lineTroubleFrame } = await import('@/app/lib/house-line');
    const { nodeFindings } = await import('@/app/lib/space-nodes');
    const t = (key: string, vars?: Record<string, unknown>) => String(i18n.t(key, vars as never));
    const now = Date.now();
    const iso = (days: number) => new Date(now + days * 86_400_000).toISOString();
    const base = { id: 'node-pruef', space_id: 'pruef', public_key: '', label: 'Prüf', scoped_rooms: [], registered_at: iso(-30), revoked_at: null, revoked_by: null, house_line: { url: 'wss://pruef-knoten.example:8443', sig: '' } };
    const row = (extra: Record<string, unknown>) => ({ ...base, status: 'active', is_online: true, last_seen_at: iso(0), ...extra }) as unknown as SpaceNode;
    const health = (h: Record<string, unknown>) => ({ reach: { at: iso(0), reachable: true, tls: 'valid', notAfter: iso(60), reason: null }, cert: { state: 'valid', notAfter: iso(60) }, line: { drops_24h: 0 }, members_24h: { devices: 0, unreached: 0, login_failed: 0, dropped: 0, last_at: null }, reported_at: iso(0), ...h });
    const whole = (text: string, what: string) => {
      if (!text || /\{\{|spaces\.node/.test(text)) throw new Error(`${what} reads „${text}" — a key or a placeholder is left`);
    };
    await outer.step('words', async () => {
      const well = row({ health: health({}) });
      if (nodeNotices(well, t).length) throw new Error(`a well node shows ${JSON.stringify(nodeNotices(well, t))}`);
      if (nodeFindings(well).level !== 'ok') throw new Error('a well node is not „ok" in the core');
      const quiet = row({ health: undefined });
      if (nodeNotices(quiet, t).length) throw new Error('a node that told nothing shows a notice');
      const off = nodeNotices(row({ is_online: false, last_seen_at: iso(-1), health: health({ cert: { state: 'renew_late', notAfter: iso(5) } }) }), t);
      const [offHead, offTail] = t('spaces.nodeFindOffline', { time: '\u0001' }).split('\u0001');
      if (off.length !== 1 || !off[0].text.startsWith(offHead) || !off[0].text.endsWith(offTail) || off[0].text.length <= offHead.length + offTail.length) {
        throw new Error(`an offline node shows ${JSON.stringify(off)} — only „offline since <time>" belongs there`);
      }
      const sick = row({ health: health({
        reach: { at: iso(-5), reachable: false, tls: null, notAfter: null, reason: 'closed' },
        cert: { state: 'renew_late', notAfter: iso(9) },
        line: { drops_24h: 4 },
        members_24h: { devices: 2, unreached: 5, login_failed: 0, dropped: 1, last_at: iso(0) },
      }) });
      const got = nodeNotices(sick, t);
      const want = [
        t('spaces.nodeFindUnreachable', { cause: t('spaces.nodeCausePort', { port: '8443' }) }).replace(/\s{2,}/g, ' ').trim(),
      ];
      if (got.length !== 5) throw new Error(`a sick node shows ${got.length} notices, not 5: ${JSON.stringify(got.map((n) => n.text))}`);
      if (got[0].text !== want[0]) throw new Error(`first notice „${got[0].text}", not the closed port at 8443`);
      const order = [t('spaces.nodeFindCertLate', { date: '' }).slice(0, 12), t('spaces.nodeFindLineUnstable', { count: 4 }), t('spaces.nodeFindMembers', { count: 2, time: '', reason: '' }).slice(0, 12)];
      if (!got[1].text.startsWith(order[0])) throw new Error(`second notice „${got[1].text}" is not the late renewal`);
      if (got[2].text !== order[1]) throw new Error(`third notice „${got[2].text}" is not the unstable line`);
      if (!got[3].text.startsWith(order[2]) || !got[3].text.endsWith(t('spaces.nodeReasonUnreached'))) throw new Error(`fourth notice „${got[3].text}" is not the member devices with the unreached reason`);
      if (got[4].tone !== 'info' || got.slice(0, 4).some((n) => n.tone !== 'accent')) throw new Error(`tones ${got.map((n) => n.tone).join(',')} — the old reach check must be the one information, last`);
      for (const n of got) whole(n.text, 'a notice');
      const certs = nodeNotices(row({ health: health({ reach: { at: iso(0), reachable: true, tls: 'untrusted', notAfter: iso(60), reason: null }, cert: { state: 'unreadable', notAfter: null } }) }), t);
      if (certs.length !== 2 || !certs.some((n) => n.text === t('spaces.nodeFindCertUntrusted')) || !certs.some((n) => n.text === t('spaces.nodeFindCertUnreadable'))) {
        throw new Error(`untrusted + unreadable certificate show ${JSON.stringify(certs.map((n) => n.text))}`);
      }
      const count = nodeNoticeCount([well, sick, quiet], t);
      if (count !== 4) throw new Error(`the header counts ${count}, not 4 (the information is not counted)`);
      // 5530kp: a node an older app connected for some rooms says that alone, as a warning, and counts.
      const some = row({ scoped_rooms: ['pruef-raum'], health: health({ line: { drops_24h: 4 } }) });
      const said = nodeNotices(some, t);
      if (said.length !== 1 || said[0].tone !== 'warning' || said[0].text !== t('spaces.nodesRoomsOnly')) throw new Error(`a node for some rooms shows ${JSON.stringify(said)}`);
      whole(said[0].text, 'the notice of a node for some rooms');
      if (nodeNoticeCount([well, some], t) !== 1) throw new Error(`the header counts ${nodeNoticeCount([well, some], t)} for one node for some rooms`);
    });
    await outer.step('tally', async () => {
      if (lineTroubleFrame(null) !== null || lineTroubleFrame({ unreached: 0, login_failed: 0, dropped: 0, first_at: now, last_at: now }) !== null) {
        throw new Error('nothing went wrong, yet a line_trouble frame would go');
      }
      const f = lineTroubleFrame({ unreached: 3, login_failed: 1, dropped: 2, first_at: now - 60_000, last_at: now });
      if (!f || f.type !== 'line_trouble' || f.v !== 1 || f.unreached !== 3 || f.login_failed !== 1 || f.dropped !== 2) throw new Error(`the frame reads ${JSON.stringify(f)}`);
      if (f.last_at !== new Date(now).toISOString() || f.first_at !== new Date(now - 60_000).toISOString()) throw new Error(`the frame's times read ${String(f.first_at)} / ${String(f.last_at)}`);
      if (Object.keys(f).some((k) => !['type', 'v', 'unreached', 'login_failed', 'dropped', 'first_at', 'last_at'].includes(k))) throw new Error(`the frame carries more: ${Object.keys(f).join(',')}`);
    });
    if (outer.role !== TESTHAUS_FOUNDER_ROLE) { outer.skip('health', `only the Testhaus founder (${TESTHAUS_FOUNDER_ROLE}) reads the node's health`); return; }
    const th = await testhausInput(outer, 'house.node-monitoring', ['health']);
    if (!th) return;
    const { identity } = getTestBridge();
    await th.ctx.step('health', async () => {
      const words = { tls: ['valid', 'expired', 'wrong_name', 'untrusted', 'none', null], cert: ['valid', 'renew_late', 'expired', 'unreadable', 'none'] };
      const until = Date.now() + 75_000;
      for (;;) {
        const nodes = await readSpaceNodes(th.sp.id, identity.deviceId, getSigningKey(identity), identity.publicKeyJwk);
        const main = (nodes ?? []).find((n) => n.status === 'active' && n.kind !== 'traffic' && n.scoped_rooms.length === 0 && isNodeOnline(n));
        if (!main) throw new Error(nodes === null ? 'the node list did not come' : 'the Testhaus has no online main node');
        const h = main.health;
        const fresh = h && Date.now() - Date.parse(h.reported_at) < 3 * 60_000;
        if (h && fresh) {
          if (h.reach && (typeof h.reach.reachable !== 'boolean' || !words.tls.includes(h.reach.tls))) throw new Error(`reach reads ${JSON.stringify(h.reach)}`);
          if (h.cert && !words.cert.includes(h.cert.state)) throw new Error(`cert reads ${JSON.stringify(h.cert)}`);
          if (typeof h.line?.drops_24h !== 'number') throw new Error(`line reads ${JSON.stringify(h.line)}`);
          if (h.members_24h && typeof h.members_24h.devices !== 'number') throw new Error(`members reads ${JSON.stringify(h.members_24h)}`);
          testhausDiag(`node-monitoring:found ${nodeFindings(main).findings.map((f) => f.key).join(',')}`, th.sp.id);
          return;
        }
        if (Date.now() > until) throw new Error(h ? `the node's health is old (${h.reported_at})` : 'the Testhaus node tells no health — its daemon is older than 5528b or our server is');
        await new Promise((r) => setTimeout(r, 15_000));
      }
    });
  },
});
