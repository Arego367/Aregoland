/**
 * Notices and echo vectors (cover 4458, piece 4458h), written by the web
 * app's own code before it ran on the core:
 *
 *   * the withdrawal echo (`withdrawal-echo.ts`, card 0 0.1.68, 2076): the
 *     snapshots read raw, a new one replacing the older one of the same
 *     object, which are shown with their state, which are kept or dropped
 *     (delivered, or unknown past the 60 s grace), the next moment the answer
 *     changes, where a withdrawn free task stands;
 *   * the forced AL-ID notice (`al-id-forced-notice.ts`, card 2 2.1.19,
 *     1094b/d, 1099d, 1100m, 1153): the account's and each house's, the same
 *     notice keeping its seen mark, the event only when something is new,
 *     the pending one, dismissed, a closed house's notice gone;
 *   * the contact-added notice (`contact-added-notice.ts`, card 4, 3328,
 *     3347i): own peers, the claim at a frame's start, the one announcement
 *     per person and session, the reset.
 *
 * After every step: the answer, the events, the stores. A step records what
 * the adapter hands the core from other cards (`facts`): each echo's state
 * as the sending ledger reads it, whether a device is an own identity's, the
 * account roster, whether the person is a contact here. Built in a process
 * of its own (`isolated.ts`); the committed file is the web app's behaviour
 * from before the switch (`core/tests/vectors_people_notices.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 18, 9, 0, 0);

export async function build() {
  const env = installEnv('people-notices-vectors-4458h');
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
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const E = await import('../../../src/app/lib/withdrawal-echo');
    const F = await import('../../../src/app/lib/al-id-forced-notice');
    const N = await import('../../../src/app/lib/contact-added-notice');
    const SR = await import('../../../src/app/lib/sending-read');
    const Q = await import('../../../src/app/lib/delivery-queue');
    const HI = await import('../../../src/app/lib/identities/haus-identity');
    const AD = await import('../../../src/app/lib/account-devices');
    const IC = await import('../../../src/app/lib/identities/identity-contacts');
    const CT = await import('../../../src/app/auth/contacts');
    localStorage.clear();
    const events: unknown[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = { echo: 'aregoland_withdrawal_echo', forced: 'aregoland_al_id_forced', spaces: 'aregoland_space_al_id_forced' } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: unknown) => st({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value) }, () => {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });

    // ── The withdrawal echo ──
    const load = () => st({ op: 'echoLoad' }, () => E.loadWithdrawalEchoes());
    const shown = (label: string) => st({ op: 'echoShown', label }, () => E.readShownEchoes(now));
    for (const shape of [null, 'kaputt', '{}', JSON.stringify([null, 5, { id: 'x' }, { id: 'a', title: 'T', at: 1, object: 'event' }, { id: 'b', title: 'T', at: '1', object: 'task' }, { id: 'c', title: 'T', at: 2, object: 'other' }, { id: 'd', title: 7, at: 2, object: 'task-list' }])]) {
      raw(KEYS.echo, shape);
      load();
    }
    raw(KEYS.echo, null);
    const note = (echo: Record<string, unknown>) => st({ op: 'echoNote', echo }, () => E.noteWithdrawalEcho(echo as never));
    note({ object: 'event', id: 'e1', title: 'Fest', at: now, date: '2026-11-20', startTime: '10:00', duration: 60, cancel: { eventId: 'e1', origin: 'deleted', deletedAt: '2026-11-18T09:00:00.000Z' } });
    note({ object: 'task', id: 't1', title: 'Aufgabe', at: now, recurring: false, msg: { type: 'task_invite_revoke', taskId: 't1' } });
    note({ object: 'task-list', id: 'l1', title: 'Liste', at: now - 120_000, msg: { type: 'task_list_invite_revoke', listId: 'l1' } });
    note({ object: 'event', id: 'e1', title: 'Fest (neu)', at: now, date: '2026-11-21', startTime: '11:00', duration: 30, cancel: { eventId: 'e1', origin: 'deleted', deletedAt: '2026-11-18T09:00:00.000Z' } });
    note({ object: 'task', id: 'e1', title: 'Gleiche Id, andere Art', at: now, recurring: true, msg: { type: 'task_invite_revoke', taskId: 'e1' } });
    st({ op: 'enqueue', label: 'the cancellation of e1 is on its way' }, () => Q.enqueueOrder('calendar', 'calendar-revoke', 'P2', 'ob-e1', { kind: 'invite_cancel', eventId: 'e1' }, 0));
    shown('e1 in delivery, t1 within the grace, l1 past it');
    clock(30_000);
    shown('half a minute later');
    clock(40_000);
    shown('the grace ran out');
    load();
    raw(KEYS.echo, 'kaputt');
    shown('a broken store');
    raw(KEYS.echo, null);
    shown('nothing stored');
    const stands = (echo: Record<string, unknown>, day: string, today: string, live?: string[]) => st({ op: 'stands', echo, day, today, live: live ?? null }, () => E.withdrawnFreeTaskStandsOn(echo as never, day, today, live ? new Set(live) : undefined));
    for (const e of [{ recurring: false }, { recurring: false, dueDate: '2026-11-17' }, { recurring: false, dueDate: '2026-11-18' }, { recurring: false, dueDate: '2026-11-20' }, { recurring: true }, { recurring: false, listId: 'L1' }, { recurring: false, listId: 'L2', dueDate: '2026-11-20' }]) {
      for (const [day, today] of [['2026-11-18', '2026-11-18'], ['2026-11-20', '2026-11-18'], ['2026-11-17', '2026-11-18']]) {
        stands(e, day, today);
        stands(e, day, today, ['L1']);
      }
    }

    // ── The forced AL-ID notice ──
    const fload = (label: string) => st({ op: 'forcedPending', label }, () => F.loadPendingForcedAlIdNotice());
    const fnote = (label: string, rawN: unknown, alId?: string | null) => st({ op: 'forcedNote', label, raw: rawN, alId: alId ?? null }, () => F.noteForcedAlIdNotice(rawN, alId));
    fload('nothing');
    for (const bad of [null, 'x', {}, { word: '' , at: 'x' }, { word: 'FUCK' }, { word: 5, at: '2026-11-18T08:00:00.000Z' }, { word: 'FUCK', at: '' }]) fnote('refused', bad);
    fnote('a blocked word', { word: 'FUCK', at: '2026-11-18T08:00:00.000Z', lang: 'en', meaning: 'ein Schimpfwort', note: 7, extra: 1 }, 'AL-NEU1');
    fload('it is pending');
    fnote('the same again keeps it pending', { word: 'FUCK', at: '2026-11-18T08:00:00.000Z', lang: 'en' }, 'AL-NEU2');
    st({ op: 'forcedDismiss' }, () => F.dismissForcedAlIdNotice());
    fload('dismissed');
    fnote('the same after dismissing: no event, stays seen', { word: 'FUCK', at: '2026-11-18T08:00:00.000Z', kind: 'reserved' }, null);
    fload('still dismissed');
    fnote('a new one', { word: 'AREGO', at: '2026-11-19T08:00:00.000Z', kind: 'reserved', note: 'geschützt', lang: '' }, 'AL-NEU3');
    fload('the new one');
    fnote('assigned is no account kind', { word: 'X', at: '2026-11-20T08:00:00.000Z', kind: 'assigned' });
    raw(KEYS.forced, JSON.stringify({ at: 'x' }));
    fload('a stored one without a word');
    st({ op: 'forcedDismiss', label: 'nothing readable to dismiss' }, () => F.dismissForcedAlIdNotice());
    raw(KEYS.forced, 'kaputt');
    fload('a broken store');
    const snote = (label: string, spaceId: string, name: string | undefined, rawN: unknown, alId?: string) => st({ op: 'spaceNote', label, spaceId, name: name ?? null, raw: rawN, alId: alId ?? null }, () => F.noteForcedSpaceAlIdNotice(spaceId, name, rawN, alId));
    const sload = (label: string) => st({ op: 'spacePending', label }, () => F.loadPendingForcedSpaceAlIdNotice());
    sload('nothing');
    snote('no house', '', 'Haus', { word: 'X', at: 'a' });
    snote('no word', 'S1', 'Haus', { at: '2026-11-18T08:00:00.000Z' });
    snote('assigned needs no word', 'S1', 'Schule', { at: '2026-11-18T08:00:00.000Z', kind: 'assigned' }, 'AL-H-1');
    snote('a blocked word for S2', 'S2', undefined, { word: 'FUCK', at: '2026-11-18T08:00:00.000Z', meaning: 'm', note: '' });
    sload('the first pending');
    st({ op: 'spaceDismiss', spaceId: 'S1' }, () => F.dismissForcedSpaceAlIdNotice('S1'));
    sload('the second after the first');
    snote('S1 again: no event, stays seen', 'S1', 'Schule neu', { at: '2026-11-18T08:00:00.000Z', kind: 'assigned' }, 'AL-H-2');
    st({ op: 'spaceDismiss', label: 'unknown house', spaceId: 'S9' }, () => F.dismissForcedSpaceAlIdNotice('S9'));
    st({ op: 'spaceForget', spaceId: 'S2' }, () => F.forgetForcedSpaceAlIdNotice('S2'));
    st({ op: 'spaceForget', label: 'unknown', spaceId: 'S9' }, () => F.forgetForcedSpaceAlIdNotice('S9'));
    st({ op: 'spaceForget', label: 'a prototype name', spaceId: 'toString' }, () => F.forgetForcedSpaceAlIdNotice('toString'));
    st({ op: 'spaceForget', label: 'empty', spaceId: '' }, () => F.forgetForcedSpaceAlIdNotice(''));
    sload('only S1, seen');
    raw(KEYS.spaces, '[1]');
    sload('a list is no store');
    snote('over a broken store', 'S3', 'Neu', { word: 'W', at: '2026-11-18T08:00:00.000Z' });

    // ── The contact-added notice ──
    raw('aregoland_identity', { deviceId: 'ME', displayName: 'Ich', publicKeyJwk: {}, privateKeyJwk: {}, is_child: false, guardians: [] });
    raw('aregoland_contacts', [{ deviceId: 'A1', displayName: 'Anna', publicKeyJwk: { kty: 'EC' }, addedAt: '2026-11-01T08:00:00.000Z' }]);
    for (const id of ['', 'ME', 'A1', 'B1']) st({ op: 'ownPeer', deviceId: id }, () => N.isOwnContactPeer(id));
    const claim = (id: string, further?: string) => st({ op: 'claim', deviceId: id, furtherId: further ?? null }, () => N.claimContactAddedNotice(id, further));
    const show = (id: string, further?: string) => st({ op: 'show', deviceId: id, furtherId: further ?? null }, () => {
      const toasts: unknown[] = [];
      N.showContactAddedNotice(id, `Name ${id}`, (t) => toasts.push(t ? { text: t.text, type: t.type } : null), { systemNotification: false, furtherId: further });
      return toasts;
    });
    claim('A1');
    claim('ME');
    claim('');
    claim('B1');
    show('B1');
    show('B1');
    claim('B1');
    show('B1');
    claim('B1', 'IDX');
    show('B1', 'IDX');
    show('B1', 'IDX');
    st({ op: 'reset' }, () => N.resetContactAddedNoticeClaims());
    show('B1');

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // What the adapter hands the core from other cards, before the step.
      if (step.op === 'echoShown') {
        step.facts = { states: E.loadWithdrawalEchoes().map((e) => SR.readWithdrawalState(e.object, e.id, now)) };
      }
      if (step.op === 'ownPeer' || step.op === 'claim') {
        const id = step.deviceId as string;
        step.facts = {
          identity: !!HI.ownIdentityForDevice(id), identityDevice: HI.isOwnIdentityDevice(id), roster: AD.getAccountRoster().map((d) => d?.deviceId ?? null),
          known: step.furtherId ? !!IC.findIdentityContact(step.furtherId as string, id) : CT.loadContacts().some((c) => c.deviceId === id),
        };
      }
      events.length = 0;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      await Promise.resolve();
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, events: [...events], stores });
    }
    localStorage.clear();
    N.resetContactAddedNoticeClaims();
    return { about: 'notices and echo: the withdrawal echo, the forced AL-ID notices, the contact-added notice (cover 4458, 4458h)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push(`people-notices: a step threw (${steps.find((s) => s.error)?.label ?? steps.find((s) => s.error)?.op})`);
  if (!steps.some((s) => s.op === 'echoShown' && ((s.ret as { echoes?: unknown[] })?.echoes?.length ?? 0) > 0)) problems.push('people-notices: no echo was shown');
  return problems;
}
