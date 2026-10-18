// 3301 (U3) — which own identity joins a Haus (`bindJoinProfile`).
//
//   1. „Hauptprofil verwenden": nothing is bound, the main profile joins.
//   2. A ready profile: bound to the Haus before the request (so the request
//      goes out under it), its „Haus verlassen" day ends; `undo` takes the
//      binding back when the request does not go out. A hidden profile is
//      not offered as ready, a profile in a Haus neither.
//   3. „Neues Profil": made first (its own key and AL-ID from the server),
//      then bound; without a nickname, or where none can be made, nothing is
//      made and nothing bound.
//   4. (3347k) A retry after a failed request makes no second profile: the
//      call names the profile it made (`created`), the dialog takes it as its
//      pick, and the retry binds that one. `undo` puts back a binding the
//      Haus had before instead of dropping it.
//
// Runs as:  npx tsx tests/join-profile-choice.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const separateCalls = [];
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith("/identity/separate")) {
    separateCalls.push(JSON.parse(String(init?.body ?? "{}")));
    return { ok: true, status: 200, json: async () => ({ ok: true, al_id: "AL-NEU-0001" }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

const { exportKeyPairAsJWK, generateIdentityKeyPair, deriveDeviceId } = await import("../src/app/auth/crypto.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const { bindJoinProfile, readyProfiles, INITIAL_JOIN_CHOICE } = await import("../src/app/lib/identities/join-profile.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const T0 = "2026-10-01T00:00:00.000Z";

const pair = await generateIdentityKeyPair();
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
ls.set("aregoland_identity", JSON.stringify({ deviceId: await deriveDeviceId(pair.publicKey), displayName: "Lena", publicKeyJwk, privateKeyJwk, createdAt: T0, keyType: "jwk", isMainDevice: true }));
ls.set("aregoland_eudi_hash", "hash-lena");
const rec = (id, nickname, extra = {}) => ({ id, deviceIds: [`AC-${id}`], alId: null, nickname, avatar: null, createdAt: T0, hidden: false, ...extra });
registry.putIdentity(rec("ready", "Leni", { leftAt: "2026-05-01T00:00:00.000Z" }));
registry.putIdentity(rec("hidden", "Nachtfalter", { hidden: true }));
registry.putIdentity(rec("inhaus", "Lena B."));
registry.bindIdentity("inhaus", "haus", "space-other");

// 1.
ok((await bindJoinProfile("space-S", { ...INITIAL_JOIN_CHOICE, useMain: true }, true)).status === "none" && !registry.bindingFor("haus", "space-S"),
  "1: „Hauptprofil verwenden“ binds nothing");

// 2.
ok(JSON.stringify(readyProfiles().map((r) => r.id)) === JSON.stringify(["ready"]), "2: only a profile in no Haus and not hidden lies ready");
const r2 = await bindJoinProfile("space-S", { useMain: false, pick: "ready", nick: "" }, true);
ok(r2.status === "bound" && registry.bindingFor("haus", "space-S")?.identityId === "ready", "2: the ready profile is bound before the request");
ok(!registry.getIdentity("ready").leftAt, "2: its „Haus verlassen“ day ends");
r2.undo();
ok(!registry.bindingFor("haus", "space-S"), "2: undo takes the binding back");

// 3.
ok((await bindJoinProfile("space-S", { useMain: false, pick: "neu", nick: "  " }, true)).status === "failed" && separateCalls.length === 0 && !registry.bindingFor("haus", "space-S"),
  "3: without a nickname nothing is made and nothing bound");
ok((await bindJoinProfile("space-S", { useMain: false, pick: "neu", nick: "Lenchen" }, false)).status === "bound"
  && registry.bindingFor("haus", "space-S")?.identityId === "ready" && separateCalls.length === 0,
  "3: where no profile can be made, „neu“ falls to the ready one (as the dialog shows it)");
registry.unbindIdentity("haus", "space-S");
const r3 = await bindJoinProfile("space-S", { useMain: false, pick: "neu", nick: "Lenchen" }, true);
const made = r3.status === "bound" ? registry.getIdentity(r3.profileId) : null;
ok(r3.status === "bound" && separateCalls.length === 1 && made?.nickname === "Lenchen" && made.alId === "AL-NEU-0001", "3: „Neues Profil“ is made first, with its own AL-ID");
ok(registry.bindingFor("haus", "space-S")?.identityId === made?.id, "3: and bound to the Haus");

// ── 4. (3347k) ─────────────────────────────────────────────────────────────
ok(r3.status === "bound" && r3.created === made?.id, "4: the call names the profile it made");
r3.undo(); // the request did not go out
const retry = await bindJoinProfile("space-S", { useMain: false, pick: r3.created, nick: "Lenchen" }, true);
ok(retry.status === "bound" && retry.profileId === made.id && !retry.created && separateCalls.length === 1,
  "4: the retry with that pick binds the same profile and makes none (one profile, one AL-ID)");
// 2957do: the request went out (binding stays); the code is redeemed again and
// the dialog starts on „neu" — the Haus keeps its profile, none is made.
const again = await bindJoinProfile("space-S", { useMain: false, pick: "neu", nick: "Lenchen" }, true);
ok(again.status === "bound" && again.profileId === made.id && !again.created && separateCalls.length === 1,
  "5: a second request for a Haus goes under its first profile — no second member of the same person");
again.undo();
ok(registry.bindingFor("haus", "space-S")?.identityId === made.id, "5: a failed second request leaves the first one's binding");
retry.undo();
registry.bindIdentity("ready", "haus", "space-U");
const other = await bindJoinProfile("space-U", { useMain: false, pick: made.id, nick: "" }, true);
ok(other.status === "bound" && registry.bindingFor("haus", "space-U")?.identityId === made.id, "4: (a Haus bound to another profile before)");
other.undo();
ok(registry.bindingFor("haus", "space-U")?.identityId === "ready", "4: undo puts the earlier binding back");
registry.unbindIdentity("haus", "space-U");
const ss = readFileSync("src/app/components/SpacesScreen.tsx", "utf8");
ok(/if \(bound\.status !== "none" && bound\.created\) \{\s*const created = bound\.created;\s*setJoinChoice\(\(c\) => \(\{ \.\.\.c, pick: created \}\)\);/.test(ss),
  "4: the join dialog takes the made profile as its pick");
registry.unbindIdentity("haus", "space-S");
registry.putIdentity({ ...registry.getIdentity("ready"), hidden: true });
registry.putIdentity({ ...registry.getIdentity(made.id), hidden: true });
ok(readyProfiles().length === 0 && (await bindJoinProfile("space-T", { useMain: false, pick: "neu", nick: "x" }, false)).status === "failed" && !registry.bindingFor("haus", "space-T"),
  "3: with nothing ready and nothing to make, no profile is bound");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
