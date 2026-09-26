// 2158t — The house join of a child under 12, under a full store.
//
// THE FINDING (tester, 2158r, driven in a real browser): with the key store
// full, the child taps „Beitreten", the request to the guardians waits on the
// shelf and goes out — but the wish mark („waiting for your guardians") was
// read PAST the shelf (`localStorage.getItem`). So the row showed a plain
// „Beitreten", no reason, and the receive anchor (`hasSpaceJoinWish`) said
// „never my request": the founder's answer and the first space sync to a
// request that really went out were refused (**P14**, **P16**).
//
// THE DECISION (CEO, 2158t): read the mark through the door. It records what
// the child itself asked for and unlocks nothing (the 1409z reason for reading
// past the shelf does not apply). And the pending-request mark
// (`loadPendingRequests`) with it: on the guardian-yes path the wish is removed
// and the pending mark written — with only one of the two read through the
// shelf, a device whose second write is only shelved holds NEITHER anchor.
//
// IT STARTS IN THE BROKEN STATE (trap 10): the store is full before the child
// taps. What each block holds down:
//   1. the tap under a full store: mark AND request wait on the shelf; the
//      mark is what the row and the anchor read (not raw localStorage)
//   2. the founder's answer and the first sync while the wish is only shelved:
//      the anchor the listener asks is true, and `admitSpaceSync` admits
//   3. the guardian's yes (real handler, real signature) while the pending
//      mark only reaches the shelf: the device still holds its anchor
//   4. counter-checks: no wish → the anchor says no; a healthy store → stored
//   5. the mark lies NOWHERE: `addSpaceJoinWish` says so, nothing changed; a
//      withdrawn entry that stood there comes back as it was
//   6. the three listener places still ask exactly these two functions — they
//      sit in a React hook, so their expressions are evaluated here from the
//      real functions (the stand-in, named), and the source is checked that
//      they still read them
//
// MEASURED (2158t), healthy 23 ok. Mutants one at a time, rest healthy:
//   T1 the wish read raw again (the state 2158r measured) → 1 (row) + 2 (anchor, sync)
//   T2 the pending mark read raw again                    → 3 (the anchor after the yes)
//   T3 the wish save strict again (`=== "stored"`)         → 1 (mark held, request waits)
//   T5 the screen sends the request without the mark      → 6
//   T6 restoring drops the earlier withdrawn entry         → 5 (restore)
//
// Runs as:  npx tsx tests/space-join-wish-shelf.smoke.mjs

import { readFileSync } from "node:fs";

// ── localStorage with a REAL quota, and a key it refuses on purpose ─────────
const store = new Map();
let quota = Infinity;
let refuse = null; // substring of a key the store refuses whatever the quota
const belegung = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    v = String(v);
    const voll = () => { const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e; };
    if (refuse && String(k).includes(refuse)) voll();
    const alt = store.has(k) ? k.length + store.get(k).length : 0;
    if (belegung() - alt + k.length + v.length > quota) voll();
    store.set(k, v);
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
globalThis.WebSocket = { OPEN: 1 };
globalThis.__aregolandWs = { readyState: 3, send() {} };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { dropLocal, placeLocal, LOCAL_SHELF_MAX_CHARS } = await import("../src/app/lib/local-store.ts");
const wish = await import("../src/app/lib/space-join-guardian.ts");
const { loadPendingRequests } = await import("../src/app/lib/spaces-api.ts");
const { requestSpaceJoinApproval } = await import("../src/app/lib/parent-inbox.ts");
const { loadGuardianRelays, resetGuardianRelayOnlineState } = await import("../src/app/lib/guardian-relay-outbox.ts");
const { admitSpaceSync } = await import("../src/app/lib/space-sync-admission.ts");
const { spaceJoinApprovalSignedData } = await import("../src/app/lib/guardian-grant-signing.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");

async function echtesGeraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}
const MIA = await echtesGeraet("Mia");
const PAPA = await echtesGeraet("Papa");
const GRUENDER = await echtesGeraet("Eva");
const HAUS = "space-t2158";
const WISH_KEY = "aregoland_child_space_join_wish";
const PENDING_KEY = "aregoland_pending_join_requests";

/** Mia, 6, Papa anchored and confirmed. Every key the store refused before is forgotten. */
function alsMia() {
  quota = Infinity;
  refuse = null;
  for (const k of [WISH_KEY, PENDING_KEY, "aregoland_pending_guardian_relays"]) dropLocal(k);
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
  saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: PAPA.deviceId, displayName: "Papa", publicKeyJwk: PAPA.publicKeyJwk }]));
  resetGuardianRelayOnlineState();
}

/** What the listener asks at `join_response` and at the first space sync (use-inbox-listener.ts). */
const anker = (spaceId) => loadPendingRequests().some((r) => r.space_id === spaceId) || wish.hasSpaceJoinWish(spaceId);

/** The tap, in the order `submitPendingJoin` runs it: the mark first, then the request. */
function tippeBeitreten() {
  const markeGehalten = wish.addSpaceJoinWish(HAUS);
  const bitte = markeGehalten
    ? requestSpaceJoinApproval({ spaceId: HAUS, spaceName: "Haus", gruenderId: GRUENDER.deviceId, sealed: "s" })
    : null;
  return { markeGehalten, bitte };
}

/** Papa's yes, signed as the guardian device signs it. */
async function jaVonPapa(ts) {
  const signature = await signData(getSigningKey(PAPA), spaceJoinApprovalSignedData(MIA.deviceId, HAUS, GRUENDER.deviceId, ts, "", ""));
  return {
    type: "child_space_join_approved", child_id: MIA.deviceId, parent_id: PAPA.deviceId,
    space_id: HAUS, gruender_id: GRUENDER.deviceId, timestamp: ts, signature, sealed: "",
    parent_public_key_jwk: PAPA.publicKeyJwk,
  };
}
const handlers = () => createChildActionHandlers({
  identity: loadIdentity(), manager: null,
  updateContactStatus: () => {}, setContactsVersion: () => {}, setChatListVersion: () => {},
});

// ── 1) The tap under a full store ────────────────────────────────────────────
alsMia();
quota = belegung() + 20; // full before the tap — the state of the finding
{
  const { markeGehalten, bitte } = tippeBeitreten();
  ok(markeGehalten === true, "1 full store: the wish mark is held (on the shelf)");
  ok(store.get(WISH_KEY) === undefined, "1 …and it is NOT in the key store — this is the shelved state, not a healthy one");
  ok(bitte === "shelved" && loadGuardianRelays().some((i) => i.payload.t === "space_join_request" && i.payload.space_id === HAUS),
     `1 the request waits too (${bitte})`);
  ok(wish.loadSpaceJoinWishes().some((w) => w.spaceId === HAUS), "1 the row reads the wish (it is what the child asked)");
  ok(wish.spaceJoinWishState(wish.loadSpaceJoinWishes(), HAUS) === "waiting", "1 …so the row says „Verwalter gefragt\", not a plain „Beitreten\"");
}

// ── 2) The founder's answer and the first sync, wish only shelved ───────────
{
  ok(anker(HAUS) === true, "2 the listener's anchor says: this was my request");
  const zulassung = await admitSpaceSync({
    spaceId: HAUS, senderDeviceId: GRUENDER.deviceId, myDeviceId: MIA.deviceId,
    myAccountKeyJwk: null, localSpace: undefined, incomingMembers: [], hasOwnJoinIntent: anker(HAUS), now: Date.now(),
  });
  ok(zulassung.ok === true && zulassung.reason === "own-join-intent", `2 the first space sync is admitted (${zulassung.reason})`);
}

// ── 3) The guardian's yes when only the pending mark is refused ─────────────
{
  alsMia();
  ok(wish.addSpaceJoinWish(HAUS) === true, "3 stage: the wish stands (healthy store)");
  refuse = "pending_join_requests"; // the ledger and the wish take it, the pending mark does not
  await handlers().handleChildSpaceJoinApproved(await jaVonPapa(new Date().toISOString()));
  ok(!wish.hasSpaceJoinWish(HAUS), "3 the yes was applied: the wish is removed");
  ok(store.get(PENDING_KEY) === undefined, "3 …the pending mark is NOT in the key store (refused)");
  ok(loadPendingRequests().some((r) => r.space_id === HAUS), "3 …but it is read through the shelf");
  ok(anker(HAUS) === true, "3 so the device still holds its anchor — the founder's answer is not refused");
}

// ── 4) Counter-checks ────────────────────────────────────────────────────────
{
  alsMia();
  ok(anker(HAUS) === false, "4 no wish, no request: the anchor says no (it does not answer yes for everything)");
  const ohne = await admitSpaceSync({
    spaceId: HAUS, senderDeviceId: GRUENDER.deviceId, myDeviceId: MIA.deviceId,
    myAccountKeyJwk: null, localSpace: undefined, incomingMembers: [], hasOwnJoinIntent: anker(HAUS), now: Date.now(),
  });
  ok(ohne.ok === false, "4 …and the first sync from a stranger house is refused");
  const { markeGehalten, bitte } = tippeBeitreten();
  ok(markeGehalten && bitte === "stored" && store.get(WISH_KEY)?.includes(HAUS), "4 healthy store: mark and request are stored");
}

// ── 5) The mark lies NOWHERE ─────────────────────────────────────────────────
{
  alsMia();
  // A withdrawn entry stands — the receive anchor of an earlier request.
  store.set(WISH_KEY, JSON.stringify([{ spaceId: HAUS, askedAt: 1, withdrawn: true }]));
  // Fill the shelf's TOTAL with other keys, then close the store: now even a
  // tiny value finds no room anywhere.
  // Closed completely: the new wish is SHORTER than the withdrawn entry it
  // replaces, so „no more than now" would still let it in (measured building it).
  quota = 0;
  // Four keys at exactly their per-key ceiling fill the 2 MiB total to the char.
  for (let i = 0; i < 4; i++) {
    const k = `aregoland_t2158_fill_${i}`;
    buehne(placeLocal(k, "f".repeat(LOCAL_SHELF_MAX_CHARS - k.length)) === "shelved", `fill ${i} lies on the shelf`);
  }
  const vorher = wish.loadSpaceJoinWishes().find((w) => w.spaceId === HAUS);
  const { markeGehalten, bitte } = tippeBeitreten();
  ok(markeGehalten === false, "5 the mark lies nowhere and `addSpaceJoinWish` says so");
  ok(bitte === null && !loadGuardianRelays().some((i) => i.payload.t === "space_join_request"),
     "5 …so no request goes out (the screen shows its reason instead)");
  ok(JSON.stringify(wish.loadSpaceJoinWishes().find((w) => w.spaceId === HAUS)) === JSON.stringify(vorher),
     "5 …and what stood there stands unchanged");
  for (let i = 0; i < 4; i++) dropLocal(`aregoland_t2158_fill_${i}`);

  // The request fails after the mark was written: the mark goes back to what it was.
  quota = Infinity;
  const davor = wish.loadSpaceJoinWishes().find((w) => w.spaceId === HAUS);
  wish.addSpaceJoinWish(HAUS);
  ok(wish.restoreSpaceJoinWish(HAUS, davor) === true
     && JSON.stringify(wish.loadSpaceJoinWishes().find((w) => w.spaceId === HAUS)) === JSON.stringify(davor),
     "5 restoring puts the withdrawn entry back — the anchor of the earlier request stays");
  ok(wish.restoreSpaceJoinWish(HAUS, undefined) === true && !wish.hasSpaceJoinWish(HAUS),
     "5 …and without an earlier entry the new one simply goes");
}

// ── 6) The listener still asks exactly these two functions ──────────────────
{
  const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
  const n = (re) => (src.match(re) ?? []).length;
  ok(n(/hasSpaceJoinWish\(msg\.space_id\)/g) === 3, "6 the three listener places ask `hasSpaceJoinWish` (hold, wake, first sync)");
  ok(/hasOwnJoinIntent:\s*\n\s*loadPendingRequests\(\)\.some\(r => r\.space_id === msg\.space_id\)\s*\n\s*\|\| hasSpaceJoinWish\(msg\.space_id\)/.test(src),
     "6 the first sync's anchor is exactly the expression evaluated above");
  const sp = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  ok(sp.indexOf("if (!addSpaceJoinWish(spaceId))") > 0 && sp.indexOf("if (!addSpaceJoinWish(spaceId))") < sp.indexOf("const asked = requestSpaceJoinApproval("),
     "6 the screen writes the mark BEFORE it sends the request, and reads its answer");
}

console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
