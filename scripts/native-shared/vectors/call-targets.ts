/**
 * Which devices of a contact ring (4932d; `src/app/lib/call-targets.ts`,
 * 506/538o/635/1561/1650): `resolveCallTargets` (the narrow set — the
 * anchor, the proven part of the contact's shared list, the person's proven
 * devices, the guardian's live devices) and `resolveAllKnownRooms` (the wide
 * set — the raw roster and the full person index, claims included), each
 * device once, never an empty id or this device, each with its pair room.
 *
 * The two functions are cut from the file and run as they are; the lookups
 * of the other cards they ask (the delivery index, the person index, the
 * rosters, the guardian groups) stand in with each step's data (`world`),
 * and every lookup they made is recorded (`calls`). Replayed by the core in
 * `core/tests/vectors_call_targets.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/call-targets.ts';
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';

type World = {
  listed?: unknown[];
  index?: Record<string, string[]>;
  mains?: Record<string, unknown>;
  roster?: unknown[];
  full?: Record<string, Array<{ deviceId: unknown; isMain: unknown }>>;
  guardians?: Record<string, unknown[]>;
};

export async function build() {
  const env = installEnv('call-targets-4932d');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { deriveRoomId } = await import('../../../src/app/auth/share');
    let calls: unknown[] = [];
    let world: World = {};
    const scope: Record<string, unknown> = {
      deriveRoomId,
      deliveryContactDevices: (id: string) => { calls.push(['listed', id]); return world.listed ?? []; },
      buildDeliveryIndex: () => {
        calls.push(['index']);
        return {
          devicesOf: (id: string) => { calls.push(['devicesOf', id]); return world.index?.[id] ?? []; },
          isMain: (id: string) => { calls.push(['isMain', id]); return world.mains?.[id] ?? false; },
        };
      },
      getContactDevices: (id: string) => { calls.push(['roster', id]); return world.roster ?? []; },
      buildPersonIndex: (o: { provenOnly: boolean }) => {
        calls.push(['personIndex', o.provenOnly]);
        return { devicesOf: (id: string) => { calls.push(['fullOf', id]); return world.full?.[id] ?? []; } };
      },
      getGuardianTargetDeviceIds: (id: string) => { calls.push(['guardians', id]); return world.guardians?.[id] ?? []; },
      // 4932d: the adapter's question, cut from the file below.
      queryCard: core.queryCard, CoreCard: core.CoreCard,
    };
    const ask = cut(FILE, 'targetsAsk');
    if (ask.node) scope.targetsAsk = drive(ask.text, scope, { strict: true, name: FILE }).value;
    const collect = cut(FILE, 'collect');
    if (collect.node) scope.collect = drive(collect.text, scope, { strict: true, name: FILE }).value;
    const fn = (name: string) => {
      const c = cut(FILE, name);
      if (!c.node) throw new Error(`call-targets vectors: ${name} is gone`);
      return drive(c.text, scope, { strict: true, name: FILE }).value as (me: unknown, contact: unknown) => unknown;
    };
    const narrow = fn('resolveCallTargets');
    const wide = fn('resolveAllKnownRooms');
    const steps: Array<Record<string, unknown>> = [];
    const add = (name: string, w: World, me: unknown, contact: unknown) => {
      for (const [f, run] of [['narrow', narrow], ['wide', wide]] as const) {
        world = w;
        calls = [];
        let ret: string | null;
        try {
          ret = J(run(me, contact));
        } catch (e) {
          ret = `throws ${(e as Error).name}`;
        }
        steps.push({ name: `${f}: ${name}`, fn: f, args: { me: J(me), contact: J(contact) }, world: J(w), ret, calls: J(calls) });
      }
    };

    const C = 'c1c1c1c1c1c1c1c1c1c1c1c1';
    const C2 = 'c2c2c2c2c2c2c2c2c2c2c2c2';
    const C3 = '03c3c3c3c3c3c3c3c3c3c3c3';
    const G = 'g1g1g1g1g1g1g1g1g1g1g1g1';
    const X = 'ffffffffffffffffffffffff';
    add('only the anchor', {}, ME, C);
    add('a proven second device', { listed: [{ deviceId: C, isMain: true }, { deviceId: C2, isMain: false }] }, ME, C);
    add('the anchor listed as main', { listed: [{ deviceId: C, isMain: true }] }, ME, C);
    add('proven list with extras', { listed: [{ deviceId: C2, isMain: true, name: 'Tablet', at: 5 }] }, ME, C);
    add('person devices', { index: { [C]: [C2, C3] }, mains: { [C3]: true } }, ME, C);
    add('person devices and list overlap', { listed: [{ deviceId: C2, isMain: false }], index: { [C]: [C2, C3, C] }, mains: { [C2]: true } }, ME, C);
    add('my own device in the lists', { listed: [{ deviceId: ME, isMain: true }], index: { [C]: [ME] }, roster: [{ deviceId: ME }], full: { [C]: [{ deviceId: ME, isMain: true }] }, guardians: { [C]: [ME] } }, ME, C);
    add('empty ids', { listed: [{ deviceId: '', isMain: true }, { isMain: true }], index: { [C]: [''] }, roster: [{ deviceId: '' }, null, {}, { deviceId: 0 }], full: { [C]: [{ deviceId: '', isMain: true }] }, guardians: { [C]: ['', null] } }, ME, C);
    add('a guardian device', { guardians: { [C]: [G] } }, ME, C);
    add('a guardian that is the anchor', { guardians: { [C]: [C, G, G] } }, ME, C);
    add('a raw roster', { roster: [{ deviceId: C2, isMain: true }, { deviceId: C3, isMain: 'yes' }, { deviceId: X }] }, ME, C);
    add('a raw roster claiming a stranger', { roster: [{ deviceId: X, isMain: true }], listed: [] }, ME, C);
    add('a full person index', { full: { [C]: [{ deviceId: C2, isMain: true }, { deviceId: X, isMain: 1 }, { deviceId: C3, isMain: undefined }] } }, ME, C);
    add('everything', {
      listed: [{ deviceId: C2, isMain: true }], index: { [C]: [C3] }, mains: { [C3]: false },
      roster: [{ deviceId: X, isMain: true }, { deviceId: C2 }], full: { [C]: [{ deviceId: C3, isMain: false }, { deviceId: G, isMain: true }] },
      guardians: { [C]: [G] },
    }, ME, C);
    add('odd main marks', { listed: [{ deviceId: C2, isMain: 1 }, { deviceId: C3, isMain: null }, { deviceId: X }], mains: { [G]: 'x' }, index: { [C]: [G] } }, ME, C);
    add('a number id in the lists', { listed: [{ deviceId: 7, isMain: false }], index: { [C]: [7 as never] }, roster: [{ deviceId: 7 }], guardians: { [C]: [7] } }, ME, C);
    add('an object id', { listed: [{ deviceId: { a: 1 }, isMain: false }, { deviceId: { a: 1 }, isMain: false }] }, ME, C);
    add('room order: the contact sorts first', { listed: [{ deviceId: '0000', isMain: false }, { deviceId: 'zzzz', isMain: false }] }, ME, C3);
    add('room order: upper and lower case', { listed: [{ deviceId: 'B', isMain: false }, { deviceId: 'a', isMain: false }] }, 'M', 'Z');
    add('the anchor is me', { listed: [{ deviceId: C2, isMain: true }] }, ME, ME);
    add('an empty anchor', { listed: [{ deviceId: C2, isMain: true }], guardians: { '': [G] } }, ME, '');
    add('another contact\'s lists', { index: { [C2]: [C3] }, full: { [C2]: [{ deviceId: C3, isMain: true }] }, guardians: { [C2]: [G] } }, ME, C);
    add('many devices', { listed: Array.from({ length: 12 }, (_, i) => ({ deviceId: `d${String(i).padStart(2, '0')}`, isMain: i === 3 })), index: { [C]: Array.from({ length: 12 }, (_, i) => `d${String(11 - i).padStart(2, '0')}`) } }, ME, C);
    add('a non-string me', { listed: [{ deviceId: C2, isMain: true }] }, 5, C);

    return { note: 'which devices of a contact ring (4932d): each step one of the two sets over the lookups in `world`, its answer and every lookup made.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; ret: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-targets: no step where ${what}`); };
  any('a narrow set had more than the anchor', steps.some((s) => s.fn === 'narrow' && (s.ret ?? '').split('roomId').length > 2));
  any('a wide set had more than the anchor', steps.some((s) => s.fn === 'wide' && (s.ret ?? '').split('roomId').length > 2));
  any('a set was empty', steps.some((s) => s.ret === '[]'));
  if (steps.length < 40) problems.push(`call-targets: only ${steps.length} steps`);
  return problems;
}
