// 3510co — THE NODE HOLDS THE HOUSE'S CHANNEL KEYS (card 6.73).
//
// A main node for the whole house reads its channels (Aras Q355): every member
// device hands the node its channel key over the 1:1 Olm line (node-olm.js,
// message kind `sender_key`), as to any reader device
// (src/app/lib/node-sender-keys.ts). Here the node keeps them:
//
//  * SEALED: each key is stored AES-GCM-encrypted under a key derived from
//    the node's own private key (HKDF-SHA-256 over its `d`, an info of its
//    own) — on disk it is worth nothing without the node key, which on an
//    installer node lies sealed to the machine (3510bp).
//  * Only for its own house, only a key of the right form; per sender device
//    and channel the newest (by its `generatedAt`) — an older one arriving
//    late does not push a rotated key out.
//  * `openPost(wire)` opens a channel post the node holds (chat_posts, 3510k):
//    the author device's key for that channel, AES-GCM over `enc` — the app's
//    `decryptWithSenderKey`.
//
// Removal: the keys go with every other key (revocation.js, `sender_keys`).

const { subtle } = globalThis.crypto;
const INFO = 'aregoland/node/sender-keys/v1';
const KEY_RE = /^[A-Za-z0-9+/]{43}=$/; // 32 bytes, base64

async function sealKeyFor(privateKeyJwk, nodeId) {
  const d = Buffer.from(String(privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${INFO}|${nodeId}`) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function createNodeSenderKeys({ store, identity, nodeId, spaceId, log = () => {} }) {
  const sealKey = await sealKeyFor(identity.privateKeyJwk, nodeId);

  async function seal(obj) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, sealKey, new TextEncoder().encode(JSON.stringify(obj)));
    return JSON.stringify({ v: 1, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') });
  }
  async function unseal(text) {
    try {
      const { v, iv, ct } = JSON.parse(text);
      if (v !== 1) return null;
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(iv, 'base64') }, sealKey, Buffer.from(ct, 'base64'));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return null;
    }
  }

  /** The key of one sender device for one channel, or null. */
  async function keyFor(sender, channelId) {
    const stored = store.getSenderKey(spaceId, sender, channelId);
    return stored ? unseal(stored) : null;
  }

  return {
    /** Olm kind `sender_key`: a member device's channel key. True when kept. */
    async receive({ sender, message }) {
      const { spaceId: forSpace, channelId, keyBase64, generatedAt } = message ?? {};
      if (forSpace !== spaceId || typeof channelId !== 'string' || !channelId || channelId.length > 200) return false;
      if (typeof keyBase64 !== 'string' || !KEY_RE.test(keyBase64)) return false;
      const at = typeof generatedAt === 'string' && Number.isFinite(Date.parse(generatedAt)) ? generatedAt : null;
      if (!at) return false;
      const before = await keyFor(sender, channelId);
      if (before && Date.parse(before.generatedAt) > Date.parse(at)) return false;
      store.upsertSenderKey(spaceId, sender, channelId, await seal({ keyBase64, generatedAt: at }));
      log(`[keys] Kanal-Schlüssel von ${String(sender).slice(0, 8)}… für ${channelId.slice(0, 24)} gehalten`);
      return true;
    },

    keyFor,

    /** A channel post as its author sent it → its payload, or null when the node lacks the key. */
    async openPost(wire) {
      if (!wire || typeof wire !== 'object' || !wire.enc || typeof wire.authorId !== 'string' || typeof wire.channelId !== 'string') return null;
      const k = await keyFor(wire.authorId, wire.channelId);
      if (!k) return null;
      try {
        const key = await subtle.importKey('raw', Buffer.from(k.keyBase64, 'base64'), { name: 'AES-GCM' }, false, ['decrypt']);
        const plain = await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(wire.enc.iv, 'base64') }, key, Buffer.from(wire.enc.ct, 'base64'));
        return JSON.parse(new TextDecoder().decode(plain));
      } catch {
        return null;
      }
    },
  };
}
