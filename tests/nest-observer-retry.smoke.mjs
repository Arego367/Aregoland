// 3384e — the Nest auto-capture hold of the gallery observer is tried again
// after a failed start.
//
// 3363a remembers whether the manager holds the shared observer and acts only
// on a change of that. The flag went up before the start answered, so a start
// that failed (no media permission, a native error) left it up for good: the
// next switch change saw „already held" and never tried again. Driven here:
// the real manager over the real bridge, with a fake native side.
//
// Runs as:  npx tsx tests/nest-observer-retry.smoke.mjs

const win = new EventTarget();
win.addEventListener = EventTarget.prototype.addEventListener.bind(win);
win.removeEventListener = EventTarget.prototype.removeEventListener.bind(win);
win.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(win);
globalThis.window = win;
globalThis.localStorage = {
  s: new Map(),
  getItem(k) { return this.s.has(k) ? this.s.get(k) : null; },
  setItem(k, v) { this.s.set(k, String(v)); },
  removeItem(k) { this.s.delete(k); },
};
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent extends Event { constructor(type, init) { super(type); this.detail = init?.detail; } };
}

let permission = false;
const calls = [];
const native = {
  transformCallback: () => 1,
  invoke: async (cmd) => {
    if (cmd === "plugin:aregolandnative|shell_info") return { platform: "android" };
    if (cmd === "plugin:aregolandnative|has_media_permissions") return permission;
    if (cmd.startsWith("plugin:aregolandnative|")) { calls.push(cmd.slice("plugin:aregolandnative|".length)); return null; }
    return null;
  },
};
globalThis.__TAURI_INTERNALS__ = native;
win.__TAURI_INTERNALS__ = native;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("ok:", msg); } else { fail++; console.error("FAIL:", msg); } };
const settle = () => new Promise((r) => setTimeout(r, 20));
const enables = () => calls.filter((c) => c === "enable_photo_backup").length;

const { initNativeBridge } = await import("../src/app/lib/native/bridge.ts");
await initNativeBridge();
const { initNestCaptureManager } = await import("../src/app/lib/nest/nest-capture-manager.ts");
const { setNestAutoCapture } = await import("../src/app/lib/nest/nest-capture-settings.ts");

const DEV = "dev-3384e";
const stop = initNestCaptureManager(DEV);
await settle();
ok(enables() === 0, "1 nothing switched on → the observer is not started");

setNestAutoCapture(DEV, "photos", true);
await settle();
ok(enables() === 0, "2 photos on without media permission → no start (the hold stands, the start failed)");

// 3435b: the retry runs on every change, but the line is said once per reason
// (#62 carried it 184 times).
const diag = await import("../src/app/lib/diagnostics.ts");
diag.setProbeEnabled("cloud", true);
diag.clearProbe("cloud");
setNestAutoCapture(DEV, "documents", true);
await settle();
setNestAutoCapture(DEV, "documents", false);
await settle();
const notRunning = diag.getProbeText("cloud", "t").split("\n").filter((l) => l.includes("observer not running")).length;
ok(enables() === 0 && notRunning <= 1, `2b further changes without permission retry quietly (${notRunning} line(s) about it)`);

permission = true; // granted in the system settings — no permission-result event
setNestAutoCapture(DEV, "videos", true);
await settle();
ok(enables() === 1, "3 the next switch change tries the start again and it runs (3384e)");

setNestAutoCapture(DEV, "documents", true);
await settle();
ok(enables() === 1, "4 once running, a further change does not start it again (3363a stays)");

setNestAutoCapture(DEV, "photos", false);
setNestAutoCapture(DEV, "videos", false);
await settle();
ok(calls.includes("disable_photo_backup"), "5 both gallery switches off → the hold is given back");

stop();
console.log(`\nnest-observer-retry.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
