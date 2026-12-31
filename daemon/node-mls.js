// 3510cq — THE NODE IN THE HOUSE'S MLS GROUP (card 6.73).
//
// A house that switched to MLS (src/app/lib/mls/) keeps one group per house,
// one leaf per member device. A main node for the whole house reads the house
// (Aras Q355), so while its grant holds it is one more leaf: the acting founder
// device's reconcile counts it (src/app/lib/mls/auto-switch.ts, `nodes`), adds
// it with one of the KeyPackages the node publishes with its bundle, and hands
// it the Welcome over the node's Olm line (kind `mls_welcome`). Here the node:
//
//  * keeps a small pool of KeyPackages (basic credential = its node id); the
//    public halves go out with its bundle, signed by the node key over
//    `canonicalNodeMlsKeyPackagesString` — members take them only through the
//    house's current grant (src/app/lib/node-olm-bundle.ts), never on the
//    server's word. A used one is replaced and the bundle published again.
//  * joins from a Welcome only from the founder's side (the caller checks the
//    sender against the house state it holds, house-state.js) and only into
//    this house's group (`aregoland-space:<house>`);
//  * follows the commits of the `space-mls:` room (the server copies it to a
//    main house-wide node) and opens application messages — a channel post in
//    MLS mode carries one (`openPost`, the app's `decryptSpaceChatMessageMls`);
//  * SEALED AT REST: group state and private KeyPackages lie in `node_mls`,
//    AES-GCM under a key derived from the node key (HKDF, an info of its own).
//
// Removal (Aras 3510bf): a commit that removes this node's leaf (grant
// withdrawn or node removed → the founder's reconcile) — the node cannot read
// the next epoch and deletes its group state; on revocation every row goes
// (revocation.js). Keys only — the posts it holds stay.

import * as mls from 'ts-mls';
import { decodeRatchetTree } from 'ts-mls/ratchetTree.js';
import { importPrivateKey, signWithKey } from './identity.js';

const { subtle } = globalThis.crypto;
const INFO = 'aregoland/node/mls/v1';
const SUITE = 'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519';
export const KEY_PACKAGE_POOL = 3;
/** 6832: how long after its question the node takes a tree. */
const RESYNC_ANSWER_MS = 60_000;

/** What the node key signs for its KeyPackages (mirror: src/app/lib/node-olm-bundle.ts, server.js). */
export function canonicalNodeMlsKeyPackagesString(nodeId, keyPackages) {
  return [nodeId, 'node-mls-keypackages:v1', ...keyPackages].join(':');
}

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(String(s), 'base64'));

async function sealKeyFor(privateKeyJwk, nodeId) {
  const d = Buffer.from(String(privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${INFO}|${nodeId}`) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

function clientConfig() {
  return {
    keyRetentionConfig: mls.defaultKeyRetentionConfig,
    lifetimeConfig: mls.defaultLifetimeConfig,
    keyPackageEqualityConfig: mls.defaultKeyPackageEqualityConfig,
    paddingConfig: mls.defaultPaddingConfig,
    authService: mls.defaultAuthenticationService,
  };
}

const first = (decoded) => (Array.isArray(decoded) ? decoded[0] : decoded);

export async function createNodeMls({ db, identity, nodeId, spaceId, log = () => {} }) {
  const impl = await mls.getCiphersuiteImpl(mls.getCiphersuiteFromName(SUITE));
  // 6832: ts-mls 1.6 writes a GroupInfo's `external_pub` as the bare key; RFC
  // 9420 §12.4.3.2 has an HPKEPublicKey there, with its length before it, and
  // the app's core refuses it otherwise („EndOfStream"). In a GroupInfo that
  // export is used for this extension alone.
  const groupInfoImpl = { ...impl, hpke: { ...impl.hpke, exportPublicKey: async (key) => {
    const raw = await impl.hpke.exportPublicKey(key);
    return new Uint8Array([raw.length, ...raw]);
  } } };
  // … and reading one it takes the bare key; the core's has its length before it.
  const externalJoinImpl = { ...impl, hpke: { ...impl.hpke, importPublicKey: (raw) =>
    impl.hpke.importPublicKey(raw.length === 33 && raw[0] === 32 ? raw.slice(1) : raw) } };
  const sealKey = await sealKeyFor(identity.privateKeyJwk, nodeId);
  db.exec(`CREATE TABLE IF NOT EXISTS node_mls (
    key        TEXT PRIMARY KEY,
    sealed     TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  const getRow = db.prepare('SELECT sealed FROM node_mls WHERE key = ?');
  const putRow = db.prepare(`INSERT INTO node_mls (key, sealed, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`);
  const delRow = db.prepare('DELETE FROM node_mls WHERE key = ?');
  const groupId = `aregoland-space:${spaceId}`;

  async function put(key, obj) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, sealKey, new TextEncoder().encode(JSON.stringify(obj)));
    putRow.run(key, JSON.stringify({ v: 1, iv: b64(iv), ct: b64(new Uint8Array(ct)) }), Date.now());
  }
  async function get(key) {
    const row = getRow.get(key);
    if (!row) return null;
    try {
      const { v, iv, ct } = JSON.parse(row.sealed);
      if (v !== 1) return null;
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, sealKey, unb64(ct));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return null;
    }
  }

  async function loadGroup() {
    const rec = await get('group');
    if (!rec) return null;
    const state = first(mls.decodeGroupState(unb64(rec.state), 0));
    return { ...state, clientConfig: clientConfig() };
  }
  async function saveGroup(state) {
    await put('group', { state: b64(mls.encodeGroupState(state)), epoch: Number(state.groupContext.epoch) });
  }

  async function pool() {
    return (await get('pool')) ?? [];
  }
  /** Tops the pool up; true when it changed (the bundle then goes out again). */
  async function fillPool() {
    const list = await pool();
    if (list.length >= KEY_PACKAGE_POOL) return false;
    while (list.length < KEY_PACKAGE_POOL) {
      const kp = await mls.generateKeyPackage(
        { credentialType: 'basic', identity: new TextEncoder().encode(nodeId) },
        mls.defaultCapabilities(), mls.defaultLifetime, [], impl,
      );
      list.push({
        pub: b64(mls.encodeMlsMessage({ keyPackage: kp.publicPackage, wireformat: 'mls_key_package', version: 'mls10' })),
        priv: {
          initPrivateKey: b64(kp.privatePackage.initPrivateKey),
          hpkePrivateKey: b64(kp.privatePackage.hpkePrivateKey),
          signaturePrivateKey: b64(kp.privatePackage.signaturePrivateKey),
        },
      });
    }
    await put('pool', list);
    return true;
  }

  let signKey = null;
  let askedAt = 0; // 6832: the open question to catch up
  let chain = Promise.resolve();
  const serial = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };

  function leafIdsOf(state) {
    const ids = [];
    const dec = new TextDecoder();
    for (const node of state?.ratchetTree ?? []) {
      const cred = node && typeof node === 'object' && 'leaf' in node ? node.leaf?.credential : null;
      if (cred?.credentialType === 'basic' && cred.identity) { try { ids.push(dec.decode(cred.identity)); } catch {} }
    }
    return ids;
  }

  /** Commit or application message; returns { kind, epoch, plaintext? } or { kind:'removed' } or null. */
  async function processMessage(encoded) {
    const state = await loadGroup();
    if (!state) return null;
    const m = first(mls.decodeMlsMessage(unb64(encoded), 0));
    if (!m) return null;
    const myLeaf = Number(state.privatePath?.leafIndex);
    let selfRemoved = false;
    const onIncoming = (incoming) => {
      if (incoming.kind === 'commit' && Number.isFinite(myLeaf)) {
        for (const { proposal } of incoming.proposals) {
          if (proposal.proposalType === 'remove' && Number(proposal.remove.removed) === myLeaf) { selfRemoved = true; return 'reject'; }
        }
      }
      return 'accept';
    };
    let result;
    if (m.wireformat === 'mls_private_message') result = await mls.processPrivateMessage(state, m.privateMessage, mls.emptyPskIndex, impl, onIncoming);
    else if (m.wireformat === 'mls_public_message') result = await mls.processPublicMessage(state, m.publicMessage, mls.emptyPskIndex, impl, onIncoming);
    else return null;
    if (selfRemoved || result?.newState?.groupActiveState?.kind === 'removedFromGroup') {
      delRow.run('group');
      log('[mls] aus der Haus-Gruppe entfernt — Gruppen-Schlüssel gelöscht');
      return { kind: 'removed' };
    }
    await saveGroup(result.newState);
    const epoch = Number(result.newState.groupContext.epoch);
    if (result.kind === 'applicationMessage') return { kind: 'application', epoch, plaintext: new TextDecoder().decode(result.message) };
    return { kind: 'commit', epoch };
  }

  return {
    /** The pool's public halves, signed by the node key — published with the Olm bundle. */
    async signedKeyPackages() {
      await serial(fillPool);
      const keyPackages = (await pool()).map((p) => p.pub);
      signKey ??= await importPrivateKey(identity.privateKeyJwk);
      return { keyPackages, sig: await signWithKey(signKey, canonicalNodeMlsKeyPackagesString(nodeId, keyPackages)) };
    },

    async hasGroup() { return !!getRow.get('group'); },
    async epoch() { return (await get('group'))?.epoch ?? null; },
    /** 3510eu: the highest epoch seen in the house's room (null = none). */
    async seenEpoch() { return (await get('seen'))?.epoch ?? null; },
    /** 5530dl: nobody backed the highest epoch seen — back to the node's own. */
    forgetSeen() { return serial(async () => { const epoch = (await get('group'))?.epoch; if (epoch !== undefined) await put('seen', { epoch }); }); },
    async leafIds() { return leafIdsOf(await loadGroup()); },

    /**
     * Joins from a Welcome (`MlsWelcomeInner`); the caller has checked who sent
     * it. Returns { joined, poolChanged } — after a join the pool is topped up.
     */
    join(inner) {
      return serial(async () => {
        if (!inner || inner.v !== 1 || inner.spaceId !== spaceId || typeof inner.welcome !== 'string' || typeof inner.ownKeyPackage !== 'string') {
          return { joined: false, reason: 'shape' };
        }
        if (getRow.get('group')) return { joined: true, reason: 'already' };
        const list = await pool();
        const idx = list.findIndex((p) => p.pub === inner.ownKeyPackage);
        if (idx < 0) return { joined: false, reason: 'unknown_key_package' };
        const kpMsg = first(mls.decodeMlsMessage(unb64(inner.ownKeyPackage), 0));
        const wMsg = first(mls.decodeMlsMessage(unb64(inner.welcome), 0));
        if (kpMsg?.wireformat !== 'mls_key_package' || wMsg?.wireformat !== 'mls_welcome') return { joined: false, reason: 'wire' };
        const p = list[idx].priv;
        let state;
        try {
          state = await mls.joinGroup(wMsg.welcome, kpMsg.keyPackage,
            { initPrivateKey: unb64(p.initPrivateKey), hpkePrivateKey: unb64(p.hpkePrivateKey), signaturePrivateKey: unb64(p.signaturePrivateKey) },
            mls.emptyPskIndex, impl);
        } catch (err) {
          return { joined: false, reason: `join_failed ${err.message}` };
        }
        if (new TextDecoder().decode(state.groupContext.groupId) !== groupId) return { joined: false, reason: 'foreign_group' };
        await saveGroup(state);
        list.splice(idx, 1);
        await put('pool', list);
        await fillPool();
        log(`[mls] der Haus-Gruppe beigetreten (Epoche ${Number(state.groupContext.epoch)})`);
        return { joined: true, poolChanged: true };
      });
    },

    /** A frame of the `space-mls:` room (`{ algo, kind, msg, epoch, … }`). */
    handleBroadcast(frame) {
      return serial(async () => {
        if (!frame || frame.algo !== 'mls-rfc9420-v1' || typeof frame.msg !== 'string' || !frame.msg) return null;
        if (frame.kind !== 'commit' && frame.kind !== 'application') return null;
        // 3510eu: the highest epoch this node ever saw in the room — also of a
        // commit it could not apply (it missed one before): then it is behind.
        if (Number.isSafeInteger(frame.epoch) && frame.epoch > ((await get('seen'))?.epoch ?? -1)) await put('seen', { epoch: frame.epoch });
        try {
          const done = await processMessage(frame.msg);
          if (done?.kind === 'commit') log(`[mls] Haus-Gruppe weiter (Epoche ${done.epoch})`);
          return done;
        } catch (err) {
          log(`[mls] Nachricht der Haus-Gruppe nicht angewandt: ${err.message}`);
          return null;
        }
      });
    },

    /**
     * 6832: this node missed a commit (`newest` is above its epoch) → its own
     * question to the room, a `resync-request`; null when it is level.
     */
    async resyncRequest(newest) {
      const epoch = (await get('group'))?.epoch ?? null;
      if (epoch === null || !(newest > epoch)) return null;
      askedAt = Date.now();
      return { algo: 'mls-rfc9420-v1', kind: 'resync-request', msg: '', epoch, senderRegistrationId: 0, senderDeviceId: nodeId };
    },

    /**
     * 6832: the answer to {@link resyncRequest}: joins the group's present epoch
     * by external commit, its old leaf out and a fresh one in (the app's
     * `resyncFromGroupInfo`). `publish(commit)` puts the commit into the room
     * and says whether it went out; unsent, the node keeps its old state — it
     * would stand ahead alone. Taken only while a question is open, and only
     * from a member whose signature key stands in the tree this node holds: a
     * GroupInfo proves itself by its own tree alone. Without a leaf for this
     * node there the house took it out meanwhile, and its state goes.
     * Returns the new epoch, or null.
     */
    applyResyncTree(frame, publish) {
      return serial(async () => {
        if (frame?.kind !== 'resync-tree' || frame.targetDeviceId !== nodeId || Date.now() - askedAt > RESYNC_ANSWER_MS) return null;
        const state = await loadGroup();
        if (!state) return null;
        try {
          const m = first(mls.decodeMlsMessage(unb64(frame.msg), 0));
          if (m?.wireformat !== 'mls_group_info') return null;
          const info = m.groupInfo;
          if (new TextDecoder().decode(info.groupContext.groupId) !== groupId || info.groupContext.epoch <= state.groupContext.epoch) return null;
          const treeExt = info.extensions.find((x) => x.extensionType === 'ratchet_tree');
          const tree = treeExt && first(decodeRatchetTree(treeExt.extensionData, 0));
          if (!tree) return null;
          const signer = tree[2 * Number(info.signer)]?.leaf;
          const same = (a, b) => !!a && !!b && Buffer.from(a).equals(Buffer.from(b));
          const leaves = (t) => t.map((n) => (n && 'leaf' in n ? n.leaf : null)).filter(Boolean);
          if (!signer || !leaves(state.ratchetTree).some((l) => same(l.signaturePublicKey, signer.signaturePublicKey) && same(l.credential.identity, signer.credential?.identity))) {
            log('[mls] Antwort zum Aufholen verworfen: von einem Gerät, das dieses Nest nicht aus der Gruppe kennt');
            return null;
          }
          const own = state.ratchetTree[2 * Number(state.privatePath.leafIndex)]?.leaf;
          if (!own) return null;
          const { publicPackage, privatePackage } = await mls.generateKeyPackageWithKey(
            { credentialType: 'basic', identity: new TextEncoder().encode(nodeId) },
            mls.defaultCapabilities(), mls.defaultLifetime, [],
            { signKey: state.signaturePrivateKey, publicKey: own.signaturePublicKey }, impl,
          );
          const joined = await mls.joinGroupExternal(info, publicPackage, privatePackage,
            leaves(tree).some((l) => same(l.signaturePublicKey, own.signaturePublicKey)), externalJoinImpl, undefined, clientConfig());
          if (!leaves(tree).some((l) => same(l.signaturePublicKey, own.signaturePublicKey))) {
            // The GroupInfo stood its check above; without our leaf nothing is joined.
            delRow.run('group');
            askedAt = 0;
            log('[mls] aus der Haus-Gruppe entfernt — Gruppen-Schlüssel gelöscht');
            return null;
          }
          const epoch = Number(joined.newState.groupContext.epoch);
          const sent = publish({
            algo: 'mls-rfc9420-v1', kind: 'commit',
            msg: b64(mls.encodeMlsMessage({ publicMessage: joined.publicMessage, wireformat: 'mls_public_message', version: 'mls10' })),
            epoch, senderRegistrationId: 0, senderDeviceId: nodeId,
          });
          if (!sent) return null;
          await saveGroup(joined.newState);
          askedAt = 0;
          log(`[mls] Haus-Gruppe aufgeholt (Epoche ${epoch})`);
          return epoch;
        } catch (err) {
          log(`[mls] Haus-Gruppe nicht aufgeholt: ${err.message}`);
          return null;
        }
      });
    },

    /**
     * 6832: a device behind the group asks to catch up (`resync-request`, its
     * epoch in the clear) → the group's info with the public ratchet tree, as a
     * member's device answers it (use-mls-commit-receiver.ts, 596b), or null:
     * no group, not ahead of the asker, behind the newest commit this node saw,
     * or the asker has no leaf (a removed or foreign device gets no tree).
     */
    resyncAnswer(frame) {
      return serial(async () => {
        const target = frame?.senderDeviceId;
        if (typeof target !== 'string' || !target || target === nodeId || !Number.isSafeInteger(frame.epoch)) return null;
        const state = await loadGroup();
        if (!state) return null;
        const epoch = Number(state.groupContext.epoch);
        if (epoch <= frame.epoch || epoch < ((await get('seen'))?.epoch ?? -1) || !leafIdsOf(state).includes(target)) return null;
        const groupInfo = await mls.createGroupInfoWithExternalPubAndRatchetTree(state, [], groupInfoImpl);
        return {
          algo: 'mls-rfc9420-v1', kind: 'resync-tree',
          msg: b64(mls.encodeMlsMessage({ groupInfo, wireformat: 'mls_group_info', version: 'mls10' })),
          epoch, senderRegistrationId: 0, senderDeviceId: nodeId, targetDeviceId: target,
        };
      });
    },

    /** A channel post in MLS mode (its `mls.msg`) → its payload, or null. */
    openPost(wire) {
      return serial(async () => {
        if (!wire?.mls || wire.mls.algo !== 'mls-rfc9420-v1' || typeof wire.mls.msg !== 'string') return null;
        try {
          const r = await processMessage(wire.mls.msg);
          return r?.kind === 'application' ? JSON.parse(r.plaintext) : null;
        } catch {
          return null;
        }
      });
    },

    /**
     * 3510dd: one commit that removes `removes` (device ids) and adds `adds`
     * (`{ deviceId, keyPackage }`, wire form base64) — the app's
     * `commitRemoveMembers` + `commitAddMembers` in one, ratchet tree in the
     * Welcome. Applied to the node's own state at once. Returns
     * `{ commit, welcome|null, epoch, added, removed }` or null (nothing to do / no group).
     */
    commitMembership({ adds = [], removes = [] }) {
      return serial(async () => {
        const state = await loadGroup();
        if (!state) return null;
        const dec = new TextDecoder();
        const removeSet = new Set(removes.filter((id) => id && id !== nodeId));
        const proposals = [];
        const tree = state.ratchetTree ?? [];
        for (let i = 0; i < tree.length; i++) {
          const cred = tree[i] && typeof tree[i] === 'object' && 'leaf' in tree[i] ? tree[i].leaf?.credential : null;
          if (cred?.credentialType !== 'basic' || !cred.identity) continue;
          let id; try { id = dec.decode(cred.identity); } catch { continue; }
          if (removeSet.has(id)) proposals.push({ proposalType: 'remove', remove: { removed: i >> 1 } });
        }
        const added = [];
        for (const a of adds) {
          const m = first(mls.decodeMlsMessage(unb64(a.keyPackage), 0));
          if (m?.wireformat !== 'mls_key_package') continue;
          proposals.push({ proposalType: 'add', add: { keyPackage: m.keyPackage } });
          added.push(a.deviceId);
        }
        if (!proposals.length) return null;
        const result = await mls.createCommit({ state, cipherSuite: impl }, { extraProposals: proposals, ratchetTreeExtension: true });
        await saveGroup(result.newState);
        const epoch = Number(result.newState.groupContext.epoch);
        return {
          commit: b64(mls.encodeMlsMessage(result.commit)),
          welcome: result.welcome ? b64(mls.encodeMlsMessage({ welcome: result.welcome, wireformat: 'mls_welcome', version: 'mls10' })) : null,
          epoch, added, removed: proposals.length - added.length,
        };
      });
    },

    /** 3510dd: a member device's KeyPackage, kept for the node's next add (sealed like the rest). */
    async setMemberKeyPackage(deviceId, keyPackage) { await put(`kp:${deviceId}`, { keyPackage }); },
    async memberKeyPackage(deviceId) { return (await get(`kp:${deviceId}`))?.keyPackage ?? null; },
    dropMemberKeyPackage(deviceId) { delRow.run(`kp:${deviceId}`); },

    /** The grant went (seen in the house state): the group state goes, keys only. */
    dropGroup() { delRow.run('group'); },

    /** Removal (3510bf): every MLS key of this node. */
    wipe() { db.exec('DELETE FROM node_mls'); },
  };
}

/** The founder's side of a house state the node holds: the founder and its listed devices. */
export function founderSideOf(state) {
  if (!state?.founderId) return [];
  const entry = (state.members ?? []).find((m) => m.deviceId === state.founderId);
  return [state.founderId, ...((entry?.memberDevices?.devices ?? []).map((d) => d?.deviceId).filter((id) => typeof id === 'string' && id))];
}

export const WELCOME_HOLD_MS = 10 * 60 * 1000;

/**
 * Olm kind `mls_welcome`: taken only from the founder's side of the house state
 * the node holds (the app's `judgeWelcomeSender`). Before the node holds a
 * state the Welcome waits (the house state follows a moment after the
 * founder's sync) — `retry()` when one was taken, for {@link WELCOME_HOLD_MS}.
 */
export function createWelcomeTaker({ nodeMls, houseState, onJoined = () => {}, now = () => Date.now(), log = () => {} }) {
  let held = null;
  async function judge(sender, inner) {
    const state = await houseState.current();
    if (!state) { held = { sender, inner, until: now() + WELCOME_HOLD_MS }; return { joined: false, reason: 'held' }; }
    if (!founderSideOf(state).includes(sender)) {
      log(`[mls] Welcome von ${String(sender).slice(0, 8)}… verworfen: nicht vom Gründer`);
      return { joined: false, reason: 'not_from_founder' };
    }
    const r = await nodeMls.join(inner);
    if (r.joined && r.poolChanged) await onJoined();
    return r;
  }
  return {
    receive({ sender, message }) { return judge(String(sender ?? ''), message?.inner); },
    async retry() {
      if (!held) return null;
      const h = held; held = null;
      if (h.until < now()) return null;
      return judge(h.sender, h.inner);
    },
  };
}
