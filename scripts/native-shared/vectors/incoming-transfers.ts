/**
 * The files on their way into a chat (4933d; `src/app/lib/incoming-transfers.ts`,
 * 3522, card 0.1.111): the kind a file head announces (MIME types and their
 * look-alikes, voice-note names in any case), the numbers (20 s stall, 250 ms
 * notify gap), when a bubble counts as stopped, how many bytes and which
 * percent arrived (no size, no pieces, odd numbers), which text the bar
 * carries with which numbers, and the list itself — heads, resends, a second
 * device's head, pieces running back or past the end, ends — in fixed and in
 * drawn sequences.
 *
 * The functions are cut from the file and run as they are; the list, its
 * counter and the screen's notices stand in through the scope (`byLine`,
 * `seq`, `notifyNow`, `notifySoon`), the words and the byte format through
 * stand-ins that record what they were asked (`calls`). Numbers come out as
 * `String(n)` (`{"num": …}`). Replayed by the core in
 * `core/tests/vectors_incoming_transfers.rs`; written from HEAD's web file and
 * through the adapters over the core, the same.
 */
import { cut, drive, ts } from '../kit/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/incoming-transfers.ts';
const MB = 1024 * 1024;

/** Numbers as `String(n)`, deep. */
const out = (v: unknown): unknown => {
  if (typeof v === 'number') return { num: String(v) };
  if (Array.isArray(v)) return v.map(out);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)]));
  return v;
};

/** A module constant's initializer, cut from the file and run (absent: undefined). */
function constant(name: string, scope: Record<string, unknown>): unknown {
  const c = cut(FILE, (n: import('typescript').Node) => {
    const p = n.parent;
    return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
  });
  return c.node ? drive(c.text, scope, { strict: true, name: FILE }).value : undefined;
}

/** A small fixed-seed draw, so the drawn sequences stay the same on every run. */
function draw(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

type Entry = { lineKey: string; chatRoomId: string; msgId: string; received: number; totalChunks: number; lastAt: number; seq: number; size: number | null };

export async function build() {
  const env = installEnv('incoming-transfers-4933d');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // The storage and transfer rest the adapters ask (5988e); HEAD's file reads none of it.
      ...(await import('../../../src/app/lib/storage-transfer-rules')),
      Number, String, Math, JSON, Error, Date,
      byLine: new Map<string, Entry>(),
      seq: 0,
      notifyNow: () => { calls.push(['now']); },
      notifySoon: () => { calls.push(['soon']); },
      formatBytes: (n: number) => { calls.push(['fmt', String(n)]); return `fmt(${String(n)})`; },
    };
    // HEAD's constants (perhaps gone in the adapters).
    for (const name of ['TRANSFER_STALL_MS', 'NOTIFY_GAP_MS']) {
      const v = constant(name, scope);
      if (v !== undefined) scope[name] = v;
    }
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`incoming-transfers vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: any[]) => any;
    };
    // The adapters' helpers (absent at HEAD).
    for (const name of ['ask', 'num', 'transferNumbers']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const kind = fn('transferKind');
    const stalled = fn('isTransferStalled');
    scope.isTransferStalled = stalled;
    const bytes = fn('transferredBytes');
    scope.transferredBytes = bytes;
    const percent = fn('transferPercent');
    scope.transferPercent = percent;
    const label = fn('transferLabel');
    const start = fn('startTransfer');
    const progress = fn('progressTransfer');
    const end = fn('endTransfer');
    const forChat = fn('transfersFor');

    const steps: Array<Record<string, unknown>> = [];
    const add = (name: string, f: string, args: unknown[], run: () => unknown) => {
      calls = [];
      let ret: string | null;
      try {
        ret = J(out(run()));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn: f, args: J(out(args)), ret, calls: J(out(calls)) });
    };

    // ── the kind a head announces ────────────────────────────────────────
    const mimes: Array<string | null> = [
      null, '', 'image/jpeg', 'image/', 'image', 'Image/jpeg', 'IMAGE/PNG', ' image/png', 'imagex/png', 'audio/ogg', 'audio/webm;codecs=opus',
      'AUDIO/mp4', 'audio', 'video/mp4', 'Video/MP4', 'video', 'application/pdf', 'text/plain', 'application/octet-stream', 'İmage/png', 'ımage/png',
    ];
    const names: Array<string | null> = [
      null, '', 'voice.webm', 'VOICE.ogg', 'Voice.m4a', 'voice', 'voice-1.webm', ' voice.webm', 'my voice.webm', 'vOiCe.', 'voİce.webm', 'voıce.webm',
      'ſvoice.ogg', 'IMG_1.jpg', 'a.pdf', 'voice.', 'voice.\u0000',
    ];
    for (const mime of mimes) {
      for (const name of names) add(`kind: ${J(mime)} ${J(name)}`, 'kind', [mime, name], () => kind(mime ?? undefined, name ?? undefined));
    }

    // ── the numbers ──────────────────────────────────────────────────────
    add('the numbers', 'numbers', [], () => {
      const n = scope.transferNumbers
        ? (scope.transferNumbers as () => { stallMs: number; notifyGapMs: number })()
        : { stallMs: scope.TRANSFER_STALL_MS as number, notifyGapMs: scope.NOTIFY_GAP_MS as number };
      return { stallMs: String(n.stallMs), notifyGapMs: String(n.notifyGapMs) };
    });

    // ── stopped after 20 s ───────────────────────────────────────────────
    const T0 = 1_000_000;
    const lasts = [T0, 0, -1, NaN, Infinity, -Infinity, 1.5];
    const gaps = [0, 1, 19_999, 19_999.5, 20_000, 20_000.5, 20_001, 60_000, -1, -20_000, NaN, Infinity, -Infinity];
    for (const lastAt of lasts) {
      for (const gap of gaps) {
        const now = lastAt + gap;
        add(`stalled: last ${String(lastAt)}, now ${String(now)}`, 'stalled', [lastAt, now], () => stalled({ lastAt }, now));
      }
    }

    // ── bytes and percent ────────────────────────────────────────────────
    const sizes: Array<number | null> = [null, 0, 1, 5 * MB, 5 * MB + 1, 999, -1, 1.5, NaN, Infinity, -Infinity, 2 ** 53];
    const receiveds = [0, 1, 3, 42, 99, 100, 101, -1, 0.5, NaN, Infinity];
    const totals = [100, 1, 3, 7, 0, -1, 0.5, NaN, Infinity];
    for (const size of sizes) {
      for (const received of receiveds) {
        for (const totalChunks of totals) {
          const t = { size, received, totalChunks };
          add(`bytes: ${String(size)} at ${String(received)}/${String(totalChunks)}`, 'bytes', [t], () => bytes(t));
        }
      }
    }
    for (const received of receiveds) {
      for (const totalChunks of totals) {
        const t = { received, totalChunks };
        add(`percent: ${String(received)}/${String(totalChunks)}`, 'percent', [t], () => percent(t));
      }
    }

    // ── the bar's text ───────────────────────────────────────────────────
    const tStub = (k: string, o?: Record<string, unknown>) => { calls.push(['t', k, o ?? null]); return `${k}|${J(out(o ?? null))}`; };
    for (const size of [null, 0, 5 * MB, 999, NaN, -1]) {
      for (const [received, totalChunks] of [[42, 100], [0, 100], [100, 100], [3, 0], [7, 3], [NaN, 5], [1, NaN]] as Array<[number, number]>) {
        for (const gap of [0, 19_999, 20_000, NaN]) {
          const tr = { size, received, totalChunks, lastAt: T0 };
          const now = T0 + gap;
          add(`label: ${String(size)} at ${String(received)}/${String(totalChunks)}, ${String(gap)} ms later`, 'label', [tr, now], () => label(tStub, tr, now));
        }
      }
    }

    // ── the list ─────────────────────────────────────────────────────────
    type Op = ['start', Record<string, unknown>, number] | ['progress', string, number, number] | ['end', string] | ['for', string];
    const snapshot = () => [...(scope.byLine as Map<string, Entry>).values()].map((e) => ({
      lineKey: e.lineKey, chatRoomId: e.chatRoomId, msgId: e.msgId, received: e.received, totalChunks: e.totalChunks, lastAt: e.lastAt, seq: e.seq, size: e.size,
    }));
    const runScript = (label: string, ops: Op[]) => {
      (scope.byLine as Map<string, Entry>).clear();
      scope.seq = 0;
      ops.forEach((op, i) => {
        const name = `list ${label} #${i}: ${op[0]}`;
        const f = `list.${op[0]}`;
        // The list after the step rides along (`state`) for the replay to compare.
        const push = (args: unknown[], run: () => unknown) => {
          add(name, f, args, run);
          steps[steps.length - 1].state = J(out(snapshot()));
        };
        if (op[0] === 'start') push([op[1], op[2]], () => start(op[1], op[2]));
        else if (op[0] === 'progress') push([op[1], op[2], op[3]], () => progress(op[1], op[2], op[3]));
        else if (op[0] === 'end') push([op[1]], () => end(op[1]));
        else push([op[1]], () => (forChat(op[1]) as Entry[]).map((e) => e.lineKey));
      });
    };
    const head = (over: Record<string, unknown> = {}) => ({
      chatRoomId: 'room-1', msgId: 'm1', lineKey: 'a|m1', kind: 'image', fileName: 'IMG_1.jpg', senderName: 'Karin', size: 5 * MB, totalChunks: 100, ...over,
    });
    runScript('one file', [
      ['start', head(), T0], ['progress', 'a|m1', 42, T0 + 1000], ['progress', 'a|m1', 10, T0 + 2000], ['progress', 'a|m1', 150, T0 + 3000],
      ['progress', 'a|nope', 5, T0 + 3500], ['for', 'room-1'], ['for', 'room-2'], ['end', 'a|m1'], ['end', 'a|m1'], ['for', 'room-1'],
    ]);
    runScript('resend and second device', [
      ['start', head(), T0], ['progress', 'a|m1', 30, T0 + 10], ['start', head({ received: 5 }), T0 + 20], ['start', head({ received: 60 }), T0 + 30],
      ['start', head({ msgId: 'm2', lineKey: 'a|m2' }), T0 + 40], ['start', head({ lineKey: 'b|m1', received: 2 }), T0 + 50],
      ['for', 'room-1'], ['progress', 'b|m1', 70, T0 + 60], ['start', head({ lineKey: 'a|m1' }), T0 + 70], ['for', 'room-1'],
      ['start', head({ chatRoomId: 'room-2', lineKey: 'c|m1' }), T0 + 80], ['for', 'room-2'], ['for', 'room-1'],
    ]);
    runScript('odd numbers', [
      ['start', head({ received: NaN }), T0], ['progress', 'a|m1', 5, T0 + 1], ['start', head({ msgId: 'm2', lineKey: 'a|m2', totalChunks: 0, size: null }), T0 + 2],
      ['progress', 'a|m2', 3, T0 + 3], ['progress', 'a|m2', -1, T0 + 4], ['start', head({ msgId: 'm3', lineKey: 'a|m3', totalChunks: NaN, received: -5 }), T0 + 5],
      ['progress', 'a|m3', 4, T0 + 6], ['progress', 'a|m1', Infinity, T0 + 7], ['for', 'room-1'],
    ]);
    // Drawn sequences: a few chats, files and lines, every operation.
    for (let seed = 1; seed <= 24; seed++) {
      const r = draw(seed);
      const ops: Op[] = [];
      let now = T0;
      const rooms = ['room-1', 'room-2'];
      const msgs = ['m1', 'm2', 'm3'];
      const lines = ['a', 'b'];
      for (let i = 0; i < 30; i++) {
        now += [0, 1, 250, 20_000][r(4)];
        const msg = msgs[r(3)];
        const lineKey = `${lines[r(2)]}|${msg}`;
        const what = r(10);
        if (what < 3) {
          const over: Record<string, unknown> = { chatRoomId: rooms[r(2)], msgId: msg, lineKey, totalChunks: [100, 10, 0][r(3)] };
          const rec = r(4);
          if (rec < 3) over.received = [0, 7, 120][rec];
          ops.push(['start', head(over), now]);
        } else if (what < 7) ops.push(['progress', lineKey, [0, 3, 9, 50, 200, -2][r(6)], now]);
        else if (what < 8) ops.push(['end', lineKey]);
        else ops.push(['for', rooms[r(2)]]);
      }
      runScript(`drawn ${seed}`, ops);
    }
    return { description: 'The files on their way into a chat (4933d, card 0 0.134.8): incoming-transfers.ts.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`incoming-transfers: no step where ${what}`); };
  any('a voice note was named by its file', steps.some((s) => s.fn === 'kind' && s.ret === '"voice"'));
  any('a bubble stopped', steps.some((s) => s.fn === 'stalled' && s.ret === 'true'));
  any('the stopped text in bytes was chosen', steps.some((s) => s.fn === 'label' && s.calls.includes('"chat.transit.stalled"')));
  any('a second device merged into one bubble', steps.some((s) => s.fn === 'list.for' && s.ret === '["b|m1","a|m2"]'));
  if (steps.length < 1500) problems.push(`incoming-transfers: only ${steps.length} steps`);
  return problems;
}
