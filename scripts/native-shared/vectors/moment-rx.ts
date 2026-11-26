/**
 * The live line's moment buffers (4931i; `src/app/lib/p2p-manager.ts`, the
 * `moment_start` branch of `registerStartBuffer`, `absorbMomentChunk`,
 * `momentResumeFrom`, `sweepMomentBuffers`; 1490l/1490af/1490bd/1490be/
 * 1758l/3005x/4220i): which heads open a buffer (the envelope and inner
 * type, an id, a whole chunk count of any size, a small version within and
 * beyond its bound, the receive bound taking, holding and its causes, a send
 * id), the cap of 8 per line after idle ones went, the same original again
 * keeping its chunks and anything else starting empty; every chunk (too
 * long, outside the count, twice, the last one, progress once per percent,
 * none for a small version, the medium's field); where a broken transfer
 * resumes; the idle sweep after 5 minutes.
 *
 * The methods run on the real manager's prototype with a played clock and
 * sweep timer; what they keep (the buffers, the held moments), report and
 * file is recorded. Replayed by the core in `core/tests/vectors_moment_rx.rs`;
 * written from HEAD's web file and through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ROOM = 'a1a1a1a1a1a1a1a1a1a1a1a1:c1c1c1c1c1c1c1c1c1c1c1c1';

export async function build() {
  const env = installEnv('moment-rx-4931i');
  const realNow = Date.now;
  const realInterval = globalThis.setInterval;
  let clock = 1_800_000_000_000;
  const intervals: number[] = [];
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const M = await import('../../../src/app/lib/p2p-manager');
    Date.now = () => clock;
    (globalThis as Record<string, unknown>).setInterval = (_fn: () => void, ms: number) => { intervals.push(ms); return { unref() {} }; };
    const steps: Array<Record<string, unknown>> = [];

    const manager = (admit?: (room: string, head: { momentId: string; kind: string; bytes: number }) => string) => {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const log: unknown[] = [];
      m.momentBuffers = new Map();
      m.momentHeld = new Map();
      m.momentSweepTimer = null;
      if (admit) m.momentMediaAdmitCb = (r: string, h: { momentId: string; kind: string; bytes: number }) => { log.push(['admit', h]); return admit(r, h); };
      m.momentProgressCb = (id: string, got: number, total: number) => log.push(['progress', id, got, total]);
      m.momentPostCb = (_r: string, moment: Record<string, unknown>, _x: unknown, small?: unknown) => {
        const media = Object.fromEntries(Object.entries(moment).filter(([k]) => ['photo', 'video', 'audio'].includes(k)).map(([k, v]) => [k, (v as string).length]));
        log.push(['post', moment.id ?? null, media, small ?? null]);
        return { filed: 'yes' };
      };
      m.ackWhenFiled = (_r: string, ids: string[]) => log.push(['ack', ids]);
      m.awaitRxOverrun = async () => { log.push(['overrun']); };
      return { m, log };
    };
    const state = (m: Record<string, unknown>) => {
      const bufs = [...(m.momentBuffers as Map<string, Record<string, unknown>>).entries()].map(([k, b]) => [k, {
        ...b, chunks: [...(b.chunks as Map<number, string>).keys()].sort((x, y) => x - y),
      }]);
      return J({ buffers: bufs, held: [...(m.momentHeld as Map<string, unknown>).entries()], timer: m.momentSweepTimer !== null });
    };
    const head = (over: Record<string, unknown> = {}) => ({ _t: 'moment_start', momentId: 'mo1', moment: { id: 'mo1', text: 'Hallo' }, totalChunks: 3, mediaKind: 'photo', mediaBytes: 20_000, ...over });
    const start = (m: Record<string, unknown>, h: unknown, t = 'moment_start') => (m.registerStartBuffer as (c: unknown, t: unknown, text: string) => unknown).call(m, { roomId: ROOM }, t, typeof h === 'string' ? h : JSON.stringify(h));
    const chunk = (m: Record<string, unknown>, over: Record<string, unknown>) => (m.absorbMomentChunk as (c: unknown, text: string) => Promise<void>).call(m, { roomId: ROOM }, JSON.stringify({ _t: 'moment_chunk', momentId: 'mo1', ...over }));
    const record = (name: string, m: Record<string, unknown>, log: unknown[], ret: unknown) => steps.push({ name, ret: J(ret === null ? null : 'buffer'), log: J(log), state: state(m), intervals: J([...intervals]) });

    // ── heads ──────────────────────────────────────────────────────────────
    const heads: Array<[string, unknown, string?]> = [
      ['a photo', head()],
      ['a video', head({ mediaKind: 'video' })],
      ['an audio', head({ mediaKind: 'audio' })],
      ['an odd kind', head({ mediaKind: 'film' })],
      ['no id', head({ momentId: '' })],
      ['a zero count', head({ totalChunks: 0 })],
      ['a fraction count', head({ totalChunks: 2.5 })],
      ['a huge count', head({ totalChunks: 4_000_000_000 })],
      ['a text count', head({ totalChunks: '3' })],
      ['another inner type', head({ _t: 'attachment_start' })],
      ['another envelope', head(), 'attachment_start'],
      ['not JSON', '{kaputt'],
      ['no media bytes', head({ mediaBytes: undefined })],
      ['odd media bytes', head({ mediaBytes: 1.5 })],
      ['with its receipt id', head({ _ob: 'ob-1' })],
      ['a small version', head({ mediaForm: 'small', originalBytes: 5_000_000 })],
      ['a small version, odd original', head({ mediaForm: 'small', originalBytes: -3 })],
      ['a small claim that is big', head({ mediaForm: 'small', totalChunks: 400, mediaBytes: 4_000_000 })],
    ];
    for (const [name, h, t] of heads) {
      intervals.length = 0;
      const { m, log } = manager();
      const ret = start(m, h, t);
      record(`head: ${name}`, m, log, ret);
    }
    for (const verdict of ['take', 'too-big', 'no-room', 'off']) {
      intervals.length = 0;
      for (const [name, h] of [['a photo', head({ sendId: 'snd-1' })], ['a small version', head({ mediaForm: 'small' })], ['a send id of no text', head({ sendId: 7 })]] as const) {
        const { m, log } = manager(() => verdict);
        const ret = start(m, h);
        record(`admit ${verdict}: ${name}`, m, log, ret);
      }
    }
    {
      const { m, log } = manager(() => 'too-big');
      start(m, head());
      const ret = (() => { (m.momentMediaAdmitCb as unknown) = (r: string, h: unknown) => { log.push(['admit', h]); return 'take'; }; return start(m, head()); })();
      record('admit: held, then taken', m, log, ret);
    }

    // ── the cap per line, idle buffers going first ─────────────────────────
    {
      intervals.length = 0;
      const { m, log } = manager();
      const rets: unknown[] = [];
      for (let i = 0; i < 9; i++) rets.push(start(m, head({ momentId: `m${i}` })) === null ? null : 'buffer');
      rets.push(start(m, head({ momentId: 'm3' })) === null ? null : 'buffer');
      clock += 5 * 60_000;
      rets.push(start(m, head({ momentId: 'late' })) === null ? null : 'buffer');
      clock += 1;
      rets.push(start(m, head({ momentId: 'later' })) === null ? null : 'buffer');
      record('the cap of 8, then idle ones go', m, log, null);
      steps[steps.length - 1].rets = J(rets);
    }

    // ── the same original again ────────────────────────────────────────────
    const again: Array<[string, Record<string, unknown>]> = [
      ['the same', {}], ['another count', { totalChunks: 4 }], ['another kind', { mediaKind: 'video' }],
      ['another size', { mediaBytes: 20_001 }], ['no size', { mediaBytes: undefined }], ['as a small version', { mediaForm: 'small' }],
    ];
    for (const [name, over] of again) {
      const { m, log } = manager();
      start(m, head());
      await chunk(m, { idx: 0, data: 'AAAA' });
      const ret = start(m, head(over));
      record(`again: ${name}`, m, log, ret);
    }
    {
      const { m, log } = manager();
      start(m, head({ mediaForm: 'small' }));
      await chunk(m, { idx: 0, data: 'AAAA' });
      const ret = start(m, head());
      record('again: after a small version', m, log, ret);
    }

    // ── chunks ─────────────────────────────────────────────────────────────
    const chunks: Array<[string, Array<Record<string, unknown>>, Record<string, unknown>?]> = [
      ['in order', [{ idx: 0, data: 'AAAA' }, { idx: 1, data: 'BBBB' }, { idx: 2, data: 'CC' }]],
      ['out of order, twice', [{ idx: 2, data: 'CC' }, { idx: 2, data: 'XX' }, { idx: 0, data: 'AAAA' }, { idx: 1, data: 'BBBB' }]],
      ['outside the count', [{ idx: 3, data: 'A' }, { idx: -1, data: 'A' }, { idx: 1.5, data: 'A' }, { idx: '1', data: 'A' }]],
      ['too long', [{ idx: 0, data: 'A'.repeat(14_001) }, { idx: 1, data: 'B' }]],
      ['exactly the chunk length', [{ idx: 0, data: 'A'.repeat(14_000) }]],
      ['no text', [{ idx: 0, data: 5 }, { idx: 0 }]],
      ['another moment', [{ idx: 0, data: 'A', momentId: 'mo2' }]],
      ['another type', [{ idx: 0, data: 'A', _t: 'attachment_chunk' }]],
      ['a small version', [{ idx: 0, data: 'AAAA' }, { idx: 1, data: 'BBBB' }, { idx: 2, data: 'CC' }], { mediaForm: 'small', originalBytes: 9 }],
      ['a video', [{ idx: 0, data: 'AAAA' }, { idx: 1, data: 'BBBB' }, { idx: 2, data: 'CC' }], { mediaKind: 'video', _ob: 'ob-v' }],
      ['an audio', [{ idx: 0, data: 'AAAA' }, { idx: 1, data: 'BBBB' }, { idx: 2, data: 'CC' }], { mediaKind: 'audio' }],
    ];
    for (const [name, list, over] of chunks) {
      const { m, log } = manager();
      start(m, head(over ?? {}));
      for (const ch of list) await chunk(m, ch);
      record(`chunks: ${name}`, m, log, 'x');
    }
    {
      const { m, log } = manager();
      start(m, head({ totalChunks: 250 }));
      for (let i = 0; i < 250; i++) await chunk(m, { idx: i, data: 'A' });
      record('chunks: progress per whole percent', m, log, 'x');
    }
    {
      const { m, log } = manager();
      await chunk(m, { idx: 0, data: 'A' });
      record('chunks: no buffer', m, log, 'x');
    }

    // ── where a broken transfer resumes ────────────────────────────────────
    for (const [name, over, idxs] of [
      ['nothing yet', {}, []], ['the first two', {}, [0, 1]], ['a gap', {}, [0, 2]], ['a small version', { mediaForm: 'small' }, [0]], ['no size', { mediaBytes: undefined }, [0]],
    ] as Array<[string, Record<string, unknown>, number[]]>) {
      const { m, log } = manager();
      start(m, head({ totalChunks: 4, ...over }));
      for (const i of idxs) await chunk(m, { idx: i, data: 'A' });
      const from = (m.momentResumeFrom as (r: string, id: string) => number).call(m, ROOM, 'mo1');
      steps.push({ name: `resume: ${name}`, ret: J(from), log: J(log), state: state(m), intervals: J([]) });
    }
    {
      const { m } = manager();
      steps.push({ name: 'resume: no buffer', ret: J((m.momentResumeFrom as (r: string, id: string) => number).call(m, ROOM, 'mo1')), log: J([]), state: state(m), intervals: J([]) });
    }

    // ── the idle sweep ─────────────────────────────────────────────────────
    {
      const { m, log } = manager();
      start(m, head({ momentId: 'old' }));
      clock += 60_000;
      start(m, head({ momentId: 'new' }));
      clock += 4 * 60_000;
      (m.sweepMomentBuffers as () => void).call(m);
      const mid = state(m);
      clock += 60_001;
      (m.sweepMomentBuffers as () => void).call(m);
      steps.push({ name: 'sweep: the old first, then all', ret: J(mid), log: J(log), state: state(m), intervals: J([]) });
    }
    return { note: 'the live line\'s moment buffers (4931i): each step methods of the real manager on a played clock, what they kept, reported and filed.', steps };
  } finally {
    Date.now = realNow;
    (globalThis as Record<string, unknown>).setInterval = realInterval;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; log: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`moment-rx: no step where ${what}`); };
  any('a moment was filed', steps.some((s) => s.log.includes('"post"')));
  any('a moment was held', steps.some((s) => s.name.startsWith('admit too-big')));
  if (steps.length < 50) problems.push(`moment-rx: only ${steps.length} steps`);
  return problems;
}
