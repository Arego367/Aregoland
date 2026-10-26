/**
 * Cross-owner outbox vectors (N2, 3835cb, card 10): the delivery half of a
 * copy a house sends one member, written by the web app's own
 * `cross-owner-delivery.ts` (`crossOwnerRules`):
 *
 *   * the outbox (`aregoland_cross_owner_outbox`): enqueue, the same delivery
 *     again, the cap of 50, the 30-day expiry and a recipient removed from the
 *     house, remove, the status, broken stores;
 *   * the received list (`aregoland_cross_owner_received`): replays, the
 *     FIFO cap of 500, broken stores;
 *   * an offer coming in: its shape and sizes, a sender that shares no house,
 *     a replay, too large, no own cloud, a transfer another device runs, the
 *     concurrency, and the per-sender quota (`aregoland_cross_owner_quota`,
 *     50 files and 500 MiB in a rolling 24 h) with its stale and broken rows;
 *   * a chunk's number and size, the overrun check, the chunk plan, the
 *     waits, the file size limit and the messages' shapes.
 *
 * Every step records the three stored texts after it. Since 3835cb the
 * rules and stores are the core's (`core/src/cards/cloud/cross_owner_outbox.rs`);
 * the committed file is the web app's behaviour from before
 * (`core/tests/vectors_cross_owner_outbox.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const OUTBOX = 'aregoland_cross_owner_outbox';
const QUOTA = 'aregoland_cross_owner_quota';
const RECEIVED = 'aregoland_cross_owner_received';
const DAY = 24 * 60 * 60 * 1000;
const MIB = 1024 * 1024;

export async function build() {
  const env = installEnv('cross-owner-outbox-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { crossOwnerRules: r } = await import('../../../src/app/lib/cross-owner-delivery');
    const ls = globalThis.localStorage;
    const steps: Array<Record<string, unknown>> = [];
    /** One step: what it was given, its answer (or what it threw) and the three stores after. */
    const step = (name: string, call: Record<string, unknown>, f: () => unknown) => {
      let ret: unknown;
      try { ret = f(); } catch (e) { ret = { throws: (e as Error).name }; }
      steps.push({ name, call, ret: ret === undefined ? null : JSON.stringify(ret), outbox: ls.getItem(OUTBOX), quota: ls.getItem(QUOTA), received: ls.getItem(RECEIVED) });
    };
    /** A stored text laid down by hand (a step too, so a replay lays it down the same). */
    const set = (k: string, text: string | null) =>
      step(`set ${k}`, { set: k, text }, () => (text === null ? ls.removeItem(k) : ls.setItem(k, text)));

    // ── the outbox ──
    const item = (id: string, o: Record<string, unknown> = {}) => ({
      deliveryId: id, recipientDeviceId: 'AC-DEV-B', recipientName: 'Bea', spaceId: 'sp-1', sourceSpaceFileId: `f-${id}`,
      encName: `enc:pw1:${id}`, encSourceSpaceName: 'enc:pw1:haus', mimeType: 'application/pdf', plaintextSize: 10,
      blobInIdb: true, totalBytes: 107, queuedAt: FIXED_NOW, status: 'pending', ...o,
    });
    const enqueue = (name: string, it: Record<string, unknown>, removed: string[] = []) =>
      step(name, { op: 'enqueue', item: JSON.stringify(it), removed }, () => r.enqueue(it as never, removed));
    const expire = (name: string, removed: string[]) => step(name, { op: 'expire', removed }, () => r.expire(removed));
    const outbox = (name: string) => step(name, { q: 'outbox' }, () => r.outbox());

    outbox('outbox missing');
    enqueue('enqueue a', item('a'));
    const inline = item('b', { blobB64: 'UFd2MQ==', totalBytes: 4 });
    delete (inline as Record<string, unknown>).blobInIdb;
    enqueue('enqueue b inline', inline);
    enqueue('enqueue a again moves to the end', item('a', { recipientName: 'Bea 2' }));
    enqueue('enqueue c', item('c', { recipientDeviceId: 'AC-DEV-C', encSourceSpaceName: '' }));
    step('status c no_cloud', { op: 'status', id: 'c', status: 'no_cloud' }, () => r.setStatus('c', 'no_cloud'));
    step('status c no_cloud again', { op: 'status', id: 'c', status: 'no_cloud' }, () => r.setStatus('c', 'no_cloud'));
    step('status missing', { op: 'status', id: 'zz', status: 'pending' }, () => r.setStatus('zz', 'pending'));
    step('remove b', { op: 'remove', id: 'b' }, () => r.remove('b'));
    step('remove missing', { op: 'remove', id: 'b' }, () => r.remove('b'));
    expire('expire none', []);
    expire('expire removed recipient c', ['c']);
    enqueue('enqueue old d', item('d', { queuedAt: FIXED_NOW - 30 * DAY + 1 }));
    enqueue('enqueue at the edge e', item('e', { queuedAt: FIXED_NOW - 30 * DAY }));
    enqueue('enqueue future f', item('f', { queuedAt: FIXED_NOW + DAY }));
    enqueue('enqueue text stamp g', item('g', { queuedAt: String(FIXED_NOW) }));
    outbox('outbox after');
    expire('expire none again', ['nope']);
    set(OUTBOX, null);
    for (let i = 0; i < 50; i++) enqueue(`fill n${i}`, item(`n${i}`));
    outbox('fifty');
    enqueue('the 51st is refused', item('n50'));
    enqueue('the same delivery again fits', item('n7', { status: 'no_cloud' }));
    enqueue('a removed one makes room', item('n50'), ['n3']);
    set(OUTBOX, 'kaputt');
    outbox('outbox broken');
    enqueue('enqueue on a broken store', item('h'));
    set(OUTBOX, '{"a":1}');
    outbox('outbox an object');
    step('remove on an object', { op: 'remove', id: 'x' }, () => r.remove('x'));
    set(OUTBOX, '[5,"x",{"deliveryId":"k","queuedAt":' + FIXED_NOW + ',"extra":true}]');
    expire('expire on odd members', []);
    set(OUTBOX, '[null]');
    expire('expire on null member', []);
    set(OUTBOX, null);

    // ── the received list ──
    const received = (name: string, id: string) => step(name, { q: 'isReceived', id }, () => r.isReceived(id));
    const mark = (name: string, id: string) => step(name, { op: 'markReceived', id }, () => r.markReceived(id));
    received('received missing', 'r1');
    mark('mark r1', 'r1');
    mark('mark r2', 'r2');
    mark('mark r1 again', 'r1');
    received('received r1', 'r1');
    received('received r3', 'r3');
    set(RECEIVED, JSON.stringify(Array.from({ length: 500 }, (_, i) => `x${i}`)));
    mark('mark the 501st', 'r4');
    received('the first fell out', 'x0');
    set(RECEIVED, '{"r5":true}');
    received('received on an object', 'r5');
    mark('mark on an object', 'r5');
    set(RECEIVED, '[7,"r6",null]');
    mark('mark keeps odd members', 'r7');
    set(RECEIVED, 'kaputt');
    received('received broken', 'r6');
    set(RECEIVED, null);

    // ── an offer ──
    const offer = (id: string, o: Record<string, unknown> = {}) => ({
      kind: 'cross-owner-delivery', space_id: 'sp-1', deliveryId: id, op: 'offer', sourceSpaceFileId: `f-${id}`,
      encName: `enc:pw1:${id}`, encSourceSpaceName: 'enc:pw1:haus', mimeType: 'application/pdf', plaintextSize: 10, totalBytes: 1000, ...o,
    });
    const facts = (o: Record<string, unknown> = {}) => ({ shares: true, hasCloud: true, running: null, fromSender: 0, total: 0, ...o });
    const ask = (name: string, m: Record<string, unknown>, sender = 'AC-DEV-H', f: Record<string, unknown> = facts()) =>
      step(name, { op: 'offer', msg: JSON.stringify(m), sender, facts: f }, () => r.offer(m as never, sender, f as never));

    ask('accept o1', offer('o1'));
    ask('the same offer again', offer('o1'));
    ask('no house shared', offer('o2'), 'AC-DEV-X', facts({ shares: false }));
    mark('o3 already stored', 'o3');
    ask('replay of a stored delivery', offer('o3'));
    ask('replay from a stranger', offer('o3'), 'AC-DEV-X', facts({ shares: false }));
    ask('too large', offer('o4', { totalBytes: 100 * MIB + 1025 }));
    ask('at the blob limit', offer('o5', { totalBytes: 100 * MIB + 1024 }));
    ask('no own cloud', offer('o6'), 'AC-DEV-H', facts({ hasCloud: false }));
    ask('another device runs it', offer('o7'), 'AC-DEV-H', facts({ running: 'AC-DEV-Y', fromSender: 5, total: 5 }));
    ask('the same device runs it', offer('o1'), 'AC-DEV-H', facts({ running: 'AC-DEV-H', fromSender: 5, total: 5 }));
    ask('two from this sender', offer('o8'), 'AC-DEV-H', facts({ fromSender: 2, total: 2 }));
    ask('three in total', offer('o8'), 'AC-DEV-H', facts({ fromSender: 1, total: 3 }));
    ask('one each', offer('o8'), 'AC-DEV-H', facts({ fromSender: 1, total: 2 }));
    const bad: Array<[string, Record<string, unknown>]> = [
      ['house empty', { space_id: '' }], ['house 201', { space_id: 'h'.repeat(201) }], ['house 200', { space_id: 'h'.repeat(200) }],
      ['house number', { space_id: 5 }], ['delivery empty', { deliveryId: '' }], ['delivery 101', { deliveryId: 'd'.repeat(101) }],
      ['delivery 100 emoji', { deliveryId: '😀'.repeat(50) }], ['delivery 101 emoji', { deliveryId: '😀'.repeat(50) + 'x' }],
      ['file empty', { sourceSpaceFileId: '' }], ['file missing', { sourceSpaceFileId: undefined }], ['file 201', { sourceSpaceFileId: 'f'.repeat(201) }],
      ['name empty', { encName: '' }], ['name 4097', { encName: 'n'.repeat(4097) }], ['name 4096', { encName: 'n'.repeat(4096) }],
      ['house name missing', { encSourceSpaceName: undefined }], ['house name null', { encSourceSpaceName: null }], ['house name 4097', { encSourceSpaceName: 'n'.repeat(4097) }],
      ['type missing', { mimeType: undefined }], ['type 256', { mimeType: 't'.repeat(256) }], ['type empty', { mimeType: '' }],
      ['size 0', { totalBytes: 0 }], ['size -1', { totalBytes: -1 }], ['size 1.5', { totalBytes: 1.5 }], ['size text', { totalBytes: '5' }],
      ['size 2^53', { totalBytes: 2 ** 53 }], ['size missing', { totalBytes: undefined }],
    ];
    let n = 0;
    for (const [name, o] of bad) {
      const m = offer(`v${n++}`, o);
      for (const k of Object.keys(o)) if (o[k] === undefined) delete (m as Record<string, unknown>)[k];
      ask(name, m, 'AC-DEV-H', facts());
    }
    // The quota: 50 files, 500 MiB a sender, rolling 24 h.
    set(QUOTA, null);
    for (let i = 0; i < 49; i++) ask(`fill q${i}`, offer(`q${i}`, { totalBytes: 1 }), 'AC-DEV-Q');
    ask('the 50th file', offer('q49', { totalBytes: 1 }), 'AC-DEV-Q');
    ask('the 51st file', offer('q50', { totalBytes: 1 }), 'AC-DEV-Q');
    ask('a booked one again', offer('q3', { totalBytes: 1 }), 'AC-DEV-Q');
    ask('another sender', offer('q51', { totalBytes: 1 }), 'AC-DEV-R');
    set(QUOTA, JSON.stringify([{ s: 'AC-DEV-Q', d: 'big', b: 500 * MIB - 10, at: FIXED_NOW - 1 }]));
    ask('bytes to the limit', offer('q52', { totalBytes: 10 }), 'AC-DEV-Q');
    ask('a byte over', offer('q53', { totalBytes: 1 }), 'AC-DEV-Q');
    set(QUOTA, JSON.stringify([
      { s: 'AC-DEV-Q', d: 'old', b: 500 * MIB, at: FIXED_NOW - DAY },
      { s: 'AC-DEV-Q', d: 'young', b: 1, at: FIXED_NOW - DAY + 1, extra: 'kept' },
      { s: 'AC-DEV-Q', d: 'future', b: 500 * MIB, at: FIXED_NOW + 1 },
      { s: 'AC-DEV-Q', d: 'text', b: '5', at: FIXED_NOW }, { s: 7, d: 'x', b: 1, at: FIXED_NOW }, null, 'x', [1],
    ]));
    ask('stale and broken rows drop', offer('q54', { totalBytes: 100 * MIB }), 'AC-DEV-Q');
    set(QUOTA, 'kaputt');
    ask('quota broken', offer('q55'), 'AC-DEV-Q');
    set(QUOTA, '{"s":1}');
    ask('quota an object', offer('q56'), 'AC-DEV-Q');
    set(QUOTA, JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({ s: `S${i}`, d: `d${i}`, b: 1, at: FIXED_NOW }))));
    ask('the ring of 1000', offer('q57', { totalBytes: 1 }), 'AC-DEV-Q');
    set(QUOTA, null);

    // ── chunks, plan, limits, messages ──
    const chunks = [
      [0, 10], [401, 10], [402, 10], [-1, 10], [1.5, 10], ['1', 10], [null, 10], [2 ** 53, 10],
      [0, 349_532], [0, 349_533], [0, null], [0, 0],
    ].map(([seq, chars]) => ({ seq, chars, ret: r.chunk(seq, chars === null ? 7 : 'A'.repeat(chars as number)) }));
    const fits = [[0, 0, 10, 10], [5, 0, 6, 10], [10, 5, 5, 10], [10, 5, 6, 10], [0, 0, 0, 0]].map((a) => ({ a, ret: r.fits(a[0], a[1], a[2], a[3]) }));
    const plans = [0, 1, 262_144, 262_145, 100 * MIB + 97].map((bytes) => ({ bytes, ret: r.plan(bytes) }));
    const fileFits = [0, 100 * MIB, 100 * MIB + 1].map((bytes) => ({ bytes, ret: r.fileFits(bytes) }));
    const messages = {
      offer: JSON.stringify(r.offerMessage(item('m1', { encSourceSpaceName: '' }) as never)),
      offerOdd: JSON.stringify(r.offerMessage({ deliveryId: 'm2', spaceId: 'sp-2' } as never)),
      replies: ([['accept'], ['reject', 'quota'], ['ack'], ['fail', 'too_large'], ['cancel'], ['fail']] as Array<[string, string?]>)
        .map(([op, why]) => ({ op, why: why ?? null, ret: JSON.stringify(r.reply('sp-1', 'm1', op as never, why)) })),
      chunkHead: JSON.stringify(r.chunkHead('sp-1', 'm1', 3)),
    };
    return { about: 'the delivery half of a copy sealed for one member (3835cb, card 10)', now: FIXED_NOW, steps, chunks, fits, plans, timing: r.timing(), fileFits, messages };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const ret = (name: string) => doc.steps.find((s) => s.name === name)?.ret;
  if (ret('no house shared') !== 'null') bad.push('cross-owner-outbox: a sender that shares no house got an answer');
  if (ret('the 51st file') !== '"quota"') bad.push('cross-owner-outbox: the 51st file of a sender was not refused');
  if (ret('replay of a stored delivery') !== '"ack"') bad.push('cross-owner-outbox: a replay was not answered with ack');
  return bad;
}
