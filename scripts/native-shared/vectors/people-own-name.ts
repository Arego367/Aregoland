/**
 * Own-name gate vectors (cover 4458, piece 4458f; card 4, 3005e/ai, Aras
 * 2943t #2, 4115t): `src/app/lib/own-name-gate.ts`, written by the web app's
 * own code before it ran on the core — my name on what I send reaches a
 * recipient only if he may see my „Persönliche Daten"; a packet that goes to
 * a whole list unchanged follows the strictest of them, and then MY rows in
 * it lose their name (the wire copy only):
 *
 *   * the reach, `ownNameTo`, `withOwnNameField`;
 *   * task and task-list invitations (the people they reach: recipients,
 *     members, originator, the list's items), my member rows and call-offs;
 *   * the Kreis areas (pinboard, poll, bring list, food, costs) and the
 *     shopping list over the group's people (`groupAudience`, an item's
 *     audience);
 *   * moments, their comments and a moderator's removal, per recipient;
 *   * my name to new contacts (a Haus invite) and to a whole Haus.
 *
 * Who may see my personal data comes from card 4's stores as the app keeps
 * them: the visibility setting, the block list (a blocked contact sees
 * nothing), my own device. Built in a process of its own (`isolated.ts`);
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_people_own_name.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('people-own-name-vectors-4458f');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const G = await import('../../../src/app/lib/own-name-gate');
    const SP = await import('../../../src/app/lib/shared-contact-profiles');
    const PV = await import('../../../src/app/lib/privacy-visibility');
    const FI = await import('../../../src/app/lib/identities/keys');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: unknown) => st({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value) }, () => {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    });
    const call = (fn: string, args: unknown[]) => st({ op: fn, args }, () => (G as unknown as Record<string, (...a: unknown[]) => unknown>)[fn](...args));

    raw('aregoland_identity', { deviceId: 'ME', displayName: 'Ich', publicKeyJwk: {}, privateKeyJwk: {}, is_child: false, guardians: [] });
    raw('aregoland_contacts', ['A1', 'B1', 'BLK'].map((d) => ({ deviceId: d, displayName: `K ${d}`, publicKeyJwk: { kty: 'EC' }, addedAt: '2026-11-01T08:00:00.000Z' })));
    raw('aregoland_blocked', ['BLK']);

    const scenes: Array<[string, () => void]> = [];
    const OK = ['A1', 'B1'];
    const BAD = ['A1', 'BLK'];
    const task = (extra: Record<string, unknown> = {}) => ({
      id: 't1', title: 'Aufgabe', status: 'open', invitedBy: 'A1',
      invitedMembers: [{ deviceId: 'ME', name: 'Ich', status: 'open' }, { deviceId: 'A1', name: 'Anna', status: 'open' }, { deviceId: 'ME2', status: 'open' }],
      cancelMarks: { ME: { by: 'ME', name: 'Ich', at: 1 }, A1: { by: 'A1', name: 'Anna', at: 2 } },
      ...extra,
    });
    const run = (label: string) => {
      for (const ids of [[], OK, BAD, ['', 'ME'], ['ME', 'BLK']]) call('ownNameMayReach', [ids]);
      call('ownNameMayReach', [BAD, 'ME']);
      for (const name of ['Ich', '']) for (const ids of [OK, BAD]) call('ownNameTo', [name, ids]);
      call('withOwnNameField', [{ kind: 'x', senderName: 'Ich', other: 1 }, 'senderName', BAD]);
      call('withOwnNameField', [{ kind: 'x', senderName: 'Ich', other: 1 }, 'senderName', OK]);
      call('withOwnNameField', [{ kind: 'x', senderName: '', other: 1 }, 'senderName', BAD]);
      const invite = (t: unknown) => ({ type: 'task_invite', senderDeviceId: 'ME', senderName: 'Ich', task: t, members: [{ deviceId: 'ME', name: 'Ich' }, { deviceId: 'B1', name: 'Bernd' }, { deviceId: 'ME', name: '' }] });
      call('taskInviteWithOwnNameGated', [invite(task()), OK]);
      call('taskInviteWithOwnNameGated', [invite(task()), BAD]);
      call('taskInviteWithOwnNameGated', [invite(task({ invitedBy: 'BLK' })), OK]);
      call('taskInviteWithOwnNameGated', [invite(task({ invitedMembers: [{ deviceId: 'ME', status: 'open' }], cancelMarks: { ME: { by: 'ME', at: 1 } } })), BAD]);
      call('taskInviteWithOwnNameGated', [invite(task({ invitedMembers: undefined, cancelMarks: undefined })), BAD]);
      const listInvite = (list: unknown) => ({ type: 'task_list_invite', senderDeviceId: 'ME', senderName: 'Ich', list });
      const list = (extra: Record<string, unknown> = {}) => ({ id: 'l1', name: 'Liste', invitedBy: 'A1', invitedMembers: [{ deviceId: 'ME', name: 'Ich' }, { deviceId: 'A1', name: 'Anna' }], items: [task(), task({ id: 't2', invitedBy: 'BLK' })], ...extra });
      call('taskListInviteWithOwnNameGated', [listInvite(list()), OK]);
      call('taskListInviteWithOwnNameGated', [listInvite(list()), ['A1']]);
      call('taskListInviteWithOwnNameGated', [listInvite(list({ invitedMembers: undefined, items: undefined, invitedBy: undefined })), BAD]);
      for (const [m, r, a] of [[OK, OK, null], [[], BAD, null], [['A1', 'B1', 'BLK'], OK, ['A1', 'ME']], [['A1'], BAD, ['BLK']], [['A1'], ['A1', 'X'], ['X']], [[], [], []]] as const) call('groupAudience', [m, r, a]);
      const entry = (extra: Record<string, unknown> = {}) => ({ id: 'pe', groupId: 'g', authorDeviceId: 'ME', authorName: 'Ich', text: 'Hallo', ...extra });
      call('pinboardEntryWithOwnNameGated', [entry(), BAD]);
      call('pinboardEntryWithOwnNameGated', [entry(), OK]);
      call('pinboardEntryWithOwnNameGated', [entry({ authorDeviceId: 'A1' }), BAD]);
      call('pinboardEntryWithOwnNameGated', [entry({ authorName: '' }), BAD]);
      const poll = { id: 'p', question: '?', votes: [{ voterDeviceId: 'ME', voterName: 'Ich', option: 1 }, { voterDeviceId: 'A1', voterName: 'Anna', option: 2 }, { voterDeviceId: 'ME', voterName: '', option: 3 }] };
      call('pollWithOwnNameGated', [poll, BAD]);
      call('pollWithOwnNameGated', [poll, OK]);
      call('pollWithOwnNameGated', [{ ...poll, votes: [{ voterDeviceId: 'A1', voterName: 'Anna' }] }, BAD]);
      const bring = { id: 'b', items: [{ id: 'i1', claimedByDeviceId: 'ME', claimedByName: 'Ich' }, { id: 'i2' }, { id: 'i3', claimedByDeviceId: 'A1', claimedByName: 'Anna' }] };
      call('bringListWithOwnNameGated', [bring, BAD]);
      call('bringListWithOwnNameGated', [bring, OK]);
      const food = { id: 'f', createdBy: 'ME', createdByName: 'Ich', cookDeviceId: 'ME', cookName: 'Ich', eaters: [{ deviceId: 'ME', name: 'Ich' }, { deviceId: 'A1', name: 'Anna' }] };
      call('foodOfferWithOwnNameGated', [food, BAD]);
      call('foodOfferWithOwnNameGated', [{ ...food, cookDeviceId: undefined, createdBy: 'A1', eaters: undefined }, BAD]);
      call('foodOfferWithOwnNameGated', [{ ...food, cookName: '', createdByName: '', eaters: [{ deviceId: 'A1', name: 'Anna' }] }, BAD]);
      const expense = { id: 'e', payerDeviceId: 'ME', payerName: 'Ich', amount: 5, participants: [{ deviceId: 'ME', name: 'Ich' }, { deviceId: 'A1', name: 'Anna' }] };
      call('costItemWithOwnNameGated', [expense, BAD]);
      call('costItemWithOwnNameGated', [{ ...expense, payerDeviceId: 'A1', participants: [] }, BAD]);
      call('costItemWithOwnNameGated', [{ id: 's', fromDeviceId: 'ME', fromName: 'Ich', toDeviceId: 'A1', toName: 'Anna', amount: 3 }, BAD]);
      call('costItemWithOwnNameGated', [{ id: 's', fromDeviceId: 'A1', fromName: 'Anna', toDeviceId: 'ME', toName: 'Ich', amount: 3 }, BAD]);
      call('costItemWithOwnNameGated', [{ id: 's', fromDeviceId: 'A1', fromName: 'Anna', toDeviceId: 'B1', toName: '', amount: 3 }, BAD]);
      const shop = { items: [{ id: 'x', text: 'Milch', boughtBy: [{ deviceId: 'ME', name: 'Ich' }] }, { id: 'y', text: 'Brot' }, { id: 'z', text: 'Ei', boughtBy: [{ deviceId: 'A1', name: 'Anna' }] }], members: [{ deviceId: 'ME', name: 'Ich' }, { deviceId: 'A1', name: 'Anna' }] };
      call('shoppingPayloadWithOwnNameGated', [shop, BAD]);
      call('shoppingPayloadWithOwnNameGated', [shop, OK]);
      call('shoppingPayloadWithOwnNameGated', [{ items: [{ id: 'z', boughtBy: [{ deviceId: 'A1', name: 'Anna' }] }], members: [{ deviceId: 'A1', name: 'Anna' }] }, BAD]);
      const moment = { id: 'm', authorDeviceId: 'ME', authorName: 'Ich', text: 'Bild', hearts: [{ deviceId: 'ME', name: 'Ich' }, { deviceId: 'A1', name: 'Anna' }], comments: [{ id: 'c', authorDeviceId: 'ME', authorName: 'Ich', text: 'x' }], recipients: [{ deviceId: 'A1', name: 'Anna' }, { deviceId: 'ME', name: 'Ich' }] };
      call('momentWithOwnNameGated', [moment, BAD]);
      call('momentWithOwnNameGated', [moment, OK]);
      call('momentWithOwnNameGated', [moment, BAD, 'ME2']);
      call('momentWithOwnNameGated', [{ ...moment, authorDeviceId: 'A1', hearts: undefined, comments: [], recipients: [{ deviceId: 'A1', name: 'Anna' }] }, BAD]);
      call('momentCommentWithOwnNameGated', [{ type: 'moment_comment', momentId: 'm', comment: { id: 'c', authorDeviceId: 'ME', authorName: 'Ich', text: 'x' } }, BAD]);
      call('momentCommentWithOwnNameGated', [{ type: 'moment_comment', momentId: 'm', comment: { id: 'c', authorDeviceId: 'ME', authorName: '', text: 'x' } }, BAD]);
      call('momentCommentWithOwnNameGated', [{ type: 'moment_comment', momentId: 'm', comment: { id: 'c', authorDeviceId: 'ME', authorName: 'Ich', text: 'x' } }, OK]);
      call('momentRevokeWithOwnNameGated', [{ type: 'moment_revoke', momentId: 'm', removedBy: { deviceId: 'ME', name: 'Ich' } }, BAD]);
      call('momentRevokeWithOwnNameGated', [{ type: 'moment_revoke', momentId: 'm' }, BAD]);
      call('momentRevokeWithOwnNameGated', [{ type: 'moment_revoke', momentId: 'm', removedBy: { deviceId: 'ME', name: 'Ich' } }, OK]);
      for (const name of ['Ich', '']) call('ownNameToNewContacts', [name]);
      call('ownNameToHaus', ['Ich', [{ deviceId: 'A1' }, { deviceId: 'B1' }]]);
      call('ownNameToHaus', ['Ich', [{ deviceId: 'A1' }, { deviceId: 'BLK' }]]);
      call('ownNameToHaus', ['Ich', undefined]);
      call('ownNameToHaus', ['', [{ deviceId: 'A1' }]]);
      void label;
    };
    scenes.push(['personal visible to all', () => {}]);
    for (const [label] of scenes) run(label);
    raw('aregoland_privacy_visibility', { personal: 'none' });
    run('personal visible to nobody');
    raw('aregoland_privacy_visibility', { personal: 'all' });
    run('personal visible to all');

    const out: unknown[] = [];
    for (const { step, run: r } of steps) {
      if (step.op !== 'raw') {
        // What the adapter hands the core: my page devices, and who of the step's people may see my personal data.
        step.facts = { own: [...SP.ownRosterDeviceIds()].sort(), personalNew: PV.isFieldVisibleTo('personal', PV.NEW_CONTACT_CATEGORIES), further: FI.furtherIdentityOfDevice('ME2') !== null };
      }
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await r()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      out.push({ ...step, error, ret });
    }
    localStorage.clear();
    return { about: 'own-name gate: the reach, invitations, Kreis areas, shopping list, moments, new contacts and Haus (cover 4458, 4458f)', steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push(`people-own-name: a step threw (${steps.find((s) => s.error)?.op})`);
  if (!steps.some((s) => s.op === 'ownNameMayReach' && s.ret === true) || !steps.some((s) => s.op === 'ownNameMayReach' && s.ret === false)) problems.push('people-own-name: the reach never saw both answers');
  return problems;
}
