/**
 * The house call's screen-share gate (N2 follow-up 5202au; card 6 6.25):
 * written by the web app's own `space-call-manager.ts` — `startScreenShare`
 * of a running house call, with the account's level as `loadFskLevel` reads
 * it (the stricter of the stored level and the server's last answer).
 *
 * Every step records whether the capture was asked at all (a share is only
 * opened from FSK 16), the errors the call reported and its warnings. The
 * capture itself fails in the rig, so a step that passed the gate ends in
 * `screenshare_failed`.
 *
 * Since 5202au the level gate is the core's (`houseCallScreenShareAllowed`,
 * `core/src/cards/house/call_ring.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_call_gates.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const STORED: Scenario = {
  name: 'the stored level',
  steps: [null, 0, 6, 12, 14, 15, 16, 18, 21].map((level) => step('share', { level })),
};
const SERVER: Scenario = {
  name: 'the server answered lower',
  steps: [[18, 12], [18, 16], [16, 14], [21, 18], [12, 18]].map(([level, server]) => step('share', { level, server })),
};

export const SCENARIOS = [STORED, SERVER];

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const lock = await import('../../../src/app/lib/child-lock');
  const { SpaceCallManager } = await import('../../../src/app/lib/space-call-manager');
  const ls = globalThis.localStorage;
  const cls = SpaceCallManager as unknown as { isScreenShareSupported: () => boolean };
  const realSupported = cls.isScreenShareSupported;
  cls.isScreenShareSupported = () => true;
  const nav = globalThis.navigator as unknown as { mediaDevices?: unknown };
  const realDevices = nav.mediaDevices;
  let asked = 0;
  Object.defineProperty(nav, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia: async () => { asked++; throw new Error('rig: no screen'); } },
  });
  const realWarn = console.warn;
  const realError = console.error;
  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    if (st.op !== 'share') throw new Error(`house-call-gates vectors: no op ${st.op}`);
    const level = val(a.level);
    if (level === null || level === undefined) ls.removeItem('aregoland_fsk');
    else ls.setItem('aregoland_fsk', JSON.stringify({ level, verified: true, setAt: '2026-10-01T09:00:00.000Z' }));
    lock.resetServerAccountState();
    if (a.server !== undefined) lock.noteServerAccountState({ level: val(a.server) as number });
    const errors: string[] = [];
    const warns: string[] = [];
    console.warn = (...m: unknown[]) => { warns.push(String(m[0])); };
    console.error = () => {};
    asked = 0;
    const mgr = Object.create(SpaceCallManager.prototype) as Record<string, unknown>;
    // The running call as the machine would read it (`state`, `mode` are its getters).
    for (const [k, v] of Object.entries({
      state: 'active', mode: 'mesh', screenSharing: false, screenStream: null, livekit: null, myDeviceId: 'me',
      callbacks: { onError: (e: { code: string }) => errors.push(e.code), onScreenShareChange: () => {} },
    })) Object.defineProperty(mgr, k, { value: v, writable: true });
    try {
      await (mgr.startScreenShare as () => Promise<void>).call(mgr);
    } finally {
      console.warn = realWarn;
      console.error = realError;
    }
    return { ret: text({ level: lock.loadFskLevel(), asked: asked > 0, errors, warns }) };
  };
  const restore = () => {
    cls.isScreenShareSupported = realSupported;
    Object.defineProperty(nav, 'mediaDevices', { configurable: true, value: realDevices });
    lock.resetServerAccountState();
  };
  return { run, restore };
}

export async function build() {
  return withRig('house-call-gates-5202au', [], async (rig) => {
    const { run, restore } = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, async (st) => run(st));
      return {
        note: "Card 6 house call screen-share gate (5202au): startScreenShare of a running house call at a stored level and a lower server answer. Each step: the level loadFskLevel read, whether the capture was asked (only from FSK 16), the errors and warnings the call gave (the rig's capture always fails).",
        sources: ['src/app/lib/space-call-manager.ts'],
        scenarios: played,
      };
    } finally {
      restore();
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-call-gates', [
    ['a share was refused below 16', (s) => typeof s.ret === 'string' && s.ret.includes('"asked":false')],
    ['a share was asked from 16', (s) => typeof s.ret === 'string' && s.ret.includes('"asked":true')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
