/**
 * 6791dq (card 6.53, 6.73) — the box under „Server prüfen" names the cause of
 * every warning. Drawn here because no hand can bring that page up any more:
 * every node on dev has a house line our server reaches (5530jr).
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import NodeReachNotice from '@/app/components/spaces/NodeReachNotice';
import type { NodePairInfo } from '@/app/lib/node-pairing';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/** [node] = a main node with a house line; each case changes what its outside check said. */
export function checkReachBoxes(signal: AbortSignal, node: NodePairInfo): void {
  if (!node.houseLine) throw new Error('the node came without a house line');
  const { hostname: host, port } = new URL(node.houseLine.replace(/^wss:/, 'https:'));
  const at = new Date().toISOString();
  const bad = (cause: string) => i18n.t('spaces.nodeReachBad', { cause });
  const cases: [what: string, change: Partial<NodePairInfo>, want: string][] = [
    ['port closed', { reach: { reachable: false, reason: 'closed', at } }, bad(i18n.t('spaces.nodeReachCausePort', { port }))],
    ['no house line', { houseLine: undefined, reach: undefined }, bad(i18n.t('spaces.nodeReachCauseNoLine'))],
    ['name unknown', { reach: { reachable: false, reason: 'name_unknown', at } }, bad(i18n.t('spaces.nodeReachCauseName', { host }))],
    ['certificate not trusted', { reach: { reachable: true, tls: 'untrusted', at } }, bad(i18n.t('spaces.nodeReachCauseSelfSigned'))],
    ['not checked', { reach: undefined }, i18n.t('spaces.nodeReachUnknown')],
    ['traffic node', { nodeKind: 'traffic' }, ''],
  ];
  const probe = probeRoot(signal, 'position:fixed;left:-9999px;top:0;width:360px', { 'aria-hidden': 'true' });
  try {
    for (const [what, change, want] of cases) {
      flushSync(() => probe.root.render(createElement(NodeReachNotice, { info: { ...node, ...change } })));
      const got = probe.host.textContent ?? '';
      if (want ? !got.includes(want) : got) throw new Error(`${what}: the box reads „${got}", not „${want}"`);
    }
  } finally {
    probe.done();
  }
}
