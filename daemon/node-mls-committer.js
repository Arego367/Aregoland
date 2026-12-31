// 3510dd — THE NODE COMMITS THE HOUSE'S MLS MEMBERSHIP (card 6.73).
//
// In a house on MLS only a member of the group can add a new device or take
// one out — until here the device acting for the founder alone did it (the
// app's `reconcileMlsMembership`, every 3 min). With no founder device online
// a new member's devices waited outside the group and a removed one stayed in
// it. Now the house's node, a leaf since 3510cq, does the same reconcile on its
// own group state:
//
//  * SINGLE WRITER: the node commits only while no device of the founder's
//    account is online — it looks at its own house lines (5530cx,
//    `founderOnLine`) and asks the server before each reconcile
//    (`node_founder_online_ask` → `node_founder_online`); either one's yes
//    counts, and without an answer of the server the lines alone say it. An online founder
//    device commits as before; the two never act at once except in the moment
//    a founder device comes online while the node commits, which the members'
//    resync (596b) carries — as it carries a founder device that comes back
//    behind the node's commits (6832: it asks as soon as its line stands, and
//    the node answers too, `resyncAnswer`). The node catches up the same way
//    (`catchUp`: once its line is up, every 3 min, and at a commit it could not
//    apply), and commits only
//    when its epoch is not behind the newest commit the server relayed in the
//    house's room (`mls_epoch` in the same answer, kept on the house's node rows
//    so a server restart does not lose it — 3510eu) nor behind the highest
//    epoch it saw in the room itself (`seenEpoch`, a commit it could not apply).
//    No epoch known anywhere (no commit ever relayed) → it commits.
//    5530dl: every such number is only somebody's word — it stands in the clear
//    in a commit frame or a join. One far too high would keep the node from
//    committing for good, also the removal of whoever named it. So a number
//    nobody backs runs out: asked for the tree UNPROVEN_ASKS times over
//    UNPROVEN_MS with somebody in the room and still behind → the node forgets
//    it everywhere and commits (the app holds as long, group-stand.ts).
//  * The target set is the app's: every member device of the house state the
//    node holds, verified device lists included (`resolveSpaceMemberDevices`),
//    plus the house's nodes with an active grant (`withHouseNodes`); missing
//    leaves are added, stale ones removed — removed only when every member's
//    device list is in, a node's leaf always (`planMlsMembership`, plain-JS
//    copies, names kept).
//  * KeyPackages: a member device has no pair room with the node, so a device
//    of the house that holds no group state hands the node one of its own
//    KeyPackages over the Olm line (kind `mls_keypackage`,
//    src/app/lib/node-mls.ts); the node takes it only when its credential
//    names that very sender, keeps the newest per device (sealed in
//    `node_mls`) and uses each once.
//    5530ei: a newcomer offers as soon as the founder let them in, often a
//    moment before the node's house state names them. The app counts the offer
//    as delivered and repeats it only after 30 min, so such an offer waits in
//    memory (EARLY_KEPT_MAX, EARLY_MS) until the state names its sender.
//  * One commit (removes and adds), put into the house's `space-mls:` room by
//    the server and on the node's own lines (`node_mls_broadcast`, 5530cx:
//    house-node-line.js `copyOut`), and the Welcome to each added device
//    over the node's Olm line (kind `mls_welcome_from_node`; the app takes it
//    only from the house's node with an active grant).

import * as mls from 'ts-mls';
import { houseDevicesOf } from './node-member-line.js';

export const RECONCILE_EVERY_MS = 3 * 60 * 1000;
const ASK_WAIT_MS = 5000;
/** 6832: not one question to catch up per commit that does not fit. */
const RESYNC_ASK_EVERY_MS = 10_000;
/** 5530dl: so long, and after so many questions somebody could hear, a newer epoch without a tree counts as made up. */
const UNPROVEN_MS = 10 * 60_000;
const UNPROVEN_ASKS = 3;
const UNPROVEN_KEPT_MAX = 64;
const ENCODED_KP_MAX = 16 * 1024;
/** 5530ei: offers of devices the house state does not name yet — so many, so long (the app offers again after 30 min). */
const EARLY_KEPT_MAX = 64;
const EARLY_MS = 30 * 60_000;

const isNodeLeafId = (id) => /^node-[A-Za-z0-9_-]{8,64}$/.test(id);

/** `resolveSpaceMemberDevices` (member-device-resolution.ts). */
export function resolveSpaceMemberDevices(members) {
  const devices = new Set();
  const pending = [];
  for (const m of members ?? []) {
    const memberId = m?.deviceId;
    if (typeof memberId !== 'string' || !memberId) continue;
    devices.add(memberId);
    const proof = m?.memberDevices;
    if (!proof || !Array.isArray(proof.devices)) {
      if (!pending.includes(memberId)) pending.push(memberId);
      continue;
    }
    for (const d of proof.devices) {
      const id = d?.deviceId;
      if (typeof id === 'string' && id) devices.add(id);
    }
  }
  return { devices: [...devices], pending, complete: pending.length === 0 };
}

/** `withHouseNodes`. */
export function withHouseNodes(resolution, nodes) {
  const extra = (nodes ?? []).filter((id) => isNodeLeafId(id) && !resolution.devices.includes(id));
  return extra.length ? { ...resolution, devices: [...resolution.devices, ...extra] } : resolution;
}

/** `planMlsMembership`. */
export function planMlsMembership({ myDeviceId, resolution, currentLeaves }) {
  const soll = new Set(resolution.devices);
  const ist = new Set(currentLeaves);
  return {
    missing: resolution.devices.filter((id) => id !== myDeviceId && !ist.has(id)),
    stale: currentLeaves.filter((id) => id !== myDeviceId && !soll.has(id) && (resolution.complete || isNodeLeafId(id))),
  };
}

/** The house's nodes with an active grant in the checked state (newest grant per node). */
export function activeHouseNodes(state) {
  const newest = new Map();
  for (const g of state?.nodeGrants ?? []) {
    if (!g || typeof g.node_id !== 'string' || g.founder_id !== state.founderId) continue;
    const prev = newest.get(g.node_id);
    if (!prev || g.issued_at > prev.issued_at) newest.set(g.node_id, g);
  }
  return [...newest.values()].filter((g) => g.active === true).map((g) => g.node_id);
}

/** Does this encoded KeyPackage name `deviceId` in its basic credential? */
export function keyPackageNames(encoded, deviceId) {
  try {
    if (typeof encoded !== 'string' || !encoded || encoded.length > ENCODED_KP_MAX) return false;
    const decoded = mls.decodeMlsMessage(new Uint8Array(Buffer.from(encoded, 'base64')), 0);
    const m = Array.isArray(decoded) ? decoded[0] : decoded;
    if (m?.wireformat !== 'mls_key_package') return false;
    const cred = m.keyPackage.leafNode.credential;
    return cred?.credentialType === 'basic' && !!cred.identity && new TextDecoder().decode(cred.identity) === deviceId;
  } catch {
    return false;
  }
}

/**
 * `founderOnLine()`: is a device of the founder's side on the node's own house
 * line — null while the node cannot say (no house line, or just opened).
 * `houseEpoch`: the newest commit epoch the node knows (house-mls-epoch.js).
 * `someoneInRoom()`: does a member's line sit in the MLS room, to hear a question.
 */
export function createNodeMlsCommitter({ nodeMls, houseState, memberLine, nodeId, spaceId, send, founderOnLine = () => null, houseEpoch = null, someoneInRoom = () => false, now = () => Date.now(), log = () => {} }) {
  const asks = new Map(); // ask id → resolve
  let seq = 0;
  let running = null;
  // 6553: members the node waits on for a KeyPackage, named once each in the
  // log (not every 3 min), again when one came and went.
  const waitingNamed = new Set();
  const early = new Map(); // 5530ei: device → { keyPackage, at }

  /**
   * Asks the server whether a founder device is online, and the newest commit
   * epoch it relayed in the house's room. Null when it does not answer.
   */
  function askServer() {
    const id = `${now()}-${++seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { asks.delete(id); resolve(null); }, ASK_WAIT_MS);
      timer.unref?.();
      asks.set(id, (answer) => { clearTimeout(timer); asks.delete(id); resolve(answer); });
      if (!send({ type: 'node_founder_online_ask', space_id: spaceId, ask_id: id })) { clearTimeout(timer); asks.delete(id); resolve(null); }
    });
  }

  /**
   * 5530cx: the server's word and the node's own lines together. When neither
   * can say whether the founder is there, `online: true` (fail-closed: then
   * the node does not commit).
   */
  async function askStand() {
    const server = await askServer();
    const onLine = founderOnLine();
    return {
      online: onLine === true || (server ? server.online : onLine === null),
      serverEpoch: server?.epoch ?? null,
    };
  }

  // 5530dl: numbers nobody backed, and since when this node is behind one.
  const unproven = new Set();
  let behind = null; // { since, asks }

  /** The newest epoch anybody named and nobody failed to back; -1 = none. */
  async function newestNamed(serverEpoch) {
    const named = [serverEpoch, houseEpoch?.newest(), await nodeMls.seenEpoch()].filter((e) => Number.isSafeInteger(e) && !unproven.has(e));
    return { newest: Math.max(-1, ...named), named };
  }

  /** Behind for long enough with nobody handing over the tree: the numbers go. True when they did. */
  async function dropUnproven(mine, named) {
    if (!behind || behind.asks < UNPROVEN_ASKS || now() - behind.since < UNPROVEN_MS) return false;
    for (const e of named) if (e > mine) unproven.add(e);
    while (unproven.size > UNPROVEN_KEPT_MAX) unproven.delete(unproven.values().next().value);
    houseEpoch?.reset(mine);
    await nodeMls.forgetSeen();
    behind = null;
    return true;
  }

  /** 5530ei: early offers whose sender the house state names by now are kept like any other. */
  async function takeEarly(state) {
    if (!early.size) return;
    const devices = houseDevicesOf(state);
    for (const [id, offer] of [...early]) {
      const fresh = now() - offer.at < EARLY_MS;
      if (fresh && !devices.has(id)) continue;
      early.delete(id);
      if (fresh) await nodeMls.setMemberKeyPackage(id, offer.keyPackage);
    }
  }

  async function reconcileOnce() {
    if (!(await nodeMls.hasGroup())) return { committed: false, reason: 'no_group' };
    const state = await houseState.current();
    if (!state) return { committed: false, reason: 'no_house_state' };
    await takeEarly(state);
    const resolution = withHouseNodes(resolveSpaceMemberDevices(state.members), activeHouseNodes(state));
    const { missing, stale } = planMlsMembership({ myDeviceId: nodeId, resolution, currentLeaves: await nodeMls.leafIds() });
    const adds = [];
    const waiting = [];
    for (const id of missing) {
      if (isNodeLeafId(id)) continue; // another node's KeyPackage comes from its bundle — the founder adds it
      const keyPackage = await nodeMls.memberKeyPackage(id);
      if (keyPackage && keyPackageNames(keyPackage, id)) adds.push({ deviceId: id, keyPackage });
      else waiting.push(id);
    }
    // 6553: a device of the house outside the group for which the node holds
    // no KeyPackage is not „consistent" — before, this returned silently and a
    // device that never offered one (its copy of the house not on MLS) looked
    // like a group with nobody missing.
    for (const id of waiting) {
      if (waitingNamed.has(id)) continue;
      waitingNamed.add(id);
      log(`[mls] Haus-Gruppe: ${id.slice(0, 8)}… fehlt, kein KeyPackage von ihm da — wartet auf sein Angebot`);
    }
    for (const id of [...waitingNamed]) if (!waiting.includes(id)) waitingNamed.delete(id);
    if (!adds.length && !stale.length) return { committed: false, reason: waiting.length ? 'no_key_package' : 'consistent', ...(waiting.length ? { waiting } : {}) };
    const stand = await askStand();
    if (stand.online) return { committed: false, reason: 'founder_online' };
    // A node that missed commits while away must not commit on its old epoch:
    // not behind the newest commit the server or this node relayed (kept across
    // restarts, 3510eu, 5530bh), nor behind any it saw itself and could not apply.
    const mine = await nodeMls.epoch();
    const { newest, named } = await newestNamed(stand.serverEpoch);
    if (mine !== null && mine < newest && await dropUnproven(mine, named)) {
      log(`[mls] Haus-Gruppe: Epoche ${newest} hat niemand belegt — weiter ab ${mine}`);
    } else if (mine === null || mine < newest) {
      log(`[mls] Haus-Gruppe nicht abgeglichen: Epoche ${mine} hinter ${newest} (Commits verpasst)`);
      return { committed: false, reason: 'behind' };
    } else {
      behind = null; // level again: the next newer number starts its own wait
    }
    const r = await nodeMls.commitMembership({ adds, removes: stale });
    if (!r) return { committed: false, reason: 'nothing' };
    send({
      type: 'node_mls_broadcast', space_id: spaceId,
      message: { algo: 'mls-rfc9420-v1', kind: 'commit', msg: r.commit, epoch: r.epoch, senderRegistrationId: 0, senderDeviceId: nodeId },
    });
    for (const a of adds) {
      nodeMls.dropMemberKeyPackage(a.deviceId);
      if (!r.welcome) continue;
      await memberLine.sendTo(a.deviceId, { kind: 'mls_welcome_from_node', inner: { v: 1, spaceId, welcome: r.welcome, ownKeyPackage: a.keyPackage, epoch: r.epoch } });
    }
    log(`[mls] Haus-Gruppe abgeglichen: ${r.added.length} aufgenommen, ${r.removed} entfernt (Epoche ${r.epoch}, kein Gründer-Gerät da)`);
    return { committed: true, added: r.added, removed: r.removed, epoch: r.epoch };
  }

  let resyncAskedAt = 0;
  let levelNamed = false; // 6832: the epoch once per start, so the log and the diagnosis know it
  const roomFrame = (message) => send({ type: 'node_mls_broadcast', space_id: spaceId, message });

  const committer = {
    /**
     * 6832: did this node miss a commit? Then it asks the room for the group's
     * tree. `ask: false` goes by what the node knows itself, without the server.
     */
    async catchUp({ ask = true } = {}) {
      try {
        if (!(await nodeMls.hasGroup())) return false;
        const { newest } = await newestNamed(ask ? (await askStand()).serverEpoch : null);
        const mine = await nodeMls.epoch();
        if (mine !== null && mine >= newest) behind = null;
        if (ask && !levelNamed && mine !== null && mine >= newest) {
          levelNamed = true;
          log(`[mls] Haus-Gruppe auf dem Stand (Epoche ${mine})`);
        }
        if (now() - resyncAskedAt < RESYNC_ASK_EVERY_MS) return false;
        const question = await nodeMls.resyncRequest(newest);
        if (!question) return false;
        resyncAskedAt = now();
        log(`[mls] Haus-Gruppe: Epoche ${question.epoch} hinter ${newest} — frage die Mitglieder`);
        const heard = someoneInRoom();
        const out = !!roomFrame(question);
        if (out && heard) {
          behind ??= { since: now(), asks: 0 };
          behind.asks++;
        }
        return out;
      } catch (err) {
        log(`[mls] Aufholen fehlgeschlagen: ${err.message}`);
        return false;
      }
    },

    /** 6832: a member's answer to it (`resync-tree` naming this node). */
    async takeResyncTree(frame) {
      if ((await nodeMls.applyResyncTree(frame, roomFrame)) !== null) void committer.reconcile();
    },

    /** One reconcile at a time; a second call while one runs waits for it. */
    reconcile() {
      running ??= reconcileOnce().catch((err) => { log(`[mls] Abgleich fehlgeschlagen: ${err.message}`); return { committed: false, reason: 'error' }; })
        .finally(() => { running = null; });
      return running;
    },

    /** Olm kind `mls_keypackage` from a device of the house. Returns whether it was kept for the group; an early one only waits (5530ei). */
    async receiveKeyPackage({ sender, message }) {
      const state = await houseState.current();
      if (!state || message?.spaceId !== spaceId) return false;
      if (!keyPackageNames(message.keyPackage, sender)) {
        log(`[mls] KeyPackage von ${String(sender).slice(0, 8)}… verworfen: nennt ein anderes Gerät`);
        return false;
      }
      if (!houseDevicesOf(state).has(sender)) {
        early.delete(sender); // the newest offer last: the oldest one goes first
        early.set(sender, { keyPackage: message.keyPackage, at: now() });
        while (early.size > EARLY_KEPT_MAX) early.delete(early.keys().next().value);
        log(`[mls] KeyPackage von ${String(sender).slice(0, 8)}… wartet: noch nicht im Haus-Stand`);
        return false;
      }
      early.delete(sender);
      await nodeMls.setMemberKeyPackage(sender, message.keyPackage);
      void committer.reconcile();
      return true;
    },

    /** The server's `node_founder_online`. */
    onFounderOnline(frame) {
      const done = asks.get(String(frame?.ask_id ?? ''));
      if (done) done({ online: frame.online !== false, epoch: Number.isSafeInteger(frame.mls_epoch) ? frame.mls_epoch : null });
    },
  };
  return committer;
}
