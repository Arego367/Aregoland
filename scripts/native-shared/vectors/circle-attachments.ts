/**
 * Circle attachment vectors (N2, card 11 11.20, 2944e/2950d/2950q, 4006): the
 * record half of the group attachments (`group-attachments.ts`) — the bytes
 * stay in IndexedDB on the web — written by the web app's own functions:
 *
 * * the queue of every line `aregoland_attachment_pending_<room>` (stored
 *   form): the loader over every stored shape (a bare id from before 2950q,
 *   objects with and without a string id, junk, broken text), add with its
 *   dedupe by id and the cap of 200 refusing the NEW entry, remove (which
 *   always writes), the whole-queue writer, the rooms with a queue (shelf
 *   included), taking gone attachments out of every queue, a refusing store;
 * * the orphan run's record `aregoland_attachment_orphans` (stored form):
 *   first seen, kept through the grace of 14 days, doomed after it, a blob
 *   that lives again forgotten, stored texts of other shapes, ids named like
 *   `Object.prototype`'s members and like array indices;
 * * the head of an attachment `attachment_start` (sent form): every field's
 *   rule, foreign and over-long input, the receipt id dropped when malformed;
 * * the sender binding at the head and at the end: the claimed sender bound
 *   to the line's peer by account, then a member of the group — or for
 *   `scope: 'task'` an invited member or the author of the shared task.
 *
 * The clock moves one minute per step unless a step sets `now`. Records the
 * caller builds and every answer are recorded as JSON TEXT. The account rule
 * (`isSenderAccountProven`) runs on my identity and my linked devices
 * (`identity`); a step of the binding records the task's allowed ids as the
 * web answers them (`taskAnswer`). An entry the queue gets is stamped by the
 * web first (`circle-receipts.ts`, the receipt marks stay there) — the step
 * records the stamped entry (`stamped`).
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_attachments.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const R1 = 'me1:a1';
const R2 = 'me1:b1';
const PENDING = 'aregoland_attachment_pending_';
const ORPHANS = 'aregoland_attachment_orphans';
const KEYS = [ORPHANS, `${PENDING}${R1}`, `${PENDING}${R2}`, `${PENDING}me1:c1`] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);
const att = (n: number) => `att-${n.toString(16).padStart(20, '0')}`;
const item = (n: number, over: Record<string, unknown> = {}) => ({ attachmentId: att(n), groupId: 'g1', ...over });

const HEAD = { _t: 'attachment_start', senderDeviceId: 'a1', attachmentId: att(1), mime: 'image/jpeg', groupId: 'g1', totalChunks: 3 };
const head = (over: Record<string, unknown> = {}, drop: string[] = []) => {
  const h: Record<string, unknown> = { ...HEAD, ...over };
  for (const k of drop) delete h[k];
  return j(h);
};

const SCENARIOS: Scenario[] = [
  {
    name: 'queue',
    steps: [
      { op: 'load', room: R1 },
      { op: 'rooms' },
      { op: 'add', room: R1, item: j(item(1)), ack: 'ob-1' },
      { op: 'add', room: R1, item: j(item(2, { scope: 'task', groupId: 't1' })), ack: null },
      // The same id again: already waiting, nothing written, no event.
      { op: 'add', room: R1, item: j(item(1, { groupId: 'g2' })), ack: 'ob-9' },
      { op: 'add', room: R2, item: j(item(3)), ack: 'ob-3' },
      { op: 'load', room: R1 },
      { op: 'rooms' },
      { op: 'remove', room: R1, id: att(1) },
      // Not there: written all the same (the event too).
      { op: 'remove', room: R1, id: att(77) },
      { op: 'remove', room: R1, id: att(2) },
      { op: 'load', room: R1 },
      { op: 'rooms' },
      // The whole-queue writer (the receipt operations).
      { op: 'write', room: R1, items: j([{ attachmentId: att(5), _receipt: { ackId: 'x', triesUntil: T0 } }, { attachmentId: att(6) }]) },
      { op: 'write', room: R1, items: j([]) },
      { op: 'load', room: R1 },
    ],
  },
  {
    name: 'queue-stored-shapes',
    steps: [
      // Before 2950q only the id lay there; junk of every kind is left out.
      { op: 'raw', key: `${PENDING}${R1}`, value: j([att(1), item(2), { attachmentId: 5 }, null, 7, [att(3)], { groupId: 'g1' }, '', { attachmentId: '', x: 1 }, true, { attachmentId: att(4), _receipt: 'kaputt', extra: { a: [1] } }]) },
      { op: 'load', room: R1 },
      { op: 'add', room: R1, item: j(item(1)), ack: 'ob-1' },
      { op: 'add', room: R1, item: j(item(9)), ack: 'ob-9' },
      { op: 'load', room: R1 },
      // Remove writes the loaded list back: the bare id is an object now, the junk gone.
      { op: 'remove', room: R1, id: att(2) },
      { op: 'load', room: R1 },
      { op: 'raw', key: `${PENDING}${R1}`, value: '{"attachmentId":"att-1"}' },
      { op: 'load', room: R1 },
      { op: 'add', room: R1, item: j(item(1)), ack: null },
      { op: 'raw', key: `${PENDING}${R1}`, value: 'kaputt' },
      { op: 'load', room: R1 },
      { op: 'remove', room: R1, id: att(1) },
      { op: 'raw', key: `${PENDING}${R1}`, value: '' },
      { op: 'load', room: R1 },
      { op: 'raw', key: `${PENDING}${R1}`, value: 'null' },
      { op: 'load', room: R1 },
      { op: 'raw', key: `${PENDING}${R1}`, value: j(['\ud800', { attachmentId: 'ü\u0000', constructor: 1, __proto__x: 2 }]) },
      { op: 'load', room: R1 },
      { op: 'remove', room: R1, id: 'nichts' },
      { op: 'raw', key: `${PENDING}${R1}`, value: null },
      { op: 'rooms' },
    ],
  },
  {
    name: 'queue-cap',
    steps: [
      { op: 'raw', key: `${PENDING}${R1}`, value: j(Array.from({ length: 199 }, (_, k) => item(1000 + k))) },
      { op: 'add', room: R1, item: j(item(1)), ack: 'ob-1' },
      // Full: the new entry is refused, never the oldest pushed out.
      { op: 'add', room: R1, item: j(item(2)), ack: 'ob-2' },
      // A waiting one again: still `true`.
      { op: 'add', room: R1, item: j(item(1000)), ack: 'ob-1' },
      { op: 'raw', key: `${PENDING}${R1}`, value: j([...Array.from({ length: 150 }, (_, k) => att(2000 + k)), ...Array.from({ length: 60 }, (_, k) => 'junk' + k).map((x) => ({ x }))]) },
      { op: 'add', room: R1, item: j(item(3)), ack: null },
      { op: 'load', room: R1, count: true },
    ],
  },
  {
    name: 'queue-drop',
    steps: [
      { op: 'add', room: R1, item: j(item(1)), ack: 'ob-1' },
      { op: 'add', room: R1, item: j(item(2)), ack: 'ob-2' },
      { op: 'add', room: R2, item: j(item(2)), ack: 'ob-2' },
      { op: 'raw', key: `${PENDING}me1:c1`, value: j([att(3)]) },
      { op: 'drop', ids: [att(2), att(3), att(99)] },
      { op: 'rooms' },
      { op: 'load', room: R1 },
      { op: 'drop', ids: [] },
      { op: 'drop', ids: [att(1)] },
      { op: 'rooms' },
    ],
  },
  {
    name: 'queue-full-store',
    steps: [
      { op: 'add', room: R1, item: j(item(1)), ack: 'ob-1' },
      { op: 'full', on: true },
      // Refused: on the shelf, so the room stays found and the load sees it.
      { op: 'add', room: R2, item: j(item(2)), ack: 'ob-2' },
      { op: 'rooms' },
      { op: 'load', room: R2 },
      { op: 'add', room: R1, item: j(item(3)), ack: null },
      { op: 'load', room: R1 },
      // Removing the last entry drops the key — that goes even when full.
      { op: 'remove', room: R2, id: att(2) },
      { op: 'rooms' },
      { op: 'write', room: R1, items: j([item(4)]) },
      { op: 'full', on: false },
      { op: 'write', room: R1, items: j([item(5)]) },
      { op: 'load', room: R1 },
    ],
  },
  {
    name: 'orphans',
    steps: [
      { op: 'orphans', listing: [{ id: att(1), live: false }, { id: att(2), live: true }, { id: att(3), live: false }] },
      { op: 'orphans', listing: [{ id: att(1), live: false }, { id: att(3), live: false }], now: T0 + 7 * DAY },
      // Lives again: forgotten, and a later orphaning starts its grace anew.
      { op: 'orphans', listing: [{ id: att(1), live: false }, { id: att(3), live: true }], now: T0 + 13 * DAY },
      { op: 'orphans', listing: [{ id: att(1), live: false }, { id: att(3), live: false }], now: T0 + 14 * DAY },
      { op: 'orphans', listing: [{ id: att(3), live: false }], now: T0 + 28 * DAY - 1 },
      { op: 'orphans', listing: [{ id: att(3), live: false }], now: T0 + 28 * DAY },
      { op: 'orphans', listing: [], now: T0 + 29 * DAY },
    ],
  },
  {
    name: 'orphans-stored-shapes',
    steps: [
      { op: 'raw', key: ORPHANS, value: j({ [att(1)]: T0 - 20 * DAY, [att(2)]: String(T0 - 20 * DAY), [att(3)]: null, [att(4)]: T0 - 13 * DAY, [att(5)]: 1e400 }) },
      { op: 'orphans', listing: [1, 2, 3, 4, 5, 6].map((n) => ({ id: att(n), live: false })) },
      { op: 'raw', key: ORPHANS, value: j([T0 - 30 * DAY]) },
      { op: 'orphans', listing: [{ id: '0', live: false }, { id: att(7), live: false }] },
      { op: 'raw', key: ORPHANS, value: 'kaputt' },
      { op: 'orphans', listing: [{ id: att(8), live: false }] },
      { op: 'raw', key: ORPHANS, value: 'null' },
      { op: 'orphans', listing: [{ id: att(8), live: false }] },
      { op: 'raw', key: ORPHANS, value: '17' },
      { op: 'orphans', listing: [{ id: att(8), live: false }] },
      // Ids named like Object.prototype's members and like array indices.
      { op: 'raw', key: ORPHANS, value: '{"constructor": 5, "toString": 5, "__proto__": 5, "hasOwnProperty": "x"}' },
      { op: 'orphans', listing: ['constructor', 'toString', '__proto__', 'hasOwnProperty', '10', '2', 'b', 'a', '01', '4294967295', '4294967294', '-1'].map((id) => ({ id, live: false })) },
      { op: 'orphans', listing: ['constructor', 'toString', '__proto__', '10', '2', 'b', 'a', '01', '4294967295', '4294967294', '-1'].map((id) => ({ id, live: false })), now: T0 + 15 * DAY },
      { op: 'raw', key: ORPHANS, value: j({ [att(9)]: T0 - DAY }) },
      // The same id twice in one listing.
      { op: 'orphans', listing: [{ id: att(9), live: false }, { id: att(9), live: true }, { id: att(9), live: false }] },
      { op: 'full', on: true },
      { op: 'orphans', listing: [{ id: att(10), live: false }], now: T0 - 20 * DAY },
      { op: 'orphans', listing: [{ id: att(10), live: false }] },
    ],
  },
  {
    name: 'head',
    steps: [
      { op: 'head', head: head() },
      { op: 'head', head: head({ scope: 'task', _ob: 'ob-1' }) },
      { op: 'head', head: head({ scope: 'group', _ob: '' }) },
      { op: 'head', head: head({ scope: 'other' }) },
      { op: 'head', head: head({ scope: null }) },
      { op: 'head', head: head({ scope: '' }) },
      { op: 'head', head: head({ _ob: 5 }) },
      { op: 'head', head: head({ _ob: 'a\u0001b' }) },
      { op: 'head', head: head({ _ob: 'x'.repeat(201) }) },
      { op: 'head', head: head({ _ob: 'x'.repeat(200) }) },
      // Chunk counts.
      ...[0, -1, 1, 1.5, 600, 601, 4e9, '3', null, true, 1e400, -0, 599.9999999999999, 1e-7].map((totalChunks) => ({ op: 'head', head: head({ totalChunks }) })),
      { op: 'head', head: head({}, ['totalChunks']) },
      // The id in its form only.
      ...[att(1).toUpperCase().replace('ATT', 'att'), 'att-123', `${att(1)}0`, '../x', ` ${att(1)}`, `${att(1)}\n`, 5].map((attachmentId) => ({ op: 'head', head: head({ attachmentId }) })),
      { op: 'head', head: head({}, ['attachmentId']) },
      // Mime as a mime.
      ...['image/png', 'IMAGE/JPEG', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '<script>', 'image/', '/jpeg', 'image/jpeg ', 'image/jp eg', `${'a'.repeat(64)}/b`, `${'a'.repeat(65)}/b`, `a/${'b'.repeat(64)}`, `a/${'b'.repeat(65)}`, 'a!#$&^_.+-/b+c', '-a/b', 'a/.b', '\u017f/b', '\u212a/b', 'a/b/c', '', 7].map((mime) => ({ op: 'head', head: head({ mime }) })),
      // Sender and group: wire ids.
      ...['', 'x'.repeat(200), 'x'.repeat(201), 'a\u0000', 'a\u001f', 'a\u007f', 'a\u0080', '\ud83d', 'ü', 9].map((senderDeviceId) => ({ op: 'head', head: head({ senderDeviceId }) })),
      ...['', 'g'.repeat(201), 'g\t', {}, ['g1']].map((groupId) => ({ op: 'head', head: head({ groupId }) })),
      { op: 'head', head: head({}, ['senderDeviceId']) },
      { op: 'head', head: head({}, ['groupId']) },
      // Foreign input.
      { op: 'head', head: 'null' },
      { op: 'head', head: '[]' },
      { op: 'head', head: j([HEAD]) },
      { op: 'head', head: '"attachment_start"' },
      { op: 'head', head: '42' },
      { op: 'head', head: '{}' },
      { op: 'head', head: head({ extra: 'z'.repeat(20_000), constructor: 'x', __proto__: { scope: 'task' } }) },
      { op: 'head', head: '{"_t":"attachment_start","senderDeviceId":"a1","attachmentId":"att-00000000000000000001","mime":"image/jpeg","groupId":"g1","totalChunks":3,"__proto__":{"scope":"task","_ob":"ob"}}' },
      { op: 'head', head: '{"_t":"attachment_start","senderDeviceId":"a1","attachmentId":"att-00000000000000000001","mime":"image/jpeg","groupId":"g1","totalChunks":3,"totalChunks":700}' },
    ],
  },
  {
    name: 'admit',
    steps: [
      { op: 'identity', deviceId: 'me1', linked: ['me2'] },
      { op: 'raw', key: 'aregoland_group_members', value: j({ g1: [{ deviceId: 'a1', name: 'A', role: 'owner' }, { deviceId: 'me2', name: 'Ich', role: 'member' }], g2: [{ deviceId: 'b1', name: 'B' }] }) },
      { op: 'raw', key: 'aregoland_tasks', value: j([
        { id: 't1', title: 'Aufgabe', invitedBy: 'a1', invitedMembers: [{ deviceId: 'b1', name: 'B' }, { name: 'ohne' }] },
        { id: 't2', title: 'Ohne Leute' },
      ]) },
      // No peer, or the sender is not the peer's account.
      { op: 'admit', info: head(), peer: null },
      { op: 'admit', info: head(), peer: '' },
      { op: 'admit', info: head(), peer: 'b1' },
      { op: 'admit', info: head({ senderDeviceId: 'b1' }), peer: 'b1' },
      { op: 'admit', info: head(), peer: 'a1' },
      { op: 'admit', info: head({ groupId: 'g2' }), peer: 'a1' },
      { op: 'admit', info: head({ groupId: 'gx' }), peer: 'a1' },
      // My own linked device speaks for me (account proven) — and is a member as me2.
      { op: 'admit', info: head({ senderDeviceId: 'me1' }), peer: 'me2' },
      { op: 'admit', info: head({ senderDeviceId: 'me2' }), peer: 'me1' },
      { op: 'admit', info: head({ senderDeviceId: 'me1', groupId: 'g2' }), peer: 'me1' },
      // A task's proof: invited members and the author.
      { op: 'admit', info: head({ scope: 'task', groupId: 't1' }), peer: 'a1' },
      { op: 'admit', info: head({ scope: 'task', groupId: 't1', senderDeviceId: 'b1' }), peer: 'b1' },
      { op: 'admit', info: head({ scope: 'task', groupId: 't1', senderDeviceId: 'c1' }), peer: 'c1' },
      { op: 'admit', info: head({ scope: 'task', groupId: 't2' }), peer: 'a1' },
      { op: 'admit', info: head({ scope: 'task', groupId: 'g1' }), peer: 'a1' },
      { op: 'admit', info: head({ scope: 'task', groupId: 't1', senderDeviceId: 'me1' }), peer: 'me1' },
      // A broken member list.
      { op: 'raw', key: 'aregoland_group_members', value: j({ g1: [null, { name: 'x' }, { deviceId: 'a1' }], g2: 'kaputt' }) },
      { op: 'admit', info: head(), peer: 'a1' },
      { op: 'admit', info: head({ groupId: 'g2', senderDeviceId: 'b1' }), peer: 'b1' },
      { op: 'raw', key: 'aregoland_group_members', value: 'kaputt' },
      { op: 'admit', info: head(), peer: 'a1' },
    ],
  },
];

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

export async function build() {
  const env = installEnv('circle-attachments-vectors');
  // The queue lives in the core's cards module, the head in the start module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const att = await import('../../../src/app/lib/group-attachments');
    const guard = await import('../../../src/app/lib/day-wire-guard');
    const receipts = await import('../../../src/app/lib/circle-receipts');
    const store = await import('../../../src/app/lib/local-store');
    const { loadTasks } = await import('../../../src/app/lib/tasks');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    // What the web answers for a task's allowed ids (`circle-core.ts`, rule `taskAllowed`).
    const taskAnswer = (id: string) => {
      const task = loadTasks().find((t) => t.id === id);
      return task ? [...(task.invitedMembers ?? []).map((m) => m.deviceId), ...(task.invitedBy ? [task.invitedBy] : [])] : null;
    };

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        let ret: unknown;
        const extra: Record<string, unknown> = {};
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            case 'load': {
              const items = att.loadAttachmentPending(step.room as string);
              ret = step.count ? items.length : items;
              break;
            }
            case 'rooms': ret = att.listAttachmentPendingRooms().sort(); break;
            case 'add': {
              const it = JSON.parse(step.item as string);
              extra.stamped = j(receipts.stampReceipt(it, 'group-area', step.ack as string | null));
              ret = att.addAttachmentPending(step.room as string, it, step.ack as string | null);
              break;
            }
            case 'remove': ret = att.removeAttachmentPending(step.room as string, step.id as string); break;
            case 'write': ret = att.writeAttachmentPending(step.room as string, JSON.parse(step.items as string)); break;
            case 'drop': ret = att.dropAttachmentsFromPending(step.ids as string[]); break;
            case 'orphans': ret = att.noteOrphanedAttachments(step.listing as { id: string; live: boolean }[], clock); break;
            case 'head': ret = guard.parseAttachmentStart(JSON.parse(step.head as string)); break;
            case 'admit': {
              const info = JSON.parse(step.info as string);
              extra.taskAnswer = info.scope === 'task' ? j(taskAnswer(info.groupId)) : null;
              ret = att.isAttachmentSenderAdmitted(info, step.peer as string | null);
              break;
            }
            default: throw new Error(`circle-attachments vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-attachments vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        const mine = events.filter((t) => t === att.ATTACHMENT_EVENT || t === receipts.CIRCLE_PENDING_CHANGED);
        out.push({ ...step, ...extra, now: clock, ret, events: mine, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis group attachments, record half (card 11 11.20, 2944e/2950d/2950q)',
      scenarios,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-attachments: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => s.op === 'add' && s.ret === 'false')) problems.push('circle-attachments: no entry was refused');
  if (!steps.some((s) => s.op === 'head' && s.ret === 'null')) problems.push('circle-attachments: no head was refused');
  if (!steps.some((s) => s.op === 'head' && typeof s.ret === 'string' && s.ret.startsWith('{'))) problems.push('circle-attachments: no head was read');
  if (!steps.some((s) => s.op === 'admit' && s.ret === 'true')) problems.push('circle-attachments: no sender was admitted');
  if (!steps.some((s) => s.op === 'orphans' && typeof s.ret === 'string' && s.ret !== '[]')) problems.push('circle-attachments: no orphan was doomed');
  return problems;
}
