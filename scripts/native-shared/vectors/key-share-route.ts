/**
 * The one rule for how a key share is carried (5986f, card 0 §0.134.8): what
 * `sender-key-distribution.ts` (a channel key to a member) and
 * `node-sender-keys.ts` (an Olm message to the house's node) each decided
 * themselves — whether the house line gets a copy (always when our server is
 * out of reach; after an answer, for a member only when the server took it,
 * for the node unless it refused it), and what the share came to
 * (`delivered`, `skipped`, or `failed` for a member when nothing carried it).
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('key-share-route-5986f');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/key-share-route');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args), ret });
  };
  const statuses: Array<number | undefined> = [undefined, 200, 201, 204, 299, 300, 302, 399, 400, 401, 403, 404, 409, 429, 500, 502, 503];
  for (const way of ['member', 'node'] as const) {
    for (const status of statuses) {
      add(`copy: ${way} ${status ?? 'unreached'}`, 'keyShareCopy', { way, status }, () => W.keyShareCopy(way, status));
      for (const copied of [false, true]) {
        for (const serverDelivered of way === 'node' ? [undefined, false, true] : [undefined]) {
          const a = { way, status, copied, serverDelivered };
          add(`result: ${way} ${status ?? 'unreached'} copied ${copied}${serverDelivered === undefined ? '' : ` server ${serverDelivered}`}`, 'keyShareResult', a, () => W.keyShareResult(a));
        }
      }
    }
  }
  return {
    note: 'Key share route (5986f): every case is one function of key-share-route.ts with its arguments (args, JSON text) and its answer (ret, JSON text); no status = our server out of reach.',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('copy: member 403') !== 'false') bad.push('key-share-route: a share the server refused goes over the house line');
  if (ret('result: member unreached copied false') !== '"failed"') bad.push('key-share-route: an unreached member share without a copy counts');
  if (ret('result: node 200 copied false server false') !== '"skipped"') bad.push('key-share-route: a node share counts without the server or the line');
  return bad;
}
