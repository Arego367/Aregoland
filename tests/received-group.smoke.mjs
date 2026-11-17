// 4699n (ceo, finding 4699m): the Kreis group of an invitation or a task is
// kept on receipt only where the group stands here, I am still in it and the
// sender is one of its members (`receivedGroupId`); a received one I only
// look at is not „mine" for the Alltag stage (`eventShownInAlltag`).
//
// Runs as:  npx tsx tests/received-group.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis.window ?? { dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} };
globalThis.CustomEvent = globalThis.CustomEvent ?? class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = globalThis.Event ?? class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { receivedGroupId } = await import("../src/app/lib/received-group.ts");
const { saveGroupMeta, saveGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const { savePersistedChat } = await import("../src/app/lib/chats.ts");
const { eventShownInAlltag } = await import("../src/app/lib/task-places.ts");

const G = "grp-4699n";
saveGroupMeta({ id: G, name: "Familie", createdAt: new Date().toISOString() });
saveGroupMembers(G, [{ deviceId: "karin-dev", displayName: "Karin", role: "member" }]);
savePersistedChat({ id: G, name: "Familie", avatarUrl: "", isGroup: true, lastMessage: "", roomId: G, time: "10:00", sortKey: Date.now(), unreadCount: 0 });

ok(receivedGroupId(G, "karin-dev") === G, "a member's group is kept");
ok(receivedGroupId(G, "fremd-dev") === undefined, "a sender who is no member: the group is dropped");
ok(receivedGroupId("grp-unbekannt", "karin-dev") === undefined, "a group not on this device is dropped");
ok(receivedGroupId(5, "karin-dev") === undefined && receivedGroupId("", "karin-dev") === undefined, "no id, no group");
ok(receivedGroupId(G, null) === undefined, "no proven line, no group");

const places = { groups: {}, houses: {}, eventGroups: { [G]: { stage: "mine" } } };
ok(eventShownInAlltag({ groupId: G }, places), "Nur meine: an invitation I got stands in Alltag");
ok(!eventShownInAlltag({ groupId: G, viewOnly: true }, places), "Nur meine: one I only look at does not");
ok(eventShownInAlltag({ groupId: G, viewOnly: true }, { ...places, eventGroups: { [G]: { stage: "all" } } }), "Alle: it does");
// 5004: a group without a chosen stage reads as „Nur meine"; a chosen „Keine" stays.
const unset = { groups: {}, houses: {}, eventGroups: {} };
ok(eventShownInAlltag({ groupId: G }, unset), "no stage: one I attend stands in Alltag (default Nur meine)");
ok(!eventShownInAlltag({ groupId: G, organizerAttending: false }, unset), "no stage: one I do not attend does not");
ok(!eventShownInAlltag({ groupId: G }, { ...unset, eventGroups: { [G]: { stage: "none" } } }), "Keine chosen: it stays out");

console.log(failed ? `received-group: ${failed} failed` : "received-group: all checks green");
process.exit(failed ? 1 : 0);
