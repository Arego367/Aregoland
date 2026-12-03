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
//   6)–10) 3005e: the remaining sends of my own name — call ring, group text
//      and file (also resent), group announce, task/list invite (sender, my
//      member row, my call-off), status packets, calendar invite/RSVP/counter,
//      history restore ask; behaviour where a function can be driven, source
//      wiring where the send sits in a component or hook
//   11)–14) 3005ai: Kreis areas (poll, pinboard, „Wer bringt was", „Essen",
//      costs) and the shopping list by the whole-list rule; moments, hearts,
//      comments, removals and meal suggestions per recipient; Häuser (posts,
//      comments, chat, founder name to applicants and in invite codes)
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

// 4098: the calendar invitations and their queue rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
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

// ── 3005e: every other send of my own name follows the same rule ──────────
const { readFileSync } = await import("node:fs");
const src = (rel) => readFileSync(new URL(`../src/app/${rel}`, import.meta.url), "utf8");
const {
  ownNameTo, ownNameMayReach, withOwnNameField, taskInviteWithOwnNameGated, taskListInviteWithOwnNameGated,
} = await import("../src/app/lib/own-name-gate.ts");
const { buildCalendarInviteMessage, invitationsToEvents } = await import("../src/app/lib/calendar-invitations.ts");

console.log("── 6) the gate itself (per recipient / per fixed list) ──");
{
  seedWorld("custom", ["family"]);
  ok("to the family member my name goes [core]", ownNameTo("Aras", [FAMILY]) === "Aras");
  ok("to the work member it does not [core]", ownNameTo("Aras", [WORK]) === "");
  ok("one packet to both: the strictest decides [core]", ownNameTo("Aras", [FAMILY, WORK]) === "" && !ownNameMayReach([FAMILY, WORK]));
  ok("my own device is no recipient in this sense", ownNameTo("Aras", [ME, FAMILY]) === "Aras");
  const st = { _t: "task_status_update", taskId: "t1", deviceId: ME, name: "Aras", status: "done", updatedAt: now };
  ok("a status packet keeps my name for the family member", withOwnNameField(st, "name", [FAMILY]).name === "Aras");
  ok("a status packet to the work member goes without it [core]", withOwnNameField(st, "name", [WORK]).name === "" && withOwnNameField(st, "name", [WORK]).status === "done");
  seedWorld("all", []);
  ok("\"all\": the name goes to everyone", ownNameTo("Aras", [FAMILY, WORK]) === "Aras");
}

console.log("── 7) task invite: sender, my member row, my call-off ──");
{
  seedWorld("custom", ["family"]);
  const task = (members) => ({
    id: "t1", title: "Müll", status: "open", createdAt: now, invitedBy: ME,
    invitedMembers: [
      { deviceId: ME, name: "Aras", status: "open", updatedAt: now },
      ...members.map((id) => ({ deviceId: id, name: id === FAMILY ? "Fam" : "Arbeit", status: "open", updatedAt: now })),
    ],
    cancelMarks: { "-": { by: ME, name: "Aras", at: now } },
  });
  const msg = (t) => ({ _t: "task_invite", taskId: t.id, senderDeviceId: ME, senderName: "Aras", task: t, members: t.invitedMembers });
  const famOnly = taskInviteWithOwnNameGated(msg(task([FAMILY])), [FAMILY]);
  ok("a task only family members share carries my name everywhere", famOnly.senderName === "Aras"
    && famOnly.task.invitedMembers[0].name === "Aras" && famOnly.task.cancelMarks["-"].name === "Aras");
  // The invite goes to the FAMILY member only, but the task names the WORK member too.
  const mixed = taskInviteWithOwnNameGated(msg(task([FAMILY, WORK])), [FAMILY]);
  ok("a task that also names a work member: no sender name [core]", mixed.senderName === "");
  ok("… my row in the task and in `members` without a name [core]",
    mixed.task.invitedMembers.find((m) => m.deviceId === ME)?.name === "" && mixed.members.find((m) => m.deviceId === ME)?.name === "");
  ok("… my call-off without a name [core]", mixed.task.cancelMarks["-"].name === "" && mixed.task.cancelMarks["-"].by === ME);
  ok("… the other members' rows untouched", mixed.task.invitedMembers.find((m) => m.deviceId === FAMILY)?.name === "Fam");
}

console.log("── 8) list invite: sender, my list row, my rows in its items ──");
{
  seedWorld("custom", ["family"]);
  const item = { id: "i1", title: "Brot", status: "open", createdAt: now, listId: "l1",
    invitedMembers: [{ deviceId: ME, name: "Aras", status: "open", updatedAt: now }, { deviceId: WORK, name: "Arbeit", status: "open", updatedAt: now }] };
  const list = { id: "l1", title: "Einkauf", createdAt: now, invitedBy: ME, items: [item],
    invitedMembers: [{ deviceId: ME, name: "Aras", role: "editor" }, { deviceId: WORK, name: "Arbeit", role: "editor" }] };
  const out = taskListInviteWithOwnNameGated({ _t: "task_list_invite", listId: "l1", senderDeviceId: ME, senderName: "Aras", list }, [WORK]);
  ok("list invite to a work member: no sender name, no name on my list row [core]",
    out.senderName === "" && out.list.invitedMembers.find((m) => m.deviceId === ME)?.name === "");
  ok("… nor on my row in its items [core]", out.list.items[0].invitedMembers.find((m) => m.deviceId === ME)?.name === "");
  ok("… what is stored here stays (the wire copy only)", list.invitedMembers[0].name === "Aras" && item.invitedMembers[0].name === "Aras");
  const fam = taskListInviteWithOwnNameGated({ _t: "task_list_invite", listId: "l1", senderDeviceId: ME, senderName: "Aras",
    list: { ...list, items: [], invitedMembers: [list.invitedMembers[0], { deviceId: FAMILY, name: "Fam", role: "editor" }] } }, [FAMILY]);
  ok("a family-only list keeps it", fam.senderName === "Aras" && fam.list.invitedMembers[0].name === "Aras");
}

console.log("── 9) calendar invite: organizer name per invitee ──");
{
  seedWorld("custom", ["family"]);
  const ev = { id: "e1", title: "Essen", date: "2026-10-21", startTime: "18:00", duration: "1h", reminder: "none", organizerDeviceId: ME,
    invitees: [{ deviceId: FAMILY }, { deviceId: WORK }] };
  ok("the family invitee gets my name as organizer", buildCalendarInviteMessage(ev, FAMILY, "Aras", ME).organizerName === "Aras");
  ok("the work invitee gets the invitation without it [core]", buildCalendarInviteMessage(ev, WORK, "Aras", ME).organizerName === "");
  // Receive side: an invitation without an organizer name gets no bare " — note".
  const [shown] = invitationsToEvents([{ eventId: "e2", title: "X", date: "2026-10-21", startTime: "18:00", duration: "1h",
    organizerDeviceId: WORK, organizerName: "", note: "mit Salat", myStatus: "pending", receivedAt: now }]);
  ok("receiver: an empty organizer name is resolved, not left blank", !!shown && !shown.note.startsWith(" — ") && shown.note.endsWith("mit Salat"));
}

console.log("── 10) the sends inside components/hooks are wired to the gate ──");
{
  const app = src("App.tsx");
  ok("group call ring: my name per rung device [core]",
    /senderName: ownNameTo\(baseRing\.senderName, \[ziel\.deviceId\], me\.deviceId\)/.test(app) && app.includes("sendGroupCallRing(ziel.room, { ...klingel,"));
  ok("group text: senderName per member [core]",
    /sendGroupText\(\{ \.\.\.gruppe, senderName: ownNameTo\(gruppe\.senderName, \[t\.deviceId\], speaker\.deviceId\)/.test(app));
  ok("group file: senderName per member [core]",
    /sendGroupFile\(\{ \.\.\.gruppe, senderName: ownNameTo\(gruppe\.senderName, \[t\.deviceId\], speaker\.deviceId\)/.test(app));
  ok("group announce + move notice go through dispatchNameGated [core]",
    (app.match(/dispatchNameGated\([^;]*\(e, to\) => dispatchGroupEvent\(me, e, to\)\)/gs) ?? []).length === 2
      && !/await dispatchGroupEvent\(me, (evt|\{)/.test(app));

  const h = src("hooks/use-p2p-handlers.ts");
  ok("resent group text: senderName per member [core]",
    h.includes("senderName: ownNameTo(ownShareableNameAs(flushMe.deviceId), [flushPeerId], flushMe.deviceId)"));
  ok("resent group file: senderName per member [core]",
    h.includes("senderName: ownNameTo(ownShareableNameAs(fileMe.deviceId), [filePeerId], fileMe.deviceId)"));
  ok("history restore ask: fromName per peer [core]",
    /fromName: askPeer \? ownNameTo\(ownShareableName\(\), \[askPeer\], me\.deviceId\) : NO_NAME/.test(h));

  const o = src("hooks/use-calendar-sync-outbox.ts");
  ok("outbox task invite sends the gated packet [core]",
    // 4115t: one gated packet per group (invitees, viewers), each to its own recipients.
    o.includes("const gated = taskInviteWithOwnNameGated(group.msg, group.recipientDeviceIds);") && /ack \? \{ \.\.\.gated, _ob: ack \} : gated;\n\s+await deliver\("task",/.test(o));
  ok("outbox list invite sends the gated packet [core]",
    o.includes("const gated = taskListInviteWithOwnNameGated(group.msg, group.recipientDeviceIds);"));
  ok("outbox status / decline / approval report / list item status: name per recipient [core]",
    (o.match(/withOwnNameField\(detail\.msg, 'name', \[peerId\], myDeviceId\)/g) ?? []).length === 4);
  ok("outbox RSVP and counter-proposal: name per recipient [core]",
    o.includes("responderName: ownNameTo(myName, [detail.organizerDeviceId], myDeviceId)")
      && o.includes("fromName: ownNameTo(myName, [detail.targetDeviceId], myDeviceId)"));

  const ti = src("lib/task-invitations.ts");
  ok("delta rebuilders: task/list invite gated, status/item status per peer [core]",
    /sendTaskInvite\(raum, taskInviteWithOwnNameGated\(/.test(ti) && /sendTaskListInvite\(raum, taskListInviteWithOwnNameGated\(/.test(ti)
      && (ti.match(/name: ownNameTo\(ownShareableNameAs\(me\.deviceId\), \[peerDeviceId\], me\.deviceId\)/g) ?? []).length === 2);
}

// ── 3005ai: Kreis area content, moments, meal suggestions, Häuser ─────────
const {
  groupAudience, pollWithOwnNameGated, momentWithOwnNameGated, momentCommentWithOwnNameGated, momentRevokeWithOwnNameGated,
  shoppingPayloadWithOwnNameGated, ownNameToHaus, ownNameToNewContacts,
} = await import("../src/app/lib/own-name-gate.ts");
const { announcePoll, optionVoterNames } = await import("../src/app/lib/poll.ts");
const { announcePinboardEntry } = await import("../src/app/lib/pinboard.ts");
const { announceBringList } = await import("../src/app/lib/bring-list.ts");
const { announceFoodOffer } = await import("../src/app/lib/food-offers.ts");
const { announceCostItem } = await import("../src/app/lib/cost-split.ts");

/** What an announce* hands the outbox (the event's detail), by event type. */
function captureEvent(type) {
  const got = [];
  const fn = (ev) => got.push(ev.detail);
  addEventListener(type, fn);
  return { got, stop: () => removeEventListener(type, fn) };
}
const G2 = "group-nur-familie";
function seedFamilyGroup() {
  saveGroupMeta({ id: G2, name: "Familie", createdAt: now });
  saveGroupMembers(G2, [{ deviceId: ME, displayName: "Aras", role: "owner" }, { deviceId: FAMILY, displayName: "Fam" }]);
}

console.log("── 11) Kreis areas: the whole-list rule over the group's members ──");
{
  seedWorld("custom", ["family"]);
  seedFamilyGroup();
  const poll = (groupId) => ({ id: `p-${groupId}`, groupId, question: "Wann?", options: [{ id: "a", label: "Mo" }], multi: false, createdBy: FAMILY,
    createdAt: now, updatedAt: now, votes: [
      { voterDeviceId: ME, voterName: "Aras", optionIds: ["a"], updatedAt: now },
      { voterDeviceId: FAMILY, voterName: "Fam", optionIds: ["a"], updatedAt: now },
    ] });
  const c = captureEvent("aregoland-send-poll");
  const mixed = poll(G);
  announcePoll(mixed, [FAMILY, WORK]);
  announcePoll(poll(G2), [FAMILY]);
  c.stop();
  const vote = (d, id) => d?.poll.votes.find((v) => v.voterDeviceId === id)?.voterName;
  ok("poll in a group with a work member: my vote goes without my name [core]", vote(c.got[0], ME) === "");
  ok("… also to the family member — he passes the poll on to all", c.got[0]?.recipientDeviceIds.includes(FAMILY));
  ok("… the other member's vote keeps his name", vote(c.got[0], FAMILY) === "Fam");
  ok("… what is stored here stays (the wire copy only)", mixed.votes[0].voterName === "Aras");
  ok("poll in a family-only group keeps my name", vote(c.got[1], ME) === "Aras");
  ok("members unknown here: the recipients decide", groupAudience([], [WORK]).join() === WORK && groupAudience([FAMILY], [WORK]).join() === FAMILY);

  const pin = captureEvent("aregoland-send-pinboard");
  announcePinboardEntry({ id: "e1", groupId: G, authorDeviceId: ME, authorName: "Aras", text: "Hallo", order: 1, createdAt: now, updatedAt: now }, [FAMILY, WORK]);
  announcePinboardEntry({ id: "e2", groupId: G, authorDeviceId: FAMILY, authorName: "Fam", text: "Hi", order: 2, createdAt: now, updatedAt: now }, [FAMILY, WORK]);
  pin.stop();
  ok("pinboard: my entry without my name [core]", pin.got[0]?.entry.authorName === "");
  ok("pinboard: another member's entry untouched", pin.got[1]?.entry.authorName === "Fam");

  const bring = captureEvent("aregoland-send-bring-list");
  announceBringList({ id: "b1", groupId: G, title: "Grillen", titleUpdatedAt: now, createdBy: FAMILY, createdAt: now, items: [
    { id: "i1", label: "Salat", claimedByDeviceId: ME, claimedByName: "Aras", updatedAt: now },
    { id: "i2", label: "Brot", claimedByDeviceId: FAMILY, claimedByName: "Fam", updatedAt: now },
  ] }, [FAMILY, WORK]);
  bring.stop();
  ok("bring list: my claim without my name, the other's kept [core]",
    bring.got[0]?.list.items[0].claimedByName === "" && bring.got[0]?.list.items[1].claimedByName === "Fam");

  const food = captureEvent("aregoland-send-food-offer");
  announceFoodOffer({ id: "f1", groupId: G, title: "Suppe", contentUpdatedAt: now, cookDeviceId: ME, cookName: "Aras", cookUpdatedAt: now,
    eaters: [{ deviceId: ME, name: "Aras", on: true, updatedAt: now }, { deviceId: FAMILY, name: "Fam", on: true, updatedAt: now }],
    createdBy: ME, createdByName: "Aras", createdAt: now }, [FAMILY, WORK]);
  food.stop();
  const f = food.got[0]?.offer;
  ok("Essen: my name as author, cook and eater held back [core]", f?.createdByName === "" && f?.cookName === "" && f?.eaters[0].name === "" && f?.eaters[1].name === "Fam");

  const cost = captureEvent("aregoland-send-cost-item");
  announceCostItem("expense", { id: "x1", groupId: G, note: "Pizza", amountCents: 3000, payerDeviceId: ME, payerName: "Aras",
    participants: [{ deviceId: ME, name: "Aras" }, { deviceId: FAMILY, name: "Fam" }], splitMode: "equal", createdBy: ME, createdAt: now, updatedAt: now }, [FAMILY, WORK]);
  announceCostItem("settlement", { id: "s1", groupId: G, fromDeviceId: ME, fromName: "Aras", toDeviceId: FAMILY, toName: "Fam",
    amountCents: 1500, status: "claimed", createdBy: ME, createdAt: now, updatedAt: now }, [FAMILY, WORK]);
  cost.stop();
  const [ex, st] = cost.got.map((d) => d.item);
  ok("costs: my name as payer and participant held back [core]", ex?.payerName === "" && ex?.participants[0].name === "" && ex?.participants[1].name === "Fam");
  ok("costs: my name as debtor held back, the creditor's kept [core]", st?.fromName === "" && st?.toName === "Fam" && st?.amountCents === 1500);

  seedWorld("all", []);
  const all = captureEvent("aregoland-send-poll");
  announcePoll(poll(G), [FAMILY, WORK]);
  all.stop();
  ok("\"all\": my vote keeps my name", vote(all.got[0], ME) === "Aras");

  // Receive side: a vote without a name is shown resolved, not as a blank.
  const shown = optionVoterNames({ ...poll(G), votes: [{ voterDeviceId: WORK, voterName: "", optionIds: ["a"], updatedAt: now }] }, "a", () => "Kollege");
  ok("receiver: a nameless vote is resolved for „wer hat gestimmt\"", shown.join() === "Kollege");
  ok("the poll card hands that resolver in", src("components/KreisScreen.tsx").includes("optionVoterNames(poll, o.id, (id) => resolveMemberName(id, myDeviceId))"));
}

console.log("── 12) shopping list: the roster spreads itself ──");
{
  seedWorld("custom", ["family"]);
  const payload = {
    items: [{ id: "m1", key: "milch", name: "Milch", origin: "manual", updatedAt: now, boughtBy: [
      { deviceId: ME, name: "Aras", at: now, bought: true }, { deviceId: FAMILY, name: "Fam", at: now, bought: true }] }],
    members: [{ deviceId: ME, name: "Aras", updatedAt: now }, { deviceId: FAMILY, name: "Fam", updatedAt: now }, { deviceId: WORK, name: "Arbeit", updatedAt: now }],
  };
  const out = shoppingPayloadWithOwnNameGated(payload, [FAMILY, WORK]);
  ok("a list with a work member: my roster row without my name [core]", out.members[0].name === "" && out.members[1].name === "Fam");
  ok("… my „gekauft\" mark without it, the other's kept [core]", out.items[0].boughtBy[0].name === "" && out.items[0].boughtBy[1].name === "Fam");
  ok("… stored list untouched", payload.members[0].name === "Aras" && payload.items[0].boughtBy[0].name === "Aras");
  ok("a family-only list keeps it", shoppingPayloadWithOwnNameGated(payload, [FAMILY]) === payload);
  // 4460ay: whom it reaches and the gate's ids are the core's (`shopAudience`):
  // the recipients and then every active member.
  const flow = readFileSync(new URL("../core/src/cards/day/shopping_flow.rs", import.meta.url), "utf8");
  ok("announce sends the gated payload over the active members [core]",
    /payload: shoppingPayloadWithOwnNameGated\(to\.payload, to\.gate\)/.test(src("lib/shopping-list.ts"))
    && /let mut gate = to\.clone\(\);\s*for m in s\.shop_active\(scope\)\? \{\s*gate\.push\(or_undef\(get\(Some\(&m\), "deviceId"\)\?\.cloned\(\)\)\);/.test(flow));
}

console.log("── 13) moments: per recipient ──");
{
  seedWorld("custom", ["family"]);
  const moment = { id: "m1", authorDeviceId: ME, authorName: "Aras", text: "Sonne", createdAt: now, updatedAt: now, groupId: G,
    recipients: [{ deviceId: FAMILY, name: "Fam" }, { deviceId: WORK, name: "Arbeit" }],
    hearts: [{ deviceId: ME, name: "Aras", at: now }], comments: [{ id: "c1", authorDeviceId: ME, authorName: "Aras", text: "schön", createdAt: now }] };
  const toFam = momentWithOwnNameGated(moment, [FAMILY], ME);
  const toWork = momentWithOwnNameGated(moment, [WORK], ME);
  ok("moment to the family member carries my name", toFam === moment);
  ok("moment to the work member: no author name [core]", toWork.authorName === "" && toWork.text === "Sonne");
  ok("… my heart and my comment in it without my name [core]", toWork.hearts[0].name === "" && toWork.comments[0].authorName === "" && toWork.comments[0].text === "schön");
  ok("… the stored moment stays", moment.authorName === "Aras" && moment.hearts[0].name === "Aras");
  const react = { _t: "moment_react", momentId: "m1", deviceId: ME, name: "Aras", on: true, at: now };
  ok("heart to the work member without my name [core]", withOwnNameField(react, "name", [WORK], ME).name === "" && withOwnNameField(react, "name", [FAMILY], ME).name === "Aras");
  const comment = { _t: "moment_comment", momentId: "m1", comment: { id: "c2", authorDeviceId: ME, authorName: "Aras", text: "ja", createdAt: now } };
  ok("comment to the work member without my name [core]", momentCommentWithOwnNameGated(comment, [WORK]).comment.authorName === ""
    && momentCommentWithOwnNameGated(comment, [FAMILY]).comment.authorName === "Aras");
  const revoke = { _t: "moment_revoke", momentId: "m9", authorDeviceId: FAMILY, deletedAt: now, removedBy: { name: "Aras" } };
  const rv = momentRevokeWithOwnNameGated(revoke, [WORK], ME);
  ok("moderator's removal to the work member: still a removal, without my name [core]", !!rv.removedBy && rv.removedBy.name === "");

  const o = src("hooks/use-calendar-sync-outbox.ts");
  ok("outbox: moment post sent and parked per recipient [core]",
    o.includes("manager.sendMoment(t.room, momentWithOwnNameGated(wire, [t.deviceId], myDeviceId), ack, small)")
      && o.includes("moment: momentWithOwnNameGated(detail.moment, [t.deviceId], myDeviceId) }"));
  // Each goes gated three times: send, park and parkMany (5309 batch write).
  ok("outbox: heart, comment, removal sent and parked per recipient [core]",
    (o.match(/withOwnNameField\(detail\.msg, 'name', \[t\.deviceId\], detail\.msg\.deviceId\)/g) ?? []).length === 3
      && (o.match(/momentCommentWithOwnNameGated\(detail\.msg, \[t\.deviceId\]\)/g) ?? []).length === 3
      && (o.match(/momentRevokeWithOwnNameGated\(detail\.msg, \[t\.deviceId\], myDeviceId\)/g) ?? []).length === 3);
  ok("outbox: meal suggestion sent and parked per recipient [core]",
    (o.match(/withOwnNameField\(detail\.suggestion, 'fromName', \[t\.deviceId\], myDeviceId\)/g) ?? []).length === 2);
  // The answer to an ask goes to the one asking device: the gated payload for
  // that one recipient, whatever the call passes after it (4220i added the
  // asking line, `from`).
  ok("moment medium answered to an ask: per recipient [core]",
    src("hooks/use-p2p-handlers.ts").includes("manager.sendMoment(room, momentWithOwnNameGated(wire, [peerId], me?.deviceId), "));
}

console.log("── 14) Häuser: posts, comments, chat, founder name ──");
{
  seedWorld("custom", ["family"]);
  ok("Haus with a member who may not see it: no name [core]", ownNameToHaus("Aras", [{ deviceId: FAMILY }, { deviceId: WORK }], ME) === "");
  ok("Haus whose members all may see it: the name", ownNameToHaus("Aras", [{ deviceId: ME }, { deviceId: FAMILY }], ME) === "Aras");
  ok("Haus with a stranger: the new-contact categories decide („Freunde\" not open)", ownNameToHaus("Aras", [{ deviceId: "ffffffffffff" }], ME) === "");
  ok("invite code to whoever holds it: no name while new contacts may not see it [core]", ownNameToNewContacts("Aras", ME) === "");
  seedWorld("custom", ["friends"]);
  ok("… with „Freunde\" open the code carries it", ownNameToNewContacts("Aras", ME) === "Aras" && ownNameToHaus("Aras", [{ deviceId: "ffffffffffff" }], ME) === "Aras");

  const sp = src("components/SpacesScreen.tsx");
  ok("all eight Haus sends of authorName go through the gate [core]",
    (sp.match(/authorName: ownHausName\(\),/g) ?? []).length === 8 && !/authorName: ownShareableName\(\)/.test(sp)
      && /const ownHausName = \(\): ShareableName =>\s*identity \? ownNameToHaus\(ownShareableNameAs\(identity\.deviceId\), selectedSpace\?\.members, identity\.deviceId\) : NO_NAME;/.test(sp));
  ok("founder name to the applicant (approve, sealed): per recipient [core]",
    sp.includes("gruender_name: ownNameTo(ownShareableNameAs(identity.deviceId), [req.user_id], identity.deviceId),")
      && src("lib/space-join-approve.ts").includes("gruender_name: ownNameTo(ownShareableNameAs(identity.deviceId), [reqUserId], identity.deviceId),"));
  ok("founder name in the invite code's sealed content: new-contact rule [core]",
    // 4009v: the sealed content is the core's (`invite_actions.rs`); the own name is the adapter's rule.
    src("lib/house-actions.ts").includes("ownName: () => ownNameToNewContacts(ownShareableNameAs(identity.deviceId), identity.deviceId)"));
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
