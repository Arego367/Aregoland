// 3372f — the small stores behind Settings → Alltag (3300b/3300e moves):
//
//   days-config.ts       the „Tage" view: 1–5 columns, real weekdays only,
//                        an hour window with end > start; junk falls back;
//                        a save announces itself (the widget mirrors it)
//   reminder-units.ts    a custom lead time ⇄ number + unit, the largest
//                        whole unit, and the i18n key of each unit
//   day-preferences.ts   the home-screen widget filter: on unless set off
//   shopping-list-place  the shopping list stands under „Listen" by choice,
//                        else as soon as it carries something or is shared
//
// Runs as:  npx tsx tests/day-settings-stores.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };
const J = JSON.stringify;

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

// --- days-config ---
// 3897a: card 5's event store and day frame run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const dc = await import("../src/app/lib/days-config.ts");
const K = "aregoland_calendar_days_config";
ok(J(dc.loadDaysConfig()) === J(dc.DEFAULT_DAYS_CONFIG), "nothing stored → default (3 days, all weekdays, 0–24)");
store.set(K, J({ count: 9.4, selectedDays: [6, 2, 2, 9, -1, 1.5, "3"], startHour: -3, endHour: 30 }));
ok(J(dc.loadDaysConfig()) === J({ count: 7, selectedDays: [2, 6], startHour: 0, endHour: 24 }), "count clamped to 7 (5006), only real weekdays once and sorted, hours clamped");
store.set(K, J({ count: 0, selectedDays: [], startHour: 18, endHour: 8 }));
ok(J(dc.loadDaysConfig()) === J({ count: 1, selectedDays: [0], startHour: 0, endHour: 24 }), "no day left → Monday; end before start → whole day");
store.set(K, J({ count: 2, selectedDays: [0, 1, 2, 3, 4], startHour: 7.6, endHour: 19 }));
ok(J(dc.loadDaysConfig()) === J({ count: 2, selectedDays: [0, 1, 2, 3, 4], startHour: 8, endHour: 19 }), "a good stand reads as stored (hours rounded)");
store.set(K, "{broken");
ok(J(dc.loadDaysConfig()) === J(dc.DEFAULT_DAYS_CONFIG), "unreadable → default");
dc.saveDaysConfig({ count: 4, selectedDays: [5, 6], startHour: 9, endHour: 17 });
ok(dc.loadDaysConfig().count === 4 && events.includes(dc.DAYS_CONFIG_CHANGED_EVENT), "save stores and announces (the widget mirrors it)");

// --- reminder-units ---
const ru = await import("../src/app/lib/reminder-units.ts");
for (const [v, u, m] of [[15, "minutes", 15], [2, "hours", 120], [3, "days", 4320], [2, "weeks", 20160]]) {
  ok(ru.toCustomReminderMinutes(v, u) === m, `${v} ${u} = ${m} minutes`);
  ok(J(ru.fromCustomReminderMinutes(m)) === J({ value: v, unit: u }), `${m} minutes reads back as ${v} ${u}`);
}
ok(J(ru.fromCustomReminderMinutes(90)) === J({ value: 90, unit: "minutes" }), "90 minutes stay minutes (no half hours)");
ok(J(ru.fromCustomReminderMinutes(2880 + 60)) === J({ value: 49, unit: "hours" }), "49 hours stay hours");
ok(J(ru.fromCustomReminderMinutes(10080 * 2 + 1440)) === J({ value: 15, unit: "days" }), "15 days stay days");
ok(ru.reminderUnitKey("weeks") === "calendar.unitWeeks" && ru.reminderUnitKey("minutes") === "calendar.unitMinutes", "unit keys are calendar.unit<Unit>");

// --- day-preferences ---
const dp = await import("../src/app/lib/day-preferences.ts");
ok(J(dp.loadDayWidgetFilter()) === J({ events: true, tasks: true, lists: true }), "widget filter: everything on by default");
store.set("aregoland_day_widget_filter", J({ tasks: false, lists: "no" }));
ok(J(dp.loadDayWidgetFilter()) === J({ events: true, tasks: false, lists: true }), "only an explicit false turns a kind off");
store.set("aregoland_day_widget_filter", "{x");
ok(J(dp.loadDayWidgetFilter()) === J(dp.DEFAULT_DAY_WIDGET_FILTER), "unreadable → all on");
events.length = 0;
dp.saveDayWidgetFilter({ events: false, tasks: true, lists: true });
ok(dp.loadDayWidgetFilter().events === false && events.includes(dp.DAY_PREFERENCES_EVENT), "save stores and announces");

// --- shopping-list-place ---
const sp = await import("../src/app/lib/shopping-list-place.ts");
ok(sp.isShoppingListShown() === false, "an empty, unshared list does not stand under „Listen“");
store.set("aregoland_shopping_items", J([{ id: "a", name: "Milch", removed: true }]));
ok(sp.isShoppingListShown() === false, "only removed items → still not");
store.set("aregoland_shopping_members", J([{ deviceId: "AC-PA-RT-NE-R1", name: { first: "Ben" } }]));
ok(sp.isShoppingListShown() === true, "shared with the household → it stands while empty");
store.delete("aregoland_shopping_members");
store.set("aregoland_shopping_items", J([{ id: "a", name: "Milch" }]));
ok(sp.isShoppingListShown() === true, "an item on it → it stands");
sp.setShoppingListShown(false);
ok(sp.isShoppingListShown() === false, "„Aus Listen nehmen“ hides it although it carries something");
store.set("aregoland_shopping_items", "[]");
sp.setShoppingListShown(true);
ok(sp.isShoppingListShown() === true, "created under „Neue Liste“ → it stands while empty");
const layout = JSON.parse(store.get("aregoland_day_layout"));
ok(layout.shoppingList === true, "the choice lives in the day layout (travels with it)");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nday-settings-stores: all checks green");
