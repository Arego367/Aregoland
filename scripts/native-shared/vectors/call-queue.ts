/**
 * The outgoing call-signal queue of a 1:1 call (4932s; `src/app/lib/call-manager.ts`,
 * 538af/750/4880/4963): signals go in order, the head stays when the line
 * refuses it, one flush at a time, the flush again after 400 ms while the
 * call is neither idle nor ended; the held offer or answer and the own
 * candidates once more, each only when not queued yet; and which list keeps
 * an own candidate (ringing — the ringing list; after it the caller's at most
 * 64 there, the callee's at most 64 in the answer's).
 *
 * The methods are cut from the file and run as they are on a stand-in
 * manager (sends that answer as each scenario says, a stand-in timer); the
 * candidates go through the cut `setupPcCallbacks` on a fake peer
 * connection. Every step is one scenario of operations; after each the
 * calls made (`trace`). Replayed by the core in
 * `core/tests/vectors_call_queue.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/call-manager.ts';
type Op = unknown[];
type Sig = { id: string };

export async function build() {
  const env = installEnv('call-queue-4932s');
  for (const k of ['log', 'debug', 'info', 'warn'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let log: unknown[] = [];
    let timers: Array<() => void> = [];
    class FakeStream { constructor(public t: unknown[] = []) {} getTracks() { return this.t; } addTrack() {} }
    const scope: Record<string, unknown> = {
      setTimeout: (f: () => void, ms: number) => { log.push(['timer', ms]); timers.push(f); return timers.length; },
      clearTimeout: (h: number) => { log.push(['clearTimer']); timers[h - 1] = () => {}; },
      MediaStream: FakeStream,
      logCallDiag: () => {},
      // 5950: an own candidate before the offer waits in its own list (not a queue decision).
      holdIce: (l: unknown[], c: unknown) => { l.push(c); },
      tallyCandidate: () => false,
      lineSecured: () => false,
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // 5984h: the call's own gates, as the manager imports them.
      ...(await import('../../../src/app/lib/call-care')),
    };
    const ask = cut(FILE, 'queueAsk');
    if (ask.node) scope.queueAsk = drive(ask.text, scope, { strict: true, name: FILE }).value;
    const method = (n: string, optional = false) => {
      const m = cut(FILE, n);
      if (!m.node) { if (optional) return null; throw new Error(`call-queue vectors: ${n} is gone`); }
      return drive(m.text, scope, { strict: true, name: FILE }).value;
    };
    const names = ['enqueueSignal', 'flushOutgoing', 'clearOutgoing', 'resendOfferNow', 'resendAnswerNow', 'resendOwnIceNow', 'setupPcCallbacks'];
    const methods: Record<string, unknown> = Object.fromEntries(names.map((n) => [n, method(n)]));
    const held = method('resendHeld', true);
    if (held) methods.resendHeld = held;

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, ops: Op[]) => {
      const sigs = new Map<string, Sig>();
      const sig = (id: string) => { if (!sigs.has(id)) sigs.set(id, { id }); return sigs.get(id)!; };
      let answers: Array<boolean | 'hold'> = [];
      const pending: Array<(ok: boolean) => void> = [];
      let state = 'ringing';
      let caller = true;
      timers = [];
      const self: Record<string, unknown> = {
        outgoing: [] as Sig[], flushing: false, flushTimer: null,
        sendSignal: async (s: Sig) => {
          log.push(['send', s.id]);
          const a = answers.length ? answers.shift()! : true;
          if (a === 'hold') return new Promise<boolean>((r) => pending.push(r));
          return a;
        },
        offerSignal: null as Sig | null, answerSignal: null as Sig | null, ringingIce: [] as Sig[], answerIce: [] as Sig[], iceBeforeOffer: [] as Sig[],
        getState: () => state, getCallType: () => 'audio', machine: { read: () => ({ isCaller: caller }) },
        iceTally: { local: {}, remote: {}, turn: false }, timers: new Map(),
        act: () => ({ cmds: [], runs: [] }), emitStreams: () => {}, emitScreen: () => {}, lookForDirect: async () => {},
      };
      for (const [n, f] of Object.entries(methods)) self[n] = f;
      const pc: Record<string, unknown> = { getConfiguration: () => ({ iceServers: [] }), connectionState: 'new', iceConnectionState: 'new' };
      const trace: unknown[] = [];
      const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
      const ids = (l: Sig[]) => l.map((s) => s.id);
      for (const op of ops) {
        log = [];
        const [k, ...a] = op as [string, ...unknown[]];
        if (k === 'answers') answers = [...(a[0] as Array<boolean | 'hold'>)];
        else if (k === 'noSend') self.sendSignal = null;
        else if (k === 'canSend') self.sendSignal = async (s: Sig) => { log.push(['send', s.id]); return true; };
        else if (k === 'enqueue') (self.enqueueSignal as (s: Sig) => void).call(self, sig(a[0] as string));
        else if (k === 'resolve') { const r = pending.shift(); r?.(a[0] as boolean); }
        else if (k === 'tick') { const due = timers; timers = []; due.forEach((f) => f()); }
        else if (k === 'state') state = a[0] as string;
        else if (k === 'callee') caller = false;
        else if (k === 'clear') (self.clearOutgoing as () => void).call(self);
        else if (k === 'offer') self.offerSignal = a[0] === null ? null : sig(a[0] as string);
        else if (k === 'answer') self.answerSignal = a[0] === null ? null : sig(a[0] as string);
        else if (k === 'ringingIce') self.ringingIce = (a[0] as string[]).map(sig);
        else if (k === 'answerIce') self.answerIce = (a[0] as string[]).map(sig);
        else if (k === 'queued') self.outgoing = (a[0] as string[]).map(sig);
        else if (k === 'resendOffer' || k === 'resendAnswer' || k === 'resendOwnIce') {
          const m = { resendOffer: 'resendOfferNow', resendAnswer: 'resendAnswerNow', resendOwnIce: 'resendOwnIceNow' }[k];
          self.flushing = true; // the resends are read on the queue alone
          (self[m] as () => void).call(self);
          self.flushing = false;
        }
        else if (k === 'pcUp') (self.setupPcCallbacks as (p: unknown) => void).call(self, pc);
        else if (k === 'candidate') {
          self.flushing = true;
          (pc.onicecandidate as (e: unknown) => void)({ candidate: { type: 'host', protocol: 'udp', candidate: `c ${a[0]}`, toJSON: () => ({ candidate: `c ${a[0]}` }) } });
          self.flushing = false;
        }
        else if (k === 'fill') { const l = self[a[0] as string] as Sig[]; for (let i = 0; i < (a[1] as number); i++) l.push(sig(`${a[0]}${i}`)); }
        else throw new Error(`op ${k}`);
        await flush();
        trace.push({ op, calls: log, queued: ids(self.outgoing as Sig[]), ringingIce: (self.ringingIce as Sig[]).length, answerIce: (self.answerIce as Sig[]).length, flushing: self.flushing });
      }
      steps.push({ name, ops: J(ops), trace: J(trace) });
    };

    // ── the flush ───────────────────────────────────────────────────────────
    await add('in order, all taken', [['enqueue', 'a'], ['enqueue', 'b']]);
    await add('the head refused, kept, again after 400 ms', [['answers', [false]], ['enqueue', 'a'], ['enqueue', 'b'], ['tick']]);
    await add('refused twice, then taken', [['answers', [false, false]], ['enqueue', 'a'], ['tick'], ['tick']]);
    await add('refused while ended: no retry', [['answers', [false]], ['state', 'ended'], ['enqueue', 'a'], ['tick']]);
    await add('refused while idle: no retry', [['answers', [false]], ['state', 'idle'], ['enqueue', 'a']]);
    await add('refused while active: retry', [['answers', [false]], ['state', 'active'], ['enqueue', 'a']]);
    await add('one flush at a time', [['answers', ['hold']], ['enqueue', 'a'], ['enqueue', 'b'], ['enqueue', 'c'], ['resolve', true]]);
    await add('a held send refused', [['answers', ['hold']], ['enqueue', 'a'], ['enqueue', 'b'], ['resolve', false], ['tick']]);
    await add('no line to send on yet', [['noSend'], ['enqueue', 'a'], ['enqueue', 'b'], ['canSend'], ['enqueue', 'c']]);
    await add('cleared while a retry waits', [['answers', [false]], ['enqueue', 'a'], ['clear'], ['tick']]);
    await add('a retry pending, then a new signal', [['answers', [false, true, true]], ['enqueue', 'a'], ['enqueue', 'b'], ['tick']]);

    // ── the resends ─────────────────────────────────────────────────────────
    await add('offer resend, nothing queued', [['offer', 'o'], ['ringingIce', ['i1', 'i2']], ['resendOffer']]);
    await add('offer resend, offer and one candidate queued', [['offer', 'o'], ['ringingIce', ['i1', 'i2']], ['queued', ['o', 'i2']], ['resendOffer']]);
    await add('offer resend without an offer', [['offer', null], ['ringingIce', ['i1']], ['resendOffer']]);
    await add('answer resend', [['answer', 'w'], ['answerIce', ['j1', 'j2', 'j3']], ['queued', ['j2']], ['resendAnswer']]);
    await add('answer resend without an answer', [['answer', null], ['answerIce', ['j1']], ['resendAnswer']]);
    await add('own candidates once more', [['ringingIce', ['i1', 'i2', 'i3']], ['queued', ['i1']], ['resendOwnIce']]);
    await add('own candidates, none', [['resendOwnIce']]);

    // ── which list keeps an own candidate ───────────────────────────────────
    await add('ringing: the ringing list, without a cap', [['pcUp'], ['offer', 'o'], ['fill', 'ringingIce', 70], ['candidate', 'r1']]);
    await add('caller after the ring: ringing list up to 64', [['pcUp'], ['offer', 'o'], ['state', 'connecting'], ['fill', 'ringingIce', 62], ['candidate', 'c1'], ['candidate', 'c2'], ['candidate', 'c3']]);
    await add('callee: the answer list up to 64', [['pcUp'], ['callee'], ['state', 'incoming'], ['fill', 'answerIce', 63], ['candidate', 'a1'], ['candidate', 'a2']]);
    await add('callee active', [['pcUp'], ['callee'], ['state', 'active'], ['candidate', 'a1']]);

    return { note: 'the outgoing call-signal queue (4932s): each step one scenario, after each operation the calls made and the queue.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ trace: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-queue: no step where ${what}`); };
  any('a retry was timed', steps.some((s) => (s.trace ?? '').includes('"timer",400')));
  any('a send went', steps.some((s) => (s.trace ?? '').includes('"send"')));
  if (steps.length < 20) problems.push(`call-queue: only ${steps.length} steps`);
  return problems;
}
