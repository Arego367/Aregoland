/**
 * Guardian delivery queue vectors, part 1 (cover 4456, piece 4456an): the
 * pure rules of `guardian-delivery-outbox.ts` (card 2 2.5; 836, 1855, 3356b,
 * 4351b), written by the web app's own code before they ran on the core:
 *
 *   * the own devices' pot: a package's pot id `child/key/createdAt`, its id
 *     (`""` for an entry that is no held package), reading an id back, its
 *     stamp (the later of built and refused), which held packages travel;
 *   * whether the queue still tries a package (a refused one waits for a
 *     person);
 *   * a package another device of mine signed goes out with `via` — mine
 *     goes out as it is;
 *   * the stamped form of a package (the queue's own, else `delivery_at` from
 *     its build time);
 *   * what the guardian signed for each kind of package (`null` for a kind
 *     that carries no signature);
 *   * the delivery key formats both sides compute.
 *
 * After every step: the answer or the error and what the web handed in. Built
 * in a process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_guardian_delivery_rules.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('guardian-delivery-rules-vectors-4456an');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const O = await import('../../../src/app/lib/guardian-delivery-outbox');
    localStorage.clear();
    const OUTBOX = 'aregoland_pending_guardian_deliveries';
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const me = (id: string | null) => st({ op: 'me', id }, () => { if (id === null) localStorage.removeItem('aregoland_identity'); else localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: id, displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} })); });
    const item = (extra: Record<string, unknown> = {}) => ({ childId: 'K1', key: 'setting:fsk', message: { type: 'child_settings_update', kategorie: 'fsk' }, createdAt: 1_794_500_000_000, ...extra });

    // ── The pot ──
    for (const [label, i] of [
      ['a package', item()], ['a key with slashes', item({ key: 'contact:a/b' })], ['a number for a child', item({ childId: 7 })],
      ['no key', item({ key: undefined })], ['a stamp as text', item({ createdAt: '5' })], ['a stamp that is no number', item({ createdAt: NaN })],
      ['nothing', null], ['a refused one', item({ refusedAt: 1_794_600_000_000 })],
    ] as const) {
      st({ op: 'potIdOf', label, item: JSON.stringify(i) }, () => O.guardianDeliveryPotIdOf(i as never));
      st({ op: 'updatedAt', label, item: JSON.stringify(i) }, () => O.guardianDeliveryUpdatedAt(i as never));
      st({ op: 'trying', label, item: JSON.stringify(i ?? {}) }, () => O.isTrying((i ?? {}) as never));
    }
    for (const [label, i] of [['refused at 0', item({ refusedAt: 0 })], ['refused as text', item({ refusedAt: '5' })], ['refused late, built early', item({ createdAt: 5, refusedAt: 9 })], ['nothing at all', { childId: 'K', key: 'k' }]] as const) {
      st({ op: 'updatedAt', label, item: JSON.stringify(i) }, () => O.guardianDeliveryUpdatedAt(i as never));
      st({ op: 'trying', label, item: JSON.stringify(i) }, () => O.isTrying(i as never));
    }
    for (const id of ['K1/setting:fsk/1794500000000', 'K1/contact:a/b/12', 'x', 'K1/k/12x', '//5', '/k/5', 'K1//5', '', 'K1/k/-5']) {
      st({ op: 'parse', label: id, id }, () => O.parseGuardianDeliveryPotId(id));
    }
    raw(OUTBOX, JSON.stringify([item(), item({ key: 'contact:B', createdAt: '7' }), item({ key: 'contact:C', createdAt: null }), item({ childId: 'K2', message: null }), { childId: 'K3', key: 'spacejoin:H', message: { type: 'x' }, createdAt: 3 }]));
    st({ op: 'travelling', label: 'the held packages that travel' }, () => O.travellingDeliveries());

    // ── via ──
    const msg = (extra: Record<string, unknown>) => ({ type: 'child_contact_approved', ...extra });
    me('ME');
    for (const [label, m] of [['signed by me', msg({ parent_id: 'ME' })], ['signed by a sister', msg({ parent_id: 'SIS' })], ['a guardian id', msg({ guardian_id: 'SIS' })], ['from', msg({ from: 'SIS' })], ['parent before guardian', msg({ parent_id: 'ME', guardian_id: 'SIS' })], ['an empty parent', msg({ parent_id: '', guardian_id: 'SIS' })], ['a number', msg({ parent_id: 5, from: 'SIS' })], ['no signer', msg({})], ['already via', msg({ parent_id: 'SIS', via: 'X' })]] as const) {
      st({ op: 'via', label, message: JSON.stringify(m) }, () => O.withVia(m as never));
    }
    me(null);
    st({ op: 'via', label: 'no identity', message: JSON.stringify(msg({ parent_id: 'SIS' })) }, () => O.withVia(msg({ parent_id: 'SIS' }) as never));
    me('ME');

    // ── The stamp ──
    raw(OUTBOX, JSON.stringify([item({ message: { type: 'child_settings_update', kategorie: 'fsk', timestamp: 't' } }), item({ childId: 'K2', key: 'contact:B', message: { type: 'child_contact_approved', delivery_at: 'old' }, createdAt: 42 })]));
    for (const [label, i] of [['a held package', item()], ['another held package', item({ childId: 'K2', key: 'contact:B', createdAt: 42 })], ['not held', item({ key: 'contact:Z', createdAt: 77, message: { type: 'x', a: 1 } })], ['not held, a stamp as text', item({ key: 'contact:Y', createdAt: '8', message: { delivery_at: 'x' } })]] as const) {
      st({ op: 'stamp', label, item: JSON.stringify(i) }, () => O.stampDelivery(i as never));
    }

    // ── What was signed ──
    const full = { contact_device_id: 'C', timestamp: 'T', display_name_encrypted: 'D', request_id: 'R', content_digest: 'CD', event_id: 'E', invite_digest: 'ID', group_id: 'G', roster_digest: 'RD', space_id: 'S', gruender_id: 'GR', sealed: 'SE', space_name_encrypted: 'SN', kategorie: 'fsk', fsk_level: 12, payload_encrypted: 'P' };
    for (const type of ['child_contact_approved', 'child_group_create_approved', 'child_calendar_invite_approved', 'child_group_join_approved', 'child_space_join_approved', 'child_settings_update', 'child_profile_sync', 'unknown', '']) {
      st({ op: 'signed', label: type, child: 'K1', message: JSON.stringify({ type, ...full }) }, () => O.deliverySignedData('K1', { type, ...full }));
    }
    for (const [label, m] of [['fields missing', { type: 'child_contact_approved' }], ['fields that are no text', { type: 'child_space_join_approved', space_id: 5, sealed: null }], ['a level as text', { type: 'child_settings_update', kategorie: 'fsk', fsk_level: '6', timestamp: 'T', payload_encrypted: '' }], ['no level', { type: 'child_settings_update', kategorie: 'x', timestamp: 'T' }], ['a type that is no text', { type: 5 }]] as const) {
      st({ op: 'signed', label, child: 'K2', message: JSON.stringify(m) }, () => O.deliverySignedData('K2', m as never));
    }

    // ── The delivery keys ──
    const keyFns = { setting: O.settingDeliveryKey, contact: O.contactDeliveryKey, spaceJoin: O.spaceJoinDeliveryKey, groupJoin: O.groupJoinDeliveryKey, calendarInvite: O.calendarInviteDeliveryKey, groupCreate: O.groupCreateDeliveryKey, childProfile: O.childProfileDeliveryKey, childProfileReport: O.childProfileReportDeliveryKey } as const;
    for (const [kind, fn] of Object.entries(keyFns)) {
      for (const id of ['abc', '', 'ä/b:c']) st({ op: 'key', label: `${kind} ${id}`, kind, id }, () => (fn as (x: string) => string)(id));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: 'the pure rules of the guardian delivery queue (cover 4456, 4456an)', steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  if (!steps.some((s) => s.op === 'via' && (s.ret as { via?: string })?.via)) problems.push('guardian-delivery-rules: no package went out with via');
  if (!steps.some((s) => s.op === 'signed' && typeof s.ret === 'string') || !steps.some((s) => s.op === 'signed' && s.ret === null)) problems.push('guardian-delivery-rules: the signed strings were never both built and refused');
  return problems;
}
