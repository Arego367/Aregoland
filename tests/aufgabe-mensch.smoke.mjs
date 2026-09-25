// The task means the PERSON (1967b) — the two halves, each measured on its own.
//
// Same shape as `termin-mensch.smoke.mjs`, which did this for the appointment
// in 1645k. The reply way went first (1967a, `aufgabe-mensch-rueckweg.smoke.mjs`);
// this is the width that was only allowed to follow it.
//
//  A. THE SELECTION. The member pickers of `TaskEditorModal` and
//     `TaskListEditorModal` offer one row per proven person
//     (`contactPersonRows`, `person-picker.ts`) — the third use of that fold,
//     not a third rebuild (**A20**). Fed from `CalendarScreen` („Neue Aufgabe",
//     „Neue Liste") and from `DayView` (editing). A person with phone and
//     computer stood there twice under the same name (Aras, 1589 / Support
//     #122).
//  B. THE DELIVERY. What is picked as a person reaches that person's proven
//     devices: rows `task` and `task-list` are `person-devices`, and the two
//     withdrawals `task-revoke`/`task-list-revoke` with them — what the
//     invitation reaches, the withdrawal has to reach, or a sibling device
//     keeps a task that no longer holds.
//  C. THE CASE DECISION for the five task REPLIES (`task-status`,
//     `task-list-item-status`, `task-decline`, `task-approval-report`,
//     `task-approval-decision`). They stay `anchor-only` — and this half
//     measures the REASON rather than the verdict: they do not go through the
//     door at all (their send hook builds a pair room per baked id itself), so
//     turning their column would fan nobody out and only make the row untrue.
//     What the half also measures is the remainder that decision leaves open,
//     so nobody has to take it on trust (**P14**).
//
// THE PRICE STAYS PART OF THE MEASUREMENT (**S13**). Only a PROVEN device list
// folds and fans out. Cem's second contact is claimed by nothing — he stays two
// rows, and neither of his ids pulls in the other as a target.
//
// NOT COVERED, named: the screens are React components and not importable
// here, the same limit `termin-mensch.smoke.mjs` names for `CalendarScreen`.
// Since 2373c their three feed sites are CUT out and RUN (the two
// `{showNewX && (() => …)()}` blocks of `CalendarScreen`, the two memo bodies
// of `DayView`), so the measured thing is the `contacts` list the modal gets;
// only the two modals' per-person comparison is still a source check. No wire
// either: targets come from the door, the wire is not driven.
//
// COUNTER-PROBE, PER HALF — measured against this build, Node v22.22.1:
//
//   M1 the three feeds back to
//      `loadContacts().map`                 A 3 · B 0 · C 0   RED
//   M2 rows `task`/`task-list` back to
//      `anchor-only`                        A 0 · B 4 · C 0   RED
//   M3 the two withdrawal rows back         A 0 · B 2 · C 0   RED
//   M4 `task-status` turned to
//      `person-devices`                     A 0 · B 0 · C 1   RED
//   healed                                  A 0 · B 0 · C 0   green
//
//   2373c, 2 of 2 runs each:
//   `(people as { rows: unknown }).rows =
//      loadContacts();` after the fold in
//      „Neue Aufgabe“                       A 1 · B 0 · C 0   RED
//   `{...{ contacts: loadContacts() }}` on
//      the „Neue Liste“ modal               A 1 · B 0 · C 0   RED
//   `DayView` hands a modal
//      `contactPeople.rows`                 A 1 · B 0 · C 0   RED
//   `{...{ contacts: [] }}` after
//      `contacts={contactPicker}` in DayView A 1 · B 0 · C 0   RED
//
// M1 leaves the two modal checks green, and that is right: they measure that
// the modals compare per person, which a wrong FEED does not touch. The two
// failures live at different sites and are counted apart.
//
// Runs as:  npx tsx tests/aufgabe-mensch.smoke.mjs

import { readFileSync } from "node:fs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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
const { deliveryTargetsFor, DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");
const { internalSaveTask } = await import("../src/app/lib/tasks-sync.ts");

const fails = { A: 0, B: 0, C: 0, setup: 0 };
let half = "setup";
function ok(cond, msg) {
  if (!cond) { console.error(`FAIL [${half}]:`, msg); fails[half]++; } else console.log(`ok [${half}]:`, msg);
}
const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8");

const STAMP = "2026-02-01T00:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/** A whole person with an attested device list, built by the real send path (**A13**). */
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
  return { devices, msg: await buildMyDeviceRosterMessage() };
}

// ── The world: me; Bea (phone = main, PC) proven; Cem two devices, claimed by nothing; Dan one ──
store.clear();
const bea = await buildPerson(2);
const [beaHandy, beaPc] = bea.devices;
clearServerVerbuende();
clearProvenKinship();
store.clear();
const ich = await newDevice();
const cem1 = await newDevice();
const cem2 = await newDevice();
const dan = await newDevice();
store.set("aregoland_identity", JSON.stringify({
  deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, privateKeyJwk: ich.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
}));
const kontakt = (d, name) => ({ deviceId: d.deviceId, displayName: name, publicKeyJwk: d.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" });
// Bea's PC stands FIRST: the representative must be her main device, not the row met first.
store.set("aregoland_contacts", JSON.stringify([
  kontakt(beaPc, "Bea"), kontakt(beaHandy, "Bea"), kontakt(cem1, "Cem"), kontakt(cem2, "Cem"), kontakt(dan, "Dan"),
]));
ok(await handleIncomingDeviceRoster(beaHandy.deviceId, bea.msg), "precondition: Bea's attested list arrives");
{
  const vorher = deliveryTargetsFor("message", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] }).map((t) => t.deviceId);
  ok(vorher.includes(beaPc.deviceId), "precondition: Bea's PC IS provably hers (a fanning kind reaches it)");
}

// ── A. The selection ─────────────────────────────────────────────────────────
half = "A";
{
  const picker = await import("../src/app/lib/person-picker.ts");
  const people = picker.contactPersonRows();
  const ids = people.rows.map((c) => c.deviceId);
  ok(ids.filter((id) => id === beaHandy.deviceId || id === beaPc.deviceId).length === 1,
    "precondition: the fold itself gives Bea ONE row (measured in full in `termin-mensch`)");

  // The two feed sites in `CalendarScreen` („Neue Aufgabe" / „Neue Liste") and
  // the one in `DayView` (editing). React screens are not importable here, so
  // until 2373c these were regexes over the raw file — and a line that put the
  // raw list back after the fold (`people.rows = loadContacts()`) kept every
  // word they asked for (measured 1352h). Now the feed code itself is CUT out
  // of the screen and RUN: `CalendarScreen`'s two `{showNewX && (() => …)()}`
  // blocks with the file's own `contactPersonRows`/`loadContacts` and a
  // recording `React.createElement`, so what is measured is the `contacts`
  // prop the modal really gets; `DayView`'s two memo bodies in their chain,
  // plus the form check that both modals are handed that memo.
  const { ts, cut, drive, findAll, importsFor, parse } = await import("./harness/source-reader.mjs");
  const CAL = "src/app/components/CalendarScreen.tsx";
  const DAY = "src/app/components/DayView.tsx";
  const beaIds = [beaHandy.deviceId, beaPc.deviceId];
  const perPerson = (rows, what) => {
    const got = Array.isArray(rows) ? rows.map((c) => c?.deviceId) : null;
    ok(!!got && got.filter((id) => beaIds.includes(id)).length === 1
      && JSON.stringify([...got].sort()) === JSON.stringify([...ids].sort()),
      `${what}: one row per proven person (${got ? `${got.length} rows, Bea ${got.filter((id) => beaIds.includes(id)).length}×` : "no row list"})`);
  };
  const react = { createElement: (type, props) => ({ type, props: props ?? {} }) };

  const calImports = await importsFor(CAL, ["contactPersonRows", "loadContacts"]);
  ok(calImports.loadContacts().filter((c) => beaIds.includes(c.deviceId)).length === 2,
    "counter-probe: the raw contact list carries Bea twice (so a raw feed is seen below)");
  for (const [flag, what] of [["showNewTask", "„Neue Aufgabe“"], ["showNewList", "„Neue Liste“"]]) {
    const feed = cut(CAL, (n) => ts.isArrowFunction(n) && ts.isParenthesizedExpression(n.parent)
      && ts.isCallExpression(n.parent.parent) && ts.isBinaryExpression(n.parent.parent.parent)
      && n.parent.parent.parent.left.getText() === flag);
    ok(!!feed.node, `${what}: the feed block \`{${flag} && (() => …)()}\` is found`);
    let el = null;
    try { el = feed.node ? drive(feed.text, { React: react, ...calImports }, { name: CAL }).value() : null; } catch (e) { console.error(e); }
    ok(!!el?.props && typeof el.props.samePerson === "function",
      `${what}: counter-probe: the driven block renders the modal with its \`samePerson\``);
    perPerson(el?.props?.contacts, `${what} takes its rows from the person fold, not from the raw contact list`);
  }

  const memo = (name) => cut(DAY, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && n.parent.expression.getText() === "useMemo" && n.parent.arguments[0] === n
    && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === name);
  const dayImports = await importsFor(DAY, ["contactPersonRows"]);
  const peopleMemo = memo("contactPeople");
  const pickerMemo = memo("contactPicker");
  let dayPeople = null;
  let dayPicker = null;
  try {
    dayPeople = drive(peopleMemo.text, { ...dayImports, contactsVersion: 0 }, { name: DAY }).value();
    dayPicker = drive(pickerMemo.text, { contactPeople: dayPeople }, { name: DAY }).value();
  } catch (e) { console.error(e); }
  ok(!!peopleMemo.node && !!pickerMemo.node && typeof dayPeople?.samePerson === "function",
    "`DayView`: counter-probe: both memo bodies are found and the fold runs through them");
  perPerson(dayPicker, "`DayView` (editing an existing task or list) does too");
  const handed = findAll(parse(DAY), (n) => (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n))
    && /^Task(List)?EditorModal$/.test(n.tagName.getText()))
    // The LAST attribute that can set `contacts` wins in JSX — a named one or a
    // spread after it — so that one is read, not the first match.
    .map((n) => {
      const last = [...n.attributes.properties].reverse()
        .find((a) => ts.isJsxSpreadAttribute(a) || (ts.isJsxAttribute(a) && a.name.getText() === "contacts"));
      return last && ts.isJsxAttribute(last) ? last.initializer?.expression?.getText() : last ? `{${last.getText()}}` : undefined;
    });
  warnPoint(handed.length === 2 && handed.every((x) => x === "contactPicker"),
    `\`DayView\` hands both modals exactly that memo (${handed.join(", ") || "none"})`);


  // The modals compare the selection per person — with `===` a stored sibling id
  // would show the person as unpicked and a tap would not remove her.
  for (const [file, name] of [
    ["app/components/TaskEditorModal.tsx", "TaskEditorModal"],
    ["app/components/TaskListEditorModal.tsx", "TaskListEditorModal"],
  ]) {
    const mod = src(file);
    warnPoint(/from "@\/app\/lib\/person-picker"/.test(mod)
      && /togglePerson\(/.test(mod) && /onePerPerson\(/.test(mod)
      && /samePerson/.test(mod),
      `${name} toggles, counts and compares per person`);
  }
}

// ── B. The delivery ──────────────────────────────────────────────────────────
half = "B";
{
  const ziele = (kind, anchors) => deliveryTargetsFor(kind, { fromDeviceId: ich.deviceId, anchors }).map((t) => t.deviceId).sort();

  const aufgabe = ziele("task", [beaHandy.deviceId]);
  ok(aufgabe.includes(beaPc.deviceId) && aufgabe.includes(beaHandy.deviceId),
    `the task reaches Bea's PC too, not only the baked-in id (${aufgabe.length})`);
  const liste = ziele("task-list", [beaHandy.deviceId]);
  ok(liste.includes(beaPc.deviceId) && liste.includes(beaHandy.deviceId),
    `the list invitation does too (${liste.length})`);

  ok(JSON.stringify(ziele("task-revoke", [beaHandy.deviceId])) === JSON.stringify(aufgabe),
    "the task withdrawal reaches exactly the devices the invitation reached");
  ok(JSON.stringify(ziele("task-list-revoke", [beaHandy.deviceId])) === JSON.stringify(liste),
    "the list withdrawal does too");

  ok(JSON.stringify(ziele("task", [cem1.deviceId])) === JSON.stringify([cem1.deviceId]),
    "counter-probe S13: an unproven second device of Cem is no target");
  ok(JSON.stringify(ziele("task", [dan.deviceId])) === JSON.stringify([dan.deviceId]),
    "a person with one device stays one target");
}

// ── C. The case decision for the five replies ────────────────────────────────
half = "C";
{
  const REPLIES = ["task-status", "task-list-item-status", "task-decline",
                   "task-approval-report", "task-approval-decision"];
  for (const kind of REPLIES) {
    ok(DELIVERY_RULES[kind].targets.how === "anchor-only",
      `${kind} stays at the anchors (decided at the case, 1967b)`);
  }

  // THE REASON, measured: they do not go through the door. Their send hook
  // walks the baked ids itself, so the column describes and does not decide —
  // `person-devices` there would fan nobody out and only make the row untrue.
  const outbox = src("app/hooks/use-calendar-sync-outbox.ts");
  const durchDieTuer = [...outbox.matchAll(/await deliver\("([a-z-]+)"/g)].map((m) => m[1]);
  for (const kind of ["task", "task-list", "task-revoke", "task-list-revoke"]) {
    warnPoint(durchDieTuer.includes(kind), `precondition: \`${kind}\` really is sent through the door`);
  }
  for (const kind of REPLIES) {
    warnPoint(!durchDieTuer.includes(kind), `\`${kind}\` is NOT sent through the door — its column describes`);
  }
  warnPoint(/for \(const peerId of detail\.recipientDeviceIds\)/.test(outbox),
    "and the hook that sends it walks the baked ids itself (`deriveRoomId` per id)");

  // THE REMAINDER that decision leaves open, measured rather than asserted: a
  // foreign member status does NOT travel on to the receiver's own devices,
  // because the pot merges wholesale by `task.updatedAt` and refuses an equal
  // stamp. So the reply reaches the device it was addressed to, and no further.
  localStorage.setItem("aregoland_tasks", JSON.stringify([]));
  const base = {
    id: "T", title: "T", status: "open", createdAt: STAMP, updatedAt: STAMP,
    invitedBy: ich.deviceId,
    invitedMembers: [{ deviceId: beaHandy.deviceId, name: { kind: "plain", value: "Bea" }, status: "open", updatedAt: STAMP }],
  };
  ok(internalSaveTask(base) === true, "precondition: the sync pot takes a task it does not know yet");
  const nachStatus = {
    ...base,
    invitedMembers: [{ ...base.invitedMembers[0], status: "done", updatedAt: "2026-02-01T11:00:00.000Z" }],
  };
  ok(internalSaveTask(nachStatus) === false,
    "the remainder (**P14**): a member status that did not bump `task.updatedAt` does not cross to the own devices");
  ok(JSON.parse(localStorage.getItem("aregoland_tasks"))[0].invitedMembers[0].status === "open",
    "— measured on the stored state, not only on the return value");
}

const total = fails.A + fails.B + fails.C + fails.setup;
console.log(`\nA ${fails.A} · B ${fails.B} · C ${fails.C} · setup ${fails.setup}`);
if (total > 0) {
  console.error(`RED — ${total} failure(s)`);
  process.exit(1);
}
console.log("green");
