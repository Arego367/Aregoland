// 4012x — nobody blocks or bans himself, and a self-set block is none
// (CEO on 4012w; card 6 6.65). Found on dev: a holder of „Sperren und bannen"
// set a posting block on the report about HIMSELF; from then on the server
// held him as a blocked holder (3005) — his lift of that block and every
// further block he set were refused, while the row stood „Soft-Block aktiv".
//
// The server side (refusal `target_is_self`, the own block never lifted by its
// target, a posting block taking no moderation, the stuck row dropped) is
// measured in `signaling-server/soft-block-rights.smoke.mjs` 11b/11c and
// `space-ban-rights.smoke.mjs` 10. Here the app side:
//
//   1 the writer refuses a block on oneself without asking the server
//   2 the writer refuses a ban on oneself without asking the server
//   3 a self-set block kept on this device from before is dropped; others stay
//   4 the report row about oneself offers neither block, lift nor ban
//
// MUTANT (tests/mutants/tests/soft-block-self.smoke.mjs.patch): the device's
// record keeps a self-set block → ✗ 3.
//
// Lauf: npx tsx tests/soft-block-self.smoke.mjs

import { readFileSync } from "node:fs";

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
let fetched = 0;
globalThis.fetch = async () => { fetched++; return { ok: true, status: 200, json: async () => ({ block: { id: "x" } }) }; };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const sb = await import("../src/app/lib/soft-blocks.ts");
const bans = await import("../src/app/lib/space-bans.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const ME = "me0000000001";
const auth = { callerId: ME, signingKey: null, publicKeyJwk: { kty: "EC" } };

const self = await sb.setSoftBlock({ device_id: ME, scope: "space-post", scope_target: "space-x", duration_days: 1, set_by: ME }, auth);
ok(self === null && fetched === 0, "1: a block on oneself is refused before any call", JSON.stringify({ self, fetched }));

const ban = await bans.setSpaceBan({ space_id: "space-x", device_id: ME, until: null, objection_contact: "" }, auth);
ok("error" in ban && fetched === 0, "2: a ban on oneself is refused before any call", JSON.stringify({ ban, fetched }));

const later = new Date(Date.now() + 86_400_000).toISOString();
const row = (id, device_id, set_by) => ({ id, device_id, scope: "space-post", scope_target: "space-x", reason: "", set_by, set_at: new Date().toISOString(), expires_at: later, status: "active" });
localStorage.setItem("aregoland_soft_blocks_set_from_reports", JSON.stringify({ "r-self": row("b1", ME, ME), "r-other": row("b2", "other00000001", ME) }));
const kept = sb.loadBlocksSetFromReports();
ok(!("r-self" in kept) && "r-other" in kept, "3: a self-set block kept on the device is dropped, the others stay", JSON.stringify(Object.keys(kept)));

const tab = readFileSync(new URL("../src/app/components/spaces/ReportsTab.tsx", import.meta.url), "utf8");
const body = tab.slice(tab.indexOf("const renderRow = (r: SpaceReport) =>"));
ok(/const aboutMe = !!myMember && !!r\.targetId && memberHasDevice\(myMember, r\.targetId\);/.test(body)
  && /const mayModerateRow = canSetSoftBlock && !aboutMe;/.test(body)
  && !/\{canSetSoftBlock && \(/.test(body.slice(0, body.indexOf("\n  };\n")))
  && (body.slice(0, body.indexOf("\n  };\n")).match(/\{mayModerateRow && \(/g) ?? []).length === 5,
  "4: the row about oneself offers neither block, lift nor ban (all five buttons behind mayModerateRow)");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
