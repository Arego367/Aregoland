// 2943 (audit D MED 8):
//   1) the child-lock gates take the STRICTER of the stored FSK / child state
//      and the last server-confirmed one — a child editing its storage to 18 /
//      is_child:false no longer opens gates once the server has spoken; 2942's
//      refused-child-status flag keeps the lock as well
//   2) (Aras 2943ai) a stranger's message or call goes to the guardians only
//      below 12 — from 12 it reaches the child, like contact requests
//
// Runs as:  npx tsx tests/account-truth-gates.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => { throw new Error("offline (test)"); };

const ME = "aa11bb22cc33";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Kid" }));

const { noteServerAccountState, resetServerAccountState, isChildAccount, loadFskLevel, isAccountUnverified, isChildStrangerScreened, setChildStatusUnsaved } =
  await import("../src/app/lib/child-lock.ts");
const identityModule = await import("../src/app/auth/identity.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const setFsk = (level) => store.set("aregoland_fsk", JSON.stringify({ level, verified: true }));

console.log("── 1) gates follow the server-confirmed state ──");
setFsk(18);
ok("stored 18, no server answer → 18", loadFskLevel() === 18);
noteServerAccountState({ level: 6, isChild: true });
ok("stored 18 but server said 6 → 6", loadFskLevel() === 6);
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Kid", is_child: false }));
ok("is_child deleted locally but server said child → still a child account", isChildAccount() === true);
noteServerAccountState({ level: 0 });
ok("server holds level 0 → unverified whatever is stored", isAccountUnverified() === true);
resetServerAccountState();
setFsk(12);
ok("after reset only the stored state counts", isChildAccount() === false && loadFskLevel() === 12);
setChildStatusUnsaved(true);
ok("2942: a refused child status keeps the lock (fail closed)", isChildAccount() === true);
setChildStatusUnsaved(false);
ok("isChildAccount has one home — identity re-exports the same function", identityModule.isChildAccount === isChildAccount);

console.log("── 2) stranger screen ends at 12 (2943ai) ──");
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Kid", is_child: true, guardians: ["112233445566"] }));
setFsk(6);
ok("child at 6 → stranger goes to the guardians", isChildStrangerScreened() === true);
setFsk(12);
ok("child at 12 → stranger reaches the child", isChildStrangerScreened() === false);
setFsk(16);
ok("child at 16 → stranger reaches the child", isChildStrangerScreened() === false);
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Adult", is_child: false }));
setFsk(6);
ok("no child account → never screened", isChildStrangerScreened() === false);

console.log("── 3) age tiles and screens read the stricter level too (2943cx) ──");
{
  const { hasFskFor, isScreenFskBlocked } = await import("../src/app/lib/fsk-catalog.ts");
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Kid", is_child: true, guardians: ["112233445566"] }));
  resetServerAccountState();
  setFsk(18);
  ok("counter-probe: stored 18, no server answer yet → the 18 tile is open", hasFskFor("tile:discover") === true);
  noteServerAccountState({ level: 12 });
  ok("stored edited to 18, server says 12 → the 18 tile stays shut", hasFskFor("tile:discover") === false);
  ok("…and its screen is blocked whatever path leads there", isScreenFskBlocked("discover") === true);
  resetServerAccountState();
}

console.log(failed ? `\n${failed} rot.` : "\nAlles grün.");
process.exit(failed ? 1 : 0);
