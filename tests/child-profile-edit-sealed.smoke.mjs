// 2941 (step T, item 3) — the child's own profile edit goes to the guardians
// SEALED and LIVE, not as a plaintext server frame:
//   - below FSK 12: one envelope per guardian device inside `guardian_relay`,
//     openable by the guardian, naming the child and the nickname; nothing in
//     the clear on the wire;
//   - from FSK 12 on: nothing leaves at all (self-determination);
//   - no durable copy: offline / no key / no socket = nothing sent AND nothing
//     queued (the outbox stays empty).
//
// Run:  npx tsx tests/child-profile-edit-sealed.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
// 1885k: eine ECHTE Obergrenze, abschaltbar. Ohne sie kann kein Lauf messen, was
// bei vollem Speicher passiert — und genau das ist der Fall, um den es geht.
let quota = Infinity;
const belegung = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    v = String(v);
    const alt = store.has(k) ? k.length + store.get(k).length : 0;
    if (belegung() - alt + k.length + v.length > quota) {
      const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
    }
    store.set(k, v);
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Weck-Rufe mitzählen: `sendWakeup` ruft `fetch(…/push/wakeup)`.
//
// 1989f: Dazu die Antwort des Servers auf `/identity/list` — die Frage eines
// Geräts nach seinem EIGENEN Cluster. Die Quittung stellt sie jetzt, statt der
// eigenen, womöglich noch nicht abgeglichenen Konto-Liste zu glauben. `cluster`
// ist, was der Server gerade antwortet; leer heißt „keine brauchbare Antwort",
// und genau das ist einer der gemessenen Fälle.
const wakes = [];
let cluster = [];
globalThis.fetch = async (url, init) => {
  if (String(url).includes("/push/wakeup")) {
    try { wakes.push(JSON.parse(init.body).target_device_id); } catch { /* egal */ }
  }
  if (String(url).includes("/identity/list")) {
    return {
      ok: true, status: 200,
      json: async () => ({ linked_identities: cluster.map((d) => ({
        device_id: d.deviceId, is_separated: 0, is_storage_device: d.storage ? 1 : 0,
      })) }),
    };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits for the STATE, not the clock: sealing and wake calls are asynchronous,
// and under gate load a fixed 80 ms is sometimes not enough (2490e).
async function until(cond, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await cond()) return true;
    await sleep(40);
  }
  return !!(await cond());
}


const { sendChildProfileEditLive, loadGuardianRelays } = await import("../src/app/lib/guardian-relay-outbox.ts");
const { openGuardianRelay } = await import("../src/app/lib/guardian-relay-crypto.ts");

// ── Test-Helfer ──────────────────────────────────────────────────────────────
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };
async function makeDevice() {
  const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

const IDENTITY_KEY = "aregoland_identity";
const CONTACTS_KEY = "aregoland_contacts";
const ROSTER_KEY = "aregoland_contact_device_rosters";

function beDevice(device, guardians = []) {
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId: device.deviceId,
    publicKeyJwk: device.publicKeyJwk,
    privateKeyJwk: device.privateKeyJwk,
    guardians,
  }));
}

// WS-Attrappe: fängt ab, was auf die Leitung ginge.
let sent = [];
function attachWs(open = true) {
  sent = [];
  globalThis.window.__aregolandWs = {
    readyState: open ? 1 : 3,
    send: (s) => sent.push(JSON.parse(s)),
  };
}

const child = await makeDevice();
const guardianPhone = await makeDevice();
const guardianPc = await makeDevice();


function knowGuardianPhone() {
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([
    { deviceId: guardianPhone.deviceId, displayName: "Mama", publicKeyJwk: guardianPhone.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
}
function knowRoster(devices) {
  localStorage.setItem(ROSTER_KEY, JSON.stringify({
    [guardianPhone.deviceId]: {
      devices: devices.map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" })),
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  }));
}

const FSK_KEY = "aregoland_fsk";

// 1) Below 12, key known, socket open → sealed, per device, nothing in the clear.
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
knowRoster([guardianPhone, guardianPc]);
localStorage.setItem(FSK_KEY, JSON.stringify({ level: 6 }));
attachWs(true);
ok(await sendChildProfileEditLive("Mausi") === true, "FSK 6: the edit goes out");
ok(sent.length === 1 && sent[0].type === "guardian_relay", "… as a guardian_relay envelope frame (not child_profile_self_edit)");
ok(sent[0].sealed.length === 2, "… one envelope per guardian device");
ok(!JSON.stringify(sent[0]).includes("Mausi") && !JSON.stringify(sent[0]).includes("child_profile_self_edit"),
   "… and nothing readable on the wire");
ok(loadGuardianRelays().length === 0, "… and no durable copy in the outbox");
beDevice(guardianPhone);
const opened = await openGuardianRelay(sent[0].sealed);
ok(opened?.t === "child_profile_self_edit" && opened?.nickname === "Mausi", "the guardian opens it: kind and nickname");
ok(opened?.child_id === child.deviceId, "… and the child id is inside (checked against the server's outer id)");

// 2) From 12 on: nothing at all.
beDevice(child, [guardianPhone.deviceId]);
attachWs(true);
for (const level of [12, 16, 18]) {
  localStorage.setItem(FSK_KEY, JSON.stringify({ level }));
  ok(await sendChildProfileEditLive("Mausi") === false && sent.length === 0, `FSK ${level}: no relay of the child's own edit`);
}

// 3) Below 12 but offline / no socket / no key: dropped, nothing queued.
localStorage.setItem(FSK_KEY, JSON.stringify({ level: 6 }));
attachWs(false);
ok(await sendChildProfileEditLive("Mausi") === false && sent.length === 0, "socket closed: dropped");
globalThis.window.__aregolandWs = undefined;
ok(await sendChildProfileEditLive("Mausi") === false, "no socket: dropped");
attachWs(true);
localStorage.removeItem(CONTACTS_KEY);
localStorage.removeItem(ROSTER_KEY);
ok(await sendChildProfileEditLive("Mausi") === false && sent.length === 0, "no guardian key: nothing in the clear instead");
ok(loadGuardianRelays().length === 0, "… and nothing queued in any of the three cases");

// 4) Nickname is capped.
knowGuardianPhone();
attachWs(true);
await sendChildProfileEditLive("x".repeat(500));
beDevice(guardianPhone);
const capped = await openGuardianRelay(sent[0]?.sealed);
ok(typeof capped?.nickname === "string" && capped.nickname.length === 64, "an overlong nickname is cut to 64");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nALL GREEN");
