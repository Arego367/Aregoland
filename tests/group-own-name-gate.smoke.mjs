// 3005 (security review of 87104f61): my own name in group fan-out and in the
// group-call key honours the profile visibility rule PER RECIPIENT.
//
// Before: `deliverGroupEvent` put `me.displayName` into every `group_event`
// and `buildGroupCallE2EE` put `ownShareableName()` into every
// `group_call_key` — also to members who may not see my „Persönliche Daten".
// The member list (`withOwnNameGated`), the id handshake and the profile share
// all held it back from them; these two messages carried it past the gate.
//
// Checked (the property, not the wording):
//   1) group_event: a member who may see „personal" gets my name, one who may
//      not gets the same event with an empty `senderName` (both delivered)
//   2) member_added: the invitation to the new member and the event to the
//      rest are gated the same way
//   3) everyone may see it → one dispatch, as before (no split)
//   4) group_call_key: per peer the same rule
//   5) receive side: an empty name is not remembered as a call peer name
//
// Runs as:  npx tsx tests/group-own-name-gate.smoke.mjs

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

const ME = "aa11bb22cc33";
const FAMILY = "dd44ee55ff66"; // may see „personal" (category family)
const WORK = "112233445566";   // may not (category work)
const G = "group-namensprobe";
const now = "2026-10-07T10:00:00.000Z";

const { sendGroupEventToMembers } = await import("../src/app/lib/group-fanout.ts");
const { saveGroupMeta, saveGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const { savePrivacyVisibility, loadPrivacyVisibility } = await import("../src/app/lib/privacy-visibility.ts");
const { buildGroupCallE2EE, applyIncomingGroupCallKey } = await import("../src/app/lib/group-call.ts");
const { callPeerName, forgetCallPeerNames } = await import("../src/app/lib/house-call-guest.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

function seedWorld(personal, cats) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras" }));
  store.set("aregoland_contact_categories", JSON.stringify({ [FAMILY]: ["family"], [WORK]: ["work"] }));
  savePrivacyVisibility({ ...loadPrivacyVisibility(), personal, personalCats: cats });
  saveGroupMeta({ id: G, name: "Probe", createdAt: now });
  saveGroupMembers(G, [
    { deviceId: ME, displayName: "Aras", role: "owner" },
    { deviceId: FAMILY, displayName: "Fam" },
    { deviceId: WORK, displayName: "Arbeit" },
  ]);
}

function capture() {
  const sent = [];
  const dispatch = async (evt, recipients) => { sent.push({ evt, ids: recipients.map((r) => r.deviceId) }); return true; };
  const nameTo = (id) => sent.filter((s) => s.ids.includes(id)).map((s) => s.evt.senderName);
  return { sent, dispatch, nameTo };
}

const me = { deviceId: ME, displayName: "Aras" };

console.log("── 1) group_event per recipient ──");
{
  seedWorld("custom", ["family"]);
  const { sent, dispatch, nameTo } = capture();
  await sendGroupEventToMembers(me, G, { action: "meta_updated", groupMeta: { name: "Neu" } }, dispatch);
  ok("both members get the event (exactly once each)", nameTo(FAMILY).length === 1 && nameTo(WORK).length === 1);
  ok("the family member (may see personal) gets my name", nameTo(FAMILY)[0] === "Aras");
  ok("the work member (may not) gets no name", nameTo(WORK)[0] === "");
  ok("the event itself is unchanged for both", sent.every((s) => s.evt.action === "meta_updated" && s.evt.groupMeta?.name === "Neu"));
}

console.log("── 2) member_added: invitation and rest gated ──");
{
  seedWorld("custom", ["family"]);
  const { sent, dispatch, nameTo } = capture();
  // WORK is the newly added one: he gets the group_announce, FAMILY the member_added.
  await sendGroupEventToMembers(me, G, { action: "member_added", member: { deviceId: WORK, displayName: "Arbeit" } }, dispatch);
  await new Promise((r) => setTimeout(r, 0)); // the invitation is not awaited
  const toWork = sent.find((s) => s.ids.includes(WORK));
  const toFam = sent.find((s) => s.ids.includes(FAMILY));
  ok("the new member gets the invitation without my name", toWork?.evt.action === "group_announce" && toWork.evt.senderName === "");
  ok("my owner entry in the invitation's member list carries no name either (withOwnNameGated)",
    toWork?.evt.members?.find((m) => m.deviceId === ME)?.displayName === "");
  ok("the rest gets member_added with my name", toFam?.evt.action === "member_added" && nameTo(FAMILY)[0] === "Aras");
}

console.log("── 3) everyone may see it → one dispatch, as before ──");
{
  seedWorld("all", []);
  const { sent, dispatch } = capture();
  await sendGroupEventToMembers(me, G, { action: "left", memberDeviceId: ME }, dispatch);
  ok("one dispatch to both", sent.length === 1 && sent[0].ids.length === 2 && sent[0].evt.senderName === "Aras");
  seedWorld("none", []);
  const c2 = capture();
  await sendGroupEventToMembers(me, G, { action: "left", memberDeviceId: ME }, c2.dispatch);
  ok("\"none\": one dispatch, no name", c2.sent.length === 1 && c2.sent[0].ids.length === 2 && c2.sent[0].evt.senderName === "");
}

console.log("── 4) group_call_key per peer ──");
{
  seedWorld("custom", ["family"]);
  const keys = [];
  const e2ee = buildGroupCallE2EE("group:00112233445566778899aabb", ME, (peer, msg) => keys.push({ peer, msg }));
  await e2ee.distribute([FAMILY, WORK, ME]);
  const k = (id) => keys.find((x) => x.peer === id)?.msg;
  ok("no key to myself, one to each peer", keys.length === 2);
  ok("the family peer gets my name with the key", k(FAMILY)?.senderName === "Aras");
  ok("the work peer gets the key without my name", k(WORK)?.senderName === "" && typeof k(WORK)?.keyBase64 === "string");
  keys.length = 0;
  await e2ee.rotateAndDistribute([WORK]);
  ok("rotation: the work peer still gets no name", keys.length === 1 && keys[0].msg.senderName === "");
}

console.log("── 5) receive side copes with an empty name ──");
{
  forgetCallPeerNames();
  applyIncomingGroupCallKey({
    _t: "group_call_key", channelId: "call:group:ffeeddccbbaa998877665544", senderDeviceId: WORK,
    keyBase64: "AAAA", generatedAt: now, senderName: "",
  });
  ok("an empty senderName leaves no call peer name", callPeerName(WORK) === undefined);
  applyIncomingGroupCallKey({
    _t: "group_call_key", channelId: "call:group:ffeeddccbbaa998877665544", senderDeviceId: FAMILY,
    keyBase64: "AAAA", generatedAt: now, senderName: "Fam",
  });
  ok("a given senderName is remembered", callPeerName(FAMILY) === "Fam");
}

// ── 3005q: the house-call key to a GUEST is gated the same way ─────────────
// `sendOwnKeyToGuests` in SpacesScreen.tsx (a component — read from the source).
{
  const { readFileSync } = await import("node:fs");
  const screen = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  const a = screen.indexOf("const sendOwnKeyToGuests = ");
  const body = a < 0 ? "" : screen.slice(a, screen.indexOf("\n    };\n", a));
  // 3301: in a profile's Haus the profile's nickname goes first; the page's own
  // name stays gated by the rule.
  ok("house-call key to a guest carries my name only per the rule [core]",
    /senderName: furtherIdentityOfDevice\(identity\.deviceId\) \? ownShareableNameAs\(identity\.deviceId\)\s*: memberListMayCarryMyName\(\[guestId\]\) \? ownShareableName\(\) : NO_NAME/.test(body));
  ok("no ungated own name left in that send", !/senderName: ownShareableName\(\),/.test(body));
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
