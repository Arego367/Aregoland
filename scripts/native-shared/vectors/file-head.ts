/**
 * The live line's file head announcement and buffered chunk slots (4931ah;
 * `src/app/lib/p2p-manager.ts`, `announceFileStart` and the slot of a legacy
 * buffered chunk; 2912w/3522): a file head is announced only with a
 * non-empty text id, its group, sender, name and mime only as texts, its
 * size only as a finite number; a buffered chunk lands in the slot its index
 * names the way an array index does — a whole number inside the count, or
 * the canonical text of one — and only into an empty slot.
 *
 * The heads go through the real manager's `announceFileStart` (its start
 * callback standing in); the chunks through the real `handleFrame` as
 * opened `file` frames after a buffered head of 3 chunks (the gate played
 * as a contact). Replayed by the core in `core/tests/vectors_file_head.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');

export async function build() {
  const env = installEnv('file-head-4931ah');
  const g = globalThis as Record<string, unknown>;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
      const mod = await import(path);
      const proto = (mod as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
      const real = proto.query;
      proto.query = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        if (o.blocked?.q === 'has') return 'false';
        if (o.menschen?.q === 'gate' && o.menschen.kind === 'dropUnknown') return 'false';
        return real.call(this, card, q);
      };
    }
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];
    const manager = () => {
      const m = new (M.P2PManager as unknown as new () => Record<string, unknown>)();
      const log: unknown[] = [];
      m.fileStartCb = (r: string, info: Record<string, unknown>) => log.push(['start', r, Object.keys(info), info]);
      m.fileProgressCb = (r: string, id: string, n: number) => log.push(['progress', r, id, n]);
      m.messageCb = (r: string, msg: Record<string, unknown>) => { log.push(['file', r, msg.fileData]); return Promise.resolve('stored'); };
      m.announceFileEndAfter = () => {};
      m.ackWhenFiled = () => {};
      m.peerForRoom = () => P;
      return { m, log };
    };

    // ── heads ──────────────────────────────────────────────────────────────
    const base = { _t: 'file_start', chunkId: 'f1', groupId: 'g1', senderDeviceId: P, fileName: 'a.txt', fileMime: 'text/plain', size: 3 };
    const heads: Array<[string, Record<string, unknown> | string]> = [
      ['whole', base], ['no id', { ...base, chunkId: undefined }], ['an empty id', { ...base, chunkId: '' }], ['a numeric id', { ...base, chunkId: 5 }],
      ['no group', { ...base, groupId: undefined }], ['a numeric group', { ...base, groupId: 7 }], ['a sender that is no text', { ...base, senderDeviceId: { a: 1 } }],
      ['a name that is no text', { ...base, fileName: 7 }], ['a mime that is no text', { ...base, fileMime: ['x'] }], ['an empty name and mime', { ...base, fileName: '', fileMime: '' }],
      ['a size as text', { ...base, size: '3' }], ['a negative size', { ...base, size: -3 }], ['a fraction size', { ...base, size: 2.5 }], ['an endless size', '{"_t":"file_start","chunkId":"f1","size":1e400}'],
      ['no size', { ...base, size: undefined }], ['a lone surrogate in the name', { ...base, fileName: 'a\ud800.txt' }], ['only an id', { chunkId: 'f1' }],
    ];
    for (const [name, h] of heads) {
      const { m, log } = manager();
      const parsed = typeof h === 'string' ? JSON.parse(h) : JSON.parse(JSON.stringify(h));
      (m.announceFileStart as (r: string, p: unknown, t: number) => void).call(m, ROOM, parsed, 4);
      steps.push({ name: `head: ${name}`, head: J(parsed), log: J(structuredClone(log)) });
    }
    {
      const { m, log } = manager();
      m.fileStartCb = () => { throw new Error('handler'); };
      (m.announceFileStart as (r: string, p: unknown, t: number) => void).call(m, ROOM, base, 4);
      steps.push({ name: 'head: a throwing handler', head: J(base), log: J(log) });
    }

    // ── buffered chunk slots ───────────────────────────────────────────────
    const frame = async (m: Record<string, unknown>, o: unknown) => (m.handleFrame as (c: unknown, d: unknown, x: unknown) => Promise<void>).call(m, { roomId: ROOM, destroyed: false }, null, { text: typeof o === 'string' ? o : JSON.stringify(o), innerMsg: { t: 'file' } });
    const idxs: Array<[string, string]> = [
      ['0', '0'], ['2', '2'], ['3 (outside)', '3'], ['-1', '-1'], ['-0', '-0'], ['1.0', '1.0'], ['1.5', '1.5'], ['1e0', '1e0'],
      ['"1"', '"1"'], ['"01"', '"01"'], ['"1.0"', '"1.0"'], ['" 1"', '" 1"'], ['"-0"', '"-0"'], ['"0x1"', '"0x1"'], ['"3"', '"3"'], ['true', 'true'], ['null', 'null'], ['[1]', '[1]'], ['{}', '{}'], ['none', ''],
      ['a huge number', '4294967296'], ['"length"', '"length"'],
    ];
    for (const [name, raw] of idxs) {
      const { m, log } = manager();
      await frame(m, { _t: 'file_start', chunkId: 'c1', fileName: 'a.txt', fileMime: 'text/plain', totalChunks: 3 });
      const text = raw === '' ? '{"_t":"file_chunk","chunkId":"c1","data":"QQ"}' : `{"_t":"file_chunk","chunkId":"c1","idx":${raw},"data":"QQ"}`;
      await frame(m, text);
      const bufs = m.fileBuffers as Map<string, { chunks: unknown[]; received: number }> | null;
      const b = bufs?.get(`${ROOM}|c1`);
      steps.push({ name: `slot: ${name}`, chunk: text, filled: J(b ? b.chunks.flatMap((x, i) => (x === null ? [] : [i])) : null), received: b?.received ?? null, extra: J(b ? Object.keys(b.chunks).filter((k) => !/^\d+$/.test(k)) : null), log: J(structuredClone(log)) });
    }
    {
      const { m, log } = manager();
      await frame(m, { _t: 'file_start', chunkId: 'c1', fileName: 'a.txt', fileMime: 'text/plain', totalChunks: 2 });
      for (const o of [{ idx: 0, data: 'QQ' }, { idx: '0', data: 'XX' }, { idx: 1, data: 5 }]) await frame(m, { _t: 'file_chunk', chunkId: 'c1', ...o });
      steps.push({ name: 'slot: a filled slot and data that is no text', chunk: null, filled: J(null), received: null, extra: J(null), log: J(structuredClone(log)) });
    }
    return { note: 'the live line\'s file head announcement and buffered chunk slots (4931ah): heads through the real announceFileStart, chunks through the real handleFrame after a buffered head of 3.', room: ROOM, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; log: string; filled?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`file-head: no step where ${what}`); };
  any('a head was announced', steps.some((s) => s.log.includes('"start"')));
  any('a head was not announced', steps.some((s) => s.name.startsWith('head:') && s.log === '[]'));
  any('a text index filled a slot', steps.some((s) => s.name === 'slot: "1"' && s.filled === '[1]'));
  if (steps.length < 35) problems.push(`file-head: only ${steps.length} steps`);
  return problems;
}
