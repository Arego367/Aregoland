// 2944ab (2944d #8/#10/#11) / 3006a — the service worker's `fireDueReminders`
// (src/sw.ts), cut out of the file and driven.
//
// What 2944ab changed there and nothing tested:
//   • no notification permission → the plan is LEFT for the open app (the
//     local runner shows it in the app); before, it was deleted and nobody saw
//     anything (#11)
//   • too old (over the catch-up day) → deleted without showing (#8)
//   • a running quiet period → the due reminders move to its END, keeping the
//     first original time in `deferredFrom`; the open pages are told (#10)
//   • a notification that fails to show is NOT deleted — the next round or
//     the open app tries again; only shown ones count in the result (#11)
//
// HOLDS (the real function; its store/notification edges handed in):
//   W1  locked device → nothing shown, nothing deleted (anchor, 1029)
//   W2  reminders switched off → all due deleted, nothing shown, result 0 (anchor)
//   W3  no permission → nothing shown and NOTHING deleted, result 0
//   W4  a too old one is deleted unshown; the fresh one is shown and deleted; result 1
//   W5  quiet period → nothing shown, the fresh one saved at the quiet end with
//       `deferredFrom` = its time; the open pages hear „reminders-deferred"
//   W6  … an already deferred one keeps its FIRST original time
//   W7  showNotification fails for one → that one stays, the other is shown
//       and deleted; result counts only the shown one
//   W8  title switch off → the generic text, no body (anchor)
//   W9  quiet period but no open window (nobody can tell the server a new
//       time, 3004f) → shown now, silently, and deleted; nothing saved
//
// Runs as:  npx tsx tests/sw-fire-due-reminders.smoke.mjs

import { cut, drive, code } from "./harness/source-reader.mjs";
import { quietEndAt, quietReminderAction } from "../src/app/lib/reminder-quiet.ts";
import { targetFromReminderId } from "../src/app/lib/notification-target.ts";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const fire = cut("src/sw.ts", "fireDueReminders");
const canShow = cut("src/sw.ts", "canShowNotifications");
ok(!!fire.text && !!canShow.text, "stage: fireDueReminders and canShowNotifications cut out of sw.ts");
const catchUpSrc = /const REMINDER_CATCH_UP_MS = ([^;]+);/.exec(code("src/sw.ts"))?.[1];
const REMINDER_CATCH_UP_MS = catchUpSrc ? Function(`return (${catchUpSrc});`)() : NaN;
ok(REMINDER_CATCH_UP_MS === 24 * 60 * 60_000, `stage: the catch-up span read from sw.ts is one day (${REMINDER_CATCH_UP_MS})`);

const H = 60 * 60_000;
const ALL = [0, 1, 2, 3, 4, 5, 6];

/** One run of the real function on a given plan and situation. */
async function run({ plan, locked = false, prefs = {}, permission = "granted", quiet = [], failIds = [], openWindows = 1 }) {
  const deleted = [];
  const saved = [];
  const shown = [];
  const told = [];
  const notif = { permission };
  const canShowNotifications = drive(canShow.text, { Notification: notif }, { strict: true, name: "src/sw.ts" }).value;
  const fn = drive(fire.text, {
    isDeviceLocked: async () => locked,
    getDueReminders: async () => plan.filter((r) => r.fireAt <= Date.now()),
    loadNotifPrefs: async () => ({ push: true, reminders: true, reminderTitle: true, ...prefs }),
    deleteReminder: async (id) => { deleted.push(id); },
    canShowNotifications,
    REMINDER_CATCH_UP_MS,
    quietEndAt,
    quietReminderAction,
    loadQuietWindows: async () => quiet,
    saveReminders: async (rs) => { saved.push(...rs); },
    notifyOpenClients: async (m) => { told.push(m?.type); return true; },
    loadNotifTexts: async () => ({ wakeup_text_reminder: "GENERIC" }),
    targetFromReminderId,
    self: { clients: { matchAll: async () => Array.from({ length: openWindows }, () => ({})) }, registration: { showNotification: async (title, opts) => {
      const id = String(opts?.tag ?? "").replace(/^reminder-/, "");
      if (failIds.includes(id)) throw new Error("not shown");
      shown.push({ id, title, body: opts?.body, silent: opts?.silent === true });
    } } },
  }, { strict: true, name: "src/sw.ts" }).value;
  const result = await fn();
  return { result, deleted, saved, shown, told };
}

const now = Date.now();
const fresh = { eventId: "fresh", title: "Fresh", body: "b", fireAt: now - 5 * 60_000 };
const old = { eventId: "old", title: "Old", body: "", fireAt: now - 25 * H };
const future = { eventId: "future", title: "Future", body: "", fireAt: now + 2 * H };
const plan = [fresh, old, future];

let r = await run({ plan, locked: true });
ok(r.result === 0 && r.shown.length === 0 && r.deleted.length === 0, "W1 anchor: locked → nothing shown, nothing deleted");

r = await run({ plan, prefs: { reminders: false } });
ok(r.result === 0 && r.shown.length === 0 && JSON.stringify(r.deleted.sort()) === JSON.stringify(["fresh", "old"]),
  `W2 anchor: switched off → due deleted unshown (${JSON.stringify(r.deleted)})`);

r = await run({ plan, permission: "default" });
ok(r.result === 0 && r.shown.length === 0, `W3 no permission → nothing shown (${r.shown.length})`);
ok(r.deleted.length === 0, `W3 … and nothing deleted — the open app shows it (${JSON.stringify(r.deleted)})`);

r = await run({ plan });
ok(!r.shown.some((s) => s.id === "old") && r.deleted.includes("old"), "W4 a too old one is deleted without showing");
ok(r.shown.length === 1 && r.shown[0].id === "fresh" && r.deleted.includes("fresh") && r.result === 1,
  `W4 … the fresh one is shown and deleted, result 1 (${r.result})`);

const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const quiet = [{ start: hhmm(now - H), end: hhmm(now + H), days: ALL }];
const qEnd = quietEndAt(quiet, Date.now());
const already = { eventId: "already", title: "A", body: "", fireAt: now - 10 * 60_000, deferredFrom: now - 3 * H };
r = await run({ plan: [fresh, already, future], quiet });
const sFresh = r.saved.find((x) => x.eventId === "fresh");
const sAlready = r.saved.find((x) => x.eventId === "already");
ok(r.shown.length === 0 && r.result === 0 && !r.deleted.includes("fresh"), "W5 quiet period → nothing shown, nothing deleted");
ok(qEnd !== null && sFresh?.fireAt === qEnd && sFresh?.deferredFrom === fresh.fireAt,
  `W5 … the due one is saved at the quiet end with its original time (${sFresh && new Date(sFresh.fireAt).toISOString()})`);
ok(r.told.includes("reminders-deferred"), `W5 … and the open pages are told (${JSON.stringify(r.told)})`);
ok(sAlready?.fireAt === qEnd && sAlready?.deferredFrom === already.deferredFrom, "W6 an already deferred one keeps its first original time");

const second = { eventId: "second", title: "Second", body: "", fireAt: now - 2 * 60_000 };
r = await run({ plan: [fresh, second], failIds: ["fresh"] });
ok(!r.deleted.includes("fresh"), "W7 a notification that failed to show stays in the plan");
ok(r.shown.length === 1 && r.shown[0].id === "second" && r.deleted.includes("second") && r.result === 1,
  `W7 … the other is shown and deleted, the result counts only it (${r.result})`);

r = await run({ plan: [fresh], prefs: { reminderTitle: false } });
ok(r.shown[0]?.title === "GENERIC" && r.shown[0]?.body === undefined, "W8 anchor: title switch off → generic text, no body");

r = await run({ plan: [fresh, future], quiet, openWindows: 0 });
ok(r.saved.length === 0 && r.shown.length === 1 && r.shown[0].id === "fresh" && r.shown[0].silent === true && r.deleted.includes("fresh") && r.result === 1,
  `W9 quiet period, no open window → shown silently now, not deferred (${JSON.stringify(r.shown)})`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
