/**
 * The call log's rules (4932c; `src/app/lib/calls.ts`, 33.1/440ae/1201/1299/
 * 2943, Forgejo #29): which stored entries the list reads (well-formed ones
 * only, from every kind of stored text), what a new entry writes (first, at
 * most 500, every picture dropped, the newest 100 once more when the store
 * refuses, a warning when even that is refused), what removing a contact
 * writes (nothing when none of its entries stood there), the chat line of a
 * call (every direction and medium, durations, a given and a drawn random
 * part) and the missed calls seen (read, marked, cleared from every kind of
 * stored text).
 *
 * Every step starts from an empty store holding `log` and `seen` as stored
 * texts (a store that refuses writes longer than `limit`), calls one
 * function (`fn`, arguments in `args`, JSON text each) and records its answer
 * (`ret`) and every store write and warning (`calls`). Replayed by the core
 * in `core/tests/vectors_call_log.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const LOG = 'aregoland_call_log';
const SEEN = 'aregoland_calls_seen';

export async function build() {
  const env = installEnv('call-log-4932c');
  const realWarn = console.warn;
  // The chat line's displayed time (`clockStamp`) is the host's local time: one zone on every machine.
  const realTz = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const L = await import('../../../src/app/lib/calls');
    const S = await import('../../../src/app/lib/local-store');
    const store = globalThis.localStorage as Storage;
    const realSet = store.setItem.bind(store);
    const steps: Array<Record<string, unknown>> = [];
    let calls: unknown[] = [];
    type At = { log?: string | null; seen?: string | null; limit?: number | null };
    const add = (name: string, fn: string, args: Record<string, unknown>, at: At, run: () => unknown) => {
      store.clear();
      if (at.log != null) realSet(LOG, at.log);
      if (at.seen != null) realSet(SEEN, at.seen);
      calls = [];
      const limit = at.limit ?? null;
      (store as unknown as { setItem: (k: string, v: string) => void }).setItem = (k: string, v: string) => {
        if (k !== LOG && k !== SEEN) return realSet(k, v);
        if (limit !== null && String(v).length > limit) {
          calls.push(['write', k, 'refused']);
          const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
        }
        calls.push(['write', k, String(v)]);
        realSet(k, v);
      };
      console.warn = (...a: unknown[]) => { calls.push(['warn', String(a[0])]); };
      let ret: string | null;
      try {
        ret = J(run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      console.warn = realWarn;
      (store as unknown as { setItem: unknown }).setItem = realSet;
      // Empty the refused-writes shelf for the next step.
      S.writeLocal(LOG as never, '[]');
      S.writeLocal(SEEN as never, '{}');
      store.clear();
      steps.push({ name, fn, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, J(v)])), at: { log: at.log ?? null, seen: at.seen ?? null, limit }, ret, calls: J(calls) });
    };

    let n = 0;
    const e = (o: Record<string, unknown> = {}) => ({ id: `c${++n}`, contactId: 'k1', contactName: 'Anna', callType: 'audio', direction: 'outgoing', timestamp: 1_790_000_000_000 + n, durationSeconds: 12, ...o });
    const T = (l: unknown) => JSON.stringify(l);

    // ── what the list reads ───────────────────────────────────────────────
    const stored: Array<[string, string | null]> = [
      ['nothing', null],
      ['empty text', ''],
      ['no JSON', 'x'],
      ['an object', '{}'],
      ['null', 'null'],
      ['a number', '5'],
      ['empty list', '[]'],
      ['three entries', T([e(), e({ direction: 'incoming' }), e({ direction: 'missed', durationSeconds: null })])],
      ['with a picture', T([e({ contactAvatar: 'data:image/png;base64,AAAA' })])],
      ['odd entries', T([null, 5, 'x', [], {}, e({ id: 7 }), e({ contactId: null }), e({ timestamp: '1' }), e({ callType: 'Audio' }), e({ callType: 'screen' }), e({ direction: 'Missed' }), e({ direction: undefined }), e({ callType: 'video' }), e()])],
      ['missing fields', T([{ id: 'a', contactId: 'k', timestamp: 1, callType: 'video', direction: 'missed' }, { id: 'b', contactId: 'k', timestamp: 1, callType: 'video' }])],
      ['a huge number', '[{"id":"a","contactId":"k","timestamp":1e999,"callType":"audio","direction":"missed"}]'],
      ['index keys', '[{"2":1,"id":"a","1":2,"contactId":"k","timestamp":0,"callType":"audio","direction":"incoming"}]'],
    ];
    for (const [name, log] of stored) add(`load: ${name}`, 'load', {}, { log }, () => L.loadCallLog());

    // ── what a new entry writes ───────────────────────────────────────────
    const many = (k: number) => T(Array.from({ length: k }, (_, i) => e({ id: `m${i}`, contactAvatar: i % 50 === 0 ? 'data:x' : undefined })));
    const entries: Array<[string, Record<string, unknown>]> = [
      ['plain', e({ id: 'new' })],
      ['with a picture', e({ id: 'new', contactAvatar: 'data:image/jpeg;base64,/9j/' })],
      ['picture first', { contactAvatar: 'x', ...e({ id: 'new' }) }],
      ['an extra field', e({ id: 'new', note: 'x' })],
      ['a malformed one', { id: 5, direction: 'sideways' }],
      ['index keys', { 1: 'a', ...e({ id: 'new' }) }],
    ];
    for (const [name, entry] of entries) {
      for (const [lname, log] of [['nothing', null], ['three entries', stored[7][1]], ['odd entries', stored[9][1]], ['with a picture', stored[8][1]], ['no JSON', 'x']] as Array<[string, string | null]>) {
        add(`save: ${name} on ${lname}`, 'save', { entry }, { log }, () => L.saveCallLogEntry(entry as never));
      }
    }
    const one = (name: string, log: string | null, limit?: number) => { const entry = e({ id: 'new' }); add(name, 'save', { entry }, { log, limit }, () => L.saveCallLogEntry(entry as never)); };
    for (const k of [498, 499, 500, 501, 600]) one(`save: on ${k} entries`, many(k));
    const full = many(300);
    one('save: the store refuses the whole log', full, 20_000);
    one('save: the store refuses even 100', full, 500);
    one('save: the store refuses a short log', null, 10);

    // ── what removing a contact writes ────────────────────────────────────
    const mixed = T([e({ contactId: 'k1' }), e({ contactId: 'k2', contactAvatar: 'p' }), e({ contactId: 'k1', contactAvatar: 'p' }), null, e({ contactId: 'k3', direction: 'x' })]);
    for (const [name, log, who] of [
      ['a contact with entries', mixed, 'k1'],
      ['another contact', mixed, 'k2'],
      ['a contact without entries', mixed, 'k9'],
      ['the contact of a malformed entry', mixed, 'k3'],
      ['nothing stored', null, 'k1'],
      ['a number id', T([e({ contactId: '1' })]), 1],
      ['no id', T([e({ contactId: 'undefined' })]), undefined],
      ['many', many(300), 'k1'],
    ] as Array<[string, string | null, unknown]>) {
      add(`remove: ${name}`, 'remove', { contactId: who }, { log }, () => L.removeCallLogEntriesFor(who as never));
    }
    add('remove: the store refuses the whole log', 'remove', { contactId: 'kx' }, { log: T([...JSON.parse(many(300)), e({ contactId: 'kx' })]), limit: 20_000 }, () => L.removeCallLogEntriesFor('kx'));

    // ── the chat line of a call ───────────────────────────────────────────
    const lines: Array<Record<string, unknown>> = [];
    for (const direction of ['outgoing', 'incoming', 'missed', 'Outgoing', '']) {
      for (const callType of ['audio', 'video']) lines.push({ callType, direction, durationSeconds: 65, timestamp: 1_700_000_000_000, rand: 'abcde' });
    }
    lines.push(
      { callType: 'audio', direction: 'missed', durationSeconds: null, timestamp: 1_700_000_000_000, rand: 'abcde' },
      { callType: 'audio', direction: 'outgoing', durationSeconds: 0, timestamp: 0, rand: '' },
      { callType: 'audio', direction: 'outgoing', timestamp: 1.5e21, rand: 'x' },
      { callType: 'audio', direction: 'outgoing', durationSeconds: 3, timestamp: 1_790_000_123_456.5, rand: 7 },
      { callType: 'audio', direction: 'outgoing', durationSeconds: 3, timestamp: -1, rand: null },
      { callType: 'video', direction: 'incoming', durationSeconds: 3, timestamp: 1_790_000_000_000 },
      { callType: 'video', direction: 'incoming', durationSeconds: 3, timestamp: 1_790_000_000_000, rand: undefined },
      { direction: 'incoming', timestamp: 1_790_000_000_000, rand: 'q' },
    );
    for (const p of lines) add(`chat line: ${J(p)}`, 'chatLine', { p }, {}, () => L.buildCallChatMessage(p as never));

    // ── the missed calls seen ─────────────────────────────────────────────
    const seens: Array<[string, string | null]> = [
      ['nothing', null],
      ['empty text', ''],
      ['no JSON', '{x'],
      ['a list', '[1,2]'],
      ['null', 'null'],
      ['a number', '5'],
      ['a text', '"k1"'],
      ['two', '{"k1":1790000000000,"k2":5}'],
      ['odd values', '{"k1":"1","k2":null,"k3":true,"k4":1e999,"k5":-0,"k6":[1],"k7":2.5}'],
      ['index keys', '{"b":3,"2":1,"1":2}'],
      ['a proto key', '{"__proto__":5,"k1":1}'],
      ['duplicate keys', '{"k1":1,"k2":2,"k1":3}'],
    ];
    for (const [name, seen] of seens) {
      for (const who of ['k1', 'k2', 'k9', '1', '2'] as unknown[]) {
        add(`seen at: ${name} ${J(who)}`, 'seenAt', { contactId: who }, { seen }, () => L.getCallsSeenAt(who as never));
      }
      for (const who of ['k1', 'k9', '2'] as unknown[]) {
        add(`seen mark: ${name} ${J(who)}`, 'seenMark', { contactId: who }, { seen }, () => L.markMissedCallsSeen(who as never));
        add(`seen clear: ${name} ${J(who)}`, 'seenClear', { contactId: who }, { seen }, () => L.clearCallsSeenFor(who as never));
      }
    }
    add('seen mark: a number id', 'seenMark', { contactId: 7 }, { seen: '{"7":1}' }, () => L.markMissedCallsSeen(7 as never));
    add('seen at: a number id', 'seenAt', { contactId: 7 }, { seen: '{"7":1}' }, () => L.getCallsSeenAt(7 as never));
    add('seen clear: a number id', 'seenClear', { contactId: 7 }, { seen: '{"7":1}' }, () => L.clearCallsSeenFor(7 as never));
    add('seen mark: the store refuses', 'seenMark', { contactId: 'k1' }, { seen: '{}', limit: 3 }, () => L.markMissedCallsSeen('k1'));

    return { note: 'the call log (4932c): each step one function on a store holding `at`, its answer and every store write and warning.', steps };
  } finally {
    console.warn = realWarn;
    if (realTz === undefined) delete process.env.TZ; else process.env.TZ = realTz;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; ret: string | null; calls: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-log: no step where ${what}`); };
  any('an entry was read', steps.some((s) => s.fn === 'load' && s.ret !== '[]'));
  any('a log was refused', steps.some((s) => (s.calls ?? '').includes('"refused"')));
  any('a log was trimmed and taken', steps.some((s) => (s.calls ?? '').includes('"refused"') && (s.calls ?? '').split('"write"').length > 2 && !(s.calls ?? '').includes('"warn"')));
  any('a removal wrote nothing', steps.some((s) => s.fn === 'remove' && s.calls === '[]'));
  any('a seen time was found', steps.some((s) => s.fn === 'seenAt' && s.ret !== '0'));
  if (steps.length < 200) problems.push(`call-log: only ${steps.length} steps`);
  return problems;
}
