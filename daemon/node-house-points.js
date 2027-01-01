// 6791g — THE NODE KEEPS A HOUSE'S POINTS FOR WHO WAS AWAY (Vision#124, card 6.142).
//
// A record of a house's points (src/app/lib/house-points.ts) travels P2P from
// the member who booked it to every member's device. The same device hands it to
// the house's node (kind `house_points`, src/app/lib/node-house-points.ts), in
// the form everybody may read: never what points were for, never a redemption —
// a redemption the node refuses outright. The node:
//
//  * takes the system from its manager, a new one from who may switch the
//    house's areas, and after the manager left from the founder's side; an entry
//    from the member it belongs to, or from the manager. The member's app checks
//    every record again under the full rules (core `points.rs` `receive`), with
//    the member the node names as its author;
//  * keeps what changed in the last KEEP_DAYS days, sealed (house-db.js), each
//    row under a rising number `rev`; `epoch` names this store, so a device
//    knows when a node begins anew;
//  * tells a device that asks for the house how far it is (`announce`); the
//    device asks for what is above its own number and gets that alone.

import { randomUUID } from 'node:crypto';
import { founderSideOf } from './node-mls.js';
import { canSeeContent, findSpaceMember, memberRoleList } from './house-view.js';
import { sealerFor } from './node-room-tasks.js';

const INFO = 'aregoland/node/house-points/v1';
const KEEP_DAYS = 90;
const DAY_MS = 86_400_000;
const PER_MESSAGE = 100;
const MAX_ENTRIES = 20_000;
const MAX_ENTRY = 4 * 1024;
const MAX_SYSTEM = 256 * 1024;
const MAX_ENDED = 50;
const FUTURE_MS = 5 * 60 * 1000;

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 300;
const ms = (v) => (typeof v === 'string' && v.length <= 64 ? Date.parse(v) : NaN);
/** The systems that ended before this one. */
const endedOf = (s) => (Array.isArray(s?.ended) ? s.ended.filter(isId).slice(-MAX_ENDED) : []);
const small = (v, max) => !!v && typeof v === 'object' && !Array.isArray(v) && JSON.stringify(v).length <= max;

/** `canToggleFeature` (core `sync/roles.rs`). */
const mayToggle = (state, member) => member.deviceId === state.founderId || member.role === 'founder' || member.role === 'admin';

export async function createNodeHousePoints({ db, identity, nodeId, spaceId, houseState, memberLine, now = () => Date.now(), log = () => {} }) {
  const { seal, unseal } = await sealerFor(identity.privateKeyJwk, nodeId, INFO);
  const scope = `house:${spaceId}`;
  db.exec(`CREATE TABLE IF NOT EXISTS node_house_points (
    kind   TEXT NOT NULL,
    id     TEXT NOT NULL,
    rev    INTEGER NOT NULL,
    at     INTEGER NOT NULL,
    sealed TEXT NOT NULL,
    PRIMARY KEY (kind, id)
  )`);
  const put = db.prepare('INSERT INTO node_house_points (kind, id, rev, at, sealed) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET rev = excluded.rev, at = excluded.at, sealed = excluded.sealed');
  const getOne = db.prepare('SELECT sealed FROM node_house_points WHERE kind = ? AND id = ?');
  const above = db.prepare("SELECT kind, rev, sealed FROM node_house_points WHERE kind != 'epoch' AND rev > ? ORDER BY kind = 'system' DESC, rev");
  const raise = db.prepare("UPDATE node_house_points SET rev = ? WHERE kind = 'epoch'");
  const top = db.prepare('SELECT MAX(rev) AS rev FROM node_house_points');
  const count = db.prepare("SELECT COUNT(*) AS n FROM node_house_points WHERE kind = 'entry'");
  const dropEntries = db.prepare("DELETE FROM node_house_points WHERE kind = 'entry'");
  const dropOld = db.prepare("DELETE FROM node_house_points WHERE kind = 'entry' AND at < ?");

  const read = async (kind, id) => { const r = getOne.get(kind, id); return r ? unseal(r.sealed) : null; };
  const newest = () => Number(top.get()?.rev ?? 0);
  async function epoch() {
    const held = await read('epoch', 'epoch');
    if (held?.id) return held.id;
    const id = randomUUID();
    put.run('epoch', 'epoch', newest(), now(), await seal({ id }));
    return id;
  }
  async function write(kind, id, row) {
    await epoch();
    const sealed = await seal(row);
    const rev = newest() + 1;
    put.run(kind, id, rev, now(), sealed);
    // The epoch's row carries the highest number, so dropped rows never let it count from below again.
    raise.run(rev);
  }

  /** The member behind `sender` who takes part in the points; a guest does not. */
  function partOf(state, sender) {
    const m = findSpaceMember(state.members, sender);
    return m && canSeeContent(memberRoleList(m), {}) ? m : null;
  }

  async function takeSystem(state, sender, me, s) {
    if (!small(s, MAX_SYSTEM) || s.scope !== scope || !isId(s.id) || !isId(s.manager)) return false;
    const [made, changed] = [ms(s.createdAt), ms(s.updatedAt)];
    if (!(made <= now() + FUTURE_MS) || !(changed <= now() + FUTURE_MS)) return false;
    const old = (await read('system', scope))?.item;
    if (old && old.id === s.id) {
      if (old.deleted || !(changed > ms(old.updatedAt))) return false;
      const follows = s.manager === me.deviceId && founderSideOf(state).includes(sender)
        && !findSpaceMember(state.members, old.manager);
      if (me.deviceId !== old.manager && !follows) return false;
    } else {
      if (s.manager !== me.deviceId || !mayToggle(state, me)) return false;
      // One that ended here never comes back (6791bd).
      if (endedOf(old).includes(s.id)) return false;
      const ends = old && me.deviceId === old.manager && endedOf(s).includes(old.id);
      if (old?.deleted ? !(made > ms(old.updatedAt)) : old && !ends && !(made < ms(old.createdAt) || (made === ms(old.createdAt) && s.id < old.id))) return false;
    }
    if (!old || old.id !== s.id || s.deleted) dropEntries.run();
    const ended = [...new Set([...endedOf(old), ...(old?.deleted ? [old.id] : []), ...endedOf(s)])].filter((id) => id !== s.id).slice(-MAX_ENDED);
    await write('system', scope, { item: ended.length ? { ...s, ended } : s, by: me.deviceId });
    return true;
  }

  async function takeEntry(system, me, e, relay) {
    if (!small(e, MAX_ENTRY) || e.scope !== scope || !isId(e.id) || !isId(e.member) || !isId(e.by) || 'note' in e) return false;
    if (!system || system.deleted || e.system !== system.id || !(ms(e.updatedAt) <= now() + FUTURE_MS)) return false;
    const manages = me.deviceId === system.manager;
    if (relay ? !manages : e.by !== me.deviceId) return false;
    if (!relay && !manages && (e.member !== me.deviceId || !['task', 'week'].includes(e.kind))) return false;
    const old = await read('entry', e.id);
    if (old) {
      if (relay && !old.relay) return false;
      if ((relay || !old.relay) && !(ms(e.updatedAt) > ms(old.item.updatedAt))) return false;
    } else if (count.get().n >= MAX_ENTRIES) return false;
    await write('entry', e.id, { item: e, by: me.deviceId, ...(relay ? { relay: true } : {}) });
    return true;
  }

  async function announce(deviceId) {
    const state = await houseState.current();
    if (!state || !partOf(state, deviceId)) return false;
    const id = await epoch();
    return (await memberLine.sendTo(deviceId, { kind: 'house_points', epoch: id, rev: newest() })).sent;
  }

  async function answer(deviceId, message) {
    const id = await epoch();
    const since = message.epoch === id && Number.isSafeInteger(message.since) ? message.since : 0;
    const found = above.all(since);
    const last = newest();
    let sent = 0;
    for (let i = 0; i < found.length; i += PER_MESSAGE) {
      const part = found.slice(i, i + PER_MESSAGE);
      const rows = (await Promise.all(part.map(async (r) => ({ kind: r.kind, ...(await unseal(r.sealed)) })))).filter((r) => r.item);
      // `rev` only with the last part: before it the device has not got everything below it.
      const done = i + PER_MESSAGE >= found.length;
      if (!(await memberLine.sendTo(deviceId, { kind: 'house_points', epoch: id, rows, ...(done ? { rev: last } : {}) })).sent) break;
      sent += rows.length;
    }
    if (sent) log(`[punkte] ${sent} Einträge an ${String(deviceId).slice(0, 8)}… nachgereicht`);
    return sent;
  }

  // One at a time: two records side by side would draw the same number.
  let turn = Promise.resolve();
  const inTurn = (f) => { const p = turn.then(f); turn = p.catch(() => {}); return p; };

  return {
    /** Olm kind `house_points` from a device of the house: `put` (records) or `ask` (what is above my number). */
    receive: ({ sender, message }) => inTurn(async () => {
      const state = await houseState.current();
      const me = state && message?.spaceId === spaceId ? partOf(state, sender) : null;
      if (!me) return false;
      if (message.op === 'ask') return answer(sender, message);
      if (message.op !== 'put') return false;
      dropOld.run(now() - KEEP_DAYS * DAY_MS);
      let n = 0;
      if (message.system && await takeSystem(state, sender, me, message.system)) n++;
      const system = (await read('system', scope))?.item;
      const entries = Array.isArray(message.entries) ? message.entries.slice(0, PER_MESSAGE) : [];
      for (const e of entries) if (await takeEntry(system, me, e?.item, e?.relay === true)) n++;
      return n > 0;
    }),
    announce: (deviceId) => inTurn(() => announce(deviceId)),
  };
}
