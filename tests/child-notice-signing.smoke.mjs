// 2944c #18 — signed child→guardian notices + per-child caps of the notice logs.
//
//   1  a touch-free child signs a notice; the guardian checks it → "signed"
//   2  a changed field after signing → "bad"
//   3  a notice without signature (old live client, touch-key child) → "unsigned"
//   4  signed by a foreign key that claims to be the child → "bad"
//   5  no known key: the carried key counts only if it certifies itself onto the child id
//   6  a child whose key needs a touch does not sign (no prompt in the background)
//   7  a request kind (not a notice) is left unchanged
//   8  calendar log: one child's flood does not push another child's line out (30 per child)
//   9  cloud log: same
//
// Lauf:  npx tsx tests/child-notice-signing.smoke.mjs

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
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = globalThis.CustomEvent ?? class { constructor(t) { this.type = t; } };

let failed = false;
const expect = (label, actual, expected) => {
  if (actual !== expected) {
    console.error(`X ${label}\n  erwartet: ${expected}\n  bekommen: ${actual}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { signChildNotice, checkChildNotice } = await import("../src/app/lib/child-notice-signing.ts");
const { addChildCalendarNotice, loadChildCalendarLog } = await import("../src/app/lib/child-calendar-log.ts");
const { addChildCloudNotice, loadChildCloudLog } = await import("../src/app/lib/child-cloud-log.ts");

async function makeIdentity() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId, publicKeyJwk, privateKeyJwk, keyType: "jwk" };
}

const child = await makeIdentity();
const fremd = await makeIdentity();
const notice = {
  t: "child_calendar_subscription",
  action: "subscribed",
  space_id: "space-1",
  space_name: "Turnverein",
  child_id: child.deviceId,
  relay_id: "abc123",
};

// 1
const signed = await signChildNotice(child, notice);
expect("1 notice carries a signature", typeof signed.notice_sig, "string");
expect("1 guardian with the known child key → signed", await checkChildNotice(child.deviceId, signed, child.publicKeyJwk), "signed");

// 2
expect("2 changed room after signing → bad",
  await checkChildNotice(child.deviceId, { ...signed, space_name: "Anderes Haus" }, child.publicKeyJwk), "bad");
expect("2 changed action after signing → bad",
  await checkChildNotice(child.deviceId, { ...signed, action: "unsubscribed" }, child.publicKeyJwk), "bad");

// 3
expect("3 unsigned notice → unsigned (taken, frame is server-attested)",
  await checkChildNotice(child.deviceId, notice, child.publicKeyJwk), "unsigned");

// 4
const forged = await signChildNotice(fremd, notice);
expect("4 foreign key, known child key → bad", await checkChildNotice(child.deviceId, forged, child.publicKeyJwk), "bad");
expect("4 foreign key, no known key (carried key is not the child's) → bad",
  await checkChildNotice(child.deviceId, forged, null), "bad");

// 5
expect("5 no known key, carried key certifies onto the child → signed",
  await checkChildNotice(child.deviceId, signed, null), "signed");
expect("5 empty signature field → bad",
  await checkChildNotice(child.deviceId, { ...notice, notice_sig: "" }, child.publicKeyJwk), "bad");

// 6
const touchChild = { ...child, keyType: "webauthn", credentialId: "cred" };
const touchOut = await signChildNotice(touchChild, notice);
expect("6 touch-key child sends unsigned", touchOut.notice_sig, undefined);

// 7
const request = { t: "calendar_subscription_request", space_id: "s", child_id: child.deviceId, relay_id: "r" };
expect("7 request kind stays unsigned", (await signChildNotice(child, request)).notice_sig, undefined);

// 8
for (let i = 0; i < 3; i++) addChildCalendarNotice({ childId: "kind-b", spaceId: `b${i}`, spaceName: "B", action: "subscribed" });
for (let i = 0; i < 45; i++) addChildCalendarNotice({ childId: "kind-a", spaceId: `a${i}`, spaceName: "A", action: "subscribed" });
const cal = loadChildCalendarLog();
expect("8 child A capped at 30", cal.filter((n) => n.childId === "kind-a").length, 30);
expect("8 child B keeps its 3 lines", cal.filter((n) => n.childId === "kind-b").length, 3);
expect("8 A keeps its newest line", cal.some((n) => n.spaceId === "a44"), true);
expect("8 A's oldest line went", cal.some((n) => n.spaceId === "a0"), false);

// 9
addChildCloudNotice({ childId: "kind-b", provider: "webdav", label: "B" });
for (let i = 0; i < 40; i++) addChildCloudNotice({ childId: "kind-a", provider: `p${i}`, label: "A" });
const cloud = loadChildCloudLog();
expect("9 cloud: child A capped at 30", cloud.filter((n) => n.childId === "kind-a").length, 30);
expect("9 cloud: child B kept", cloud.filter((n) => n.childId === "kind-b").length, 1);

if (failed) { console.error("\nchild-notice-signing: ROT"); process.exit(1); }
console.log("\nchild-notice-signing: alle grün");
