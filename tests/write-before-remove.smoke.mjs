// Aufgabe 2117 — A write that was refused is never followed by removing what
// it was meant to preserve.
//
// Measured before the repair (2117a/2117d, real Chromium with a real quota):
// on a full device a profile switch wrote each key's copy, ignored the answer,
// and removed the original anyway. A value above the shelf's ceiling
// (`LOCAL_SHELF_MAX_CHARS`, 512 KiB) was then NOWHERE — in both directions:
// the profile being left and the profile being entered. The shelf did not
// catch it, and nothing told the person. The same shape stood at an approved
// house join (write ignored → request mark removed → server copy acknowledged
// away → „angenommen" shown) and at four one-time migrations.
//
// Each block below starts in the broken state the finding names (a full
// device), not in a healthy one, and asserts the WHOLE state afterwards.
//
// Shown red on a mutant each (put in by hand, run, put back, `git diff` empty
// before the next one), measured 24.09.2026. Each finer mutant turns exactly
// its own block red; the first one is the crude shape itself, and all three
// switch blocks stand on it:
//   * `moveAll` removes the source whatever the answer      → blocks 1a, 1b, 1c
//   * `moveAll` counts `shelved` as moved                    → block 1a only
//   * `switchProfile` does not put the left profile back
//     when entering the other one fails                      → block 1c
//   * `storeApprovedSpace` answers `true` regardless         → block 2 (behaviour)
//   * the hook settles the join without asking `held`
//     (`if (!held) return;` commented out, 2373b)            → block 2 (hook, driven)
//   * legacy rename removes the old key regardless           → block 3
//   * group-event queue migration removes regardless         → block 4
//   * support ticket: old key removed before the list lands  → block 5
//   * old requests: marker set although a chat did not land  → block 6
//
// Run:  npx tsx tests/write-before-remove.smoke.mjs

import { cut, drive, importsFor, settle, spy, ts } from "./harness/source-reader.mjs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser stand-in ────────────────────────────────────────────────────────
// localStorage with a real quota, as in `voller-speicher.smoke.mjs`: `setItem`
// throws once the whole content would pass the limit, and overwriting frees
// the old value in the same move. Own build instead of a dependency (**P2**).
let quotaLimit = Infinity;
const t = {};
const used = (except) => Object.keys(t).reduce((s, k) => (k === except ? s : s + k.length + t[k].length), 0);
globalThis.localStorage = new Proxy(t, {
  get(_, k) {
    if (k === "getItem") return (key) => (key in t ? t[key] : null);
    if (k === "setItem") return (key, v) => {
      if (used(key) + key.length + String(v).length > quotaLimit) {
        const err = new Error("quota");
        err.name = "QuotaExceededError";
        err.code = 22;
        throw err;
      }
      t[key] = String(v);
    };
    if (k === "removeItem") return (key) => { delete t[key]; };
    if (k === "key") return (i) => Object.keys(t)[i] ?? null;
    if (k === "length") return Object.keys(t).length;
    if (k === "clear") return () => { for (const kk of Object.keys(t)) delete t[kk]; };
    // Anything else goes red, not empty — a missing method answered
    // `undefined` once and hid a whole sweep (2118).
    throw new Error(`localStorage stand-in has no ${String(k)}`);
  },
});
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

/** The device is full: only `margin` more characters fit. */
const fullWith = (margin) => { quotaLimit = used() + margin; };
const roomy = () => { quotaLimit = Infinity; };
const reset = () => { roomy(); localStorage.clear(); store.resetLocalWriteState(); };

const store = await import("../src/app/lib/local-store.ts");
const { readLocal } = store;
const profiles = await import("../src/app/lib/profiles.ts");
const { switchProfile, getActiveProfileId, PROFILE_STORAGE_FULL } = profiles;

const val = (seed, len) => seed.repeat(Math.ceil(len / seed.length)).slice(0, len);
// Above the shelf's ceiling on purpose: that is the value the shelf does not catch.
const BIG = 600 * 1024;
const A = "profA";
const B = "profB";

function twoProfiles(aKeys, bKeys) {
  reset();
  localStorage.setItem("aregoland_profiles", JSON.stringify([
    { id: A, name: "A", deviceId: A, isSeparated: false, isHidden: false, createdAt: "2026-09-24T00:00:00.000Z" },
    { id: B, name: "B", deviceId: B, isSeparated: true, isHidden: false, createdAt: "2026-09-24T00:00:00.000Z" },
  ]));
  localStorage.setItem("aregoland_active_profile_id", A);
  for (const [k, v] of Object.entries(aKeys)) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(bKeys)) localStorage.setItem(`__p_${B}__${k}`, v);
}

/** The whole state a switch leaves behind, for both profiles. */
function profileState(aKeys, bKeys) {
  return {
    active: getActiveProfileId(),
    aWhole: Object.entries(aKeys).every(([k, v]) => localStorage.getItem(k) === v),
    aSnapshotKeys: Object.keys(t).filter((k) => k.startsWith(`__p_${A}__`)).length,
    // Nothing of A may wait on the shelf as a second truth.
    aOnShelf: Object.keys(aKeys).filter((k) => readLocal(`__p_${A}__${k}`) !== null).length,
    bSnapshotWhole: Object.entries(bKeys).every(([k, v]) => localStorage.getItem(`__p_${B}__${k}`) === v),
    bActive: Object.keys(bKeys).filter((k) => localStorage.getItem(k) !== null).length,
    keys: Object.keys(t).length,
  };
}

function trySwitch(to) {
  try { switchProfile(to); return null; } catch (e) { return e?.message ?? String(e); }
}

// ── 1) Profile switch ───────────────────────────────────────────────────────

const aSmall = { aregoland_t_one: val("one|", 200), aregoland_t_two: val("two|", 200) };
const bSmall = { aregoland_t_bdata: val("bdata|", 100) };

// Control: with room the switch goes through — otherwise the blocks below would
// measure a switch that never works.
{
  const aKeys = { ...aSmall, aregoland_t_big: val("big|", BIG) };
  twoProfiles(aKeys, bSmall);
  const err = trySwitch(B);
  ok("control: with room the switch goes through", err === null && getActiveProfileId() === B);
  ok("control: A lies under its snapshot, B is active",
     Object.entries(aKeys).every(([k, v]) => localStorage.getItem(`__p_${A}__${k}`) === v)
     && localStorage.getItem("aregoland_t_bdata") === bSmall.aregoland_t_bdata);
}

// 1a) So full that not even a small copy fits — the shelf takes it (`shelved`),
// which is not a place for a move.
{
  const aKeys = { ...aSmall };
  twoProfiles(aKeys, bSmall);
  fullWith(50);
  const err = trySwitch(B);
  const s = profileState(aKeys, bSmall);
  console.log("   1a state:", JSON.stringify({ err, ...s }));
  ok("1a: the switch says why it did not happen", err === PROFILE_STORAGE_FULL);
  ok("1a: A stays active and whole, nothing of it put away or shelved",
     s.active === A && s.aWhole && s.aSnapshotKeys === 0 && s.aOnShelf === 0);
  ok("1a: B's snapshot is untouched", s.bSnapshotWhole && s.bActive === 0);
}

// 1b) The measured case: small copies fit (each source frees its room), the big
// one does not and is too large for the shelf (`nowhere`).
{
  const aKeys = { ...aSmall, aregoland_t_big: val("big|", BIG) };
  twoProfiles(aKeys, bSmall);
  fullWith(1000);
  const err = trySwitch(B);
  const s = profileState(aKeys, bSmall);
  console.log("   1b state:", JSON.stringify({ err, ...s }));
  ok("1b: the switch says why it did not happen", err === PROFILE_STORAGE_FULL);
  ok("1b: A — the big value included — stays active and whole",
     s.active === A && s.aWhole && s.aSnapshotKeys === 0 && s.aOnShelf === 0);
  ok("1b: B's snapshot is untouched", s.bSnapshotWhole && s.bActive === 0);
}

// 1c) The other direction: leaving A works, entering B does not — B's big
// snapshot has no room in the active namespace.
{
  const aKeys = { ...aSmall };
  const bKeys = { ...bSmall, aregoland_t_bbig: val("bbig|", BIG) };
  twoProfiles(aKeys, bKeys);
  fullWith(1000);
  const err = trySwitch(B);
  const s = profileState(aKeys, bKeys);
  console.log("   1c state:", JSON.stringify({ err, ...s }));
  ok("1c: the switch says why it did not happen", err === PROFILE_STORAGE_FULL);
  ok("1c: B's snapshot — the big value included — is whole and not half active",
     s.bSnapshotWhole && s.bActive === 0);
  ok("1c: A is back, active and whole", s.active === A && s.aWhole && s.aSnapshotKeys === 0);
}

// ── 2) Approved house join ──────────────────────────────────────────────────

const { storeApprovedSpace } = await import("../src/app/lib/spaces-api.ts");
const { SPACES_KEY } = await import("../src/app/lib/spaces-domain.ts");
{
  reset();
  // A spaces pot above the shelf's ceiling — the pot is one of the largest keys.
  const houses = [{ id: "s-old", name: "Alt", posts: [val("post|", BIG)] }];
  localStorage.setItem(SPACES_KEY, JSON.stringify(houses));
  // Overwriting a key only needs the difference, so the new house has to be
  // larger than the room left — as a real one is (members, features, …).
  const newHouse = { id: "s-new", name: "Neu", description: val("text|", 600) };
  fullWith(100);
  let built = 0;
  const held = storeApprovedSpace("s-new", () => { built++; return newHouse; });
  const pot = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
  ok("2: on a full device the house is not claimed as held", held === false && built === 1);
  ok("2: the pot is unchanged and whole", pot.length === 1 && pot[0].id === "s-old" && pot[0].posts[0].length === BIG);

  roomy();
  ok("2: with room it is held", storeApprovedSpace("s-new", () => newHouse) === true);
  ok("2: and really lies there", JSON.parse(localStorage.getItem(SPACES_KEY)).some((s) => s.id === "s-new"));
  fullWith(0);
  ok("2: a house already here is held without a write",
     storeApprovedSpace("s-new", () => { throw new Error("must not build"); }) === true);

  // The branch sits in a React hook, so it is DRIVEN, not read (2373b): the
  // async body that handles a join answer is cut out of `use-inbox-listener.ts`
  // and run with the real `storeApprovedSpace` over the full device. What it
  // settles is the measurement: on a full device the request mark stays, the
  // server copy is not acknowledged away and no „angenommen“ is shown. A
  // commented-out or constant-false `if (!held) return;` settles all three.
  // Counter-probe: with room the same drive stores the house and settles it.
  const HOOK = "src/app/hooks/use-inbox-listener.ts";
  const body = cut(HOOK, (n) => ts.isArrowFunction(n)
    && (n.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    && ts.isBlock(n.body)
    && n.body.statements.some((s) => ts.isIfStatement(s) && s.expression.getText().replace(/\s+/g, "") === "msg.action==='approve'"));
  ok("2: precondition: the join-answer body is found in the hook", !!body.node);
  const log = [];
  const scope = {
    ...(await importsFor(HOOK, ["storeApprovedSpace", "ALL_FEATURES_ON"])),
    msg: { type: "space_join_response", action: "approve", space_id: "s-new", space_name: "Neu", gruender_id: "g-1", gruender_name: "Gina", space_description: val("text|", 600) },
    respSealed: null,
    identity: { deviceId: "me-1", displayName: "Ich" },
    i18n: { t: (k) => k },
    loadPendingRequests: () => [{ space_id: "s-new", space_name: "Neu" }],
    isSpaceDead: () => false,
    allowSpaceAgain: () => {},
    notifySpacesChanged: () => {},
    removePendingRequest: spy("removePendingRequest", () => {}, log),
    ackThisResponse: spy("ackThisResponse", () => {}, log),
    setToast: spy("setToast", () => {}, log),
  };
  const answer = async () => {
    log.length = 0;
    if (!body.node) return;
    try { await drive(body.text, scope, { log, name: HOOK }).value(); } catch (e) { log.push({ name: "THREW", call: true, args: [e.message] }); }
    await settle();
  };
  const settled = () => log.filter((e) => e.call && ["removePendingRequest", "ackThisResponse", "setToast", "THREW"].includes(e.name));

  reset();
  localStorage.setItem(SPACES_KEY, JSON.stringify(houses));
  fullWith(100);
  await answer();
  const potFull = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
  ok(`2: the hook on a full device: mark stays, nothing acknowledged, no „angenommen“ (${settled().map((e) => e.name).join(", ") || "none"})`,
     !!body.node && settled().length === 0 && potFull.length === 1 && potFull[0].id === "s-old");

  roomy();
  await answer();
  const toast = log.find((e) => e.call && e.name === "setToast")?.args[0]?.text ?? "";
  ok("2: counter-probe: with room the hook stores the house, then removes the mark, acknowledges and says „angenommen“",
     JSON.parse(localStorage.getItem(SPACES_KEY)).some((s) => s.id === "s-new")
     && log.some((e) => e.call && e.name === "removePendingRequest" && e.args[0] === "s-new")
     && log.some((e) => e.call && e.name === "ackThisResponse")
     && toast.includes("angenommen"));
}

// ── 3) Legacy key rename (runs once on import) ──────────────────────────────
{
  reset();
  localStorage.setItem("aregoland_kind_in_raum", val("kind|", 300));
  fullWith(50);
  await import("../src/app/lib/legacy-storage-migration.ts?full");
  ok("3: full device — the old key stays", localStorage.getItem("aregoland_kind_in_raum") === val("kind|", 300));
  roomy();
  await import("../src/app/lib/legacy-storage-migration.ts?room");
  ok("3: with room it moves, and only then the old key goes",
     localStorage.getItem("aregoland_child_in_space") === val("kind|", 300)
     && localStorage.getItem("aregoland_kind_in_raum") === null);
}

// ── 4) Group event queue migration (runs once per module) ───────────────────
{
  reset();
  const legacy = JSON.stringify([{ key: "e1", peer: "p", evt: { type: "x", pad: val("pad|", 300) } }]);
  localStorage.setItem("aregoland_group_invite_pending_room1", legacy);
  fullWith(50);
  const gep = await import("../src/app/lib/group-event-pending.ts");
  gep.loadGroupEventPending("room1");
  ok("4: full device — the old queue stays",
     localStorage.getItem("aregoland_group_invite_pending_room1") === legacy);
  roomy();
}

// ── 5) Support ticket migration ─────────────────────────────────────────────
{
  reset();
  const legacy = JSON.stringify({ issueNumber: 7, token: "tok", messages: [{ id: "m", from: "me", text: val("hilfe|", 300) }] });
  localStorage.setItem("aregoland_support_ticket", legacy);
  fullWith(50);
  const st = await import("../src/app/lib/supportTickets.ts");
  st.loadSupportTickets();
  ok("5: full device — the old ticket stays", localStorage.getItem("aregoland_support_ticket") === legacy);
  roomy();
  st.loadSupportTickets();
  ok("5: with room it lands in the list, and only then the old key goes",
     JSON.parse(localStorage.getItem("aregoland_support_tickets") ?? "[]").some((x) => x.issueNumber === 7)
     && localStorage.getItem("aregoland_support_ticket") === null);
}

// ── 6) Old requests → chats ─────────────────────────────────────────────────
{
  reset();
  const legacy = JSON.stringify([{ id: "req1", name: "Jemand", preview: val("hallo|", 300), timestamp: 1 }]);
  localStorage.setItem("aregoland_pending_requests", legacy);
  fullWith(50);
  const mu = await import("../src/app/lib/menschen-unknown.ts");
  mu.migratePendingRequestsOnce();
  ok("6: full device — the old requests stay and no marker is set",
     localStorage.getItem("aregoland_pending_requests") === legacy
     && localStorage.getItem("aregoland_unknown_policy_migrated_v1") === null);
  roomy();
  mu.migratePendingRequestsOnce();
  ok("6: with room they land as chats, and only then the old key goes",
     JSON.parse(localStorage.getItem("aregoland_chats") ?? "[]").some((c) => c.id === "req1")
     && localStorage.getItem("aregoland_pending_requests") === null);
}

console.log(failed ? `\n${failed} FAILED` : "\nall green");
process.exit(failed ? 1 : 0);
