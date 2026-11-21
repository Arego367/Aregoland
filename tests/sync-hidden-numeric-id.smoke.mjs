// Smoke 4928an — a hidden identity and a pot whose ids are numbers.
//
// The hidden matcher (identities layer) reads text; the sync engine handed it
// the pot's raw id. The contact pot hands numeric ids, so while an identity
// was hidden every full state, delta and Nest export threw (`text.includes is
// not a function`) and nothing went to the person's other devices. Now the id
// is read as its text: the numeric entry travels, the hidden one stays home.
//
// Runs as:  npx tsx tests/sync-hidden-numeric-id.smoke.mjs
import { installEnv } from "../scripts/native-shared/vectors/env.ts";

const env = installEnv("sync-hidden-numeric-id-4928an");
let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "aa11bb22cc33", displayName: "Ich" }));
const HIDDEN = "hiddendev0001";
localStorage.setItem("aregoland_identities", JSON.stringify([{ id: "hid-identity-0001", deviceIds: [HIDDEN], nickname: "Versteckt", hidden: true }]));
const engine = await import("../src/app/lib/sync-engine.ts");
let items = [];
engine.registerSyncPot({
  pot: "smoke_numeric",
  idOf: (i) => i.id,
  updatedAtOf: (i) => i.updatedAt ?? "",
  applyUpsert: () => true,
  applyRemove: () => true,
  readState: () => items,
});
const put = (item) => { items = [...items, item]; engine.syncUpsert("smoke_numeric", item); };
let threw = null;
try {
  put({ id: 5, updatedAt: new Date().toISOString() });
  put({ id: "x1", updatedAt: new Date().toISOString(), who: `${HIDDEN} hier` });
} catch (e) { threw = e; }
ok(threw === null, `own changes go out with a numeric id while an identity is hidden ${threw ?? ""} [core]`);

const run = (label, f) => { try { return f(); } catch (e) { ok(false, `${label} threw: ${e}`); return null; } };
const full = run("full state", () => engine.buildFullState());
const fullItems = full?.pots?.smoke_numeric ?? [];
ok(fullItems.some((i) => i.id === 5), "the full state carries the numeric entry");
ok(!fullItems.some((i) => i.id === "x1"), "the full state leaves the hidden identity's entry home");
const exp = run("Nest export", () => engine.exportChangesSince(null));
ok(!!exp && exp.changes.some((c) => c.pot === "smoke_numeric" && c.id === 5), "the Nest export carries the numeric entry");
ok(!!exp && !exp.changes.some((c) => c.id === "x1"), "the Nest export leaves the hidden entry home");
const delta = run("delta", () => engine.buildStateSince(exp.maxSeq - 5, null));
ok(!!delta, "the delta is built");
ok(!JSON.stringify(delta ?? {}).includes(HIDDEN), "the delta carries nothing of the hidden identity");

env.restore();
if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
