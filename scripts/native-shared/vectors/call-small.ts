/**
 * Small call rules (4932b; `src/app/lib/call-decline.ts`, 3483/4881, the
 * decline echo of `src/app/lib/p2p-manager.ts` `sendCallSignal`, 4881, and
 * `src/app/lib/callback-request.ts`, 1827): which signal is the callee's
 * decline, and one while this side still rings (every action, reason and
 * state, other shapes); when the decline's copies go; which outgoing call
 * signal ends a room's echo, starts one or leaves it (an offer, a decline
 * with and without a nonce, other signals) — through the real manager's
 * `sendCallSignal` without a line; and which requests to call back are still
 * open in a history (own and theirs, closed by the call lines of the right
 * direction, the latest of each, unclosed by other lines, odd field values)
 * and where „Um Rückruf bitten" stands (the last call line outgoing and
 * unanswered).
 *
 * Every step names its function (`fn`), its arguments (`args`, JSON text
 * each), what came out (`ret`, JSON text or `throws <name>`) and what the
 * manager did (`calls`). Replayed by the core in
 * `core/tests/vectors_call_small.rs`; written from HEAD's web files and
 * through the adapters over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('call-small-4932b');
  for (const k of ['log', 'debug', 'info'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const D = await import('../../../src/app/lib/call-decline');
    const C = await import('../../../src/app/lib/callback-request');
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];
    let calls: unknown[] = [];
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      calls = [];
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, J(v)])), ret, calls: J(calls) });
    };

    // ── the decline ───────────────────────────────────────────────────────
    const actions: unknown[] = ['hangup', 'offer', 'answer', 'ice', 'reoffer', 'Hangup', 'hangup ', '', undefined, null, 1];
    const reasons: unknown[] = ['rejected', 'busy', 'timeout', 'Rejected', '', undefined, null, true];
    const states: unknown[] = ['ringing', 'incoming', 'connecting', 'active', 'ended', 'idle', 'Ringing', '', undefined];
    for (const action of actions) {
      for (const reason of reasons) {
        const signal = { action, reason };
        await add(`decline: ${J(action)} ${J(reason)}`, 'decline', { signal }, () => D.isDeclineSignal(signal as never));
      }
    }
    for (const action of ['hangup', 'offer', undefined]) {
      for (const reason of ['rejected', 'busy', undefined]) {
        for (const state of states) {
          const signal = { action, reason };
          await add(`decline of ringing: ${J(action)} ${J(reason)} ${J(state)}`, 'declineOfRinging', { signal, state }, () => D.isDeclineOfRinging(signal as never, state as never));
        }
      }
    }
    await add('decline of ringing: a full signal', 'declineOfRinging', { signal: { _t: 'call', action: 'hangup', reason: 'rejected', callType: 'video', nonce: 'n1' }, state: 'ringing' },
      () => D.isDeclineOfRinging({ _t: 'call', action: 'hangup', reason: 'rejected', callType: 'video', nonce: 'n1' } as never, 'ringing'));

    // ── the echo ──────────────────────────────────────────────────────────
    await add('echo: the copies of a decline', 'echoMs', {}, () => {
      const at: number[] = [];
      const sent: unknown[] = [];
      const echo = new D.DeclineEcho((room, s) => { sent.push([room, s.nonce ?? null]); }, (fn, ms) => { at.push(ms); return { fn } as never; }, () => undefined);
      echo.start('r', { action: 'hangup', reason: 'rejected', nonce: 'n' } as never);
      return at;
    });
    const sends: Array<[string, Record<string, unknown>]> = [
      ['an offer', { _t: 'call', action: 'offer', callType: 'audio', sdp: 'v=0' }],
      ['an offer with a nonce', { _t: 'call', action: 'offer', callType: 'audio', nonce: 'n0' }],
      ['an offer that also says rejected', { _t: 'call', action: 'offer', reason: 'rejected' }],
      ['a decline', { _t: 'call', action: 'hangup', callType: 'audio', reason: 'rejected' }],
      ['a decline copy', { _t: 'call', action: 'hangup', callType: 'audio', reason: 'rejected', nonce: 'n1' }],
      ['a decline with an empty nonce', { _t: 'call', action: 'hangup', reason: 'rejected', nonce: '' }],
      ['a decline with a null nonce', { _t: 'call', action: 'hangup', reason: 'rejected', nonce: null }],
      ['a decline with a number nonce', { _t: 'call', action: 'hangup', reason: 'rejected', nonce: 7 }],
      ['a plain hangup', { _t: 'call', action: 'hangup', callType: 'audio' }],
      ['a busy hangup', { _t: 'call', action: 'hangup', reason: 'busy' }],
      ['an answer', { _t: 'call', action: 'answer', sdp: 'v=0' }],
      ['a candidate', { _t: 'call', action: 'ice', candidate: { candidate: 'c' } }],
      ['a reoffer', { _t: 'call', action: 'reoffer' }],
      ['no action', { _t: 'call', reason: 'rejected' }],
    ];
    for (const [name, signal] of sends) {
      await add(`send echo: ${name}`, 'sendEcho', { signal }, async () => {
        const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
        m.conns = new Map();
        m.declineEcho = {
          stop: (room: string) => { calls.push(['stop', room]); },
          start: (room: string, s: { nonce?: unknown }) => { calls.push(['start', room, typeof s.nonce === 'string' && s.nonce.length > 0]); },
        };
        m.noteCallSendHeld = () => { calls.push(['held']); };
        const s = { ...signal };
        const sent = await (m.sendCallSignal as (r: string, s: unknown) => Promise<boolean>).call(m, 'room-1', s);
        return { sent, nonceKept: signal.nonce === undefined ? null : s.nonce === signal.nonce };
      });
    }

    // ── the open requests to call back ────────────────────────────────────
    let n = 0;
    const msg = (o: Record<string, unknown>) => ({ id: `m${++n}`, text: 'Hallo', sender: 'me', timestamp: '10:00', ...o });
    const reqMine = () => msg({ text: 'Bitte um Rückruf', callbackRequest: true });
    const reqTheirs = () => msg({ text: 'Bitte um Rückruf', sender: 'them', callbackRequest: true });
    const call = (dir: unknown, dur?: unknown, sender = 'me') => msg({ type: 'call', text: 'Anruf', callDirection: dir, callType: 'audio', sender, ...(dur === undefined ? {} : { callDurationSeconds: dur }) });
    const text = (sender = 'me') => msg({ sender });
    const histories: Array<[string, unknown[]]> = [
      ['empty', []],
      ['only texts', [text(), text('them')]],
      ['mine open', [text(), reqMine()]],
      ['theirs open', [reqTheirs(), text('them')]],
      ['both open', [reqMine(), reqTheirs()]],
      ['mine closed by incoming', [reqMine(), call('incoming', 30, 'them')]],
      ['mine closed by missed', [reqMine(), call('missed', null, 'them')]],
      ['mine not closed by outgoing', [reqMine(), call('outgoing', 12)]],
      ['theirs closed by outgoing', [reqTheirs(), call('outgoing', 12)]],
      ['theirs not closed by incoming', [reqTheirs(), call('incoming', 4, 'them')]],
      ['theirs not closed by missed', [reqTheirs(), call('missed')]],
      ['a call before the request', [call('incoming', 3, 'them'), reqMine(), call('outgoing'), reqTheirs()]],
      ['the latest of two own', [reqMine(), text(), reqMine()]],
      ['an older own closed, a newer open', [reqMine(), call('missed'), reqMine()]],
      ['a newer own closed', [reqMine(), reqMine(), call('incoming', 1)]],
      ['both closed', [reqMine(), reqTheirs(), call('incoming', 2), call('outgoing', 5)]],
      ['closed then reopened each', [reqTheirs(), call('outgoing', 2), reqTheirs(), reqMine(), call('missed'), reqMine()]],
      ['call without type', [reqMine(), msg({ callDirection: 'incoming' })]],
      ['type call, odd direction', [reqMine(), reqTheirs(), call('Incoming'), call(''), call(undefined)]],
      ['request flag false', [msg({ callbackRequest: false })]],
      ['request flag 1', [msg({ callbackRequest: 1 }), msg({ sender: 'them', callbackRequest: 'ja' })]],
      ['request flag 0 and empty', [msg({ callbackRequest: 0 }), msg({ sender: 'them', callbackRequest: '' })]],
      ['request flag null', [msg({ callbackRequest: null })]],
      ['request of another sender', [msg({ sender: 'system', callbackRequest: true }), msg({ sender: 'Me', callbackRequest: true })]],
      ['a request that is a call line', [msg({ type: 'call', callDirection: 'incoming', callbackRequest: true })]],
      ['a request call line of theirs', [reqMine(), msg({ type: 'call', callDirection: 'outgoing', sender: 'them', callbackRequest: true })]],
      ['many texts after', [reqMine(), ...Array.from({ length: 20 }, () => text('them'))]],
      ['number ids', [{ ...reqMine(), id: 7 }, { ...reqTheirs(), id: 8 }]],
      ['last call outgoing unanswered', [text(), call('outgoing')]],
      ['last call outgoing answered', [call('outgoing', 42)]],
      ['last call outgoing duration 0', [call('outgoing', 0)]],
      ['last call outgoing duration null', [call('outgoing', null)]],
      ['last call incoming', [call('outgoing'), call('incoming', 3, 'them')]],
      ['last call missed', [call('outgoing'), call('missed')]],
      ['last call outgoing, texts after', [call('outgoing'), text(), reqMine()]],
      ['an unanswered call, then an answered', [call('outgoing'), call('outgoing', 9)]],
      ['an answered call, then an unanswered', [call('outgoing', 9), call('outgoing')]],
      ['last call odd duration', [call('outgoing', 'x')]],
      ['last call duration false', [call('outgoing', false)]],
      ['a call line without id', [{ type: 'call', callDirection: 'outgoing', sender: 'me' }]],
    ];
    for (const [name, history] of histories) {
      await add(`callbacks: ${name}`, 'callbacks', { history }, () => C.openCallbacks(history as never));
      await add(`unanswered: ${name}`, 'unanswered', { history }, () => C.unansweredLastCallId(history as never));
      const ids = [...new Set((history as Array<{ id?: unknown }>).map((m) => m.id)), 'nope'];
      for (const id of ids) await add(`is open: ${name} ${J(id)}`, 'isOpen', { history, id }, () => C.isOpenCallback(history as never, id as never));
    }
    await add('callbacks: a null row', 'callbacks', { history: [reqMine(), null] }, () => C.openCallbacks([reqMine(), null] as never));
    await add('unanswered: a null row', 'unanswered', { history: [null] }, () => C.unansweredLastCallId([null] as never));

    return { note: 'small call rules (4932b): each step one function with its arguments, its answer and what the manager did.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; ret: string | null; calls: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-small: no step where ${what}`); };
  any('a decline was found', steps.some((s) => s.fn === 'decline' && s.ret === 'true'));
  any('a decline of ringing was found', steps.some((s) => s.fn === 'declineOfRinging' && s.ret === 'true'));
  any('an echo started', steps.some((s) => s.fn === 'sendEcho' && (s.calls ?? '').includes('"start"')));
  any('an echo stopped', steps.some((s) => s.fn === 'sendEcho' && (s.calls ?? '').includes('"stop"')));
  any('a request was open', steps.some((s) => s.fn === 'callbacks' && s.ret !== '{"mine":null,"theirs":null}' && !(s.ret ?? '').startsWith('throws')));
  any('an unanswered call was found', steps.some((s) => s.fn === 'unanswered' && s.ret !== 'null' && !(s.ret ?? '').startsWith('throws')));
  if (steps.length < 200) problems.push(`call-small: only ${steps.length} steps`);
  return problems;
}
