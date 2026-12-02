// 5744: a scenario's made-up device never acknowledges a delivery order —
// `family.group-catch-up` left two list revokes a round on every test device.
// This drives the fix and the guard over the real core.
//
//   1 deleting a list with made-up viewers asks for a revoke to them (the cause)
//   2 the scenario's cleanup (viewers cleared first) asks for none
//   3 the sweep takes every order to a made-up device, keeps a real target's
//   4 it names only the orders queued since the scenario's start
//   5 the red text names kind and target; none → no red
//
// Runs as:  npx tsx tests/testmode-made-up-orders.smoke.mjs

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
const revokes = [];
globalThis.dispatchEvent = (e) => {
  if (e?.type === "aregoland-send-task-list-invite-revoke") revokes.push(e.detail);
  return true;
};
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { addTaskList, updateTaskList, removeTaskList } = await import("../src/app/lib/tasks.ts");
const { sweepMadeUpOrders, madeUpOrdersError } = await import("../src/app/lib/testmode/note-tidy.ts");
const queue = await import("../src/app/lib/delivery-queue.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const ME = "a1b2c3d4e5f6a1b2c3d4e5f6";
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich" }));

// 1 + 2: the cause and the scenario's cleanup.
{
  const list = addTaskList({ title: "Testlauf-Liste" });
  updateTaskList(list.id, { groupId: "tm-cu-group-x", viewers: ["tm-cu-bene", "tm-cu-neu"] });
  revokes.length = 0;
  removeTaskList(list.id);
  ok(revokes.length === 1 && revokes[0].recipientDeviceIds.includes("tm-cu-bene"),
    "1 deleting a list with made-up viewers asks for a revoke to them", JSON.stringify(revokes));
}
{
  const list = addTaskList({ title: "Testlauf-Liste" });
  updateTaskList(list.id, { groupId: "tm-cu-group-y", viewers: ["tm-cu-bene", "tm-cu-neu"] });
  revokes.length = 0;
  updateTaskList(list.id, { viewers: [] });
  removeTaskList(list.id);
  ok(revokes.length === 0, "2 the scenario's cleanup asks for no revoke", JSON.stringify(revokes));
}

// 3 + 4: the sweep.
const REAL = "0f1e2d3c4b5a0f1e2d3c4b5a";
ok(queue.enqueueOrder("task", "task-list-revoke", "tm-cu-bene", "old-1", { listId: "l1" }), "setup: an old order to a made-up device");
// Make it old: the sweep's `since` lies after it.
await new Promise((res) => setTimeout(res, 20));
const since = Date.now();
await new Promise((res) => setTimeout(res, 20));
ok(queue.enqueueOrder("task", "task-list-revoke", "tm-cu-neu", "young-1", { listId: "l2" }), "setup: a young order to a made-up device");
ok(queue.enqueueOrder("task", "task-list-revoke", REAL, "real-1", { listId: "l3" }), "setup: an order to a real device");

const left = await sweepMadeUpOrders(since);
ok(queue.loadOrders("tm-cu-bene").length === 0 && queue.loadOrders("tm-cu-neu").length === 0, "3 every order to a made-up device is gone");
ok(queue.loadOrders(REAL).length === 1, "3 the real target's order stays");
ok(left.length === 1 && left[0].target === "tm-cu-neu", "4 only the order queued since the start is named", JSON.stringify(left));

// 5: the red.
const red = madeUpOrdersError(left);
ok(typeof red === "string" && red.includes("task-list-revoke") && red.includes("tm-cu-neu"), "5 the red names kind and target", red);
ok(madeUpOrdersError([]) === null, "5 nothing left → no red");
ok((await sweepMadeUpOrders(since)).length === 0, "5 a second sweep finds nothing");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
