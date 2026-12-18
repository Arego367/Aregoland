// 3510df — THE HOUSE'S DATA LIES IN THE HOUSE'S S3, SEALED (card 6.73).
//
// Aras (3510t, E): the main node keeps no house data on its own disk — posts,
// states and files go sealed to the house's S3 storage (the bucket the node is
// set up with, `STORAGE_*`), only its own keys stay local. This is that store:
//
//  * NAMES ARE SEALED: an object's key is `aregoland-node/<house>/<kind>/…`
//    where every part is an HMAC-SHA-256 tag under a key derived from the node
//    key — the bucket's operator sees neither the house id, the channel nor a
//    post id, only how many objects there are and when they changed.
//  * CONTENT IS SEALED: AES-GCM under a second key derived from the node key
//    (HKDF, an info of its own). Without the node key nothing in the bucket
//    opens — removal of the node (3510bf) deletes that key, the objects stay
//    (content is never deleted unasked), unreadable.
//  * POSTS (first kind): one object per post, and per channel room one sealed
//    index (ids and times) so a catch-up reads only the posts it hands back.
//    Kept as the disk table was (3510k): 7 days, CHAT_POSTS_PER_ROOM per room;
//    a chat the house deleted goes at once with all its posts (6643, `dropRoom`).
//
// 3510dg: the node's other house data (house state, Wünsche, public page and
// its reports) as sealed documents (`docs`), written by house-db.js. Without
// S3 configured the node keeps no house data at all — never on its disk.

import { CHAT_POSTS_PER_ROOM, MESSAGE_MAX_AGE_MS } from './store.js';

const { subtle } = globalThis.crypto;
const SEAL_INFO = 'aregoland/node/house-store/seal/v1';
const NAME_INFO = 'aregoland/node/house-store/name/v1';
export const STORE_ROOT = 'aregoland-node';

async function derive(privateKeyJwk, nodeId, info, algo, usages) {
  const d = Buffer.from(String(privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${info}|${nodeId}`) },
    ikm, algo, false, usages,
  );
}

/**
 * The S3 bucket as the store needs it — `put/get/delete/list` over the
 * daemon's own client (s3-client.js). `get` of a missing key is null.
 */
export function s3Objects(s3) {
  return {
    put: (key, bytes) => s3.putObject(key, bytes, 'application/octet-stream'),
    async get(key) {
      try { return await s3.getObject(key); } catch (err) { if (err?.status === 404) return null; throw err; }
    },
    async delete(key) {
      try { await s3.deleteObject(key); } catch (err) { if (err?.status !== 404) throw err; }
    },
    list: async (prefix) => (await s3.listObjects(prefix)).map((o) => o.key),
  };
}

/**
 * 5527g: the folder of this house in the bucket (`aregoland-node/<tag>`), as
 * the store names it — what a storage move carries over, nothing else.
 */
export async function houseStorePrefix({ identity, nodeId, spaceId }) {
  const nameKey = await derive(identity.privateKeyJwk, nodeId, NAME_INFO, { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']);
  const mac = await subtle.sign('HMAC', nameKey, new TextEncoder().encode(`house|${spaceId}`));
  return `${STORE_ROOT}/${Buffer.from(mac).subarray(0, 16).toString('hex')}`;
}

export async function createHouseStore({ objects, identity, nodeId, spaceId, now = () => Date.now(), log = () => {} }) {
  const sealKey = await derive(identity.privateKeyJwk, nodeId, SEAL_INFO, { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']);
  const nameKey = await derive(identity.privateKeyJwk, nodeId, NAME_INFO, { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']);

  async function tag(text) {
    const mac = await subtle.sign('HMAC', nameKey, new TextEncoder().encode(text));
    return Buffer.from(mac).subarray(0, 16).toString('hex');
  }
  async function seal(obj) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, sealKey, new TextEncoder().encode(JSON.stringify(obj)));
    return Buffer.concat([Buffer.from([1]), Buffer.from(iv), Buffer.from(ct)]);
  }
  async function unseal(bytes) {
    try {
      const b = Buffer.from(bytes);
      if (b[0] !== 1 || b.length < 14) return null;
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(1, 13) }, sealKey, b.subarray(13));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return null;
    }
  }

  const base = `${STORE_ROOT}/${await tag(`house|${spaceId}`)}`;
  const roomBase = async (room) => `${base}/posts/${await tag(`room|${room}`)}`;
  const indexKey = async (room) => `${await roomBase(room)}/index`;
  const postKey = async (room, id) => `${await roomBase(room)}/p-${await tag(`post|${room}|${id}`)}`;

  // One operation per room at a time (index read, changed, written back).
  const chains = new Map();
  function serial(room, fn) {
    const prev = chains.get(room) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    chains.set(room, run.catch(() => {}));
    return run;
  }
  const indexes = new Map(); // room → [{ id, ts, at }] oldest first, as written
  async function loadIndex(room) {
    if (indexes.has(room)) return indexes.get(room);
    const raw = await objects.get(await indexKey(room));
    const list = raw ? ((await unseal(raw))?.posts ?? []) : [];
    indexes.set(room, list);
    return list;
  }

  const posts = {
    /** Keep one sealed post of a channel room (as its author sent it). True when new. */
    put(room, id, ts, wire) {
      return serial(room, async () => {
        const list = await loadIndex(room);
        if (list.some((p) => p.id === id)) return false;
        await objects.put(await postKey(room, id), await seal({ room, id, ts, wire }));
        const at = now();
        list.push({ id, ts, at });
        list.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
        // As the disk table was kept: 7 days, and the newest CHAT_POSTS_PER_ROOM.
        const gone = [];
        const cutoff = at - MESSAGE_MAX_AGE_MS;
        for (let i = list.length - 1; i >= 0; i--) if (list[i].at < cutoff) gone.push(...list.splice(i, 1));
        if (list.length > CHAT_POSTS_PER_ROOM) gone.push(...list.splice(0, list.length - CHAT_POSTS_PER_ROOM));
        await objects.put(await indexKey(room), await seal({ room, posts: list }));
        for (const p of gone) await objects.delete(await postKey(room, p.id));
        return true;
      });
    },
    /** The posts of a room: id and time, oldest first. */
    meta(room) {
      return serial(room, async () => (await loadIndex(room)).map((p) => ({ id: p.id, ts: p.ts })));
    },
    /**
     * 6643: a deleted chat goes with its history (card 6.50) — every object of
     * the room (its posts, also one written before its index, and the index)
     * leaves the bucket. Returns how many objects went.
     */
    dropRoom(room) {
      return serial(room, async () => {
        const keys = await objects.list(`${await roomBase(room)}/`);
        for (const k of keys) await objects.delete(k);
        indexes.set(room, []);
        return keys.length;
      });
    },
    /** One post as it was received (the wire text), or null. */
    async wire(room, id) {
      const raw = await objects.get(await postKey(room, id));
      const rec = raw ? await unseal(raw) : null;
      return rec && rec.room === room && rec.id === id ? rec.wire : null;
    },
  };

  /**
   * 3510dg: sealed documents (the node's in-memory house tables, house-db.js).
   * A group is written whole: its parts under a fresh generation
   * (`<base>/docs/<tag(group)>/<gen>/<n>`), then the sealed head names that
   * generation, then the old parts go. A write broken off halfway leaves the
   * head on the previous, complete generation.
   */
  const docs = {
    async putGroup(group, parts) {
      const dir = `${base}/docs/${await tag(`doc|${group}`)}`;
      const gen = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(8))).toString('hex');
      for (let i = 0; i < parts.length; i++) await objects.put(`${dir}/${gen}/${String(i).padStart(4, '0')}`, await seal({ group, gen, i, part: parts[i] }));
      await objects.put(`${dir}/head`, await seal({ group, gen, n: parts.length }));
      for (const k of await objects.list(`${dir}/`)) if (k !== `${dir}/head` && !k.startsWith(`${dir}/${gen}/`)) await objects.delete(k);
    },
    async getGroup(group) {
      const dir = `${base}/docs/${await tag(`doc|${group}`)}`;
      const raw = await objects.get(`${dir}/head`);
      const head = raw ? await unseal(raw) : null;
      if (!head || head.group !== group) return null;
      const parts = [];
      for (let i = 0; i < head.n; i++) {
        const rawPart = await objects.get(`${dir}/${head.gen}/${String(i).padStart(4, '0')}`);
        const rec = rawPart ? await unseal(rawPart) : null;
        if (!rec || rec.group !== group || rec.gen !== head.gen || rec.i !== i) return null;
        parts.push(rec.part);
      }
      return parts;
    },
  };

  return {
    posts,
    docs,
    /** The prefix of this house in the bucket (for the smoke test and the status). */
    prefix: base,
    /**
     * 3510k → 3510df: the posts the node kept on its disk move here once,
     * then leave the disk.
     */
    async moveFromDisk(store) {
      const rows = store.allChatPosts();
      let moved = 0;
      for (const r of rows) if (await posts.put(r.room, r.id, r.ts, r.wire)) moved++;
      if (rows.length) store.dropChatPosts();
      if (rows.length) log(`[store] ${rows.length} Beiträge vom Datenträger in den Haus-Speicher verschoben (${moved} neu)`);
      return moved;
    },
  };
}
