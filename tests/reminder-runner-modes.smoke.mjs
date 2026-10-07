// 2944ab (2944d #8/#10/#11) / 3006a — the local reminder runner
// (src/app/lib/reminder-runner.ts) in each of its modes.
//
// What 2944ab changed and nothing tested:
//   • Browser/PWA WITHOUT notification permission: the service worker leaves
//     the plan alone (it cannot show anything), so the open app reports what
//     is due as an in-app hint („inApp"). Before, such a person got nothing.
//     Only while the page is visible; with permission granted the worker does
//     it and the runner keeps out.
//   • Quiet hours (decision Aras): a due reminder inside a running quiet period
//     moves to the END of it (`deferredFrom` keeps the original time), it is
//     not dropped; the sync is told (`aregoland:reminders-changed`).
//   • Too old (over the catch-up day): taken out of the plan, not shown.
//   • Switched off: taken out of the plan, not shown.
//
// HOLDS (real runner + reminder-store on an in-memory IndexedDB; Notification,
// navigator.serviceWorker and visibility set per case):
//   M1  no service worker on the platform → full: hint + OS notification, out of the plan
//   M2  service worker, no permission, visible → inApp: hint, NO OS notification, out of the plan
//   M3  … page hidden → nothing shown, plan untouched
//   M4  service worker with permission → the runner keeps out, plan untouched
//   Q1  quiet period running → nothing shown
//   Q2  … the due entry moves to the end of the quiet period, `deferredFrom` = original
//   Q3  … a too old entry is taken out instead of moved
//   Q4  … the sync is told (reminders-changed)
//   O1  a too old entry outside quiet → not shown, but out of the plan
//   S1  reminders switched off → nothing shown, plan emptied of the due
//   F1  anchor: a future entry stays in the plan in every case
//
// Runs as:  TZ=Europe/Berlin npx tsx tests/reminder-runner-modes.smoke.mjs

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
globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
const nav = { userAgent: "node", language: "de", onLine: true };
try { Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true }); } catch { /* already set */ }
const events = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (ev) => { events.push(ev?.type); return true; };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const osShown = [];
globalThis.Notification = class Notification {
  static permission = "granted";
  constructor(title, opts) { osShown.push(title); this.opts = opts; }
  close() {}
};

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB().indexedDB;

const { startLocalReminderRunner } = await import("../src/app/lib/reminder-runner.ts");
const remStore = await import("../src/app/lib/reminder-store.ts");
const { subscribeAppToast, hideAppToast } = await import("../src/app/lib/app-toast.ts");
const { loadNotifSettings, saveNotifSettings } = await import("../src/app/lib/notif-settings.ts");
const { saveQuietHours } = await import("../src/app/lib/quiet-hours.ts");
const { quietEndAt } = await import("../src/app/lib/reminder-quiet.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

let toastTexts = [];
subscribeAppToast((list) => { for (const t of list) if (!toastTexts.includes(t.text)) toastTexts.push(t.text); });
const settle = () => new Promise((r) => setTimeout(r, 30));
const H = 60 * 60_000;
let seq = 0;

/** Fresh plan: one due (5 min ago), one too old (25 h), one future (+2 h). */
async function scene() {
  await remStore.removeReminders((await remStore.readAllReminders()).map((r) => r.eventId));
  hideAppToast();
  toastTexts = [];
  osShown.length = 0;
  events.length = 0;
  const now = Date.now();
  const n = ++seq;
  const due = { eventId: `due-${n}`, title: `Due ${n}`, body: "", fireAt: now - 5 * 60_000 };
  const old = { eventId: `old-${n}`, title: `Old ${n}`, body: "", fireAt: now - 25 * H };
  const fut = { eventId: `fut-${n}`, title: `Fut ${n}`, body: "", fireAt: now + 2 * H };
  await remStore.putReminders([due, old, fut]);
  return { due, old, fut };
}
async function runOnce() {
  const stop = startLocalReminderRunner();
  await settle();
  stop();
  const plan = await remStore.readAllReminders();
  return { plan, ids: plan.map((r) => r.eventId).sort() };
}
const mode = ({ sw, perm, visible = true }) => {
  if (sw) nav.serviceWorker = {}; else delete nav.serviceWorker;
  Notification.permission = perm;
  document.visibilityState = visible ? "visible" : "hidden";
};

saveNotifSettings({ ...loadNotifSettings(), push: true, reminders: true, reminderTitle: true });
saveQuietHours({ enabled: false, windows: [] });

// ── M1 full ─────────────────────────────────────────────────────────────────
let s = await scene();
mode({ sw: false, perm: "granted" });
let r = await runOnce();
ok(toastTexts.some((t) => t.includes(s.due.title)) && osShown.includes(s.due.title),
  `M1 no service worker → hint and OS notification (${JSON.stringify(toastTexts)}, ${JSON.stringify(osShown)})`);
ok(!r.ids.includes(s.due.eventId) && r.ids.includes(s.fut.eventId), "M1 … the due entry is out of the plan, the future one stays (F1)");

// ── M2 inApp ────────────────────────────────────────────────────────────────
s = await scene();
mode({ sw: true, perm: "default" });
r = await runOnce();
ok(toastTexts.some((t) => t.includes(s.due.title)), `M2 no permission → the app shows the due reminder as a hint (${JSON.stringify(toastTexts)})`);
ok(osShown.length === 0, `M2 … and no OS notification (${osShown.length})`);
ok(!r.ids.includes(s.due.eventId) && r.ids.includes(s.fut.eventId), "M2 … the due entry is out of the plan, the future one stays (F1)");

// ── M3 inApp, hidden ────────────────────────────────────────────────────────
s = await scene();
mode({ sw: true, perm: "default", visible: false });
r = await runOnce();
ok(toastTexts.length === 0 && r.ids.length === 3, `M3 hidden page → nothing shown, plan untouched (${toastTexts.length} hints, ${r.ids.length} entries)`);

// ── M4 off ──────────────────────────────────────────────────────────────────
s = await scene();
mode({ sw: true, perm: "granted" });
r = await runOnce();
ok(toastTexts.length === 0 && osShown.length === 0 && r.ids.length === 3,
  `M4 permission granted → the service worker's job, the runner keeps out (${r.ids.length} entries)`);

// ── Q1–Q4 quiet period ──────────────────────────────────────────────────────
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const qStart = Date.now() - H;
const qEnd = Date.now() + H;
const qWin = { id: "q", label: "Q", start: hhmm(qStart), end: hhmm(qEnd), days: [0, 1, 2, 3, 4, 5, 6] };
saveQuietHours({ enabled: true, windows: [qWin] });
const expectedEnd = quietEndAt([qWin], Date.now());
s = await scene();
mode({ sw: false, perm: "granted" });
r = await runOnce();
ok(toastTexts.length === 0 && osShown.length === 0, `Q1 quiet period → nothing shown (${toastTexts.length} hints, ${osShown.length} OS)`);
const moved = r.plan.find((e) => e.eventId === s.due.eventId);
ok(!!moved && expectedEnd !== null && moved.fireAt === expectedEnd && moved.deferredFrom === s.due.fireAt,
  `Q2 … the due entry moves to the end of the quiet period, original kept (${moved && new Date(moved.fireAt).toISOString()})`);
ok(!r.ids.includes(s.old.eventId) && r.ids.includes(s.fut.eventId), "Q3 … the too old one is taken out, the future one stays");
ok(events.includes("aregoland:reminders-changed"), `Q4 … and the sync is told (${JSON.stringify(events)})`);
saveQuietHours({ enabled: false, windows: [] });

// ── O1 too old ──────────────────────────────────────────────────────────────
s = await scene();
mode({ sw: false, perm: "granted" });
r = await runOnce();
ok(!toastTexts.some((t) => t.includes(s.old.title)) && !osShown.includes(s.old.title) && !r.ids.includes(s.old.eventId),
  "O1 a too old entry is not shown but taken out of the plan");

// ── S1 switched off ─────────────────────────────────────────────────────────
saveNotifSettings({ ...loadNotifSettings(), reminders: false });
s = await scene();
mode({ sw: false, perm: "granted" });
r = await runOnce();
ok(toastTexts.length === 0 && osShown.length === 0 && JSON.stringify(r.ids) === JSON.stringify([s.fut.eventId]),
  `S1 reminders off → nothing shown, due and old out of the plan (${JSON.stringify(r.ids)})`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
