// The task means the PERSON on the way back too (1967a).
//
// 1645k made the appointment reach a person's proven devices; 1740 then bound
// the RSVP coming back to the person instead of the literal device id. The task
// side has the same two halves and the same order: THE REPLY WAY FIRST, the
// width after it (1967b). Sooner than a sibling device can hold the task, it
// can answer — and all three receive helpers were device-exact:
//
//  D. THE LEAVE (`applyRemoteInviteDecline`). Device-exact it found no entry
//     and returned false — the leave of a sibling device fell away in silence,
//     and the next edit re-invited the person who had just left.
//  S. THE STATUS (`applyRemoteMemberStatus`). The worse of the two: no entry
//     found meant `push`, so the SAME person stood in the task twice, under two
//     ids. Visible damage, not a silent loss.
//  R. THE APPROVAL REPORT (`applyRemoteApprovalReport`). A third place with
//     exactly the shape of S, reached through the same door — measured here so
//     the door of 1967b does not open onto it.
//
// WHO ANSWERED IS READ FROM THE LINE, never from what the packet says about
// itself (**S17**) — `applyReceivedRsvp` is the form (**A13**).
//
// THE PRICE STAYS PART OF THE MEASUREMENT (**S13**). Only a PROVEN sibling
// folds onto an entry. Cem's second contact is claimed by nothing: his two ids
// stay two members, his leave takes only his own entry, and neither of his ids
// can answer for the other. One entry too many is the right price; a stranger
// on somebody else's entry would be the wrong one.
//
// ALSO MEASURED, because the cover sheet asks it to be checked rather than
// taken over: the channel binding of all three handlers stands (each refuses a
// packet whose claimed id does not belong to the line). Unlike the RSVP in
// 1740, there is no S17 tear to find here.
//
// NOT COVERED, named: no wire is driven — the handlers are called directly with
// the transport peer they would have got. The width of the delivery and the
// picker are 1967b's and are measured there.
//
// COUNTER-PROBE, PER HALF. Each mutant reverts ONE function, so a red run says
// which handler it saw. Measured against this build, Node v22.22.1:
//
//   M1 decline: `members.find(m => m.deviceId === deviceId)` again
//                                              D 3 · S 0 · R 0 · C 0   RED
//   M2 status: exact `findIndex` + push again  D 0 · S 3 · R 0 · C 0   RED
//   M3 report: exact `findIndex` again         D 0 · S 0 · R 4 · C 0   RED
//   M4 `answererEntries` device-exact          D 3 · S 3 · R 4 · C 0   RED
//   healed                                     D 0 · S 0 · R 0 · C 0   green
//
// The channel half C stays green under all four — it is not what they touch,
// and that is the point: the binding was already standing before this build.
//
// Runs as:  npx tsx tests/aufgabe-mensch-rueckweg.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { clearServerVerbuende } = await import("../src/app/lib/signal/guardian-targets.ts");
const { clearProvenKinship } = await import("../src/app/lib/group-actor-proof.ts");
const tasks = await import("../src/app/lib/tasks.ts");
const inv = await import("../src/app/lib/task-invitations.ts");

const fails = { D: 0, S: 0, R: 0, C: 0, setup: 0 };
let half = "setup";
function ok(cond, msg) {
  if (!cond) { console.error(`FAIL [${half}]:`, msg); fails[half]++; } else console.log(`ok [${half}]:`, msg);
}

const STAMP = "2026-02-01T00:00:00.000Z";
const T0 = "2026-02-01T10:00:00.000Z";
const T1 = "2026-02-01T11:00:00.000Z";
const T2 = "2026-02-01T12:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/** A whole person with an attested device list, built by the real send path (from `termin-mensch.smoke.mjs`, **A13**). */
async function buildPerson(deviceCount) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(await newDevice());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));
  const certs = {};
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  for (const d of [...devices.slice(1), devices[0]]) {
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }
  asDevice(devices[0], { isMainDevice: true });
  const roster = {};
  for (const [i, d] of devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");
  const msg = await buildMyDeviceRosterMessage();
  return { devices, msg };
}

// ── The world: me (owner); Bea (phone = main, PC) proven; Cem two devices, claimed by nothing ──
store.clear();
const bea = await buildPerson(2);
const [beaHandy, beaPc] = bea.devices;
clearServerVerbuende();
clearProvenKinship();
store.clear();
const ich = await newDevice();
const cem1 = await newDevice();
const cem2 = await newDevice();
store.set("aregoland_identity", JSON.stringify({
  deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, privateKeyJwk: ich.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
}));
const kontakt = (d, name) => ({ deviceId: d.deviceId, displayName: name, publicKeyJwk: d.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" });
store.set("aregoland_contacts", JSON.stringify([
  kontakt(beaHandy, "Bea"), kontakt(beaPc, "Bea"), kontakt(cem1, "Cem"), kontakt(cem2, "Cem"),
]));
ok(await handleIncomingDeviceRoster(beaHandy.deviceId, bea.msg), "precondition: Bea's attested list arrives");
ok(inv.isSenderAccountProven(beaPc.deviceId, beaHandy.deviceId),
  "precondition: Bea's two devices are provably one person");
ok(!inv.isSenderAccountProven(cem1.deviceId, cem2.deviceId),
  "precondition S13: Cem's two devices are proven by nothing");

const NAME_BEA = { kind: "plain", value: "Bea" };
const NAME_CEM = { kind: "plain", value: "Cem" };

/** Writes ONE shared task straight into the store and hands it back. */
function putTask(id, members, extra = {}) {
  const task = {
    id, title: id, status: "open", createdAt: T0, updatedAt: T0,
    invitedBy: ich.deviceId, invitedMembers: members, ...extra,
  };
  tasks.saveTasks([...tasks.loadTasks().filter((t) => t.id !== id), task]);
  return task;
}
const readTask = (id) => tasks.loadTasks().find((t) => t.id === id);
const member = (d, name, status = "open", updatedAt = T0) => ({ deviceId: d.deviceId, name, status, updatedAt });

// ── D. The leave ─────────────────────────────────────────────────────────────
half = "D";
{
  // Bea is invited under her PHONE; the leave comes from her PC.
  putTask("d1", [member(beaHandy, NAME_BEA)]);
  const applied = inv.handleTaskInviteDecline(
    { taskId: "d1", deviceId: beaPc.deviceId, updatedAt: T1 }, beaPc.deviceId);
  ok(applied === true, "the leave of a sibling device is applied, not dropped in silence");
  ok((readTask("d1").invitedMembers ?? []).length === 0,
    `and Bea is out of the task (${(readTask("d1").invitedMembers ?? []).length} left)`);

  // A person standing twice (a task made before the picker folded) goes out whole —
  // one entry left behind would re-invite her at the next edit.
  putTask("d2", [member(beaHandy, NAME_BEA), member(beaPc, NAME_BEA)]);
  inv.handleTaskInviteDecline({ taskId: "d2", deviceId: beaPc.deviceId, updatedAt: T1 }, beaPc.deviceId);
  ok((readTask("d2").invitedMembers ?? []).length === 0,
    `both entries of the same person leave together (${(readTask("d2").invitedMembers ?? []).length} left)`);

  // LWW unchanged: a late leave does not overtake a fresher re-invite.
  putTask("d3", [member(beaHandy, NAME_BEA, "open", T2)]);
  ok(inv.handleTaskInviteDecline({ taskId: "d3", deviceId: beaPc.deviceId, updatedAt: T1 }, beaPc.deviceId) === false,
    "a leave older than the entry is refused (LWW)");
  ok((readTask("d3").invitedMembers ?? []).length === 1, "and the member stays standing");

  // Counter-probe S13: Cem's second device is proven by nothing — it cannot
  // throw his first one out of the task.
  putTask("d4", [member(cem1, NAME_CEM), member(beaHandy, NAME_BEA)]);
  inv.handleTaskInviteDecline({ taskId: "d4", deviceId: cem2.deviceId, updatedAt: T1 }, cem2.deviceId);
  const d4 = (readTask("d4").invitedMembers ?? []).map((m) => m.deviceId);
  ok(d4.includes(cem1.deviceId),
    "counter-probe S13: an unproven second device of Cem does not take his entry out");
  ok(d4.includes(beaHandy.deviceId), "and nobody else's either");
}

// ── S. The status ────────────────────────────────────────────────────────────
half = "S";
{
  putTask("s1", [member(beaHandy, NAME_BEA, "open", T0)]);
  ok(inv.handleTaskStatusUpdate(
    { taskId: "s1", deviceId: beaPc.deviceId, name: NAME_BEA, status: "done", updatedAt: T1 },
    beaPc.deviceId) === true, "a status from Bea's PC is taken");
  const s1 = readTask("s1").invitedMembers ?? [];
  ok(s1.length === 1, `Bea stands ONCE in the task, not twice (${s1.length})`);
  ok(s1[0]?.status === "done", "and her entry carries the reported status");
  ok(s1[0]?.deviceId === beaHandy.deviceId,
    "the entry keeps the id she was invited under — the answer says WHAT, not WHICH device");

  // A person standing twice: both entries carry her answer, or she stays half-done.
  putTask("s2", [member(beaHandy, NAME_BEA, "open", T0), member(beaPc, NAME_BEA, "open", T0)]);
  inv.handleTaskStatusUpdate(
    { taskId: "s2", deviceId: beaHandy.deviceId, name: NAME_BEA, status: "done", updatedAt: T1 },
    beaHandy.deviceId);
  const s2 = readTask("s2").invitedMembers ?? [];
  ok(s2.length === 2 && s2.every((m) => m.status === "done"),
    `both entries of the same person carry the answer (${s2.filter((m) => m.status === "done").length}/${s2.length})`);

  // LWW unchanged.
  putTask("s3", [member(beaHandy, NAME_BEA, "done", T2)]);
  ok(inv.handleTaskStatusUpdate(
    { taskId: "s3", deviceId: beaPc.deviceId, name: NAME_BEA, status: "open", updatedAt: T1 },
    beaPc.deviceId) === true, "an older status is accepted as a packet …");
  ok(readTask("s3").invitedMembers[0].status === "done", "… but does not overwrite the fresher entry (LWW)");

  // Counter-probe S13: Cem's second device is nobody's sibling — it stays its
  // own entry, exactly as before.
  putTask("s4", [member(cem1, NAME_CEM, "open", T0)]);
  inv.handleTaskStatusUpdate(
    { taskId: "s4", deviceId: cem2.deviceId, name: NAME_CEM, status: "done", updatedAt: T1 },
    cem2.deviceId);
  const s4 = readTask("s4").invitedMembers ?? [];
  ok(s4.length === 2, `counter-probe S13: Cem's unproven second device stays its own entry (${s4.length})`);
  ok(s4.find((m) => m.deviceId === cem1.deviceId)?.status === "open",
    "and it does not answer for his first one");
}

// ── R. The approval report ───────────────────────────────────────────────────
half = "R";
{
  const report = { taskId: "r1", deviceId: beaPc.deviceId, name: NAME_BEA, updatedAt: T1, reportedAt: T1 };
  putTask("r1", [member(beaHandy, NAME_BEA, "open", T0)], { requiresApproval: true });
  ok(inv.handleTaskApprovalReport(report, beaPc.deviceId) === true, "a report from Bea's PC is taken");
  const r1 = readTask("r1").invitedMembers ?? [];
  ok(r1.length === 1, `Bea stands ONCE in the approval task, not twice (${r1.length})`);
  ok(!!r1[0]?.pendingApproval, "and her own entry carries the pending report");
  ok(r1[0]?.deviceId === beaHandy.deviceId, "the entry keeps the id she was invited under");

  // Recurring approval (11.24): per occurrence, same person question.
  putTask("r2", [member(beaHandy, NAME_BEA, "open", T0)],
    { requiresApproval: true, recurrence: { freq: "daily", interval: 1 } });
  inv.handleTaskApprovalReport(
    { taskId: "r2", deviceId: beaPc.deviceId, name: NAME_BEA, updatedAt: T1, reportedAt: T1, date: "2026-02-03" },
    beaPc.deviceId);
  const r2 = readTask("r2").invitedMembers ?? [];
  ok(r2.length === 1, `recurring: Bea stands ONCE (${r2.length})`);
  ok(!!r2[0]?.pendingApprovals?.["2026-02-03"], "and the occurrence hangs on her own entry");

  // Counter-probe S13.
  putTask("r3", [member(cem1, NAME_CEM, "open", T0)], { requiresApproval: true });
  inv.handleTaskApprovalReport(
    { taskId: "r3", deviceId: cem2.deviceId, name: NAME_CEM, updatedAt: T1, reportedAt: T1 }, cem2.deviceId);
  ok((readTask("r3").invitedMembers ?? []).length === 2,
    "counter-probe S13: Cem's unproven second device stays its own entry");
}

// ── C. The channel binding stands (checked, not taken over) ──────────────────
half = "C";
{
  // Every one of the three refuses a packet whose claimed id does not belong to
  // the line it came in on (**S17**). Cem's line, Bea's claim.
  putTask("c1", [member(beaHandy, NAME_BEA, "open", T0)]);
  ok(inv.handleTaskStatusUpdate(
    { taskId: "c1", deviceId: beaHandy.deviceId, name: NAME_BEA, status: "done", updatedAt: T1 },
    cem1.deviceId) === false, "a status claiming Bea on Cem's line is refused");
  ok(readTask("c1").invitedMembers[0].status === "open", "and nothing was written");

  putTask("c2", [member(beaHandy, NAME_BEA, "open", T0)]);
  ok(inv.handleTaskInviteDecline({ taskId: "c2", deviceId: beaHandy.deviceId, updatedAt: T1 }, cem1.deviceId) === false,
    "a leave claiming Bea on Cem's line is refused");
  ok((readTask("c2").invitedMembers ?? []).length === 1, "and Bea stays in the task");

  putTask("c3", [member(beaHandy, NAME_BEA, "open", T0)], { requiresApproval: true });
  ok(inv.handleTaskApprovalReport(
    { taskId: "c3", deviceId: beaHandy.deviceId, name: NAME_BEA, updatedAt: T1, reportedAt: T1 },
    cem1.deviceId) === false, "a report claiming Bea on Cem's line is refused");
  ok(!readTask("c3").invitedMembers[0].pendingApproval, "and nothing was written");

  // And a line with nothing behind it (no transport peer) matches nothing.
  putTask("c4", [member(beaHandy, NAME_BEA, "open", T0)]);
  ok(inv.handleTaskStatusUpdate(
    { taskId: "c4", deviceId: beaPc.deviceId, name: NAME_BEA, status: "done", updatedAt: T1 }, null) === false,
    "without a line the packet is refused");
}

const total = fails.D + fails.S + fails.R + fails.C + fails.setup;
console.log(`\nD ${fails.D} · S ${fails.S} · R ${fails.R} · C ${fails.C} · setup ${fails.setup}`);
if (total > 0) {
  console.error(`RED — ${total} failure(s)`);
  process.exit(1);
}
console.log("green");
