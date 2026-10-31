// 4115t — group visibility of a task and a list (the appointment's 4115r):
// members always see the whole item; group members ticked under „Wer darf die
// Aufgabe/Liste außerdem sehen?“ get it too, but marked as viewers — view
// only; nobody else gets anything, and who else may look never travels. A
// viewer has no entry of its own, and its own state, report or leave never
// goes out (the members' doors would refuse a sender who is none of theirs).
//
// Runs as:  npx tsx tests/task-viewers.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
const sent = [];
globalThis.dispatchEvent = (ev) => { sent.push(ev); return true; };
const lastSent = (type) => [...sent].reverse().find((e) => e.type === type)?.detail;

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { removeTask, loadTasks, TASKS_KEY } = await import("../src/app/lib/tasks.ts");
const TI = await import("../src/app/lib/task-invitations.ts");

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };
const J = JSON.stringify;

const T0 = new Date(Date.now() - 86_400_000).toISOString();
const member = (deviceId, name) => ({ deviceId, name, status: "open", updatedAt: T0 });
const seedAs = (me, tasks) => {
  store.clear();
  sent.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: me, displayName: me }));
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
};

// The owner (ANNA) shares a task in a group: Karin is invited, Emma ticked as
// viewer, Mia is in the group but not ticked.
const task = {
  id: "t-4115t", title: "Kuchen backen", status: "open", createdAt: T0, updatedAt: T0, groupId: "grp-1",
  invitedBy: "ANNA", invitedMembers: [member("ANNA", "Anna"), member("KARIN", "Karin")],
  viewers: ["EMMA", "KARIN"],
};
seedAs("ANNA", [task]);

// Who gets it.
const viewers = TI.taskViewerTargets(task, "ANNA");
ok(J(viewers) === J(["EMMA"]), `only the ticked member who is not invited looks (${J(viewers)})`);
ok(!viewers.includes("MIA"), "an unticked group member gets nothing");
ok(J(TI.taskViewerTargets({ ...task, viewers: undefined }, "ANNA")) === "[]", "counter-probe: without viewers nobody looks");

// What travels, per recipient.
const msg = { _t: "task_invite", taskId: task.id, senderDeviceId: "ANNA", senderName: "Anna", task, members: task.invitedMembers };
const groups = TI.taskInviteGroups(msg, ["KARIN", ...viewers]);
const toViewer = groups.find((g) => g.recipientDeviceIds.includes("EMMA"));
const toInvitee = groups.find((g) => g.recipientDeviceIds.includes("KARIN"));
ok(groups.length === 2 && toViewer !== toInvitee, "invitees and viewers go as two packets");
ok(toViewer?.msg.viewer === true && toViewer?.msg.task.title === "Kuchen backen", "a viewer gets the whole task, marked as viewer");
ok(!toInvitee?.msg.viewer, "an invitee gets it without the mark");
ok(groups.every((g) => !("viewers" in g.msg.task)), "who else may look never travels");
const list = { id: "l-4115t", title: "Einkauf", createdAt: T0, items: [], invitedMembers: [{ deviceId: "KARIN", name: "Karin", role: "editor" }], viewers: ["EMMA"] };
const lmsg = { _t: "task_list_invite", listId: list.id, senderDeviceId: "ANNA", senderName: "Anna", list };
ok(TI.taskInviteFor(lmsg, "EMMA").viewer === true && !TI.taskInviteFor(lmsg, "KARIN").viewer, "a list: the viewer marked, the member not");

// The owner deletes it: the viewer hears of it like a member.
removeTask(task.id);
const revoke = lastSent("aregoland-send-task-invite-revoke");
ok((revoke?.recipientDeviceIds ?? []).includes("EMMA") && (revoke?.recipientDeviceIds ?? []).includes("KARIN"), "deleting it withdraws it from the viewer too");

// Emma receives it as a viewer: no entry of her own, the mark kept.
seedAs("EMMA", []);
const shown = { ...task };
delete shown.viewers;
TI.handleTaskInvite({ ...msg, task: shown, viewer: true }, "EMMA", "Emma", "ANNA");
const mine = loadTasks().find((t) => t.id === task.id);
ok(mine?.viewer === true && TI.taskViewOnly(mine), "the viewer's copy is view only");
ok(!(mine?.invitedMembers ?? []).some((m) => m.deviceId === "EMMA"), "the viewer gets no entry of her own (nothing to tick)");
ok(TI.handleTaskInvite({ ...msg, task: shown, viewer: "yes" }, "EMMA", "Emma", "ANNA") === false, "a viewer mark that is no boolean is refused");

// A viewer's own answers stay home.
ok(TI.ownAnswerSilenced("task_status_update", task.id), "a viewer's status is not sent");
ok(TI.ownAnswerSilenced("task_approval_report", task.id), "a viewer's report is not sent");
sent.length = 0;
removeTask(task.id);
ok(!sent.some((e) => e.type === "aregoland-send-task-invite-decline"), "a viewer deleting her copy sends no leave");

// Counter-probes: an invitee's answers go.
seedAs("KARIN", []);
TI.handleTaskInvite({ ...msg, task: shown }, "KARIN", "Karin", "ANNA");
ok(!TI.taskViewOnly(loadTasks().find((t) => t.id === task.id)), "counter-probe: the invitee's copy is no view-only one");
ok(!TI.ownAnswerSilenced("task_status_update", task.id), "counter-probe: an invitee's status is sent");
sent.length = 0;
removeTask(task.id);
ok(sent.some((e) => e.type === "aregoland-send-task-invite-decline"), "counter-probe: an invitee deleting her copy sends the leave");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ntask-viewers: all checks green");
