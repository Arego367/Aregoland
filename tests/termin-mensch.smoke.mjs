// The appointment invites a PERSON, not a device (1645k).
//
// Two halves that are one thing, and each is measured on its own:
//
//  A. THE SELECTION. The invitee picker in `CalendarScreen` offers one row per
//     proven person (`contactPersonRows`, `person-picker.ts`) — the same fold
//     the Kreis member picker has used since 1650. A person with phone and
//     computer stood there twice under the same name.
//  B. THE DELIVERY. What is picked as a person reaches that person's proven
//     devices: rows `calendar` and `calendar-revoke` are `person-devices`. The
//     two places that decide per device beside the row follow: the
//     Privacy-Shield whitelist (a sibling of a whitelisted person gets the full
//     invitation) and who counts as removed when invitees change (a person
//     still invited under another id gets no cancel).
//
// Folding without B would be worse than today: whoever picks „Bea" and reaches
// only one of her devices has lost even the choice of the right one (1645j).
// And B without A would be a delivery nobody can see in the picker.
//
// THE PRICE STAYS PART OF THE MEASUREMENT (**S13**). Only a PROVEN device list
// folds and fans out. Cem's second contact is claimed by nothing — he stays two
// rows, and neither of his ids pulls in the other as a target. One row too many
// is the right price; a stranger in the appointment would be the wrong one.
//
// NOT COVERED, named: the picker is measured through its module and by driving
// the `EventFormModal` render function cut out of `CalendarScreen` (a React
// screen, not importable here) — not by tapping. No wire either: targets come from the door, the wire is not driven.
// The reply way (an answer from a sibling device) is 1740's and measured there
// (`applyReceivedRsvp`).
//
// COUNTER-PROBE, PER HALF — measured against `74ebc221` plus this build, Node
// v22.22.1. The summary at the end names the failures per half, so a red run
// says WHICH half it saw:
//
//   tree before 1645k (both halves)   A 3 · B 3   RED
//   only the selection reverted       A 3 · B 0   RED
//   only the delivery reverted        A 0 · B 3   RED
//   healed                            A 0 · B 0   green
//
// And each piece of B on its own, with the check it dies at:
//
//   M1 row `calendar` back to `anchor-only`    -> „the invitation reaches Bea's PC too"
//   M2 row `calendar-revoke` back              -> „the cancel reaches exactly the devices …"
//   M3 shield whitelist device-exact again     -> „Bea's PC gets the full invitation"
//   M4 removal diff device-exact again         -> „Bea, still invited under her phone, …"
//   M5 picker lists `contacts.map` again       -> „the invitee picker lists people rows"
//   M6 `people.rows = contacts;` after the fold -> „the invitee picker lists people rows" (2373b)
//
// Runs as:  npx tsx tests/termin-mensch.smoke.mjs

import { cut, drive, importsFor } from "./harness/source-reader.mjs";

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

// 4098: the calendar invitations and their queue rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { clearServerVerbuende } = await import("../src/app/lib/signal/guardian-targets.ts");
const { clearProvenKinship } = await import("../src/app/lib/group-actor-proof.ts");
const { deliveryTargetsFor } = await import("../src/app/lib/delivery-pipeline.ts");
const invitations = await import("../src/app/lib/calendar-invitations.ts");

const fails = { A: 0, B: 0, setup: 0 };
let half = "setup";
function ok(cond, msg) {
  if (!cond) { console.error(`FAIL [${half}]:`, msg); fails[half]++; } else console.log(`ok [${half}]:`, msg);
}

const STAMP = "2026-02-01T00:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/** A whole person with an attested device list, built by the real send path (from `delivery-pipeline.smoke.mjs`, **A13**). */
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

// ── The world: me; Bea (phone = main, PC) proven; Cem two devices, claimed by nothing; Dan one device ──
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
  let picker = null;
  try { picker = await import("../src/app/lib/person-picker.ts"); } catch (e) { picker = null; }
  ok(!!picker?.contactPersonRows, "the person fold for pickers exists (`person-picker.ts`)");
  if (picker?.contactPersonRows) {
    const people = picker.contactPersonRows();
    const ids = people.rows.map((c) => c.deviceId);
    const beaRows = ids.filter((id) => id === beaHandy.deviceId || id === beaPc.deviceId);
    ok(beaRows.length === 1, `Bea is ONE row, not two (${beaRows.length})`);
    ok(beaRows[0] === beaHandy.deviceId, "and the row is her main device, though her PC stood first");
    ok(ids.includes(cem1.deviceId) && ids.includes(cem2.deviceId),
      "counter-probe S13: Cem's two devices are proven by nothing and stay two rows");
    ok(ids.length === 4, `four rows for five contacts (${ids.length})`);

    // A selection stored before the fold may hold Bea's PC. The row must show
    // her as picked, and unpicking must drop every id of hers.
    ok(people.samePerson(beaPc.deviceId, beaHandy.deviceId), "a legacy id of Bea is the same person as her row");
    ok(!people.samePerson(cem1.deviceId, cem2.deviceId), "counter-probe: Cem's two ids are not");
    const alt = [beaPc.deviceId, dan.deviceId];
    ok(JSON.stringify(picker.togglePerson(alt, beaHandy.deviceId, people.samePerson)) === JSON.stringify([dan.deviceId]),
      "unpicking Bea's row removes her legacy id too");
    ok(picker.onePerPerson([beaPc.deviceId, beaHandy.deviceId, dan.deviceId], people.samePerson).length === 2,
      "badges count people, not ids");
  }

  // The screen uses the fold — driven, not read. The real `EventFormModal`
  // render function is cut out of `CalendarScreen` (the screen as a whole is
  // not importable here) and run once over this world, with the real person
  // fold and contact store behind it and React hooks as plain stand-ins. The
  // rows of the invitee picker are the options of its multi-select.
  const SCREEN = "src/app/components/CalendarScreen.tsx";
  const form = cut(SCREEN, "EventFormModal");
  ok(!!form.node, "precondition: the event form is found in the source");
  const React = { Fragment: "Fragment", createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) };
  const scope = {
    ...(await importsFor(SCREEN, ["contactPersonRows", "onePerPerson", "togglePerson", "loadContacts", "SELF_ROW"])),
    React,
    useTranslation: () => ({ t: (k) => k, i18n: { language: "en" } }),
    useState: (v) => [typeof v === "function" ? v() : v, () => {}],
    useDraft: (_key, v) => [v, () => {}, () => {}],
    useMemo: (f) => f(), useCallback: (f) => f, useEffect: () => {}, useLayoutEffect: () => {}, useRef: (v) => ({ current: v }),
    // 4873ag: outside a column frame there is no column slot — the form is today's page.
    useColumnPage: () => null, useColumnPageSlot: () => null,
  };
  const render = (props) => {
    try {
      return drive(form.text, scope, { name: SCREEN }).value({ initial: null, defaultDate: "2026-10-01", onSave() {}, onClose() {}, ...props });
    } catch (e) { return { error: e }; }
  };
  // 4699 (card 0.1.121): the picker is the task's „Für wen" part
  // (`PeoplePart`) — its rows are the ids it offers (my own row first, left
  // out here), its `picked` the rows shown as picked.
  const SELF_ROW = "\u0001self";
  const pickerRows = (tree) => {
    const section = [];
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (Array.isArray(n.props?.rows) && Array.isArray(n.props?.picked)) section.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(tree);
    const rows = section.length === 1
      ? section[0].props.rows.filter((r) => r.value !== SELF_ROW).map((r) => ({ id: r.value, pressed: section[0].props.picked.includes(r.value) }))
      : [];
    return { found: section.length === 1, rows };
  };
  const tree = form.node ? render({}) : { error: new Error("no form") };
  ok(!tree.error, `the form renders in the drive (${tree.error?.message ?? "ok"})`);
  const shown = pickerRows(tree);
  const shownIds = shown.rows.map((r) => r.id);
  ok(shown.found && shownIds.length > 0, `counter-probe: the drive reaches the invitee picker and it lists rows (${shownIds.length})`);
  const personIds = picker?.contactPersonRows ? picker.contactPersonRows().rows.map((c) => c.deviceId) : [];
  ok(personIds.length > 0 && JSON.stringify(shownIds) === JSON.stringify(personIds),
    `the invitee picker lists people rows, not the raw contact list (${shownIds.length} rows for ${personIds.length} people)`);
  ok(shownIds.filter((id) => id === beaHandy.deviceId || id === beaPc.deviceId).length === 1,
    "…so Bea stands in the screen's picker once");
  const legacy = pickerRows(render({ defaultInviteeIds: [beaPc.deviceId] })).rows;
  ok(legacy.find((r) => r.id === beaHandy.deviceId)?.pressed === true && legacy.filter((r) => r.pressed).length === 1,
    "a stored legacy id of Bea shows her person row as picked, and only hers");
}

// ── B. The delivery ──────────────────────────────────────────────────────────
half = "B";
{
  const ziele = (kind, anchors) => deliveryTargetsFor(kind, { fromDeviceId: ich.deviceId, anchors }).map((t) => t.deviceId).sort();

  const einladung = ziele("calendar", [beaHandy.deviceId]);
  ok(einladung.includes(beaPc.deviceId) && einladung.includes(beaHandy.deviceId),
    `the invitation reaches Bea's PC too, not only the baked-in id (${einladung.length})`);
  const absage = ziele("calendar-revoke", [beaHandy.deviceId]);
  ok(JSON.stringify(absage) === JSON.stringify(einladung),
    "the cancel reaches exactly the devices the invitation reached");
  ok(JSON.stringify(ziele("calendar", [cem1.deviceId])) === JSON.stringify([cem1.deviceId]),
    "counter-probe S13: an unproven second device of Cem is no target");

  // Privacy-Shield: the whitelist names Bea by her phone.
  const ev = {
    id: "ev-1645k", title: "Geheim", date: "2026-10-01", startTime: "10:00", duration: "60",
    reminder: "none", color: "blue", organizerDeviceId: ich.deviceId,
    shielded: true, shieldedRecipients: [beaHandy.deviceId],
  };
  const anPc = invitations.buildCalendarInviteMessage(ev, beaPc.deviceId, "Ich", ich.deviceId);
  ok(!anPc.blocked && anPc.title === "Geheim", "Bea's PC gets the full invitation — she is whitelisted as a person");
  const anCem = invitations.buildCalendarInviteMessage(ev, cem1.deviceId, "Ich", ich.deviceId);
  ok(anCem.blocked === true && anCem.title === "", "counter-probe: someone not whitelisted still gets only the time block");

  // Who is removed when invitees change.
  const uninvited = invitations.uninvitedPersons;
  ok(typeof uninvited === "function", "removal is decided per person (`uninvitedPersons`)");
  if (typeof uninvited === "function") {
    ok(uninvited([beaPc.deviceId], [beaHandy.deviceId], ich.deviceId).length === 0,
      "Bea, still invited under her phone, gets no cancel for her PC's old entry");
    ok(JSON.stringify(uninvited([beaHandy.deviceId, dan.deviceId], [beaHandy.deviceId], ich.deviceId)) === JSON.stringify([dan.deviceId]),
      "Dan, really removed, does");
    ok(JSON.stringify(uninvited([cem1.deviceId], [cem2.deviceId], ich.deviceId)) === JSON.stringify([cem1.deviceId]),
      "counter-probe S13: an unproven sibling does not keep Cem's other id invited");
  }
}

console.log(`\nA (selection): ${fails.A} failures · B (delivery): ${fails.B} failures · setup: ${fails.setup}`);
if (fails.A + fails.B + fails.setup > 0) { console.error("RED"); process.exit(1); }
console.log("All checks green");
