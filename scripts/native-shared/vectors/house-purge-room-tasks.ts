/**
 * The purge's follow-ups and the room tasks' small rules (N2 follow-up 5202e→g;
 * card 6 6.98/6.111/6.121): written by the web app's own `space-purge.ts`,
 * `room-tasks.ts`, `room-task-templates.ts`, `room-tasks-aggregator.ts` and
 * `room-task-attachments.ts` for the rules that stayed beside the core:
 *
 *   * what a purge clears beside the core's plan (emojis, image refs, the
 *     forced AL-ID notice, the anchor failure, the child's join wish, the
 *     founder-gone mark, the unreadable-chats note) and whether it leaves
 *     the deleted marker (yes unless asked not to);
 *   * who may send a task's photos, who gets the full task, what the others
 *     get (a stub without anything of the task, or the task without its
 *     proof), the photo container's id and its reading;
 *   * a template's due date (the anchor day plus whole days, the way the
 *     browser's date reads it);
 *   * which own id a house sees (a bound profile's, else the page's) — the
 *     same choice in the tasks and in their aggregation;
 *   * the attachment's size cap.
 *
 * Every step records its answer, the house stores after (the keys a purge
 * touches), the room-task sends (recipients and what each got) and the own
 * id the reminders were asked with. Since 5202g these rules run in the core
 * (`core/src/cards/house/room_flow.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_purge_room_tasks.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const S = 'space-5202g';
const S2 = 'space-5202g-other';
const PURGE_KEYS = ['aregoland_space_custom_emojis', 'aregoland_space_image_refs', 'aregoland_space_al_id_forced', 'aregoland_space_anchor_failed',
  'aregoland_child_space_join_wish', 'aregoland_space_founder_gone', 'aregoland_space_chats_unreadable', 'aregoland_deleted_spaces', 'aregoland_spaces'];

const PURGE: Scenario = {
  name: 'what a purge clears beside the core plan',
  steps: [
    step('as', { who: 'F' }), step('seed'), step('purge', {}),
    step('seed'), step('purge', { keepDeletedMarker: false }),
    step('seed'), step('purge', { keepDeletedMarker: true }),
    step('seed'), step('purge', { space: '' }),
  ],
};

const TASKS: Scenario = {
  name: 'who gets a room task and its photos',
  steps: [
    step('as', { who: 'F' }), step('house'),
    ...([
      { createdBy: 'A', assignedTo: ['B'] },
      { createdBy: 'B', assignedTo: ['C'] },
      { createdBy: 'C', assignedTo: ['B'], proofAttachment: { id: 'p' }, proofVisibility: 'requester_and_assignee' },
      { createdBy: 'A', assignedTo: ['B'], visibleToAll: false },
      { createdBy: 'A', assignedTo: ['B'], visibleToAll: false, proofAttachment: { id: 'p' }, proofVisibility: 'requester_and_assignee' },
      { createdBy: 'X', assignedTo: [] },
    ].flatMap((t) => [step('senders', { task: t }), step('full', { task: t }), step('fanOut', { task: t })])),
    ...[[S, 't1'], ['', 't'], ['a~b', 't']].map(([s, t]) => step('container', { space: s, task: t })),
    ...['room~space-5202g~t1', 'room~a~b~c', 'room~~t', 'room~s~', 'xroom~s~t', 'room~s~t ', 'room~ä~ü', '', 'task-1'].map((id) => step('parse', { id })),
  ],
};

const DUE: Scenario = {
  name: 'a template due date',
  steps: [
    ...[
      ['2026-01-31', 1], ['2026-01-31', 29], ['2024-02-28', 1], ['2026-02-28', 1], ['2026-02-30', 0], ['2026-04-31', 2],
      ['2026-12-31', 1], ['2026-03-01', -1], ['2026-01-05', 1.9], ['2026-01-05', -1.1], ['2026-01-05', 0], ['2026-01-05', 400],
      ['2026', 3], ['2026-02', 10], ['+002026-01-05', 1], ['0999-12-31', 1], ['0000-03-01', -1], ['-000001-01-01', 0],
      ['2026-13-01', 1], ['2026-00-10', 1], ['2026-01-32', 1], ['2026-01-00', 1], ['2026-1-5', 1], ['2026/01/05', 1], ['', 1],
      ['2026-01-05', null], ['2026-01-05', 'x'], ['2026-01-05', Infinity], ['2026-01-05', -1e9], ['+275760-09-13', 1], ['+275760-09-13', 0],
    ].map(([anchor, days]) => step('due', { anchor, days: typeof days === 'number' && !Number.isFinite(days) ? 'Infinity' : days })),
  ],
};

const OWN: Scenario = {
  name: 'which own id a house sees',
  steps: [
    step('as', { who: 'F' }), step('house'),
    step('ownId', { space: S }),
    step('bind', { space: S, profile: true }), step('ownId', { space: S }), step('ownId', { space: S2 }),
    step('bind', { space: S, profile: true, keys: false }), step('ownId', { space: S }),
    step('bind', { space: S, active: true }), step('ownId', { space: S }),
  ],
};

const ATTACH: Scenario = {
  name: 'the attachment size cap',
  steps: [0, 100 * 1024 * 1024, 100 * 1024 * 1024 + 1, 5e9].map((size) => step('encrypt', { size })),
};

export const SCENARIOS = [PURGE, TASKS, DUE, OWN, ATTACH];

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const purge = await import('../../../src/app/lib/space-purge');
  const tasks = await import('../../../src/app/lib/room-tasks');
  const templates = await import('../../../src/app/lib/room-task-templates');
  const agg = await import('../../../src/app/lib/room-tasks-aggregator');
  const att = await import('../../../src/app/lib/room-task-attachments');
  const registry = await import('../../../src/app/lib/identities/registry');
  const keysStore = await import('../../../src/app/lib/identities/keys');
  const ls = globalThis.localStorage;
  const T0 = '2026-10-01T09:00:00.000Z';
  const ids: Record<string, string> = { F: 'f1f1f1f1f1f1f1f1f1f1f1f1', A: 'a2a2a2a2a2a2a2a2a2a2a2a2', B: 'b3b3b3b3b3b3b3b3b3b3b3b3', C: 'c4c4c4c4c4c4c4c4c4c4c4c4', X: 'e5e5e5e5e5e5e5e5e5e5e5e5', P: 'd6d6d6d6d6d6d6d6d6d6d6d6' };
  const label = (s: string) => { for (const [k, v] of Object.entries(ids)) if (s === v) return `@${k}`; return s; };
  const idOf = (k: unknown) => (typeof k === 'string' && ids[k] ? ids[k] : k);
  const house = (sid: string) => ({
    id: sid, name: sid, founderId: ids.F, createdAt: T0, channels: [], rooms: [],
    members: [
      { deviceId: ids.F, role: 'founder', roles: ['founder'], joinedAt: T0 },
      { deviceId: ids.A, role: 'admin', roles: ['admin'], joinedAt: T0 },
      { deviceId: ids.B, role: 'member', roles: ['member'], joinedAt: T0 },
      { deviceId: ids.C, role: 'member', roles: ['member', 'admin'], joinedAt: T0 },
    ],
  });
  // The reminders' own id, seen at the core's door.
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
  const realQuery = proto.query;
  const asked: unknown[] = [];
  proto.query = function (card: unknown, q: string) {
    try {
      const o = JSON.parse(q) as { roles?: { q?: string; me?: string } };
      if (o.roles?.q === 'roomTaskReminderItems') asked.push(label(JSON.parse(o.roles.me ?? 'null') ?? 'null'));
    } catch { /* not ours */ }
    return realQuery.call(this, card, q);
  };
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const task = (t: Record<string, unknown>) => ({
    id: 'task-1', spaceId: S, roomId: 'room-1', title: 'Rasen mähen', description: 'Hinten', reminders: [{ at: 1 }], priority: 'high', color: 'red',
    status: 'open', createdAt: T0, updatedAt: T0, ...t, createdBy: idOf(t.createdBy), assignedTo: (t.assignedTo as string[]).map(idOf),
  });

  const run = async (st: Step, events: string[]): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    asked.length = 0;
    let ret: unknown = null;
    let stores = false;
    switch (st.op) {
      case 'as': ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ids[val(a.who) as string], displayName: 'x', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: T0 })); break;
      case 'house': ls.setItem('aregoland_spaces', JSON.stringify([house(S), house(S2)])); break;
      case 'seed': {
        ls.setItem('aregoland_spaces', JSON.stringify([house(S), house(S2)]));
        const both = (v: unknown) => JSON.stringify({ [S]: v, [S2]: v });
        ls.setItem('aregoland_space_custom_emojis', both([{ shortcode: 'ok', dataUrl: 'data:image/png;base64,AA', addedAt: T0 }]));
        ls.setItem('aregoland_space_image_refs', both({ banner: 'b' }));
        ls.setItem('aregoland_space_al_id_forced', both({ at: T0 }));
        ls.setItem('aregoland_space_anchor_failed', both({ at: T0 }));
        ls.setItem('aregoland_child_space_join_wish', JSON.stringify([{ spaceId: S, at: T0 }, { spaceId: S2, at: T0 }]));
        ls.setItem('aregoland_space_founder_gone', both({ at: T0 }));
        ls.setItem('aregoland_space_chats_unreadable', JSON.stringify([S]));
        ls.removeItem('aregoland_deleted_spaces');
        break;
      }
      case 'purge': {
        const sp = a.space !== undefined ? (val(a.space) as string) : S;
        const opts = a.keepDeletedMarker !== undefined ? { keepDeletedMarker: val(a.keepDeletedMarker) as boolean } : undefined;
        await purge.purgeSpaceData(sp, opts);
        stores = true;
        break;
      }
      case 'senders': ret = tasks.roomTaskPhotoSenders(S, task(val(a.task) as Record<string, unknown>) as never); break;
      case 'full': ret = tasks.roomTaskFullRecipients(S, task(val(a.task) as Record<string, unknown>) as never); break;
      case 'fanOut': tasks.fanOutRoomTaskUpsert(S, task(val(a.task) as Record<string, unknown>) as never); break;
      case 'container': ret = tasks.roomTaskPhotoContainer(val(a.space) as string, val(a.task) as string); break;
      case 'parse': ret = tasks.parseRoomTaskPhotoContainer(val(a.id) as string); break;
      case 'due': {
        const d = val(a.days);
        ret = templates.computeDueDate(val(a.anchor) as string, (d === 'Infinity' ? Infinity : d) as number) ?? null;
        break;
      }
      case 'bind': {
        const sp = val(a.space) as string;
        if (registry.bindingFor('haus', sp)) registry.leaveBinding('haus', sp, sp);
        if (a.profile !== undefined) {
          registry.putIdentity({ id: 'profile-P', deviceIds: [ids.P], alId: 'AL-P', nickname: 'P', avatar: null, createdAt: T0, hidden: false } as never);
          if (a.keys !== undefined && val(a.keys) === false) ls.removeItem('aregoland_identity_keys_profile-P');
          else keysStore.writeIdentityKeys({ identityId: 'profile-P', deviceId: ids.P, publicKeyJwk: { kty: 'EC' }, privateKeyJwk: { kty: 'EC', d: 'x' }, eudiHash: 'h', profileRoot: ids.P, accountSecret: null } as never);
          registry.bindIdentity('profile-P', 'haus', sp);
        }
        if (a.active !== undefined) {
          registry.bindIdentity('profile-P', 'haus', sp);
          ls.setItem('aregoland_active_signal_identity', 'profile-P');
        } else ls.removeItem('aregoland_active_signal_identity');
        break;
      }
      case 'ownId': {
        const sp = val(a.space) as string;
        tasks.houseReminderItems([sp]);
        ret = { aggregator: label(agg.myIdIn(sp, ids.F)), tasks: asked[0] ?? null };
        break;
      }
      case 'encrypt': {
        const size = val(a.size) as number;
        const blob = { size, arrayBuffer: async () => new ArrayBuffer(4) } as unknown as Blob;
        try { await att.encryptBlob(blob, key, new Uint8Array(12)); ret = 'encrypted'; } catch (e) { ret = { name: (e as Error).name, limit: (e as { limitBytes?: number }).limitBytes ?? null }; }
        break;
      }
      default: throw new Error(`house-purge-room-tasks vectors: no op ${st.op}`);
    }
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    const back = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' ? label(x) : x)));
    const sends = events.filter((e) => e.startsWith('aregoland-send-room-task-upsert ')).map((e) => JSON.parse(e.slice('aregoland-send-room-task-upsert '.length)));
    return {
      ret: text(back({
        ret,
        sends: sends.map((d) => ({ to: d.recipientDeviceIds, task: d.msg.task })),
        ...(stores ? { stores: Object.fromEntries(PURGE_KEYS.map((k) => [k, ls.getItem(k)])) } : {}),
      })),
    };
  };
  return { run, restore: () => { proto.query = realQuery; } };
}

export async function build() {
  return withRig('house-purge-room-tasks-5202g', [], async (rig) => {
    const { run, restore } = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, async (st) => {
        rig.events.length = 0;
        return run(st, rig.events);
      });
      return {
        note: "Card 6 purge follow-ups and room-task rules (5202g): what a purge clears beside the core's plan and whether it leaves the deleted marker; who may send a task's photos, who gets the full task and what the others get; the photo container's id and its reading; a template's due date; which own id a house sees; the attachment size cap. Each step: its answer, the room-task sends [recipients, task], the purge's stores after. Device ids as @<letter>.",
        sources: ['src/app/lib/space-purge.ts', 'src/app/lib/room-tasks.ts', 'src/app/lib/room-task-templates.ts', 'src/app/lib/room-tasks-aggregator.ts', 'src/app/lib/room-task-attachments.ts'],
        scenarios: played,
      };
    } finally {
      restore();
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-purge-room-tasks', [
    ['no stub went out', (s) => s.op === 'fanOut' && typeof s.ret === 'string' && s.ret.includes('"title":""')],
    ['no due date rolled over', (s) => s.op === 'due' && typeof s.ret === 'string' && s.ret.includes('2026-03-02')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
