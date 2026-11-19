/**
 * House small rules vectors (N2 follow-up 4459d; card 6 6.50/6.96, 1301d,
 * 3505s): the list showing's ladders (`space-list-show.ts`), a house's
 * standing read off the server's answer (`space-truth.ts`), the library's
 * shelf and sweep (`space-library.ts`) and the founder's other devices'
 * anchor recheck (`space-anchor-recheck.ts`) — written by the web app's own
 * files.
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text and its answer `ret` (JSON text, or the error it
 * threw). A ladder step runs the web's run with stand-in senders and
 * timers: `reads` are the house states the run reads rung by rung (the
 * last one repeats); `ret` lists the showings sent and the pauses set. A
 * standing step answers the web's fetch with `status`/`body` (`body` absent
 * = no JSON); `token` = whether a session is there. Since 4459d the four
 * files are adapters over the core (card 6 part `sync`, `small`), so writing
 * this file runs the core — the committed file is the web app's behaviour
 * from before the switch (`core/tests/vectors_house_small_rules.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const F = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const A = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const G = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const L = 'c3c3c3c3c3c3c3c3c3c3c3c3';

const MEMBERS = [
  { deviceId: F, role: 'founder', roles: ['founder'] },
  { deviceId: A, role: 'admin', roles: ['admin'] },
  { deviceId: L, role: 'Lehrer', roles: ['Lehrer'] },
  { deviceId: G, role: 'guest' },
];
const CUSTOM = [{ name: 'Lehrer', permissions: { manageChats: true } }];

const house = (more: Record<string, unknown> = {}) => ({
  id: 's', name: 'Schule', founderId: F, members: MEMBERS, customRoles: CUSTOM,
  channels: [{ id: 'ch-global', isGlobal: true }, { id: 'ch-neu', readRoles: ['Lehrer'] }, { id: 'ch-gast', public: true }],
  rooms: [{ id: 'r-1', name: 'Klasse', memberIds: [G, L], channels: [{ id: 'r-1-ch' }] }],
  ...more,
});

const step = (op: string, args: Record<string, unknown>): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};

const OWED: Scenario = {
  name: 'what a sender lacks',
  steps: [
    ...[F, A, L, G, 'fremd', '', undefined].map((peer) => step('owed', { space: house(), peer })),
    step('owed', { space: house({ listKnownBy: { [L]: ['ch-global', 'ch-neu', 'r-1', 'r-1-ch'] } }), peer: L }),
    step('owed', { space: house({ listKnownBy: { [L]: ['ch-global', 'ch-neu', 'r-1'] } }), peer: L }),
    step('owed', { space: house({ listKnownBy: { [L]: 'ch-global' } }), peer: L }),
    step('owed', { space: house({ listKnownBy: { [L]: [5, null, 'ch-global', 'ch-neu', 'r-1', 'r-1-ch'] } }), peer: L }),
    step('owed', { space: house({ listKnownBy: 5 }), peer: L }),
    step('owed', { space: house({ rooms: undefined, subrooms: [{ id: 'sub', memberIds: [G] }] }), peer: G }),
    step('owed', { space: house({ channels: null, rooms: null }), peer: G }),
    step('owed', { space: house({ members: undefined }), peer: G }),
    step('owed', { space: null, peer: G }),
    step('owed', { space: 0, peer: G }),
    step('owed', { space: 'abc', peer: G }),
    step('gainedIds', { before: ['a', 'b'], fresh: ['b', 'c', 'a', 'd'] }),
    step('gainedIds', { before: [], fresh: [] }),
    step('gainedIds', { before: ['x'], fresh: ['x'] }),
    step('retry', {}),
  ],
};

const known = (peer: string, ids: string[]) => house({ listKnownBy: { [peer]: ids } });
const ALL_FOR_L = ['ch-global', 'ch-neu', 'r-1', 'r-1-ch'];

const LADDER: Scenario = {
  name: 'the showing to a sender',
  steps: [
    step('showTo', { spaceId: 's', peer: L, me: F, reads: [house()] }),
    step('showTo', { spaceId: 's', peer: L, me: F, reads: [house(), house(), known(L, ALL_FOR_L)] }),
    step('showTo', { spaceId: 's', peer: L, me: G, reads: [house()] }),
    step('showTo', { spaceId: 's', peer: L, me: L, reads: [house()] }),
    step('showTo', { spaceId: 's', peer: L, me: A, reads: [house(), house({ members: [{ deviceId: A, role: 'guest' }, ...MEMBERS.slice(2)] })] }),
    step('showTo', { spaceId: 's', peer: L, me: F, reads: [null] }),
    step('showTo', { spaceId: 's', peer: L, me: F, reads: [known(L, ALL_FOR_L)] }),
    step('showTo', { spaceId: '', peer: L, me: F, reads: [house()] }),
    step('showTo', { spaceId: 's', peer: '', me: F, reads: [house()] }),
    step('showTo', { spaceId: 's', peer: L, me: '', reads: [house()] }),
    { ...step('showTo', { spaceId: 's', peer: L, me: F, reads: [house()] }), twice: j(true) },
  ],
};

const GAINED: Scenario = {
  name: 'the showing of what was gained',
  steps: [
    step('showGained', { spaceId: 's', me: F, gained: ['ch-neu'], reads: [house()] }),
    step('showGained', { spaceId: 's', me: F, gained: ['r-1-ch', 5, '', null, 'r-1'], reads: [house()] }),
    step('showGained', { spaceId: 's', me: F, gained: ['ch-neu'], reads: [house(), house({ channels: [{ id: 'ch-global', isGlobal: true }] })] }),
    step('showGained', { spaceId: 's', me: F, gained: ['ch-global'], reads: [house(), house({ members: MEMBERS.filter((m) => m.deviceId !== G) })] }),
    step('showGained', { spaceId: 's', me: G, gained: ['ch-global'], reads: [house()] }),
    step('showGained', { spaceId: 's', me: F, gained: [], reads: [house()] }),
    step('showGained', { spaceId: 's', me: F, gained: [5, ''], reads: [house()] }),
    step('showGained', { spaceId: '', me: F, gained: ['ch-neu'], reads: [house()] }),
    step('showGained', { spaceId: 's', me: F, gained: ['ch-neu'], reads: [null] }),
    step('showGained', { spaceId: 's', me: F, gained: ['ch-neu'], reads: [house({ members: [{ deviceId: 5 }, null, { deviceId: '' }, { deviceId: F }, { deviceId: L, role: 'Lehrer' }] })] }),
    step('showGained', { spaceId: 's', me: F, gained: ['ch-neu'], reads: [house({ members: 'xy' })] }),
    step('showGained', { spaceId: 's', me: F, gained: ['ch-neu'], reads: [house({ members: { a: 1 } })] }),
    { ...step('showGained', { spaceId: 's', me: F, gained: ['ch-neu'], reads: [house()] }), twice: j(['ch-global']) },
  ],
};

const STANDING: Scenario = {
  name: "a house's standing from the server",
  steps: [
    step('standing', { spaceId: 's', token: true, status: 200, body: { founder_gone_at: null, grace_ends_at: null } }),
    step('standing', { spaceId: 's', token: true, status: 200, body: { founder_gone_at: '2026-11-01T00:00:00.000Z', grace_ends_at: '2026-12-01T00:00:00.000Z' } }),
    step('standing', { spaceId: 's', token: true, status: 200, body: { founder_gone_at: '', grace_ends_at: 5 } }),
    step('standing', { spaceId: 's', token: true, status: 200, body: [] }),
    step('standing', { spaceId: 's', token: true, status: 200, body: 'text' }),
    step('standing', { spaceId: 's', token: true, status: 200, body: null }),
    step('standing', { spaceId: 's', token: true, status: 200 }),
    step('standing', { spaceId: 's', token: true, status: 404, body: { error: 'not_found' } }),
    step('standing', { spaceId: 's', token: true, status: 404, body: { error: 'forbidden' } }),
    step('standing', { spaceId: 's', token: true, status: 404, body: 'not_found' }),
    step('standing', { spaceId: 's', token: true, status: 404 }),
    step('standing', { spaceId: 's', token: true, status: 401, body: { error: 'not_found' } }),
    step('standing', { spaceId: 's', token: true, status: 500 }),
    step('standing', { spaceId: 's', token: false, status: 404, body: { error: 'not_found' } }),
    step('standing', { spaceId: '', token: true, status: 404, body: { error: 'not_found' } }),
    step('standing', { spaceId: 's', token: true, status: 0 }),
  ],
};

const T = (d: number) => `2026-08-0${d}T10:00:00.000Z`;
const rec = (spaceId: string, id: string, over: Record<string, unknown> = {}) => ({
  spaceId, id, updatedAt: T(1), roomId: 'room-1', title: `Titel ${id}`, description: '', version: '1.0',
  fileName: `${id}.bin`, mimeType: 'application/octet-stream', sizeBytes: 1234, contentHash: 'a'.repeat(64),
  storageProvider: 'custom-s3', storageKey: `space-downloads/${spaceId}/${id}`, access: 'bound', entryKeyId: 'fk-1',
  publicListed: false, createdByDeviceId: F, createdAt: T(1), ...over,
});
const held = (spaceId: string, entryId: string, over: Record<string, unknown> = {}) => ({
  v: 1, space_id: spaceId, entry_id: entryId, account_id: 'acct-ich', account_public_key_jwk: {}, key_id: 'fk-1',
  wrapped_key: 'x', granted_at: T(2), expires_at: null, founder_id: F, ...over,
});

const LIBRARY: Scenario = {
  name: 'the library',
  steps: [
    step('library', {
      spaces: [{ id: 'sa', name: 'Haus A', founderId: F, members: [], rooms: [] }, { id: 'sb', founderId: F, members: [], rooms: [] }],
      records: [rec('sa', 'dl-1'), rec('sa', 'dl-2', { access: 'open' }), rec('sb', 'dl-3')],
      held: [held('sa', 'dl-1'), held('sa', 'dl-2', { granted_at: T(5) }), held('sb', 'dl-3', { granted_at: T(3), expires_at: T(4) }), held('sb', 'dl-4', { granted_at: T(1), expires_at: '2027-01-01T00:00:00.000Z' })],
      until: Date.parse('2026-08-06T00:00:00.000Z'),
    }),
    step('library', {
      spaces: [{ id: 'sa', name: 'Haus A', founderId: F, members: [], rooms: [] }],
      records: [],
      held: [held('sa', 'dl-1', { expires_at: 'kaputt' }), held('sa', 'dl-2', { expires_at: '' , granted_at: 'Ä' }), held('sa', 'dl-3', { granted_at: 'a' })],
      until: Date.parse('2026-08-06T00:00:00.000Z'),
    }),
    step('library', { spaces: [], records: [], held: [], until: 0 }),
    step('sweep', { at: [0, 1000, 60_000, 299_999, 300_000, 300_001, 900_000, 1_200_000] }),
  ],
};

const RECHECK: Scenario = {
  name: "the founder's other device asks again",
  steps: [
    step('recheck', {
      spaces: [{ id: 'test-house', alId: 'AL-H-1' }, { id: 'acting-house' }, { id: 'other-house' }, { id: 'fine-house' }, { id: 'own-house', founderId: 'ME' }],
      notes: ['test-house', 'acting-house', 'other-house', 'gone-house', 'own-house'],
      founderOf: ['test-house', 'acting-house', 'gone-house', 'own-house'],
      acting: ['acting-house'],
    }),
    step('recheck', { spaces: [{ id: 'a' }, { id: 'a', alId: 'x' }], notes: ['a'], founderOf: ['a'], acting: [] }),
    step('recheck', { spaces: [], notes: [], founderOf: [], acting: [] }),
  ],
};

export const SCENARIOS = [OWED, LADDER, GAINED, STANDING, LIBRARY, RECHECK];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));
const ME = 'AC-PCPC-1111-2222-3333-4444-0001';

/** A ladder run with stand-in timers: every timer fires at once, in order. */
async function ladder(run: (opts: { send: (to: string, sp: unknown) => void; setTimer: (fn: () => void, ms: number) => void; read: (id: string) => unknown }) => void, reads: unknown[]) {
  const sent: string[] = [];
  const pauses: number[] = [];
  const queue: (() => void)[] = [];
  let n = 0;
  const read = () => reads[Math.min(n++, reads.length - 1)];
  run({ send: (to) => { sent.push(to); }, setTimer: (fn, ms) => { pauses.push(ms); queue.push(fn); }, read });
  while (queue.length) queue.shift()!();
  return { sent, pauses };
}

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const S = await import('../../../src/app/lib/space-list-show');
  const truth = await import('../../../src/app/lib/space-truth');
  const session = await import('../../../src/app/auth/session-token');
  const lib = await import('../../../src/app/lib/space-library');
  const idx = await import('../../../src/app/lib/space-cloud-index-sync');
  const recheck = await import('../../../src/app/lib/space-anchor-recheck');
  const failures = await import('../../../src/app/lib/space-anchor-failure');
  const { webcrypto } = await import('node:crypto');
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const priv = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  const realFetch = globalThis.fetch;
  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'owed': return { ret: text(S.listOwedTo(val(a.space) as never, val(a.peer) as never)) };
      case 'gainedIds': return { ret: text(S.gainedIdsOf(new Set(val(a.before) as string[]), new Set(val(a.fresh) as string[]))) };
      case 'retry': return { ret: text([...S.LIST_SHOW_RETRY_MS]) };
      case 'showTo': {
        S.resetListShowRuns();
        const reads = val(a.reads) as unknown[];
        const out = await ladder((o) => {
          S.showListToSender(val(a.spaceId) as string, val(a.peer) as string, val(a.me) as string, o as never);
          if (a.twice !== undefined) S.showListToSender(val(a.spaceId) as string, val(a.peer) as string, val(a.me) as string, o as never);
        }, reads);
        return { ret: text(out) };
      }
      case 'showGained': {
        S.resetListShowRuns();
        const reads = val(a.reads) as unknown[];
        const out = await ladder((o) => {
          S.showGainedList(val(a.spaceId) as string, val(a.me) as string, val(a.gained) as string[], o as never);
          if (a.twice !== undefined) S.showGainedList(val(a.spaceId) as string, val(a.me) as string, val(a.twice) as string[], o as never);
        }, reads);
        return { ret: text(out) };
      }
      case 'standing': {
        if (val(a.token)) session.setSessionToken('tok-1');
        else session.clearSessionToken();
        const status = val(a.status) as number;
        globalThis.fetch = (async () => ({
          status, ok: status >= 200 && status < 300,
          json: async () => { if (a.body === undefined) throw new SyntaxError('no JSON'); return val(a.body); },
        })) as never;
        try {
          return { ret: text(await truth.askSpaceStanding(val(a.spaceId) as string)) };
        } finally {
          globalThis.fetch = realFetch;
          session.clearSessionToken();
        }
      }
      case 'library': {
        localStorage.setItem('aregoland_spaces', JSON.stringify(val(a.spaces)));
        for (const r of val(a.records) as { id: string }[]) idx.internalSaveSpaceRecord('download', r as never);
        localStorage.setItem('aregoland_space_download_entitlements', JSON.stringify(val(a.held)));
        const items = await lib.listLibraryItems({ now: val(a.until) as number });
        return { ret: text({ items, count: lib.countLibraryEntitlements() }) };
      }
      case 'sweep': {
        const at = val(a.at) as number[];
        const real = Date.now;
        const out: boolean[] = [];
        try {
          for (const t of at) {
            Date.now = () => 1_800_000_000_000 + t;
            out.push(lib.refreshLibraryThrottled());
          }
        } finally {
          Date.now = real;
        }
        return { ret: text(out) };
      }
      case 'recheck': {
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: pub, privateKeyJwk: priv, keyType: 'jwk', keyMaterial: 'software', createdAt: '' }));
        const spaces = (val(a.spaces) as Record<string, unknown>[]).map((s) => ({ name: s.id, founderId: 'AL-FOUNDER', members: [], channels: [], rooms: [], ...s, ...(s.founderId === 'ME' ? { founderId: ME } : {}) }));
        localStorage.setItem('aregoland_spaces', JSON.stringify(spaces));
        for (const id of val(a.notes) as string[]) failures.noteSpaceAnchorFailure(id, id, 'fremd', 200);
        const founderOf = new Set(val(a.founderOf) as string[]);
        const acting = new Set(val(a.acting) as string[]);
        const calls: unknown[] = [];
        recheck.anchorRecheckHooks.isFounderDevice = ((space: { id: string }) => founderOf.has(space.id)) as never;
        recheck.anchorRecheckHooks.actsForFounder = ((space: { id: string }) => acting.has(space.id)) as never;
        recheck.anchorRecheckHooks.anchor = (async (spaceId: string, gruenderId: string, auth: unknown, name: string, opts: unknown) => {
          calls.push({ spaceId, gruenderId, signs: !!(auth as { signingKey?: unknown })?.signingKey, name, opts });
          return { ok: true };
        }) as never;
        const asked = await recheck.recheckSiblingAnchorFailures();
        return { ret: text({ asked, calls }) };
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('house-small-rules-4459d', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 6 house small rules (4459d): every step is one web function of space-list-show.ts, space-truth.ts, space-library.ts or space-anchor-recheck.ts with its arguments as JSON text and its answer ret (JSON text, or the error it threw); ladder steps run with stand-in senders and timers (reads = the house per rung, the last repeats; ret = showings sent and pauses set); standing steps answer the fetch with status/body (absent = no JSON).',
      sources: ['src/app/lib/space-list-show.ts', 'src/app/lib/space-truth.ts', 'src/app/lib/space-library.ts', 'src/app/lib/space-anchor-recheck.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-small-rules', [
    ['no showing ran the whole ladder', (s) => s.op === 'showTo' && typeof s.ret === 'string' && s.ret.includes('300000')],
    ['no house was gone', (s) => s.op === 'standing' && typeof s.ret === 'string' && s.ret.includes('"gone"')],
    ['no entitlement had run out', (s) => s.op === 'library' && typeof s.ret === 'string' && s.ret.includes('"expired":true')],
    ['no broken house threw', (s) => throws(s)],
  ]);
}
