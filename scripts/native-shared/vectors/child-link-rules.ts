/**
 * The child link, the rules left on the web (cover 4456, piece 4456as; card 2
 * 2.5.8 — 1353d, 4351c, 2943 D14f), written by the web app's own code before
 * they ran on the core:
 *
 *   * the requests in the travelling shape, the pot id of anything the sync
 *     hands in, a request's last change as the pot's time;
 *   * the mirror's diff over several rounds (changed ones sent, gone ones
 *     removed, the texts to remember);
 *   * which copy wins against a sister device's;
 *   * the guardian of a request a pot id names, and whether it still stands;
 *   * the anchors due after 24 hours, never released for a guardian of the
 *     account;
 *   * the body of `POST /child-link` with and without the existing guardian's
 *     consent.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_child_link_rules.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const now = Date.UTC(2026, 10, 17, 8, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

export async function build() {
  const env = installEnv('child-link-rules-vectors-4456as');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const P = await import('../../../src/app/lib/child-link-pending');
    const Q = await import('../../../src/app/lib/child-link-requests');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const pending = (list: unknown) => raw('aregoland_child_link_pending', JSON.stringify(list));
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const T0 = iso(now - 60_000);
    const T1 = iso(now - 30_000);
    const OLD = iso(now - DAY - 1000);
    const key = { crv: 'P-256', kty: 'EC', x: 'kx', y: 'ky' };
    const req = (parent: string, ts: string, more: Record<string, unknown> = {}) => ({ childId: 'K1', parentId: parent, publicKeyJwk: key, signature: 'sig', timestamp: ts, ticket: 'tk', ...more });

    // ── The travelling shape ──
    pending([]);
    st({ op: 'travelling', label: 'none' }, () => P.travellingChildLinks());
    pending([req('G1', T0), null, { parentId: 'G2' }, { parentId: 5, timestamp: T0 }, { timestamp: T0 }, req('G3', 'kaputt'), 7, 'x', req('G4', T1, { declinedAt: now })]);
    st({ op: 'travelling', label: 'mixed shapes' }, () => P.travellingChildLinks());
    raw('aregoland_child_link_pending', '{"parentId":"G1"}');
    st({ op: 'travelling', label: 'no list' }, () => P.travellingChildLinks());
    raw('aregoland_child_link_pending', 'kaputt');
    st({ op: 'travelling', label: 'no JSON' }, () => P.travellingChildLinks());

    // ── The pot id and the pot's time ──
    const shapes: Array<[string, unknown]> = [
      ['a request', req('G1', T0)], ['null', null], ['no timestamp', { parentId: 'G1' }], ['a number parent', { parentId: 1, timestamp: T0 }],
      ['empty strings', { parentId: '', timestamp: '' }], ['a slash inside', { parentId: 'a/b', timestamp: 'c/d' }],
      ['a consent later', req('G1', T0, { consent: { guardianId: 'E', timestamp: T1 } })], ['declined later', req('G1', T0, { declinedAt: now + 5 })],
      ['released later', req('G1', T0, { anchorReleasedAt: now + 9 })], ['released as text', req('G1', T0, { anchorReleasedAt: T1 })],
      ['a broken timestamp', req('G1', 'kaputt')], ['all broken', { parentId: 'G1', timestamp: 'x', declinedAt: 'y', consent: { timestamp: 7 } }],
      ['a negative stamp', req('G1', 'kaputt', { declinedAt: -5 })], ['zero', req('G1', 'kaputt', { declinedAt: 0 })], ['a fraction', req('G1', 'kaputt', { declinedAt: 1.7 })],
      ['a consent that is no object', req('G1', T0, { consent: 'x' })], ['a boolean stamp', req('G1', 'kaputt', { declinedAt: true })],
      ['an early year', req('G1', '0001-01-01T00:00:00.000Z')], ['a date only', req('G1', '2026-11-17')],
    ];
    for (const [label, e] of shapes) {
      st({ op: 'potId', label, entry: e }, () => P.childLinkPotIdOf(e as never));
      st({ op: 'updatedAt', label, entry: e }, () => P.childLinkUpdatedAt(e as never));
    }

    // ── The mirror's diff ──
    let mirrored: Record<string, string> = {};
    const mirror = (label: string) => st({ op: 'mirror', label }, () => { const p = P.childLinkMirrorPlan(mirrored); mirrored = p.mirrored; return p; });
    pending([]);
    mirror('nothing');
    pending([req('G1', T0), req('G2', T0)]);
    mirror('two new');
    mirror('nothing changed');
    pending([req('G1', T0, { declinedAt: now }), req('G2', T0)]);
    mirror('one declined');
    pending([req('G2', T0), req('G3', T1)]);
    mirror('one gone, one new');
    pending([req('G2', T0), req('G2', T1), { parentId: 'G9' }]);
    mirror('the same guardian twice');
    pending([]);
    mirror('all gone');

    // ── Which copy wins ──
    pending([req('G1', T1, { consent: { guardianId: 'E', timestamp: T1 } }), req('G2', 'kaputt')]);
    const sisters: Array<[string, unknown]> = [
      ['null', null], ['no parent', { timestamp: T0 }], ['an empty parent', req('', T0)], ['no timestamp', { parentId: 'G1' }], ['an empty timestamp', req('G1', '')],
      ['a new guardian', req('G5', T0)], ['older than mine', req('G1', T0)], ['newer than mine', req('G1', iso(now))],
      ['the same, knows less', req('G1', T1)], ['the same, knows as much', req('G1', T1, { consent: { guardianId: 'E', timestamp: T1 } })],
      ['the same, declined since', req('G1', T1, { consent: { guardianId: 'E', timestamp: T1 }, declinedAt: now })],
      ['mine unreadable, any time', req('G2', T0)], ['mine unreadable, the same', req('G2', 'kaputt', { declinedAt: now })], ['both unreadable', req('G2', 'kaputt')],
      ['a number timestamp', { parentId: 'G1', timestamp: 5 }],
    ];
    for (const [label, e] of sisters) st({ op: 'adopts', label, entry: e }, () => P.childLinkAdopts(e as never));

    // ── The request a pot id names ──
    pending([req('G1', T0), req('G2', T1), { parentId: 'G3' }]);
    for (const id of [`G1/${T0}`, `G2/${T0}`, `G2/${T1}`, 'G3/undefined', '', 'G1', `G1/${T0}/`]) {
      st({ op: 'forgetParent', label: id || 'none', potId: id }, () => P.childLinkForgetParent(id));
      st({ op: 'holds', label: id || 'none', potId: id }, () => P.childLinkHolds(id));
    }

    // ── The anchors due ──
    const identity = (guardians: unknown) => raw('aregoland_identity', JSON.stringify({ deviceId: 'K1', displayName: 'Kind', guardians }));
    identity(['G1']);
    pending([req('G1', OLD), req('G2', OLD), req('G3', T0), req('G4', OLD, { anchorReleasedAt: now - 5 }), req('G5', 'kaputt'), { parentId: 'G6', timestamp: OLD, declinedAt: now }]);
    st({ op: 'revokes', label: 'one a guardian' }, () => P.childLinkAnchorRevokes());
    identity([]);
    st({ op: 'revokes', label: 'no guardians' }, () => P.childLinkAnchorRevokes());
    identity(['G2', 'G5', 'G6']);
    st({ op: 'revokes', label: 'three guardians' }, () => P.childLinkAnchorRevokes());
    pending([req('G3', T0)]);
    st({ op: 'revokes', label: 'nothing due' }, () => P.childLinkAnchorRevokes());
    pending([{ timestamp: OLD }]);
    st({ op: 'revokes', label: 'due without a guardian id' }, () => P.childLinkAnchorRevokes());

    // ── The body of /child-link ──
    const consent = { guardianId: 'E1', publicKeyJwk: { kty: 'EC', x: 'ex' }, signature: 'esig', timestamp: T1 };
    const incoming = (more: Record<string, unknown> = {}) => ({ childId: 'K1', parentId: 'G1', childPublicKeyJwk: key, signature: 'ksig', timestamp: T0, ticket: 'tk', receivedAt: now, ...more });
    const bodies: Array<[string, unknown, unknown]> = [
      ['plain', incoming(), key], ['with a consent', incoming({ consent }), key], ['a consent that is null', incoming({ consent: null }), key],
      ['no ticket', incoming({ ticket: undefined }), key], ['no own key', incoming(), undefined], ['a key that is null', incoming(), null],
      ['a consent without key', incoming({ consent: { guardianId: 'E1', signature: 'esig', timestamp: T1 } }), key], ['an empty consent', incoming({ consent: {} }), key],
      ['a consent that is text', incoming({ consent: 'ja' }), key],
    ];
    for (const [label, r, k] of bodies) {
      st({ op: 'body', label, req: JSON.parse(JSON.stringify(r)), key: k === undefined ? 'none' : k, me: 'G1', sig: 'gsig', ts: iso(now) }, () => Q.childLinkConfirmBody('G1', k as never, JSON.parse(JSON.stringify(r)), 'gsig', iso(now)));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "the child link rules left on the web (cover 4456, 4456as)", steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  const adopts = steps.filter((s) => s.op === 'adopts').map((s) => s.ret);
  if (!adopts.includes(true) || !adopts.includes(false)) problems.push('child-link-rules: a sister copy never both won and lost');
  const revokes = steps.filter((s) => s.op === 'revokes').flatMap((s) => (s.ret as Array<[string, boolean]>) ?? []);
  if (!revokes.some((r) => r[1]) || !revokes.some((r) => !r[1])) problems.push('child-link-rules: no anchor due both for a guardian and for another');
  if (!steps.some((s) => s.op === 'mirror' && ((s.ret as { removes?: string[] })?.removes?.length ?? 0) > 0)) problems.push('child-link-rules: the mirror never removed one');
  if (steps.some((s) => s.error)) problems.push('child-link-rules: a step threw');
  return problems;
}
