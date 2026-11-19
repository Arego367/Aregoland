// Smoke test (4351k): a contact request and a recommendation are parked
// BEFORE every attempt (src/app/lib/contact-pairing.ts `parkBeforeSend`) — the
// send box rule; until 4351k a request whose target's key was known was
// written to the outbox only after the server answered, so a device that went
// off in between left nothing a sister device could deliver.
//
//   1) at the moment the request is posted, its job already stands in the outbox
//   2) `delivered: true` ends it; `delivered: null` keeps it (no information)
//   3) a server error that is no refusal (500) keeps nothing — the person was
//      told „failed", and nothing goes on trying behind that answer
//   4) the same for a recommendation; a job that already waited is not
//      replaced by the park (its first queueing stays)
//   5) the rows: both kinds are server-relay rows, parked before the send,
//      cleared by the answer, the request wakes once a day per order, the
//      recommendation wakes nobody
//
// Mutant: tests/mutants/tests/contact-request-park.smoke.mjs.patch (the park
// before the attempt let go) — 1 goes red.
//
// Runs as:  npx tsx tests/contact-request-park.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.dispatchEvent = () => true;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let outbox;
let answer = { status: 202, body: { delivered: null } };
const seenAtPost = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/push/")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
  if (u.includes("/contact-request/") || u.includes("/contact-share/")) {
    const kind = u.includes("/contact-request/") ? "contact-request" : "contact-share";
    const target = decodeURIComponent(u.split("/").pop());
    seenAtPost.push(outbox.loadContactOutbox().some((i) => i.kind === kind && i.targetDeviceId === target));
  }
  return { ok: answer.status < 300, status: answer.status, json: async () => ({ ...answer.body, buffered: false }) };
};

const pairing = await import("../src/app/lib/contact-pairing.ts");
outbox = await import("../src/app/lib/contact-outbox.ts");
const { storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");

let failed = 0;
const check = (label, cond) => { if (cond) console.log(`  ok  ${label}`); else { failed++; console.error(`  FAIL ${label}`); } };

async function makeDevice(name) {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await crypto.subtle.exportKey("raw", kp.publicKey)));
  return { deviceId: Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join(""), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}
const me = await makeDevice("Ich");
const carla = await makeDevice("Carla");
const bob = await makeDevice("Bob");
const dora = await makeDevice("Dora");
localStorage.setItem("aregoland_identity", JSON.stringify(me));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 18, verified: true }));
storeLearnedIdentityKey(carla.deviceId, carla.publicKeyJwk);
const jobs = (kind, target) => outbox.loadContactOutbox().filter((i) => i.kind === kind && i.targetDeviceId === target);
const reset = () => { outbox.loadContactOutbox().forEach((i) => outbox.removeContactOutbox(i.kind, i.targetDeviceId, i.fromIdentityId)); seenAtPost.length = 0; pairing.resetPairingPostsForTests(); };

// 1) + 2)
reset();
answer = { status: 202, body: { delivered: true } };
await pairing.sendContactRequest(me, carla.deviceId);
check("1 the job stands in the outbox when the request is posted", seenAtPost.length === 1 && seenAtPost[0] === true);
check("2 delivered:true ends it", jobs("contact-request", carla.deviceId).length === 0);
reset();
answer = { status: 202, body: { delivered: null } };
await pairing.sendContactRequest(me, carla.deviceId);
check("2 delivered:null keeps it", jobs("contact-request", carla.deviceId).length === 1);
// 3)
reset();
answer = { status: 500, body: { error: "boom" } };
const r3 = await pairing.sendContactRequest(me, carla.deviceId);
check("3 a 500 says failed and keeps nothing", r3.ok === false && jobs("contact-request", carla.deviceId).length === 0 && seenAtPost[0] === true);
// 4)
reset();
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: bob.deviceId, displayName: "Bob", publicKeyJwk: bob.publicKeyJwk, addedAt: new Date().toISOString() },
  { deviceId: dora.deviceId, displayName: "Dora", publicKeyJwk: dora.publicKeyJwk, addedAt: new Date().toISOString() },
]));
answer = { status: 202, body: { delivered: null } };
await pairing.sendContactShare(me, bob.deviceId, { deviceId: dora.deviceId, displayName: "Dora" });
const first = jobs("contact-share", bob.deviceId)[0]?.queuedAt;
check("4 the recommendation's job stands when it is posted, and stays without information", seenAtPost[0] === true && !!first);
await new Promise((r) => setTimeout(r, 15));
await pairing.sendContactShare(me, bob.deviceId, { deviceId: dora.deviceId, displayName: "Dora" }, true);
check("4 a job that already waited keeps its first queueing", jobs("contact-share", bob.deviceId).length === 1 && jobs("contact-share", bob.deviceId)[0].queuedAt === first);
answer = { status: 500, body: {} };
await pairing.sendContactShare(me, bob.deviceId, { deviceId: dora.deviceId, displayName: "Dora" }, true);
check("4 a 500 on a job that already waited does not remove it", jobs("contact-share", bob.deviceId).length === 1);
// 5)
const req = DELIVERY_RULES["contact-request"];
const share = DELIVERY_RULES["contact-share"];
check("5 both are server-relay rows, parked before the send, cleared by the answer",
  [req, share].every((r) => r.targets.how === "server-relay" && r.durability.parkAt === "before-send" && r.durability.clearedBy === "ack" && r.durability.resend === "flush"));
check("5 the request wakes once a day per order", req.wake.via === "wakeup" && req.wake.kind === "contact" && req.wake.oncePerOrderMs === 86_400_000);
check("5 the recommendation wakes nobody", share.wake.via === "none");
check("5 the waking gap is the outbox's own", req.wake.oncePerOrderMs === outbox.contactOutboxTables().wakeGapMs);

if (failed) { console.error(`contact-request-park: ${failed} failed`); process.exit(1); }
console.log("contact-request-park: all ok");
