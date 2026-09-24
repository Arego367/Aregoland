// 2096 — ONE device of the space-death delivery rig, in a process of its own.
//
// WHY A PROCESS OF ITS OWN. `initializeSignal` memoises one identity per module
// instance, so a second device in the same process would seal with the first
// one's keys. Two processes are two devices: their own account key, their own
// libsignal store, their own peer bundle store — and the only thing that
// crosses between them is what the parent routes, exactly as on the wire.
//
// PROTOCOL. The parent writes one JSON command per line on stdin; this process
// answers every command with `@@RIG {"type":"reply",...}` and reports every
// `POST /space-sync` the app code makes with `@@RIG {"type":"post",...}`.
// Everything else on stdout (app logging) is ignored by the parent.
//
// Nothing here builds a session by hand. A session exists only if the app code
// builds one — `sendSpaceSync` → `encryptSpaceSync` → `establishSession` off a
// learned bundle, or `decryptSpaceSync` off a PreKey message.

// ── Browser globals (set before the imports) ────────────────────────────────
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// IndexedDB stand-in, keyed by database AND object store (the same shape as
// `space-join-bundle.smoke.mjs`: the peer bundle store and the signal trust
// store use the same device ids as keys, and a flat pot mixes them up).
const idbRows = new Map();
const SEP = String.fromCharCode(0);
const idbKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const makeStore = (storeName) => ({
        put: (value, key) => { idbRows.set(idbKey(dbName, storeName, key), value); return {}; },
        get: (key) => {
          const r = {};
          queueMicrotask(() => { r.result = idbRows.get(idbKey(dbName, storeName, key)); r.onsuccess?.(); });
          return r;
        },
        delete: (key) => { idbRows.delete(idbKey(dbName, storeName, key)); return {}; },
      });
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: (storeName) => makeStore(storeName),
        transaction: (storeName) => {
          const tx = { objectStore: () => makeStore(storeName) };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

// Protocol output. Written with `process.stdout.write` so a `console.log` in the
// app code can never be taken for a protocol line.
const emit = (obj) => process.stdout.write(`@@RIG ${JSON.stringify(obj)}\n`);

// The wire. Every `POST /space-sync` is handed to the parent, which routes it;
// every other request is answered 404 so no path silently believes it was heard.
let postCount = 0;
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith("/space-sync") && init?.method === "POST") {
    postCount++;
    const body = JSON.parse(init.body);
    emit({ type: "post", target: body.target_user_id, space_id: body.space_id, enc: body.enc });
    return { ok: true, status: 200, json: async () => ({}) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../../src/app/auth/crypto.ts");
const { getSigningKey, loadIdentity } = await import("../../src/app/auth/identity.ts");
const { ensureAccountKeyCert } = await import("../../src/app/lib/account-key-cert.ts");
const { initializeKeyManager } = await import("../../src/app/lib/signal/key-manager.ts");
const { ownBundleOffer, learnPeerBundleOffer } = await import("../../src/app/lib/space-bundle-exchange.ts");
const { decryptSpaceSync } = await import("../../src/app/lib/space-sync-crypto.ts");
const { sendSpaceSync } = await import("../../src/app/lib/spaces-api.ts");
const { createSpaceDeath, recordSpaceDeath, isSpaceDead, getDeathPending } =
  await import("../../src/app/lib/space-death.ts");
const {
  isSpaceDeathMessage, isSpaceDeathAckMessage, applyIncomingSpaceDeath,
  applyIncomingSpaceDeathAck, answerWithSpaceDeath, broadcastSpaceDeath, flushSpaceDeaths,
} = await import("../../src/app/lib/space-death-sync.ts");

let me = null;

const commands = {
  /** A whole device: account key, certificate, and the app's own key manager. */
  async init() {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
    localStorage.setItem("aregoland_identity", JSON.stringify({
      deviceId, publicKeyJwk, privateKeyJwk, keyType: "jwk",
      displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
    }));
    const acct = await generateIdentityKeyPair();
    const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acct);
    localStorage.setItem("aregoland_account_key", JSON.stringify({
      publicKeyJwk: acctPub, privateKeyJwk: acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
    }));
    if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("cert-setup-failed");
    me = loadIdentity();
    // The app's own path to a bundle (the one `App.tsx` runs at start).
    const km = await initializeKeyManager(deviceId, getSigningKey(me));
    return { deviceId, offer: ownBundleOffer(me, km.bundle) };
  },
  /** Learn a peer's bundle through the one gate every real path uses. */
  async learn({ peerId, offer }) {
    return (await learnPeerBundleOffer(peerId, offer)).ok;
  },
  async putSpace({ spaceId, founderId, members }) {
    localStorage.setItem("aregoland_spaces", JSON.stringify([{
      id: spaceId, name: "Haus", description: "", template: "community", color: "blue",
      founderId, members, posts: [], channels: [], rooms: [], customRoles: [], tags: [],
      createdAt: "2026-01-01T00:00:00.000Z", visibility: "private", fsk: 18,
    }]));
    return true;
  },
  /** The founder closes — the same three moves as `handleDeleteSpace`, purge included. */
  async close({ spaceId }) {
    const space = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]").find((s) => s.id === spaceId);
    const death = await createSpaceDeath({ spaceId, allowTouch: false });
    if (!death) return false;
    recordSpaceDeath(death);
    await broadcastSpaceDeath({ death, members: space.members, myDeviceId: me.deviceId });
    localStorage.removeItem("aregoland_spaces"); // purgeSpaceLocally
    return true;
  },
  /** One envelope off the wire, dispatched in the order of `use-inbox-listener.ts`. */
  async deliver({ enc, space_id }) {
    const payload = await decryptSpaceSync(enc, me.deviceId);
    if (!payload) return "undecryptable";
    const sender = enc.sender_device_id;
    if (isSpaceDeathMessage(payload)) {
      const died = await applyIncomingSpaceDeath(payload, space_id, me.deviceId, sender);
      return died ? "death-learned" : "death-known";
    }
    if (isSpaceDeathAckMessage(payload)) {
      applyIncomingSpaceDeathAck(payload, space_id, sender);
      return "ack";
    }
    if (isSpaceDead(space_id)) {
      answerWithSpaceDeath(sender, space_id);
      return "answered-with-death";
    }
    return `live:${payload.kind ?? "sync"}`;
  },
  async flush() {
    await flushSpaceDeaths();
    return true;
  },
  /** An ordinary house packet — what an unaware member sends on its own. */
  async sendOrdinary({ target, spaceId }) {
    return sendSpaceSync(target, { space_id: spaceId, kind: "space-member-seen" });
  },
  async state({ spaceId }) {
    return { dead: isSpaceDead(spaceId), pending: getDeathPending(spaceId), posts: postCount };
  },
};

let chain = Promise.resolve();
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const { id, cmd, args } = JSON.parse(line);
    chain = chain.then(async () => {
      try {
        emit({ type: "reply", id, result: await commands[cmd](args ?? {}) });
      } catch (err) {
        emit({ type: "reply", id, error: String(err?.stack ?? err) });
      }
    });
  }
});
process.stdin.on("end", () => { void chain.then(() => process.exit(0)); });
emit({ type: "ready" });
