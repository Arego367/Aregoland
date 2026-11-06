/**
 * The house node, slice d (N2, 4017e; card 6 part 10d): what the house's node
 * is handed and what it hands back, written by the web app's own functions in
 * `node-house-state.ts`, `node-folder-keys.ts` and `node-room-tasks.ts` — the
 * `house_state` message (every channel and room of the house in the sync's
 * wire form over the founder's own payload), the wait of an owed send, which
 * folder key goes `open`, the `folder_keys` message and the catch-up request,
 * the receive check of the node's folder keys (form, bounds, the setting time
 * capped at five minutes ahead), the `room_task` message and what the node's
 * `room_tasks` message carries (each list cut to 100).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the moment it ran (`now`), what the web's
 * `Date.parse` reads of each `setAt` text in them (`dates`) and its answer (`ret`, JSON text or
 * `throws <name>`).
 *
 * Since 4017e these functions are adapters over the core
 * (`core/src/cards/house/node_state.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_node_state.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-node-state-4017e');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  /**
   * What the web's `Date.parse` reads of every `setAt` text in the arguments
   * (`null` = NaN) — independent of who parsed it, so the file stays the same
   * once the core reads the ISO ones itself.
   */
  const datesIn = (v: unknown, out: Record<string, number | null> = {}): Record<string, number | null> => {
    if (Array.isArray(v)) v.forEach((x) => datesIn(x, out));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (k === 'setAt' && typeof x === 'string') { const ms = RealDate.parse(x); out[x] = Number.isNaN(ms) ? null : ms; } else datesIn(x, out);
      }
    }
    return out;
  };
  g.Date = PinnedDate;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const hs = await import('../../../src/app/lib/node-house-state');
    const fk = await import('../../../src/app/lib/node-folder-keys');
    const rt = await import('../../../src/app/lib/node-room-tasks');
    const S = 'space-4017-stand';
    const NOW = FIXED_NOW;

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, now = NOW) => {
      clock = now;
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), now: clock, dates: fn === 'nodeFolderKeysTaken' ? datesIn(args) : {}, ret });
    };

    // ── the house state ──────────────────────────────────────────────────────
    const ch = (id: string, x: Record<string, unknown> = {}) => ({ id, spaceId: S, name: `Kanal ${id}`, isGlobal: false, readRoles: ['founder'], writeRoles: ['founder'], public: false, excludedMemberIds: [], lastMessageTime: '2026-10-21T11:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z', messages: [{ text: 'kein Teil des Stands' }], unread: 3, ...x });
    const room = (id: string, x: Record<string, unknown> = {}) => ({ id, spaceId: S, name: `Raum ${id}`, creatorId: 'dev-f', moderatorId: 'dev-m', memberIds: ['dev-m'], parentRoomId: null, orgVisibility: 'all', visibleRoles: ['admin'], cloudFolderId: 'f-1', cloudFolderSetAt: '2026-10-02T00:00:00.000Z', channels: [ch(`${id}-c`)], createdAt: '2026-10-01T00:00:00.000Z', tasks: ['nicht im Stand'], ...x });
    const base = { space_id: S, name: 'Haus', members: [{ deviceId: 'dev-f' }], channels: [ch('nur-sichtbar')], rooms: [], founderId: 'dev-f' };
    for (const [label, space, b] of [
      ['channels and rooms', { id: S, channels: [ch('a'), ch('b', { isGlobal: true, public: true })], rooms: [room('r1'), room('r2', { parentRoomId: 'r1', channels: undefined })] }, base],
      ['a channel without its fields', { id: S, channels: [{ id: 'x' }], rooms: [] }, base],
      ['no channels or rooms', { id: S }, base],
      ['channels null', { id: S, channels: null, rooms: null }, base],
      ['the payload names other channels', { id: S, channels: [ch('a')], rooms: [] }, { ...base, channels: [ch('fremd')], rooms: [room('fremd')] }],
      ['the payload carries more members', { id: S, channels: [], rooms: [] }, { ...base, roleMatrix: { v: 1 }, nodeGrants: [{ node_id: 'node-x' }] }],
      ['a room whose channels are not a list', { id: S, channels: [], rooms: [room('r', { channels: 'c' })] }, base],
      ['a null channel', { id: S, channels: [null], rooms: [] }, base],
    ] as Array<[string, unknown, unknown]>) {
      await add(`house state: ${label}`, 'nodeHouseStateMessage', { space, base: b }, () => hs.nodeHouseStateMessage(space as never, b as never));
    }
    const timing = { retryMs: 30_000, retryMaxMs: 600_000 };
    for (const [label, prev] of [['the first miss', undefined], ['after 30 s', 30_000], ['after 5 min', 300_000], ['after 8 min', 480_000], ['after the bound', 600_000], ['after a zero wait', 0]] as Array<[string, number | undefined]>) {
      await add(`owed wait: ${label}`, 'nextOwedWait', { prevWaitMs: prev, timing }, () => hs.nextOwedWait(prev, timing));
    }

    // ── folder keys ──────────────────────────────────────────────────────────
    for (const [label, a] of [
      ['my key, no restriction', ['dev-me', 'dev-me', undefined, undefined]], ['my key, restricted here', ['dev-me', 'dev-me', 'restricted', undefined]],
      ['my key, restricted by the signed policy', ['dev-me', 'dev-me', undefined, 'restricted']], ['my key, open policies', ['dev-me', 'dev-me', 'open', 'open']],
      ['another member\'s key', ['dev-other', 'dev-me', undefined, undefined]], ['a mode in upper case', ['dev-me', 'dev-me', 'RESTRICTED', undefined]],
    ] as Array<[string, [string, string, string | undefined, string | undefined]]>) {
      await add(`open: ${label}`, 'folderKeyGoesOpen', { setBy: a[0], myDeviceId: a[1], localMode: a[2], signedMode: a[3] }, () => fk.folderKeyGoesOpen(...a));
    }
    const KEY = Buffer.alloc(32, 9).toString('base64');
    const gen = (i: number, x: Record<string, unknown> = {}) => ({ folderId: `f-${i}`, keyId: `k-${i}`, keyBase64: KEY, setBy: 'dev-me', setAt: '2026-10-21T11:00:00.000Z', trust: 'authority', open: true, ...x });
    await add('folder keys message: two keys', 'nodeFolderKeysMessage', { spaceId: S, keys: [gen(1), gen(2, { open: false, trust: 'member' })] }, () => fk.nodeFolderKeysMessage(S, [gen(1), gen(2, { open: false, trust: 'member' })]));
    await add('folder keys message: none', 'nodeFolderKeysMessage', { spaceId: S, keys: [] }, () => fk.nodeFolderKeysMessage(S, []));
    await add('folder key request', 'nodeFolderKeyRequest', { spaceId: S }, () => fk.nodeFolderKeyRequest(S));
    const nk = (x: Record<string, unknown> = {}) => ({ folderId: 'f-1', keyId: 'k-1', keyBase64: KEY, setBy: 'dev-setter', setAt: '2026-10-21T11:00:00.000Z', trust: 'authority', ...x });
    for (const [label, msg] of [
      ['a key', { keys: [nk()] }], ['a member\'s key', { keys: [nk({ trust: 'member' })] }], ['no trust named', { keys: [nk({ trust: undefined })] }],
      ['set four minutes ahead', { keys: [nk({ setAt: new RealDate(NOW + 4 * 60_000).toISOString() })] }], ['set an hour ahead', { keys: [nk({ setAt: new RealDate(NOW + 3_600_000).toISOString() })] }],
      ['set in the year 2400', { keys: [nk({ setAt: '2400-01-01T00:00:00.000Z' })] }], ['set in the year 1900', { keys: [nk({ setAt: '1900-06-01T12:00:00Z' })] }],
      ['a date only', { keys: [nk({ setAt: '2026-10-20' })] }], ['with an offset', { keys: [nk({ setAt: '2026-10-21T13:00:00+02:00' })] }],
      ['an English date', { keys: [nk({ setAt: 'Tue, 20 Oct 2026 10:00:00 GMT' })] }], ['an unreadable date', { keys: [nk({ setAt: 'gestern' })] }], ['a date as a number', { keys: [nk({ setAt: NOW })] }],
      ['a key of 31 bytes', { keys: [nk({ keyBase64: Buffer.alloc(31, 9).toString('base64') })] }], ['a key in base64url', { keys: [nk({ keyBase64: Buffer.alloc(32, 0xff).toString('base64').replace(/\//g, '_') })] }],
      ['a folder of 200 units', { keys: [nk({ folderId: 'f'.repeat(200) })] }], ['a folder of 201 units', { keys: [nk({ folderId: 'f'.repeat(201) })] }],
      ['a key id of 201 units', { keys: [nk({ keyId: 'k'.repeat(201) })] }], ['no setter', { keys: [nk({ setBy: '' })] }], ['no folder', { keys: [nk({ folderId: undefined })] }],
      ['fifty-one keys', { keys: Array.from({ length: 51 }, (_, i) => nk({ folderId: `f-${i}` })) }], ['keys no list', { keys: { 0: nk() } }], ['nothing', {}],
      ['a null key', { keys: [null] }], ['extra members', { keys: [nk({ founder: true, open: true })] }],
    ] as Array<[string, unknown]>) {
      await add(`folder keys taken: ${label}`, 'nodeFolderKeysTaken', { msg, now: NOW }, () => fk.nodeFolderKeysTaken(msg as never, NOW));
    }

    // ── room tasks ───────────────────────────────────────────────────────────
    for (const [label, change] of [
      ['an upsert', { op: 'upsert', task: { id: 't-1', title: 'Müll' } }], ['a removal', { op: 'remove', taskId: 't-1', removedAt: '2026-10-21T11:00:00.000Z' }],
      ['a comment', { op: 'comment', comment: { id: 'c-1', authorId: 'dev-m', text: 'erledigt' } }], ['a change naming another kind', { op: 'upsert', task: {}, kind: 'house_state', spaceId: 'space-other' }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`room task message: ${label}`, 'nodeRoomTaskMessage', { spaceId: S, change }, () => rt.nodeRoomTaskMessage(S, change as never));
    }
    const task = (i: number) => ({ id: `t-${i}`, title: `Aufgabe ${i}` });
    for (const [label, msg] of [
      ['all three', { removed: [{ id: 't-9', removedAt: '2026-10-21T10:00:00.000Z' }], tasks: [task(1)], comments: [{ id: 'c-1', authorId: 'dev-m', text: 'ok' }] }],
      ['a removal without id', { removed: [{ removedAt: 'x' }, { id: 5 }, null, { id: 't-2' }] }], ['a comment without author', { comments: [{ id: 'c' }, { id: 'c2', authorId: 7 }, null, { id: 'c3', authorId: 'dev-x' }] }],
      ['a hundred and one tasks', { tasks: Array.from({ length: 101 }, (_, i) => task(i)) }], ['tasks as an object', { tasks: { 0: task(0) } }], ['nothing', {}],
      ['null tasks pass on', { tasks: [null, 'text', task(1)] }],
    ] as Array<[string, unknown]>) {
      await add(`room task lists: ${label}`, 'nodeRoomTaskLists', { msg }, () => rt.nodeRoomTaskLists(msg as never));
    }

    return {
      note: 'Card 6 house node, slice d (4017e): every case is one web function of node-house-state.ts, node-folder-keys.ts or node-room-tasks.ts with its arguments (args, each JSON text), the moment it ran (now), what the web\'s Date.parse reads of each setAt text in them (dates; null = NaN) and its answer (ret, JSON text or "throws <name>").',
      cases,
    };
  } finally {
    g.Date = RealDate;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-node-state: no case where ${what}`);
  };
  any('a house state was built', (c) => c.fn === 'nodeHouseStateMessage' && (c.ret ?? '').includes('house_state'));
  any('a folder key was taken', (c) => c.fn === 'nodeFolderKeysTaken' && (c.ret ?? '[]') !== '[]');
  any('a folder key was refused', (c) => c.fn === 'nodeFolderKeysTaken' && c.ret === '[]');
  if (cases.length < 55) problems.push(`house-node-state: only ${cases.length} cases`);
  return problems;
}
