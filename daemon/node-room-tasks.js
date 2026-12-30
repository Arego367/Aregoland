// 3510ef — THE NODE KEEPS THE HOUSE'S TASKS FOR WHO WAS AWAY (card 6.73).
//
// A house's tasks (create, status, removal, comments — src/app/lib/room-tasks.ts)
// travel P2P from the device that changed them to every member's device; a
// member who was offline got them only when that device met it again. Now the
// changing device also hands each change to the house's node over its Olm line
// (kind `room_task`, src/app/lib/node-room-tasks.ts), and the node:
//
//  * takes it only from a device of the house, under the very rules the
//    members' devices apply (`applyIncomingRoomTask`, `…Remove`, `…Comment`,
//    plain-JS copies below, names kept): a new task only from the founder's
//    side or an admin; an existing one from those or its creator (only they
//    change `rewardPoints`), an assignee only its status, proof, reward stamp
//    and a recurring due date forward; `id`/`createdBy`/`createdAt` never
//    change; deletion wins; a comment only by its author on a task it holds;
//    LWW by `updatedAt` with the same tiebreak; a restricted proof stays when a
//    member who may not see it sends the task without it;
//  * keeps them sealed in the house's tables (house-db.js: in memory, written
//    sealed to the house's S3; AES-GCM under a key derived from the node key);
//  * hands a member that asks for the house (`node_sync_request`, house-sync.js)
//    the tasks, removals and comments it holds — over its Olm line, kind
//    `room_tasks`, the proof stripped where the task's proof is for creator and
//    assignees only and the member is neither (the app's `fanOutRoomTaskUpsert`).
//    The member's app takes them through its own receive rules.

import { founderSideOf } from './node-mls.js';
import { findSpaceMember, memberHasDevice, memberRoleList } from './house-view.js';
import { houseDevicesOf } from './node-member-line.js';

const { subtle } = globalThis.crypto;
const INFO = 'aregoland/node/room-tasks/v1';
const UPDATED_AT_TOLERANCE_MS = 5 * 60 * 1000;
const MAX_ID_LEN = 200;
const MAX_TITLE_LEN = 1000;
const MAX_TEXT_LEN = 20000;
const MAX_LIST_LEN = 500;
const MAX_REWARD_POINTS = 10000;
const MAX_JSON = 64 * 1024;
const MAX_ROWS = { task: 500, removed: 1000, comment: 3000 };
const PER_MESSAGE = 100;
const STATUSES = ['open', 'in_progress', 'done', 'rejected'];
// 4894: `reportedAt` — an assignee reports done where the creator confirms.
const ASSIGNEE_FIELDS = ['status', 'proofAttachment', 'updatedAt', 'rewardedAt', 'dueDate', 'reportedAt'];

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LEN;
const isOptString = (v, max) => v === undefined || (typeof v === 'string' && v.length <= max);

/** `clampPeerTime` (room-tasks.ts). */
export function clampPeerTime(v, now = Date.now()) {
  if (typeof v !== 'string' || v.length > 64) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  const max = now + UPDATED_AT_TOLERANCE_MS;
  return ms > max ? new Date(max).toISOString() : v;
}

/** `canonicalJson` (room-tasks.ts). */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}
function canonicalWithout(task, fields) {
  const copy = { ...task };
  for (const f of fields) delete copy[f];
  return canonicalJson(copy);
}

/**
 * The shape `sanitizeIncomingTask` (room-tasks.ts) checks, minus the proof
 * record's inner check — the member's app re-checks every task it takes.
 */
export function sanitizeTask(raw, spaceId, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (JSON.stringify(raw).length > MAX_JSON) return null;
  const t = raw;
  if (!isId(t.id) || t.spaceId !== spaceId) return null;
  if (typeof t.title !== 'string' || t.title.length > MAX_TITLE_LEN) return null;
  if (!isOptString(t.description, MAX_TEXT_LEN)) return null;
  if (!Array.isArray(t.assignedTo) || t.assignedTo.length > MAX_LIST_LEN || !t.assignedTo.every(isId)) return null;
  if (typeof t.status !== 'string' || !STATUSES.includes(t.status)) return null;
  if (t.proofAttachment !== undefined && (!t.proofAttachment || typeof t.proofAttachment !== 'object')) return null;
  if (t.visibleToAll !== undefined && typeof t.visibleToAll !== 'boolean') return null;
  if (t.requiresApproval !== undefined && typeof t.requiresApproval !== 'boolean') return null;
  // 4894: photo references and a sub-task's parent — shape only, as the app checks it.
  if (t.photos !== undefined && (!Array.isArray(t.photos) || t.photos.length > 20
    || !t.photos.every((p) => p && typeof p === 'object' && isId(p.attachmentId) && typeof p.mime === 'string' && p.mime.length <= 100))) return null;
  if (t.parentTaskId !== undefined && !isId(t.parentTaskId)) return null;
  if (t.reportedAt !== undefined && (typeof t.reportedAt !== 'string' || t.reportedAt.length > 64)) return null;
  if (!isId(t.createdBy) || typeof t.createdAt !== 'string') return null;
  if (t.rewardPoints !== undefined && !(typeof t.rewardPoints === 'number' && Number.isFinite(t.rewardPoints) && t.rewardPoints >= 0 && t.rewardPoints <= MAX_REWARD_POINTS)) return null;
  const updatedAt = clampPeerTime(t.updatedAt, now);
  if (!updatedAt) return null;
  return { ...t, updatedAt };
}

/** `senderStanding` (room-tasks.ts), on the node's checked house state. */
export function senderStanding(state, senderId) {
  const members = state?.members ?? [];
  const member = findSpaceMember(members, senderId);
  const isFounder = founderSideOf(state).includes(senderId);
  const roles = member ? memberRoleList(member) : [];
  const privileged = isFounder || roles.includes('founder') || roles.includes('admin');
  const owns = (deviceId) => !!deviceId && (deviceId === senderId || (!!member && memberHasDevice(member, deviceId)));
  return { member, privileged, owns };
}

/**
 * 4894 (card 0.1.119): may `recipientId` hold `task` at all? „Für alle im
 * Haus sichtbar" off (`visibleToAll: false`) shuts it to everybody but its
 * creator and its people, as `roomTaskFanOut` and the receive rule do.
 */
export function taskFor(state, task, recipientId) {
  if (task.visibleToAll !== false) return true;
  const me = senderStanding(state, recipientId);
  return [task.createdBy, ...(task.assignedTo ?? [])].some((id) => me.owns(id));
}

/** Does the proof of `task` belong in `recipientId`'s copy? (`fanOutRoomTaskUpsert`) */
export function proofFor(state, task, recipientId) {
  if (!task.proofAttachment || task.proofVisibility !== 'requester_and_assignee') return true;
  const me = senderStanding(state, recipientId);
  return [task.createdBy, ...(task.assignedTo ?? [])].some((id) => me.owns(id));
}

async function sealKeyFor(privateKeyJwk, nodeId, info) {
  const d = Buffer.from(String(privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${info}|${nodeId}`) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** Seals and opens rows of a house table under a key of its own (`info`) from the node's key. */
export async function sealerFor(privateKeyJwk, nodeId, info) {
  const key = await sealKeyFor(privateKeyJwk, nodeId, info);
  return {
    async seal(obj) {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
      return JSON.stringify({ v: 1, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') });
    },
    async unseal(text) {
      try {
        const { v, iv, ct } = JSON.parse(text);
        if (v !== 1) return null;
        return JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(iv, 'base64') }, key, Buffer.from(ct, 'base64'))));
      } catch { return null; }
    },
  };
}

export async function createNodeRoomTasks({ db, identity, nodeId, spaceId, houseState, memberLine, now = () => Date.now(), log = () => {} }) {
  const { seal, unseal } = await sealerFor(identity.privateKeyJwk, nodeId, INFO);
  db.exec(`CREATE TABLE IF NOT EXISTS node_room_tasks (
    kind   TEXT NOT NULL,
    id     TEXT NOT NULL,
    sealed TEXT NOT NULL,
    PRIMARY KEY (kind, id)
  )`);
  const put = db.prepare('INSERT INTO node_room_tasks (kind, id, sealed) VALUES (?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET sealed = excluded.sealed');
  const getOne = db.prepare('SELECT sealed FROM node_room_tasks WHERE kind = ? AND id = ?');
  const allOf = db.prepare('SELECT id, sealed FROM node_room_tasks WHERE kind = ?');
  const countOf = db.prepare('SELECT COUNT(*) AS n FROM node_room_tasks WHERE kind = ?');
  const drop = db.prepare('DELETE FROM node_room_tasks WHERE kind = ? AND id = ?');

  const read = async (kind, id) => { const r = getOne.get(kind, id); return r ? unseal(r.sealed) : null; };
  async function write(kind, id, obj) {
    if (!getOne.get(kind, id) && countOf.get(kind).n >= MAX_ROWS[kind]) return false;
    put.run(kind, id, await seal(obj));
    return true;
  }
  const readAll = async (kind) => (await Promise.all(allOf.all(kind).map((r) => unseal(r.sealed)))).filter(Boolean);

  /** `applyIncomingRoomTask` + `mergeRoomTask`. */
  async function upsert(state, sender, raw) {
    const incoming = sanitizeTask(raw, spaceId, now());
    if (!incoming || await read('removed', incoming.id)) return false;
    const standing = senderStanding(state, sender);
    const local = await read('task', incoming.id);
    if (!local) return standing.privileged ? write('task', incoming.id, incoming) : false;
    if (incoming.createdBy !== local.createdBy || incoming.createdAt !== local.createdAt) return false;
    let next = incoming;
    const isCreator = standing.owns(local.createdBy);
    const isAssignee = (local.assignedTo ?? []).some((id) => standing.owns(id));
    if (standing.privileged) {
      // full edit
    } else if (isCreator) {
      if ((incoming.rewardPoints ?? 0) !== (local.rewardPoints ?? 0)) return false;
    } else if (isAssignee) {
      const anchorFill = !local.recurrenceStart && !!local.recurrence && incoming.recurrenceStart === local.dueDate;
      const fields = anchorFill ? [...ASSIGNEE_FIELDS, 'recurrenceStart'] : ASSIGNEE_FIELDS;
      if (canonicalWithout(incoming, fields) !== canonicalWithout(local, fields)) return false;
      // 4894: where the creator confirms, an assignee only reports — never done itself.
      if (local.requiresApproval && ((incoming.status === 'done' && local.status !== 'done')
        || (local.recurrence && incoming.dueDate !== local.dueDate))) return false;
      if (incoming.dueDate !== local.dueDate) {
        // Only forward: a series' next occurrence or „Verschieben" (4698) — never back, never cleared.
        if (!incoming.dueDate || (local.dueDate && incoming.dueDate <= local.dueDate)) return false;
      }
    } else {
      return false;
    }
    const senderEntitled = isCreator || isAssignee;
    if (!senderEntitled && !next.proofAttachment && local.proofAttachment
      && local.proofVisibility === 'requester_and_assignee' && next.dueDate === local.dueDate) {
      next = { ...next, proofAttachment: local.proofAttachment };
    }
    const inAt = next.updatedAt ?? '';
    const localAt = local.updatedAt ?? '';
    if (inAt < localAt) return false;
    if (inAt === localAt && canonicalJson(next) <= canonicalJson(local)) return false;
    return write('task', next.id, next);
  }

  /** `applyIncomingRoomTaskRemove`. */
  async function remove(state, sender, taskId, removedAt) {
    if (!isId(taskId)) return false;
    const standing = senderStanding(state, sender);
    const local = await read('task', taskId);
    if (!(standing.privileged || (!!local && standing.owns(local.createdBy)))) return false;
    const at = clampPeerTime(removedAt, now()) ?? new Date(now()).toISOString();
    if (!(await write('removed', taskId, { id: taskId, removedAt: at }))) return false;
    drop.run('task', taskId);
    for (const c of await readAll('comment')) if (c.roomTaskId === taskId) drop.run('comment', c.id);
    return true;
  }

  /** `applyIncomingRoomTaskComment`. */
  async function comment(state, sender, raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    const c = raw;
    if (!isId(c.id) || !isId(c.roomTaskId) || !isId(c.authorId)) return false;
    if (typeof c.text !== 'string' || c.text.length > MAX_TEXT_LEN) return false;
    if (!isOptString(c.attachmentId, MAX_ID_LEN)) return false;
    const createdAt = clampPeerTime(c.createdAt, now());
    if (!createdAt) return false;
    if (!senderStanding(state, sender).owns(c.authorId)) return false;
    if (await read('removed', c.roomTaskId)) return false;
    if (!(await read('task', c.roomTaskId))) return false;
    if (getOne.get('comment', c.id)) return true;
    return write('comment', c.id, { id: c.id, roomTaskId: c.roomTaskId, authorId: c.authorId, text: c.text, ...(c.attachmentId ? { attachmentId: c.attachmentId } : {}), createdAt });
  }

  return {
    /** Olm kind `room_task` from a device of the house. Returns whether the node kept the change. */
    async receive({ sender, message }) {
      const state = await houseState.current();
      if (!state || message?.spaceId !== spaceId || !houseDevicesOf(state).has(sender)) return false;
      const op = message.op;
      const took = op === 'upsert' ? await upsert(state, sender, message.task)
        : op === 'remove' ? await remove(state, sender, message.taskId, message.removedAt)
          : op === 'comment' ? await comment(state, sender, message.comment) : false;
      if (!took) log(`[aufgaben] Änderung (${String(op).slice(0, 10)}) von ${String(sender).slice(0, 8)}… nicht übernommen`);
      // 5043x (P185): a kept comment is named too, so a missing one shows where it stopped.
      else if (op === 'comment') log(`[aufgaben] Kommentar von ${String(sender).slice(0, 8)}… übernommen`);
      return took;
    },

    /** Hands `deviceId` the house's tasks, removals and comments. Returns how many messages went. */
    async sendTo(deviceId) {
      const state = await houseState.current();
      if (!state || !houseDevicesOf(state).has(deviceId)) return 0;
      const tasks = (await readAll('task'))
        .filter((t) => taskFor(state, t, deviceId))
        .map((t) => (proofFor(state, t, deviceId) ? t : { ...t, proofAttachment: undefined }));
      const removed = await readAll('removed');
      const comments = await readAll('comment');
      if (!tasks.length && !removed.length && !comments.length) return 0;
      let sent = 0;
      // Removals first, then the tasks, then their comments — the receiving app
      // takes a comment only for a task it holds.
      for (const [field, list] of [['removed', removed], ['tasks', tasks], ['comments', comments]]) {
        for (let i = 0; i < list.length; i += PER_MESSAGE) {
          if ((await memberLine.sendTo(deviceId, { kind: 'room_tasks', [field]: list.slice(i, i + PER_MESSAGE) })).sent) sent++;
        }
      }
      if (sent) log(`[aufgaben] ${tasks.length} Aufgaben an ${String(deviceId).slice(0, 8)}… nachgereicht (${comments.length} Kommentare)`);
      return sent;
    },

    /** For the smoke test: what the node holds. */
    held: async () => ({ tasks: await readAll('task'), removed: await readAll('removed'), comments: await readAll('comment') }),
  };
}
