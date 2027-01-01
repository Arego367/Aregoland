// 2702x — a house node that moderates the house's Wünsche (card 6.135 „Ein
// Knoten moderiert“, 6.73). Aras 2702aa: KZ is the Aregoland house's node with
// the role „darf Wünsche moderieren“ — the same thing every founder can give
// his own node, nothing extra for us.
//
// WHAT IT KEEPS: the house's Wünsche records (every kind — a moderator may
// hold all of them) and the founder's member list (names as the house shows
// them, devices with the key to seal to), in its own sqlite next to the rest
// (`daemon.db`). Nothing here is a person's secret; the node key stays in
// identity.json (0600).
//
// WHAT IT TAKES — the node does not check account chains (that is every
// member device's job, on every record it takes). It binds what arrives to
// the server-stamped sender (the proven session) and to the founder's list:
//  * `roster` and `snapshot` only from the founder (`from_founder`, account
//    level, stamped by the server);
//  * `add` only of a record the sending device signed itself
//    (`writeProof.signer_id`), in the name of ITS member, and the moderation
//    kinds only from a member the founder's list marks as moderating;
//  * `request` from a device on the list — answered with what that member may
//    hold (reports and decisions only to moderators and the person).
// Named rest (P14): a server that lies about `from`/`from_founder` can feed the
// node a false list or records; the members still refuse every record whose
// signature does not hold, and what the node writes on a false basis is the
// node's own answer, shown as „Knoten: <Name>“.
//
// WHAT IT WRITES: answers, hides, decisions, locks and lock reasons — signed
// with the node key (`nodeProof`), sent sealed to every device that may hold
// them. Never a wish, comment, sub-point, vote or report: a node is not a
// person. Only while the founder's grant (`node` record) for THIS node is on.

import { nodeProof, openSealed, sealFor } from './wishes-crypto.js';
import * as M from './wishes-moderation.js';

export const WISH_KINDS = ['node', 'rules', 'lock', 'wish', 'point', 'comment', 'ballot', 'verdict', 'hide', 'report', 'decision', 'lockNote'];
const KNOWN = new Set(WISH_KINDS);
const IMMUTABLE = new Set(['wish', 'point', 'comment', 'report']);
const PRIVATE = new Set(['report', 'decision', 'lockNote']);
export const NODE_KINDS = new Set(['verdict', 'hide', 'decision', 'lock', 'lockNote']);
const FOUNDER_KINDS = new Set(['node', 'rules']);
/** Per house and kind — the app's WISH_CAPS. */
const CAPS = { wish: 1000, point: 3000, comment: 5000, ballot: 5000, verdict: 4000, hide: 5000, rules: 1, report: 5000, decision: 5000, lock: 5000, lockNote: 5000, node: 50 };
const SNAPSHOT_BUDGET_BYTES = 300_000;
const ROSTER_MAX_MEMBERS = 5000;
const ROSTER_MAX_DEVICES = 20;
const STATUSES = new Set(['neu', 'angenommen', 'geplant', 'gebaut', 'abgelehnt']);
const TARGET_KINDS = new Set(['wish', 'point', 'comment']);
const OFFENCES = new Set(['spam', 'insult']);
const REASON_MAX = 1000;
const ID_MAX = 128;
const MAX_POINTS_PER_REPORT = 20; // WISH_RULE_LIMITS.maxPointsPerReport

const str = (v, max, empty = false) => typeof v === 'string' && v.length <= max && (empty || v.trim().length > 0);
const isoOk = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const ts = (iso) => (iso ? Date.parse(iso) || 0 : 0);

function isPublicP256(k) {
  return !!k && typeof k === 'object' && k.kty === 'EC' && k.crv === 'P-256' && str(k.x, 64) && str(k.y, 64) && !('d' in k);
}

/** The record's id as its kind derives it (the app's `verdictId`, `hideId`, …). */
function derivedId(kind, r) {
  switch (kind) {
    case 'verdict': return `verdict:${r.itemId}`;
    case 'hide': return `hide:${r.targetId}`;
    case 'decision': return `decision:${r.targetId}`;
    case 'lock': return `lock:${r.personId}`;
    case 'lockNote': return `locknote:${r.personId}`;
    default: return null;
  }
}

/** The form of the kinds a node writes — the app's `wishRecordIsWellFormed`, these five. */
export function nodeRecordIsWellFormed(kind, r) {
  if (!r || typeof r !== 'object' || !str(r.id, ID_MAX) || !str(r.spaceId, ID_MAX) || !isoOk(r.updatedAt)) return false;
  if (r.id !== derivedId(kind, r) || !str(r.byId, ID_MAX)) return false;
  switch (kind) {
    case 'verdict':
      return str(r.itemId, ID_MAX) && (r.itemKind === 'wish' || r.itemKind === 'point') && STATUSES.has(r.status) && str(r.reason, REASON_MAX);
    case 'hide':
      return str(r.targetId, ID_MAX) && TARGET_KINDS.has(r.targetKind) && typeof r.hidden === 'boolean' && str(r.reason, REASON_MAX);
    case 'decision': {
      if (!str(r.targetId, ID_MAX) || !TARGET_KINDS.has(r.targetKind) || !str(r.personId, ID_MAX) || !OFFENCES.has(r.offence) || !isoOk(r.decidedAt)) return false;
      if (typeof r.revoked !== 'boolean' || !Number.isInteger(r.points)) return false;
      if (r.outcome === 'violation') {
        return r.points >= 0 && r.points <= MAX_POINTS_PER_REPORT && isoOk(r.expiresAt) && Date.parse(r.expiresAt) > Date.parse(r.decidedAt);
      }
      return (r.outcome === 'hide-only' || r.outcome === 'no-violation') && r.points === 0 && r.expiresAt === null;
    }
    case 'lock':
      return str(r.personId, ID_MAX) && isoOk(r.setAt) && isoOk(r.until) && Date.parse(r.until) > Date.parse(r.setAt) && typeof r.lifted === 'boolean';
    case 'lockNote':
      return str(r.personId, ID_MAX) && isoOk(r.lockSetAt) && str(r.reason, REASON_MAX);
    default:
      return false;
  }
}

/** The member field a record is written in the name of. */
function writtenFor(kind, r) {
  switch (kind) {
    case 'wish': case 'point': case 'comment': return r.authorId;
    case 'ballot': return r.voterId;
    case 'report': return r.reporterId;
    default: return r.byId;
  }
}

function validRoster(members) {
  if (!Array.isArray(members) || members.length > ROSTER_MAX_MEMBERS) return null;
  const out = [];
  for (const m of members) {
    if (!m || !str(m.member_id, ID_MAX) || typeof m.name !== 'string' || m.name.length > 200) continue;
    const devices = Array.isArray(m.devices) ? m.devices.slice(0, ROSTER_MAX_DEVICES)
      .filter((d) => d && str(d.device_id, ID_MAX) && isPublicP256(d.key_jwk))
      .map((d) => ({ device_id: d.device_id, key_jwk: { kty: 'EC', crv: 'P-256', x: d.key_jwk.x, y: d.key_jwk.y } })) : [];
    out.push({ member_id: m.member_id, name: m.name, founder: m.founder === true, moderator: m.moderator === true || m.founder === true, devices });
  }
  return out;
}

/**
 * 3510cz: the member list from the house state the node holds (house-state.js,
 * every record checked) — the app's `wishNodeRoster` / `mayModerateWishes`:
 * the founder, and members whose role carries „Wünsche moderieren" in the
 * verified matrix (not from a delegate-signed grant: a founder-only right).
 * Devices are the member's own and the ones its verified device list names;
 * packets to them go over the node's Olm line (3510cy), so no seal key.
 */
export function wishRosterFromHouse(state) {
  if (!state?.founderId || !Array.isArray(state.members)) return null;
  const modRoles = new Set((state.customRoles ?? [])
    .filter((cr) => cr && typeof cr.name === 'string' && cr.permissions?.moderateWishes === true).map((cr) => cr.name));
  const out = [];
  for (const m of state.members.slice(0, ROSTER_MAX_MEMBERS)) {
    if (!m || !str(m.deviceId, ID_MAX)) continue;
    const roles = Array.isArray(m.roles) ? m.roles : [];
    const founder = m.deviceId === state.founderId || roles.includes('founder');
    const moderator = founder || (!m.roleGrant?.issuer_id
      && roles.some((r) => r !== 'admin' && r !== 'founder' && r !== 'guest' && modRoles.has(r)));
    const ids = [m.deviceId, ...((m.memberDevices?.devices ?? []).map((d) => d?.deviceId))]
      .filter((id, i, all) => str(id, ID_MAX) && all.indexOf(id) === i).slice(0, ROSTER_MAX_DEVICES);
    out.push({ member_id: m.deviceId, name: String(m.displayName || m.alId || '').slice(0, 200), founder, moderator,
      devices: ids.map((device_id) => ({ device_id, key_jwk: null })) });
  }
  return out;
}

function chunkBySize(items, budget) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const item of items) {
    const s = JSON.stringify(item).length;
    if (cur.length > 0 && size + s > budget) { out.push(cur); cur = []; size = 0; }
    cur.push(item);
    size += s;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * @param {object} o
 * @param {import('better-sqlite3').Database} o.db
 * @param {string} o.nodeId
 * @param {string} o.spaceId
 * @param {JsonWebKey} o.privateKeyJwk  the node key (to open what is sealed to it)
 * @param {CryptoKey} o.signKey          the node key as ECDSA signing key
 * @param {(frame: object) => boolean} o.send  a frame over the node line
 */
export function createWishes({ db, nodeId, spaceId, privateKeyJwk, signKey, send, memberLine = null, log = () => {}, now = () => Date.now() }) {
  // 3510cz: the list from the node's house state, once it holds one; until
  // then the founder's push (`op: 'roster'`).
  let houseRoster = null;
  db.exec(`
    CREATE TABLE IF NOT EXISTS wish_records (
      kind        TEXT NOT NULL,
      id          TEXT NOT NULL,
      updated_at  TEXT NOT NULL,
      json        TEXT NOT NULL,
      PRIMARY KEY (kind, id)
    );
    CREATE TABLE IF NOT EXISTS wish_roster (
      space_id    TEXT PRIMARY KEY,
      json        TEXT NOT NULL,
      received_at TEXT NOT NULL
    );
  `);
  const getRec = db.prepare('SELECT json FROM wish_records WHERE kind = ? AND id = ?');
  const putRec = db.prepare('INSERT INTO wish_records (kind, id, updated_at, json) VALUES (?, ?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET updated_at = excluded.updated_at, json = excluded.json');
  const countKind = db.prepare('SELECT COUNT(*) AS n FROM wish_records WHERE kind = ?');
  const allKind = db.prepare('SELECT json FROM wish_records WHERE kind = ? ORDER BY updated_at');
  const getRoster = db.prepare('SELECT json, received_at FROM wish_roster WHERE space_id = ?');
  const putRoster = db.prepare('INSERT INTO wish_roster (space_id, json, received_at) VALUES (?, ?, ?) ON CONFLICT(space_id) DO UPDATE SET json = excluded.json, received_at = excluded.received_at');

  function read(kind) { return allKind.all(kind).map((r) => JSON.parse(r.json)); }
  function find(kind, id) { const r = getRec.get(kind, id); return r ? JSON.parse(r.json) : null; }
  function roster() {
    if (houseRoster) return houseRoster;
    const r = getRoster.get(spaceId);
    return r ? JSON.parse(r.json) : [];
  }
  function memberOfDevice(deviceId) { return roster().find((m) => m.member_id === deviceId || m.devices.some((d) => d.device_id === deviceId)) ?? null; }

  /** Newest wins; a write-once kind stays; bounded per kind. True if stored. */
  function store(kind, rec) {
    if (!KNOWN.has(kind) || !rec || typeof rec !== 'object' || rec.spaceId !== spaceId || !str(rec.id, 256) || !isoOk(rec.updatedAt) || !rec.writeProof) return false;
    const prev = find(kind, rec.id);
    if (prev) {
      if (IMMUTABLE.has(kind) || ts(prev.updatedAt) >= ts(rec.updatedAt)) return false;
    } else if (countKind.get(kind).n >= CAPS[kind]) {
      return false;
    }
    putRec.run(kind, rec.id, rec.updatedAt, JSON.stringify(rec));
    return true;
  }

  /** The founder's grant for THIS node, switched on. */
  function grant() {
    const g = find('node', `node:${nodeId}`);
    return g && g.moderates === true ? g : null;
  }

  /** May this member hold this record? (the app's `mayHoldWishRecord`, from the founder's list) */
  function mayHold(member, kind, rec) {
    if (!PRIVATE.has(kind)) return true;
    if (member.moderator) return true;
    return (kind === 'decision' || kind === 'lockNote') && rec.personId === member.member_id;
  }

  function sealAndSend(device, payload) {
    // 3510cz: from the house state, over the node's Olm line to the device.
    if (houseRoster && memberLine) {
      return memberLine.sendTo(device.device_id, { kind: 'space-wishes', payload }).then((r) => r.sent, () => false);
    }
    if (!device.key_jwk) return Promise.resolve(false);
    return sealFor(device.device_id, device.key_jwk, payload)
      .then((enc) => send({ type: 'node_wishes_send', target_user_id: device.device_id, space_id: spaceId, enc }))
      .catch((err) => { log(`[wishes] seal to ${device.device_id.slice(0, 12)} failed: ${err.message}`); return false; });
  }

  function snapshotsFor(member) {
    const out = [];
    for (const kind of WISH_KINDS) {
      const items = read(kind).filter((r) => mayHold(member, kind, r));
      for (const chunk of chunkBySize(items, SNAPSHOT_BUDGET_BYTES)) {
        out.push({ kind: 'space-wishes', op: 'snapshot', space_id: spaceId, records: { [kind]: chunk }, ts: new Date(now()).toISOString() });
      }
    }
    return out;
  }

  /** Does `deviceId` (of `member`) bind this incoming record? */
  function takesAdd(member, deviceId, kind, rec) {
    if (!rec?.writeProof || rec.writeProof.signer_id !== deviceId || rec.writeProof.signer_kind === 'node') return false;
    if (writtenFor(kind, rec) !== member.member_id) return false;
    if (FOUNDER_KINDS.has(kind)) return member.founder;
    if (NODE_KINDS.has(kind)) return member.moderator;
    return true;
  }

  async function onMessage(payload, from, fromFounder) {
    if (!payload || payload.kind !== 'space-wishes' || payload.space_id !== spaceId) return;
    switch (payload.op) {
      case 'roster': {
        // 3510cz: the house state the node holds is the list now.
        if (!fromFounder || houseRoster) return;
        const members = validRoster(payload.members);
        if (!members) return;
        putRoster.run(spaceId, JSON.stringify(members), new Date(now()).toISOString());
        log(`[wishes] member list from the founder: ${members.length} members`);
        return;
      }
      case 'snapshot': {
        if (!payload.records || typeof payload.records !== 'object') return;
        // 4356: a member hands what it signed itself (the rule of `add`); the founder everything.
        const member = fromFounder ? null : memberOfDevice(from);
        if (!fromFounder && !member) return;
        let n = 0;
        for (const kind of WISH_KINDS) {
          const items = payload.records[kind];
          if (!Array.isArray(items)) continue;
          for (const rec of items) {
            if (!fromFounder && !takesAdd(member, from, kind, rec)) continue;
            if (store(kind, rec)) n += 1;
          }
        }
        if (n) log(`[wishes] snapshot from ${fromFounder ? 'the founder' : 'a member'}: ${n} new`);
        return;
      }
      case 'add': {
        const member = memberOfDevice(from);
        const kind = payload.record_kind;
        if (!member || !KNOWN.has(kind) || !takesAdd(member, from, kind, payload.record)) return;
        store(kind, payload.record);
        return;
      }
      case 'request': {
        const member = memberOfDevice(from);
        const device = member?.devices.find((d) => d.device_id === from);
        if (!device) return;
        for (const snap of snapshotsFor(member)) await sealAndSend(device, snap);
        return;
      }
      default:
    }
  }

  /** Ask the founder's devices for what the node missed (on every node login). */
  async function requestFromFounder() {
    const founder = roster().find((m) => m.founder);
    if (!founder) return 0;
    const msg = { kind: 'space-wishes', op: 'request', space_id: spaceId, ts: new Date(now()).toISOString() };
    let n = 0;
    for (const d of founder.devices) if (await sealAndSend(d, msg)) n += 1;
    return n;
  }

  return {
    /** A `node_wishes` frame from the house line. */
    async handleFrame(msg) {
      if (msg?.type !== 'node_wishes' || msg.space_id !== spaceId) return false;
      const payload = await openSealed(privateKeyJwk, nodeId, msg.enc);
      if (!payload) { log('[wishes] packet not openable — dropped'); return true; }
      await onMessage(payload, String(msg.from ?? ''), msg.from_founder === true);
      return true;
    },

    /**
     * 4356: a `space-wishes` message over the node's Olm line (handlers.js
     * kind `space-wishes`) — the way every member device hands the house's
     * Wünsche to its node, moderating or not. The sender is proven by the
     * server and the Olm session; „founder" is read from the node's own list.
     */
    async handleOlm({ sender, spaceId: sid, message } = {}) {
      if (sid !== spaceId || typeof sender !== 'string' || !sender) return false;
      const member = memberOfDevice(sender);
      if (!member) { log(`[wishes] Olm packet from ${sender.slice(0, 8)}… — not on the member list, dropped`); return true; }
      await onMessage(message?.payload, sender, member.founder === true);
      return true;
    },

    requestFromFounder,

    /** 3510cz: a house state the node took (house-state.js) — the member list follows it. */
    setHouseState(state) {
      const next = wishRosterFromHouse(state);
      if (!next) return false;
      const before = JSON.stringify(houseRoster);
      houseRoster = next;
      if (JSON.stringify(next) !== before) log(`[wishes] member list from the house state: ${next.length} members, ${next.filter((m) => m.moderator).length} moderating`);
      return true;
    },

    status() {
      const r = getRoster.get(spaceId);
      const counts = Object.fromEntries(WISH_KINDS.map((k) => [k, countKind.get(k).n]));
      const g = grant();
      return { nodeId, spaceId, moderating: !!g, label: g?.label ?? null, rosterAt: r?.received_at ?? null, rosterFrom: houseRoster ? 'house' : 'founder', members: roster().length, counts };
    },

    /** Everything the node holds, and the names of the founder's list. */
    list() {
      const records = Object.fromEntries(WISH_KINDS.map((k) => [k, read(k)]));
      const names = Object.fromEntries(roster().map((m) => [m.member_id, m.name]));
      return { records, names, moderators: roster().filter((m) => m.moderator).map((m) => m.member_id) };
    },

    // ── 2702y: the moderation as the app does it (space-wishes.ts writers) ──

    /** The house's rules, the reports queue and the people with points or a lock. */
    moderation() {
      const t = now();
      return { rules: M.readRules(read), queue: M.reportQueue(read), people: M.sanctionPeople(read, t) };
    },

    /** What „Verstoß“ would do to the author of this item, before pressing. */
    preview(personId, offence) {
      return M.preview(read, String(personId ?? ''), offence, now());
    },

    /** One answer with ONE reason on one or more items (`setWishVerdicts`). */
    async verdicts(items, status, reason) {
      const out = [];
      for (const it of Array.isArray(items) ? items : []) {
        out.push(await this.write('verdict', { itemId: it?.itemId, itemKind: it?.itemKind, status, reason: String(reason ?? '').trim() }));
      }
      const ok = out.filter((r) => r.ok).map((r) => r.record.itemId);
      return { results: out, audience: M.verdictAudience(read, ok).length };
    },

    /** Hide or show again (`setWishHidden`). */
    hide(targetId, targetKind, hidden, reason) {
      return this.write('hide', { targetId, targetKind, hidden: hidden === true, reason: String(reason ?? '').trim() });
    },

    /**
     * A decision on a reported item (`decideWishReport`): the decision with the
     * house's points, the item hidden unless „Kein Verstoß“, and on „Verstoß“
     * the ladder's lock at the new total — a running longer lock is not shortened.
     */
    async decide({ targetId, targetKind, offence, outcome, hideReason }) {
      const personId = M.targetAuthor(read, targetId, targetKind);
      if (!personId) return { ok: false, error: 'invalid' };
      const rules = M.readRules(read);
      const t = now();
      const violation = outcome === 'violation';
      const res = await this.write('decision', {
        targetId, targetKind, personId, offence, outcome,
        points: violation ? M.pointsFor(offence, rules) : 0,
        decidedAt: new Date(t).toISOString(),
        expiresAt: violation ? new Date(t + rules.windowDays * 86_400_000).toISOString() : null,
        revoked: false,
      });
      if (!res.ok) return res;
      if (outcome !== 'no-violation') await this.hide(targetId, targetKind, true, hideReason);
      if (violation) {
        const days = M.lockDaysFor(M.personPoints(read, personId, now()).total, rules);
        const running = M.activeLock(read, personId, now());
        if (days > 0 && (!running || Date.parse(running.until) < now() + days * 86_400_000)) {
          await this.setLock(personId, days, hideReason);
        }
      }
      return res;
    },

    /** A lock of `days` from now with its reason (`setWishLock`): the private reason first, then the lock. */
    async setLock(personId, days, reason) {
      if (!Number.isInteger(days) || days < 1 || days > M.MAX_LOCK_DAYS) return { ok: false, error: 'invalid' };
      const setAt = new Date(now()).toISOString();
      const until = new Date(Date.parse(setAt) + days * 86_400_000).toISOString();
      const note = await this.write('lockNote', { personId, lockSetAt: setAt, reason: String(reason ?? '').trim() });
      if (!note.ok) return note;
      return this.write('lock', { personId, setAt, until, lifted: false });
    },

    /** „Sperre aufheben“ (`liftWishLock`). */
    liftLock(personId) {
      const prev = find('lock', `lock:${personId}`);
      if (!prev || prev.lifted) return { ok: false, error: 'unchanged' };
      const { writeProof: _p, id: _i, byId: _b, updatedAt: _u, spaceId: _s, ...bare } = prev;
      return this.write('lock', { ...bare, lifted: true });
    },

    /** „Zurücknehmen“: the points of this decision no longer count (`revokeWishPoints`). */
    revokePoints(targetId) {
      const prev = find('decision', `decision:${targetId}`);
      if (!prev || prev.outcome !== 'violation' || prev.revoked) return { ok: false, error: 'unchanged' };
      const { writeProof: _p, id: _i, byId: _b, updatedAt: _u, spaceId: _s, ...bare } = prev;
      return this.write('decision', { ...bare, revoked: true });
    },

    /**
     * Write one of the node's kinds: the caller gives the content, the node
     * sets id, house, its name and the stamp, checks the form, signs, keeps
     * and sends it to every device that may hold it.
     */
    async write(kind, fields) {
      if (!NODE_KINDS.has(kind)) return { ok: false, error: 'kind_not_allowed' };
      if (!grant()) return { ok: false, error: 'not_moderating' };
      const draft = { ...(fields ?? {}) };
      delete draft.writeProof;
      const id = derivedId(kind, draft);
      const prev = id ? find(kind, id) : null;
      const stamp = new Date(Math.max(now(), ts(prev?.updatedAt) + 1)).toISOString();
      const rec = { ...draft, id, spaceId, byId: nodeId, updatedAt: stamp };
      if (!nodeRecordIsWellFormed(kind, rec)) return { ok: false, error: 'invalid' };
      if (kind === 'decision') {
        // The person is read from the node's copy of the item, never taken from the call.
        const item = find(rec.targetKind, rec.targetId);
        if (!item || item.authorId !== rec.personId) return { ok: false, error: 'invalid' };
      }
      const signed = { ...rec, writeProof: await nodeProof(signKey, nodeId, kind, rec) };
      if (!store(kind, signed)) return { ok: false, error: 'unchanged' };
      const message = { kind: 'space-wishes', op: 'add', space_id: spaceId, record_kind: kind, record: signed, ts: new Date(now()).toISOString() };
      let sent = 0;
      for (const m of roster()) {
        if (!mayHold(m, kind, signed)) continue;
        for (const d of m.devices) if (await sealAndSend(d, message)) sent += 1;
      }
      return { ok: true, record: signed, sent };
    },
  };
}
