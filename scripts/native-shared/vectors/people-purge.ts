/**
 * Purge vectors (cover 4458, piece 4458ad; card 4 4.x purge, 1561, 2943, 3641,
 * 999b): what a purge clears on this device, written by the web app's own
 * code before the purge scope ran on the core —
 *
 *   * a person removed (`purgePersonLocally` of `person-purge.ts`): the named
 *     device and extra devices, the contact, its categories, the removal note
 *     to my own devices, and everything else of the person on this device;
 *   * a dead device found by the sweep (`pruneTombstonedKnownDevices` of
 *     `contact-tombstone-prune.ts`): a contact, a device known only by its
 *     roster, a guardian (never the last one);
 *   * a sister device's removal note (the `person_removed` pot's remove).
 *
 * Every store a purge may touch is recorded after each step, with the events.
 * The scope was two lists that had drifted apart; the core's one scope is
 * their union (4458j). The committed file records the behaviour WITH that one
 * scope — the writer run on HEAD shows the old gaps (`people-purge.head.json`
 * beside it is not committed; the card names the difference).
 */
import { DAY, T0, type Scenario, type Step, j, play, text, withRig } from './people';

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P1 = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const P2 = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const D1 = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const D2 = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const G1 = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const G2 = 'a7a7a7a7a7a7a7a7a7a7a7a7';
const X = 'b8b8b8b8b8b8b8b8b8b8b8b8';
const PUB = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };
const room = (a: string, b: string) => [a, b].sort().join(':');

const KEYS = [
  'aregoland_contacts', 'aregoland_chats', 'aregoland_contact_status', 'aregoland_call_log', 'aregoland_calls_seen',
  'aregoland_contact_device_rosters', 'aregoland_shared_contact_profiles', 'aregoland_peer_device_names', 'aregoland_device_last_seen',
  'aregoland_call_grants', 'aregoland_co_guardian_consents', 'aregoland_child_guardian_settings', 'aregoland_child_visible_spaces',
  'aregoland_contact_categories', 'aregoland_sync_tombstones', 'aregoland_identity',
  ...[P1, P2, D1, D2, G1, X].map((id) => `aregoland_msg_${room(ME, id)}`),
] as const;

/** Every store of `ids`, as the app keeps them. */
function seed(ids: string[], contacts: string[]): Step[] {
  const at = new Date(T0 - DAY).toISOString();
  return [
    { op: 'raw', key: 'aregoland_contacts', value: j(contacts.map((id) => ({ deviceId: id, displayName: `N ${id.slice(0, 2)}`, publicKeyJwk: PUB, addedAt: at }))) },
    { op: 'raw', key: 'aregoland_chats', value: j(ids.map((id) => ({ id, name: `N ${id.slice(0, 2)}`, avatarUrl: '', isGroup: false, lastMessage: 'hi', time: '10:00', sortKey: T0 - DAY, unreadCount: 0, roomId: room(ME, id) }))) },
    { op: 'raw', key: 'aregoland_contact_status', value: j(Object.fromEntries(ids.map((id) => [id, 'mutual']))) },
    { op: 'raw', key: 'aregoland_call_log', value: j(ids.map((id, n) => ({ id: `c${n}`, contactId: id, contactName: 'N', type: 'audio', direction: 'outgoing', status: 'answered', timestamp: T0 - 30 * DAY, duration: 5 }))) },
    { op: 'raw', key: 'aregoland_calls_seen', value: j(Object.fromEntries(ids.map((id) => [id, T0 - DAY]))) },
    ...ids.map((id) => ({ op: 'raw', key: `aregoland_msg_${room(ME, id)}`, value: j([{ id: `m-${id.slice(0, 2)}`, text: 'hi', sender: 'them', timestamp: at }]) })),
    { op: 'raw', key: 'aregoland_contact_device_rosters', value: j(Object.fromEntries(ids.map((id) => [id, { devices: [{ deviceId: id }], updatedAt: at }]))) },
    { op: 'raw', key: 'aregoland_shared_contact_profiles', value: j(Object.fromEntries(ids.map((id) => [id, { firstName: 'N', updatedAt: at }]))) },
    { op: 'raw', key: 'aregoland_peer_device_names', value: j(Object.fromEntries(ids.map((id) => [id, 'Laptop']))) },
    { op: 'raw', key: 'aregoland_device_last_seen', value: j(Object.fromEntries(ids.map((id) => [id, T0 - 30 * DAY]))) },
    { op: 'raw', key: 'aregoland_call_grants', value: j(ids.map((id) => ({ childId: id, contactId: 'zz', grantedAt: T0 - DAY }))) },
    { op: 'raw', key: 'aregoland_co_guardian_consents', value: j(ids.map((id) => ({ child: id, guardian: 'zz', at: T0 - DAY }))) },
    { op: 'raw', key: 'aregoland_child_guardian_settings', value: j(Object.fromEntries(ids.map((id) => [id, { x: 1 }]))) },
    { op: 'raw', key: 'aregoland_child_visible_spaces', value: j(Object.fromEntries(ids.map((id) => [id, ['S1']]))) },
    { op: 'raw', key: 'aregoland_contact_categories', value: j(Object.fromEntries(ids.map((id) => [id, ['friends']]))) },
  ];
}

const SCENARIOS: Scenario[] = [
  {
    name: 'person',
    steps: [
      { op: 'me' },
      ...seed([P1, P2, X], [P1, X]),
      { op: 'purge', id: P1, extra: [P2] },
      { op: 'purge', id: '', extra: [] },
    ],
  },
  {
    name: 'sweep',
    steps: [
      { op: 'me', guardians: [G1] },
      ...seed([D1, D2, G1, X], [D1, G1, X]),
      { op: 'sweep', status: { [D1]: 410, [D2]: 410, [G1]: 410, [X]: 200 } },
    ],
  },
  {
    name: 'sweep-guardians',
    steps: [
      { op: 'me', guardians: [G1, G2] },
      ...seed([G1], [G1]),
      { op: 'sweep', status: { [G1]: 410, [G2]: 200 } },
    ],
  },
  {
    name: 'sister',
    steps: [
      { op: 'me' },
      ...seed([X, P1], [X]),
      { op: 'sister', id: X },
      { op: 'sister', id: P2 },
    ],
  },
];

export async function build() {
  return withRig('people-purge-vectors-4458ad', KEYS, async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const purge = await import('../../../src/app/lib/person-purge');
    const prune = await import('../../../src/app/lib/contact-tombstone-prune');
    const engine = await import('../../../src/app/lib/sync-engine');
    const c = await import('../../../src/app/auth/contacts');
    c.wirePersonQueues(() => undefined);
    const realFetch = globalThis.fetch;
    let statuses: Record<string, number> = {};
    globalThis.fetch = (async (url: string) => {
      const id = decodeURIComponent(String(url).split('/').pop() ?? '');
      return new Response(null, { status: statuses[id] ?? 200 });
    }) as typeof fetch;
    let wired = false;
    try {
      const scenarios = await play(rig, SCENARIOS, (step: Step) => {
        if (step.op === 'raw') { localStorage.setItem(step.key as string, step.value as string); return true; }
        if (step.op === 'me') {
          localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: PUB, ...(step.guardians ? { guardians: step.guardians } : {}) }));
          return true;
        }
        return false;
      }, async (step: Step) => {
        let ret: unknown;
        switch (step.op) {
          case 'purge': ret = purge.purgePersonLocally(step.id as string, { meDeviceId: ME, zusaetzlicheIds: step.extra as string[] }); break;
          case 'sweep':
            statuses = step.status as Record<string, number>;
            prune.resetTombstoneSweepSession();
            ret = await prune.pruneTombstonedKnownDevices(ME);
            break;
          case 'sister':
            if (!wired) { purge.initPersonRemovedSync(); wired = true; }
            await engine.applySyncState({ type: 'sync_state', full: true, maxSeq: 0, pots: {}, tombstones: { person_removed: { [step.id as string]: Date.now() } } } as never, 'A');
            ret = null;
            break;
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
        for (let n = 0; n < 20; n++) await new Promise((r) => setTimeout(r, 0));
        return { ret: text(ret) };
      });
      return { about: 'what a purge clears on this device: a person, a dead device found by the sweep (a guardian never the last), a sister device\'s removal note — one scope (card 4; cover 4458 piece ad)', scenarios };
    } finally {
      globalThis.fetch = realFetch;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  return steps.some((s) => s.op === 'sweep' && s.ret === 'true') ? [] : ['people-purge: the sweep purged nothing'];
}
