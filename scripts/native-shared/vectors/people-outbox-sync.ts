/**
 * Outbox sync vectors (cover 4458, piece 4458aa; card 4 4.36, 4351d): how
 * the contact sender outbox (`src/app/lib/contact-outbox.ts`) travels to the
 * own devices, written by the web app's own code before it ran on the core —
 *
 *   * which jobs travel (a contact request and a recommendation, never a
 *     pairing's reverse leg, never a further identity's) and as what (kind,
 *     target, the first queueing, then the name, the recommended card, the
 *     house and the deadline when there — no wake or answer stamps);
 *   * a job's sync id (`kind|target`) and its stamp (the first queueing);
 *   * the mirror: what changed goes out once, what left is removed once,
 *     nothing goes back while a sister's job is taken in;
 *   * a sister's job: taken in when absent, the trying restarted when it
 *     carries a later deadline, else nothing; refused when it may not travel
 *     or is broken; a sister's end removes only that job;
 *   * the outbox's own figures (seven days, a day between wakes, 50 jobs).
 *
 * Each step records what went out to the own devices (the device sync's
 * broadcasts: op, id, stamp, item) and the stores. The committed file is the
 * web app's behaviour from before the switch
 * (`core/tests/vectors_people_outbox_sync.rs`).
 */
import { DAY, T0, type Scenario, type Step, j, play, text, withRig } from './people';

const T = 'c3c3c3c3c3c3';
const U = 'e5e5e5e5e5e5';
const job = (over: Record<string, unknown> = {}) => ({ kind: 'contact-request', targetDeviceId: T, targetDisplayName: 'Ben', queuedAt: T0 - 3_600_000, triesUntil: T0 + 5 * DAY, ...over });

const SCENARIOS: Scenario[] = [
  {
    name: 'travels',
    steps: [
      { op: 'tables' },
      ...[{ kind: 'contact-request' }, { kind: 'contact-share' }, { kind: 'sym-pairing' }, { kind: 'contact-request', fromIdentityId: 'P1' }, { kind: 'contact-share', fromIdentityId: '' }, { kind: 'x' }]
        .map((i) => ({ op: 'travels', item: j(i) })),
      { op: 'potId', item: j({ kind: 'contact-share', targetDeviceId: 'a|b' }) },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([
        { kind: 'sym-pairing', targetDeviceId: T, queuedAt: T0 },
        { kind: 'contact-request', targetDeviceId: T, queuedAt: T0, fromIdentityId: 'P1' },
        { kind: 'contact-request', targetDeviceId: U, queuedAt: T0, wokeAt: T0, ohneAuskunftAt: T0, toldAt: T0, triesUntil: T0 + DAY, spaceId: 'S1', targetDisplayName: null },
        { kind: 'contact-share', targetDeviceId: T, queuedAt: T0, recommended: { deviceId: U, displayName: 'Uli' }, triesUntil: T0 + DAY },
      ]) },
      { op: 'travelling' },
    ],
  },
  {
    name: 'mirror',
    steps: [
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([job()]) },
      { op: 'init' },
      { op: 'add', item: j({ kind: 'contact-share', targetDeviceId: U, queuedAt: T0, recommended: { deviceId: T, displayName: 'Ben' } }) },
      { op: 'add', item: j({ kind: 'sym-pairing', targetDeviceId: U, queuedAt: T0 }) },
      { op: 'wake', kind: 'contact-request', target: T },
      { op: 'restart', kind: 'contact-request', target: T },
      { op: 'remove', kind: 'contact-share', target: U },
      { op: 'adopt', item: j(job({ targetDeviceId: U })) },
      { op: 'forget', id: `contact-request|${U}` },
      { op: 'travelling' },
    ],
  },
  {
    name: 'adopt',
    steps: [
      { op: 'init' },
      { op: 'adopt', item: j(job()) },
      { op: 'adopt', item: j(job()) },
      { op: 'adopt', item: j(job({ triesUntil: T0 + 6 * DAY })) },
      { op: 'adopt', item: j(job({ triesUntil: T0 + 2 * DAY })) },
      { op: 'adopt', item: j(job({ triesUntil: null })) },
      { op: 'adopt', item: j(job({ kind: 'sym-pairing' })) },
      { op: 'adopt', item: j(job({ fromIdentityId: 'P1', targetDeviceId: U })) },
      { op: 'adopt', item: j(job({ targetDeviceId: '' })) },
      { op: 'adopt', item: j(job({ targetDeviceId: 5 })) },
      { op: 'adopt', item: j(job({ queuedAt: 'x', targetDeviceId: U })) },
      { op: 'adopt', item: 'null' },
      { op: 'adopt', item: j(job({ kind: 'contact-share', targetDeviceId: U, triesUntil: undefined })) },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([{ kind: 'contact-request', targetDeviceId: U, queuedAt: T0 }]) },
      { op: 'adopt', item: j(job({ targetDeviceId: U, triesUntil: T0 + DAY })) },
      { op: 'forget', id: `contact-share|${T}` },
      { op: 'forget', id: `contact-request|${T}` },
      { op: 'forget', id: `contact-request|${T}` },
      { op: 'forget', id: '|x' },
      { op: 'forget', id: 'nobar' },
      { op: 'forget', id: `contact-request|${U}|z` },
      { op: 'travelling' },
    ],
  },
];

export async function build() {
  const OUTBOX = 'aregoland_contact_outbox';
  return withRig('people-outbox-sync-vectors-4458aa', [OUTBOX, 'aregoland_sync_tombstones'], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const o = await import('../../../src/app/lib/contact-outbox');
    const ds = await import('../../../src/app/lib/device-sync');
    const sync = ds.getDeviceSync() as unknown as { broadcast: (e: unknown) => Promise<void> };
    const realBroadcast = sync.broadcast;
    const sent: unknown[] = [];
    sync.broadcast = async (e: unknown) => {
      const ev = e as { pot?: string; op?: string; id?: string; updatedAt?: string; item?: unknown };
      if (ev.pot === 'contact_outbox') sent.push({ op: ev.op, id: ev.id, ...(ev.op === 'upsert' ? { updatedAt: ev.updatedAt, item: ev.item } : {}) });
    };
    let wired = false;
    try {
      const scenarios = await play(rig, SCENARIOS, (step: Step) => {
        if (step.op === 'raw') { localStorage.setItem(step.key as string, step.value as string); return true; }
        return false;
      }, async (step: Step) => {
        sent.length = 0;
        let ret: unknown = null;
        switch (step.op) {
          case 'tables': {
            const m = o as unknown as Record<string, unknown> & { contactOutboxTables?: () => unknown };
            ret = m.contactOutboxTables ? m.contactOutboxTables() : { maxAgeMs: m.CONTACT_OUTBOX_MAX_AGE_MS, wakeGapMs: m.CONTACT_OUTBOX_WAKE_GAP_MS, max: m.CONTACT_OUTBOX_MAX };
            break;
          }
          case 'travels': ret = o.contactJobTravels(JSON.parse(step.item as string)); break;
          case 'potId': ret = o.contactJobPotId(JSON.parse(step.item as string)); break;
          case 'travelling': ret = o.travellingContactJobs(); break;
          case 'init': if (!wired) { o.initContactOutboxSync(); wired = true; } break;
          case 'add': ret = o.addContactOutbox(JSON.parse(step.item as string)); break;
          case 'wake': ret = o.claimContactOutboxWake(step.kind as never, step.target as string, Date.now()); break;
          case 'restart': ret = o.restartContactOutboxTries(step.kind as never, step.target as string, Date.now()); break;
          case 'remove': ret = o.removeContactOutbox(step.kind as never, step.target as string); break;
          case 'adopt': ret = o.adoptSiblingContactJob(JSON.parse(step.item as string)); break;
          case 'forget': ret = o.forgetSiblingContactJob(step.id as string); break;
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
        await new Promise((r) => setTimeout(r, 0));
        return { ret: text(ret), extra: { sent: JSON.parse(JSON.stringify(sent)) } };
      });
      return { about: 'the contact outbox travelling to the own devices: which jobs and fields, the sync id and stamp, the mirror, a sister\'s job taken in or ended, the outbox\'s figures (card 4 4.36, 4351d; cover 4458 piece aa)', scenarios };
    } finally {
      sync.broadcast = realBroadcast;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  if (!steps.some((s) => (s.sent as unknown[] | undefined)?.length)) problems.push('people-outbox-sync: nothing went to the own devices');
  if (steps.some((s) => s.op === 'travels' && s.item === j({ kind: 'sym-pairing' }) && s.ret !== 'false')) problems.push('people-outbox-sync: a pairing leg travels');
  return problems;
}
