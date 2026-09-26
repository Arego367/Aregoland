// Wake-up calls out of a house — who is woken with the app CLOSED (cover 880).
//
// The house mode („Alle / Nur Erwähnungen / Stumm") could until 880 only gate
// the notices of the RUNNING app. On a locked phone the native shell builds the
// notice without the web layer running, and the wake-up call is content-free (no
// `spaceId` — the server must never learn the house): there is nothing left to
// filter there. So since then the SENDER decides, from the recipients'
// co-synchronised wake-up preference.
//
// That is a rule which has to fit together in THREE places — selection at the
// sender, roster merge and wire format. If one of them falls out of step, either
// a muted house gets wake-up calls again or „Alle" quietly stops working;
// nobody notices either until somebody complains.
//
// Held down here:
//   • „Alle" wakes on ordinary chat too, the default does not, „Stumm" not at
//     all — not even on an @mention.
//   • An unknown preference counts as the default (important yes, chat no) — a
//     gap in knowledge turns nobody up unasked.
//   • Important has right of way over chat when the cap does not reach everybody.
//   • The cap does not always hit the same people (roaming starting point).
//   • 1296: the call reaches the PERSON — every proven device of a selected
//     member, breadth-first, so one person with three devices does not eat the
//     whole event. A removed device stays out, and nobody wakes their own second
//     device.
//   • The preference survives the roster merge (LWW over `wakeAt`, independent
//     of the `updatedAt` LWW) and is not deleted by an old client without the
//     field.
//   • An eternity stamp is capped — otherwise a forgery would cut a member off
//     from every house wake-up call for good. Held on both paths: the roster
//     merge and the direct `space-wake-pref` message (`applyIncomingWakePref`).
//   • The preference travels along in the sync payload (otherwise it would be
//     gone at the recipient after the next sync).
//   • A house fan-out uses at most 2 of the 5 wake-up calls per minute, so that
//     the same user's 1:1 message never disappears into the 429.
//
// Runs as:  npx tsx tests/space-wake.smoke.mjs

// ── localStorage replacement + browser globals (set before the import) ───────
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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { selectSpaceWakeTargets, wakeSpaceMembers, resetSpaceWakeCursorForTests } =
  await import("../src/app/lib/space-wake.ts");
const { mergeSpaceRoster, buildSyncPayload, mayWake, memberWakePref, DEFAULT_SPACE_WAKE_PREF } =
  await import("../src/app/lib/spaces-domain.ts");
const { sendWakeup, resetSpaceWakeBudgetForTests, clearMessageWakeupThrottle,
        SPACE_WAKE_BUDGET, freeSpaceWakeSlots } =
  await import("../src/app/lib/signal/push-wakeup.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const ME = "me000000";
const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.now();

/** Member with a published wake-up preference. */
const mem = (deviceId, wake) => ({
  deviceId,
  displayName: deviceId,
  role: "guest",
  roles: ["guest"],
  ...(wake ? { wake, wakeAt: iso(NOW - 1000) } : {}),
});

/**
 * 1296: member with further devices — the account-signed device proof of 1221b.
 * Only the IDs matter here; whether the proof holds up is decided one floor
 * down (`space-member-devices.ts`, its own smoke test) — what arrives in the
 * roster is already checked.
 */
const memWithDevices = (deviceId, wake, devices) => ({
  ...mem(deviceId, wake),
  memberDevices: { devices: devices.map((d) => ({ deviceId: d })), issuedAt: iso(NOW - 1000) },
});

// ── 1. The rule itself ───────────────────────────────────────────────────────
{
  ok(mayWake("all", "chat") === true, "„Alle“ lets ordinary chat wake");
  ok(mayWake("all", "important") === true, "„Alle“ lets important things wake");
  ok(mayWake("mentions", "chat") === false, "the default does NOT wake on ordinary chat");
  ok(mayWake("mentions", "important") === true, "the default wakes on important things");
  ok(mayWake("muted", "important") === false, "„Stumm“ does not wake on important things either");
  ok(mayWake("muted", "chat") === false, "„Stumm“ does not wake on chat");
  ok(memberWakePref(undefined) === DEFAULT_SPACE_WAKE_PREF, "without a member the default holds");
  ok(memberWakePref({}) === DEFAULT_SPACE_WAKE_PREF, "without a statement the default holds");
  ok(memberWakePref({ wake: "quatsch" }) === DEFAULT_SPACE_WAKE_PREF, "nonsense falls back to the default, not to „Alle“");
}

// ── 2. Selection at the sender ───────────────────────────────────────────────
{
  const space = {
    id: "sp1",
    members: [mem(ME), mem("a1", "all"), mem("b2"), mem("c3", "muted"), mem("d4", "all")],
  };
  const everyone = space.members.map((m) => m.deviceId);

  const chatOnly = selectSpaceWakeTargets(space, ME, { chat: everyone }, 0).devices;
  ok(chatOnly.length === 2 && chatOnly.includes("a1") && chatOnly.includes("d4"),
    "ordinary chat wakes exactly the „Alle“ members");
  ok(!chatOnly.includes("b2"), "a default member is not woken by chat");
  ok(!chatOnly.includes("c3"), "a „Stumm“ member is not woken by chat");
  ok(!chatOnly.includes(ME), "nobody wakes themselves");

  const mention = selectSpaceWakeTargets(space, ME, { important: ["b2", "c3"] }, 0).devices;
  ok(mention.includes("b2"), "an @mention wakes a default member");
  ok(!mention.includes("c3"), "an @mention does NOT wake a „Stumm“ member (that was the break before 880)");

  const unknown = selectSpaceWakeTargets({ id: "sp1" }, ME, { important: ["x9"], chat: ["x9"] }, 0);
  ok(unknown.devices.length === 1 && unknown.devices[0] === "x9" && unknown.people === 1,
    "unknown member: important yes, chat no");

  // Right of way: 3 important + 2 chat targets, cap 2 → only the important ones.
  const many = {
    id: "sp2",
    members: ["i1", "i2", "i3", "k1", "k2"].map((d) => mem(d, "all")),
  };
  const mixed = selectSpaceWakeTargets(many, ME, { important: ["i1", "i2", "i3"], chat: ["k1", "k2"] }, 0);
  ok(mixed.devices.length === SPACE_WAKE_BUDGET, "the cap holds — and it is the send budget");
  ok(mixed.devices.every((d) => d.startsWith("i")), "important has right of way over chat");

  // A recipient in both lists is woken only once.
  const both = selectSpaceWakeTargets(many, ME, { important: ["i1"], chat: ["i1", "k1"] }, 0);
  ok(both.devices.filter((d) => d === "i1").length === 1, "being named twice wakes only once");
}

// ── 2b. 1296: the call reaches the PERSON, not a device ──────────────────────
{
  // One member with three devices, one with a single one.
  const space = {
    id: "sp6",
    members: [
      mem(ME),
      memWithDevices("a1", "all", ["a1b", "a1c"]),
      mem("b2", "all"),
    ],
  };
  const targets = { chat: ["a1", "b2"] };

  // Roomy cap: every device of the member is called, the single-device one too.
  const wide = selectSpaceWakeTargets(space, ME, targets, 0, 9);
  ok(["a1", "a1b", "a1c"].every((d) => wide.devices.includes(d)),
    `all three devices of the member are woken (were: ${wide.devices.join(",")})`);
  ok(wide.devices.includes("b2"), "the single-device member is woken alongside");
  ok(wide.people === 2, `two people reached (was: ${wide.people})`);

  // THE POINT OF THE CAP: breadth-first. With two slots two PEOPLE come out,
  // not two devices of the same one — otherwise a person with three devices
  // would eat the whole event and nobody else in the house would be woken.
  const tight = selectSpaceWakeTargets(space, ME, targets, 0, 2);
  ok(tight.devices.length === 2 && tight.people === 2,
    `a tight cap reaches two people, not one twice (were: ${tight.devices.join(",")})`);
  ok(tight.devices.includes("b2"), "the single-device member is not crowded out by the three-device one");

  // Order: first one device each, only then the second one of the same person.
  const four = selectSpaceWakeTargets(space, ME, targets, 0, 4);
  const firstTwo = four.devices.slice(0, 2);
  ok(firstTwo.includes("b2") && firstTwo.some((d) => d.startsWith("a1")),
    `breadth-first: the first round gives every person one device (was: ${four.devices.join(",")})`);

  // People and sends are two different counts, and the pointer walks the PEOPLE:
  // it decides who comes next event, so a person who cost two sends must not
  // push two positions forward. Only ONE of the two members is a target here, so
  // both slots go to them.
  const onePerson = selectSpaceWakeTargets(space, ME, { chat: ["a1"] }, 0, 2);
  ok(onePerson.devices.length === 2 && onePerson.people === 1,
    `two sends to one person count as one person (were: ${onePerson.devices.length}/${onePerson.people})`);

  // Which device of a person gets the one slot roams with the same pointer —
  // otherwise the call would always land on the member ID, and a switched-off
  // PC next to the phone would go on swallowing every event (the 1296 finding).
  const firstOf = new Set();
  for (let cursor = 0; cursor < 6; cursor++) {
    const pick = selectSpaceWakeTargets(space, ME, { chat: ["a1"] }, cursor, 1);
    pick.devices.forEach((d) => firstOf.add(d));
  }
  ok(firstOf.size === 3, `over several events every device of the person is the first once (were: ${[...firstOf].join(",")})`);

  // A sibling device named as a target is the same person — with their
  // preference. Before 1296 it counted as an unknown member and was woken on the
  // default, although the person had set „Stumm".
  const muted = {
    id: "sp7",
    members: [mem(ME), memWithDevices("c3", "muted", ["c3b"])],
  };
  const viaSibling = selectSpaceWakeTargets(muted, ME, { important: ["c3b"] }, 0, 9);
  ok(viaSibling.devices.length === 0,
    `a sibling device inherits the „Stumm“ of its member (were: ${viaSibling.devices.join(",")})`);

  // My own person stays out — even when I am writing from a sibling device.
  const mine = {
    id: "sp8",
    members: [memWithDevices("meMember", "all", [ME]), mem("b2", "all")],
  };
  const notMe = selectSpaceWakeTargets(mine, ME, { chat: ["meMember", "b2"] }, 0, 9);
  ok(!notMe.devices.includes("meMember") && !notMe.devices.includes(ME),
    `writing from the second device does not ring my own devices (were: ${notMe.devices.join(",")})`);
  ok(notMe.devices.includes("b2"), "the others are still woken");

  // A removed device stays out — also as the sibling of a member who is still in.
  const kicked = {
    id: "sp9",
    members: [mem(ME), memWithDevices("a1", "all", ["a1b", "a1c"])],
    removedMembers: [{ deviceId: "a1b", removedAt: iso(NOW - 100) }],
  };
  const afterKick = selectSpaceWakeTargets(kicked, ME, { chat: ["a1"] }, 0, 9);
  ok(!afterKick.devices.includes("a1b"),
    `a removed device is not woken (were: ${afterKick.devices.join(",")})`);
  ok(afterKick.devices.includes("a1") && afterKick.devices.includes("a1c"),
    "the member itself keeps their remaining devices");
  const namedDirectly = selectSpaceWakeTargets(kicked, ME, { important: ["a1b"] }, 0, 9);
  ok(namedDirectly.devices.length === 0, "a removed device named directly is not woken either");
}

// ── 3. The cap roams ─────────────────────────────────────────────────────────
{
  const ids = ["m1", "m2", "m3", "m4", "m5", "m6"];
  const space = { id: "sp3", members: ids.map((d) => mem(d, "all")) };
  const seen = new Set();
  let cursor = 0;
  for (let round = 0; round < 3; round++) {
    const picked = selectSpaceWakeTargets(space, ME, { chat: ids }, cursor);
    picked.devices.forEach((d) => seen.add(d));
    // Move on by PEOPLE, not by sends — that is what the sender does too.
    cursor += picked.people;
  }
  ok(seen.size === 6, `after three rounds all six have had their turn (were: ${seen.size})`);

  const first = selectSpaceWakeTargets(space, ME, { chat: ids }, 0).devices;
  const second = selectSpaceWakeTargets(space, ME, { chat: ids }, 2).devices;
  ok(first.every((d) => !second.includes(d)), "the second round hits others than the first");
  // The roster order must not scramble the pointer.
  const shuffled = { id: "sp3", members: [...space.members].reverse() };
  const sameAgain = selectSpaceWakeTargets(shuffled, ME, { chat: [...ids].reverse() }, 0).devices;
  ok(JSON.stringify(sameAgain) === JSON.stringify(first),
    "same round, different roster order → same selection (stable order)");
}

// ── 4. The preference survives the roster merge ──────────────────────────────
{
  const base = (over) => ({ deviceId: "p1", displayName: "P", role: "guest", roles: ["guest"], ...over });

  // An old client without the field must not delete the choice — not even with
  // a fresher `updatedAt` (the roster LWW is decoupled from it).
  const kept = mergeSpaceRoster(
    { members: [base({ wake: "muted", wakeAt: iso(NOW - 5000), updatedAt: iso(NOW - 5000) })], removedMembers: [] },
    { members: [base({ updatedAt: iso(NOW) })], removedMembers: [] },
  );
  ok(kept.members[0].wake === "muted", "an old client without the field does not delete the „Stumm“");

  // The younger `wakeAt` wins — even when the entry is older otherwise.
  const newer = mergeSpaceRoster(
    { members: [base({ wake: "muted", wakeAt: iso(NOW - 5000), updatedAt: iso(NOW) })], removedMembers: [] },
    { members: [base({ wake: "all", wakeAt: iso(NOW - 1000), updatedAt: iso(NOW - 9000) })], removedMembers: [] },
  );
  ok(newer.members[0].wake === "all", "the younger wake stamp wins, independent of the roster LWW");

  // The older one loses, even with a fresher `updatedAt`.
  const older = mergeSpaceRoster(
    { members: [base({ wake: "all", wakeAt: iso(NOW - 1000), updatedAt: iso(NOW - 9000) })], removedMembers: [] },
    { members: [base({ wake: "muted", wakeAt: iso(NOW - 5000), updatedAt: iso(NOW) })], removedMembers: [] },
  );
  ok(older.members[0].wake === "all", "an older wake stamp does not turn the choice back");

  // Eternity stamp: capped, so the next real change beats it.
  const forged = mergeSpaceRoster(
    { members: [base({ wake: "all", wakeAt: iso(NOW - 1000) })], removedMembers: [] },
    { members: [base({ wake: "muted", wakeAt: "9999-01-01T00:00:00.000Z" })], removedMembers: [] },
  );
  const stamp = Date.parse(forged.members[0].wakeAt);
  ok(stamp < NOW + 10 * 60 * 1000,
    `an eternity stamp is capped (stands at ${forged.members[0].wakeAt})`);
}

// ── 4b. The cap on the DIRECT path (2373c) ───────────────────────────────────
// Section 4 holds the cap in the roster merge only. The preference also
// arrives directly (`space-wake-pref` over the sealed sync), and that path has
// its own cap. The real `applyIncomingWakePref` is called here against a house
// in storage; the counter-probe is that the forged value IS applied (so the
// path runs and the stamp is what is measured), and the consequence is that
// the member's next genuine change still wins.
{
  const { applyIncomingWakePref } = await import("../src/app/lib/space-wake.ts");
  const { SPACES_KEY } = await import("../src/app/lib/spaces-domain.ts");
  const prevSpaces = localStorage.getItem(SPACES_KEY);
  const prevIdentity = localStorage.getItem("aregoland_identity");
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, publicKeyJwk: {}, displayName: "Ich" }));
  localStorage.setItem(SPACES_KEY, JSON.stringify([{
    id: "spDirect", name: "Haus", template: "family", founderId: ME,
    members: [
      { deviceId: ME, displayName: "Ich", role: "founder", roles: ["founder"] },
      { deviceId: "d1", displayName: "D", role: "guest", roles: ["guest"], wake: "all", wakeAt: iso(NOW - 1000) },
    ],
  }]));
  const d1 = () => JSON.parse(localStorage.getItem(SPACES_KEY))[0].members.find((m) => m.deviceId === "d1");

  applyIncomingWakePref({ kind: "space-wake-pref", space_id: "spDirect", device_id: "d1", wake: "muted", wake_at: "9999-01-01T00:00:00.000Z" }, "d1");
  ok(d1().wake === "muted", "4b-1 counter-probe: the direct wake preference is applied (the path runs)");
  ok(Date.parse(d1().wakeAt) < Date.now() + 10 * 60 * 1000,
    `4b-2 an eternity stamp on the direct path is capped (stands at ${d1().wakeAt})`);

  applyIncomingWakePref({ kind: "space-wake-pref", space_id: "spDirect", device_id: "d1", wake: "all", wake_at: iso(Date.now() + 60 * 1000) }, "d1");
  ok(d1().wake === "all", "4b-3 after a forged eternity stamp the member's next real change still wins");

  if (prevSpaces === null) localStorage.removeItem(SPACES_KEY); else localStorage.setItem(SPACES_KEY, prevSpaces);
  if (prevIdentity === null) localStorage.removeItem("aregoland_identity"); else localStorage.setItem("aregoland_identity", prevIdentity);
}

// ── 5. The preference travels along in the sync payload ──────────────────────
{
  const space = {
    id: "sp4", name: "Haus", template: "family", founderId: ME,
    members: [
      { deviceId: ME, displayName: "Ich", role: "founder", roles: ["founder"] },
      { deviceId: "r1", displayName: "R", role: "guest", roles: ["guest"], wake: "all", wakeAt: iso(NOW - 1000) },
      { deviceId: "r2", displayName: "S", role: "guest", roles: ["guest"] },
    ],
    channels: [], posts: [], reports: [],
  };
  const payload = buildSyncPayload(space, "r1");
  const wired = payload.members.find((m) => m.deviceId === "r1");
  const plain = payload.members.find((m) => m.deviceId === "r2");
  ok(wired?.wake === "all" && !!wired?.wakeAt, "a published preference stands in the sync payload");
  ok(plain && !("wake" in plain), "without a choice no empty field travels along");
}

// ── 6. House quota: the 1:1 message keeps right of way ───────────────────────
{
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init?.body ?? "{}") });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  // A real key instead of a dummy: `sendWakeup` signs BEFORE sending, and a
  // signing error lands in the same catch as a network error — with a dummy the
  // test would run green without ever having checked anything.
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
  );
  const jwk = await globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
  const key = { privateKeyJwk: await globalThis.crypto.subtle.exportKey("jwk", pair.privateKey) };

  resetSpaceWakeBudgetForTests();
  ok(freeSpaceWakeSlots() === SPACE_WAKE_BUDGET, "an empty minute carries the whole budget");
  // Five house wake-up calls to FIVE different targets (the 20 s throttle is per target).
  for (const target of ["t1", "t2", "t3", "t4", "t5"]) {
    clearMessageWakeupThrottle(target);
    await sendWakeup(ME, key, target, jwk, "space");
  }
  const spaceCalls = sent.filter((c) => c.body.kind === "space").length;
  ok(spaceCalls === 2, `house wake-up calls are capped at 2 per minute (were: ${spaceCalls})`);

  // 1296: and the selection sees the same thing — with a full minute it plans
  // nothing instead of moving the pointer over people nobody woke.
  ok(freeSpaceWakeSlots() === 0, "a full minute carries nothing more");
  const blocked = selectSpaceWakeTargets(
    { id: "sp5", members: [mem("z1", "all")] }, ME, { chat: ["z1"] }, 0, freeSpaceWakeSlots(),
  );
  ok(blocked.devices.length === 0 && blocked.people === 0,
    "with a full quota the event plans nothing — and the pointer stays put");

  // And direct delivery gets through all the same.
  sent.length = 0;
  for (const target of ["t6", "t7", "t8"]) {
    clearMessageWakeupThrottle(target);
    await sendWakeup(ME, key, target, jwk, "message");
  }
  ok(sent.length === 3, `1:1 wake-up calls run despite the full house quota (were: ${sent.length})`);
  ok(sent.length > 0 && sent.every((c) => c.body.kind === "message" && !c.body.space_id && !c.body.room),
    "the wake-up call stays content-free — no house, no room");

  // ── 7. 1296: sending and the pointer belong together ──────────────────────
  //
  // Planning past the quota was the quiet loss: the event picked three, two went
  // out, the third was turned away as `Haus-Kontingent` — and the pointer had
  // moved past that member all the same, so every round skipped somebody without
  // anyone being woken. Measured here on the real path, not on the selection.
  const identity = {
    deviceId: ME,
    keyType: "jwk",
    privateKeyJwk: key.privateKeyJwk,
    publicKeyJwk: jwk,
  };
  const house = { id: "sp10", members: ["n1", "n2", "n3", "n4"].map((d) => mem(d, "all")) };
  const cursorOf = () => {
    const raw = globalThis.localStorage.getItem("aregoland_space_wake_cursor");
    return raw ? (JSON.parse(raw)[house.id] ?? 0) : 0;
  };
  // Waits for the sends on the wire, not a fixed 50 ms: signing runs async and
  // under gate load the clock lost (2585). Missing sends go red after the limit.
  const waitSent = async (n) => {
    const bis = Date.now() + 10_000;
    while (sent.length < n && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  };

  resetSpaceWakeCursorForTests();
  resetSpaceWakeBudgetForTests();
  sent.length = 0;
  for (const t of ["n1", "n2", "n3", "n4"]) clearMessageWakeupThrottle(t);
  wakeSpaceMembers(identity, house, { chat: ["n1", "n2", "n3", "n4"] });
  await waitSent(2);
  // Fixed wait on purpose: absence check — no further send may arrive in this window.
  await new Promise((r) => setTimeout(r, 50));
  ok(sent.length === 2, `an event sends exactly what the minute carries (were: ${sent.length})`);
  ok(cursorOf() === 2, `the pointer moves on by the people served (stands at ${cursorOf()})`);

  // Second event in the SAME minute: the quota is spent, so nothing goes out —
  // and the pointer stays put, so nobody is skipped.
  sent.length = 0;
  wakeSpaceMembers(identity, house, { chat: ["n1", "n2", "n3", "n4"] });
  // Fixed wait on purpose: absence check — nothing may be sent in this window.
  await new Promise((r) => setTimeout(r, 50));
  ok(sent.length === 0, `a spent minute sends nothing more (were: ${sent.length})`);
  ok(cursorOf() === 2, `and the pointer does not move over people nobody woke (stands at ${cursorOf()})`);

  // Fresh minute: the next ones have their turn.
  resetSpaceWakeBudgetForTests();
  sent.length = 0;
  wakeSpaceMembers(identity, house, { chat: ["n1", "n2", "n3", "n4"] });
  await waitSent(2);
  // Fixed wait on purpose: absence check — no further send may arrive in this window.
  await new Promise((r) => setTimeout(r, 50));
  const woken = sent.map((c) => c.body.target_device_id).sort();
  ok(JSON.stringify(woken) === JSON.stringify(["n3", "n4"]),
    `the next minute reaches the members who were left over (were: ${woken.join(",")})`);

  // And the pointer counts people even when both sends went to the SAME person.
  const solo = { id: "sp11", members: [memWithDevices("s1", "all", ["s1b"]), mem("s2", "muted")] };
  resetSpaceWakeCursorForTests();
  resetSpaceWakeBudgetForTests();
  sent.length = 0;
  for (const t of ["s1", "s1b"]) clearMessageWakeupThrottle(t);
  wakeSpaceMembers(identity, solo, { chat: ["s1", "s2"] });
  await waitSent(2);
  // Fixed wait on purpose: absence check — no further send may arrive in this window.
  await new Promise((r) => setTimeout(r, 50));
  const soloCursor = JSON.parse(globalThis.localStorage.getItem("aregoland_space_wake_cursor") ?? "{}")[solo.id] ?? 0;
  ok(sent.length === 2, `both devices of the one person are called (were: ${sent.length})`);
  ok(soloCursor === 1, `the pointer moves by ONE person, not by two sends (stands at ${soloCursor})`);
}

console.log(failed === 0 ? "\nAlle Prüfungen gruen." : `\n${failed} Pruefung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
