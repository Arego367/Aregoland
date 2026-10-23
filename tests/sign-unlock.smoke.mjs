// 3712 — what waits for the phone to be unlocked (`src/app/auth/sign-unlock.ts`).
//
// The Android Keystore signs silently, but not on a locked phone: the shell
// answers `device_locked`. A background signer whose job nobody would look at
// again (the farewell to an unlinked child) hands it to `retryAfterUnlock`.
//   U1 the lock is told apart from any other failure (string and Error).
//   U2 a job runs once at the unlock event, not before; a second job under the
//      same key replaces the first.
//   U3 the app coming to the front (visible) runs it too; hidden does not.
//   U4 a throwing or rejecting job does not stop the others.
//
// Lauf:  npx tsx tests/sign-unlock.smoke.mjs

const listeners = new Map();
const on = (t, f) => { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(f); };
const fire = (t) => (listeners.get(t) ?? []).forEach((f) => f({ type: t }));
globalThis.window = { addEventListener: on, removeEventListener() {} };
let visibilityState = "hidden";
globalThis.document = { addEventListener: on, removeEventListener() {}, get visibilityState() { return visibilityState; } };

const { isDeviceLockedSignError, retryAfterUnlock, waitingForUnlockForTests } = await import("../src/app/auth/sign-unlock.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 10));

// U1
ok(isDeviceLockedSignError("device_locked"), "U1 the shell's word as a string");
ok(isDeviceLockedSignError(new Error("plugin: device_locked")), "U1 … and inside an Error");
ok(!isDeviceLockedSignError(new Error("alias_not_found")) && !isDeviceLockedSignError(null) && !isDeviceLockedSignError("webauthn_cancelled"),
  "U1 counter-check: another failure is no lock");

// U2
const runs = [];
retryAfterUnlock("a", () => runs.push("a1"));
retryAfterUnlock("a", () => runs.push("a2"));
retryAfterUnlock("b", () => runs.push("b"));
await tick();
ok(runs.length === 0, `U2 nothing runs before the unlock (${runs.join(",")})`);
fire("aregolandnative:user-unlocked");
await tick();
ok(runs.join(",") === "a2,b", `U2 the unlock runs each key once, the newer job of a key (${runs.join(",")})`);
fire("aregolandnative:user-unlocked");
await tick();
ok(runs.length === 2 && waitingForUnlockForTests().length === 0, "U2 … and only once");

// U3
runs.length = 0;
retryAfterUnlock("c", () => runs.push("c"));
fire("visibilitychange");
await tick();
ok(runs.length === 0, "U3 counter-check: the app going to the background runs nothing");
visibilityState = "visible";
fire("visibilitychange");
await tick();
ok(runs.join(",") === "c", `U3 the app coming to the front runs it (${runs.join(",")})`);

// U4
runs.length = 0;
retryAfterUnlock("x", () => { throw new Error("boom"); });
retryAfterUnlock("y", () => Promise.reject(new Error("later")));
retryAfterUnlock("z", () => runs.push("z"));
fire("aregolandnative:user-unlocked");
await tick();
ok(runs.join(",") === "z", `U4 a failing job does not stop the others (${runs.join(",")})`);

console.log(failed === 0 ? "\nsign-unlock: all green" : `\n${failed} red`);
process.exit(failed === 0 ? 0 : 1);
