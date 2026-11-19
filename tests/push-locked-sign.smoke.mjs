// 5102e — a push wake on a locked phone: the token registration and the
// wake-ups it sends cannot sign (3712, `device_locked`).
//
// THE FINDING (diagnose #269, #272, #273, 18.11.): right after a push woke a
// locked Android phone, „token register FAILED" and „wakeup gesendet
// typ=revoke ergebnis=Netzfehler" stood in the trail, next to „Unterschrift
// nicht möglich fehler=device_locked". The network was fine: both sign with
// the keystore key, which signs only on an unlocked phone. The registration
// came back only when the app next came to the front.
//
// A source guard: the paths live between the shell, React and fetch.
//
// HOLDS:
//   L1  a registration refused for a locked phone is tried again at the unlock
//   L2  … and the trail says why (not a bare FAILED)
//   L3  a wake-up that could not sign keeps the result „Netzfehler" (the core
//       gives the count back on it) but the trail names the locked phone
//
// Runs as:  npx tsx tests/push-locked-sign.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const bridge = read("src/app/lib/native/bridge.ts");
const diag = read("src/app/lib/diagnostics.ts");
const wake = read("src/app/lib/signal/push-wakeup.ts");

const regCatch = bridge.slice(bridge.indexOf("console.warn('[native-bridge] push register failed', err);"));
ok("L1 a locked refusal is tried again at the unlock",
  /const locked = isDeviceLockedSignError\(err\);\n\s*if \(locked\) retryAfterUnlock\(`push-register:\$\{regProvider\}`, \(\) => registerFresh\(token\)\);/.test(regCatch.slice(0, 1200)));
ok("L1 … with the same registrar (dedupe and one at a time kept)", bridge.includes("const registerFresh = async (token: string): Promise<void> => {") && bridge.includes("return registerFresh;"));
ok("L2 the event carries why", regCatch.slice(0, 1200).includes("detail: { ok: false, why: locked ? 'device_locked' : 'other' }"));
ok("L2 … and the trail says it", diag.includes('d?.why === "device_locked" ? "grund=Gerät gesperrt (keine Unterschrift) · nach dem Entsperren erneut"'));
ok("L3 the result stays „Netzfehler“", wake.includes("return noteWakeupSend(kind, 'Netzfehler', isDeviceLockedSignError(err) ? 'device_locked' : undefined);"));
ok("L3 … the trail names the locked phone", diag.includes('d?.why === "device_locked" ? "nicht gesendet, Gerät gesperrt (keine Unterschrift)"'));

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
