// 5986f: the one rule for how a key share is carried when the server and the
// house's line both can carry it (5644a, 5645a) — a channel key to a member
// (`sender-key-distribution.ts`) and an Olm message to the house's node
// (`node-sender-keys.ts`). The fetch, the house line and the sealing stay in
// those files; whether the house line gets a copy and what counts as
// delivered is the core's (card App's part `skdist`, questions `shareCopy`
// and `shareResult`, `core/src/cards/app/sender_key_dist.rs`).

import { CoreCard, queryCard } from '@/app/lib/core/app-core';

function skDist<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { skdist: { q, a: JSON.stringify(a) } });
}

/** Who a share goes to: a member device (`member`) or the house's node (`node`). */
export type KeyShareWay = 'member' | 'node';

/**
 * Whether the house line gets a copy: always when our server is out of reach
 * (`status` absent); after an answer, for a member only when the server took
 * it, for the node unless the server refused it (a status below 400).
 */
export function keyShareCopy(way: KeyShareWay, status?: number): boolean {
  return skDist<boolean>('shareCopy', { way, status });
}

/**
 * What a share came to: `delivered`, `skipped` (the server refused it, or the
 * node was not reached), or `failed` (a member: our server out of reach and no
 * house line to carry it — the error stands). `status` absent = our server
 * out of reach; `copied` = the house line took the copy; `serverDelivered` =
 * the server said it put it on the node's line.
 */
export function keyShareResult(args: {
  way: KeyShareWay;
  status?: number;
  copied: boolean;
  serverDelivered?: boolean;
}): 'delivered' | 'skipped' | 'failed' {
  return skDist<'delivered' | 'skipped' | 'failed'>('shareResult', args);
}
