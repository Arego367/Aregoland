// 3372h — the merge plan of a put-away profile stand (profile-merge-plan.ts,
// 3301 H5). profile-merge.ts drives it end to end (profile-merge-*.smoke.mjs);
// this holds the plan itself: each key falls into exactly the class the head
// promises (exceptions before prefixes), and the structural union keeps the
// page's value, gains the stand's items, lets the newer stamp win on the same
// id, and flags a plain difference as a conflict instead of overwriting.
//
// Runs as:  npx tsx tests/profile-merge-plan.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const { classifyStandKey, unionValues } = await import("../src/app/lib/identities/profile-merge-plan.ts");

const cases = {
  identity: ["aregoland_identity", "aregoland_al_id", "aregoland_unlock_secret", "aregoland_account_key", "aregoland_sync_cursor", "aregoland.dashboard.tiles.v1.x", "aregoland_support_tickets"],
  union: ["aregoland_sync_tombstones", "aregoland_spaces", "aregoland_pair_rooms"],
  relation: ["aregoland_contacts", "aregoland_chats", "aregoland_delivery_queue", "aregoland_call_log"],
  setting: ["aregoland_theme", "aregoland_language", "aregoland_app_setting_at_join_always_main", "aregoland_dashboard_columns", "aregoland_calendar_days_config"],
  shared: ["aregoland_tasks", "aregoland_group_members", "aregoland_calendar_invitations", "aregoland_shopping_items"],
  own: ["aregoland_calendar_events", "aregoland_diary_entries", "aregoland_passwords", "aregoland_calendar_event_defaults", "aregoland_recipes"],
};
for (const [cls, keys] of Object.entries(cases)) {
  for (const k of keys) ok(classifyStandKey(k) === cls, `${k} → ${cls} (got ${classifyStandKey(k)})`);
}
ok(classifyStandKey("aregoland_sync_tombstones") === "union", "the sync tombstones are an exception to the aregoland_sync_ prefix");

// --- unionValues ---
const J = JSON.stringify;
ok(J(unionValues(null, "[1]")) === J({ raw: "[1]", conflict: false }), "nothing on the page → the stand's value");
ok(J(unionValues("[1]", "[1]")) === J({ raw: "[1]", conflict: false }), "same value → unchanged");

let r = unionValues(J([{ id: "a", v: 1 }]), J([{ id: "b", v: 2 }]));
ok(J(JSON.parse(r.raw).map((x) => x.id)) === '["a","b"]' && !r.conflict, "id-keyed list gains the stand's items");

r = unionValues(J([{ id: "a", v: 1, updatedAt: "2026-10-01T00:00:00Z" }]), J([{ id: "a", v: 2, updatedAt: "2026-10-05T00:00:00Z" }]));
ok(JSON.parse(r.raw)[0].v === 2 && !r.conflict, "same id: the newer stand item wins");
r = unionValues(J([{ id: "a", v: 1, updatedAt: "2026-10-05T00:00:00Z" }]), J([{ id: "a", v: 2, updatedAt: "2026-10-01T00:00:00Z" }]));
ok(JSON.parse(r.raw)[0].v === 1 && !r.conflict, "same id: the older stand item loses");

r = unionValues(J({ a: 1, n: { x: 1 } }), J({ b: 2, n: { y: 2 } }));
ok(J(JSON.parse(r.raw)) === J({ a: 1, n: { x: 1, y: 2 }, b: 2 }) && !r.conflict, "maps gain the stand's keys, nested too");

r = unionValues(J({ a: 1 }), J({ a: 2 }));
ok(JSON.parse(r.raw).a === 1 && r.conflict, "a plain difference keeps the page's value and flags a conflict");

r = unionValues(J(["x", "y"]), J(["y", "z"]));
ok(J(JSON.parse(r.raw)) === '["x","y","z"]' && !r.conflict, "a list without ids gains only the new values");

r = unionValues("[1]", "{broken");
ok(r.raw === "[1]" && r.conflict, "an unreadable stand keeps the page's value as a conflict");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nprofile-merge-plan: all checks green");
