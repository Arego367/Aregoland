// Unit test for deviceKeyProtection (1842): the security notice follows the key
// itself, never the shell the app runs in (S7). The false "chip" sentence is the
// silent break this guards — it looks right on every phone where the Keystore
// happens to work.
//
// Runs as:  npx tsx tests/device-key-protection.smoke.mjs

import assert from "node:assert/strict";
import { deviceKeyProtection, isChipProtection } from "../src/app/auth/device-key-protection.ts";

const cases = [
  // [identity, onAndroidShell, expected]
  [null, true, null],
  [null, false, null],
  [{ keyType: "android-keystore", hardwareSecurityLevel: "strongbox", hardwareUnlockRequired: true }, true, "chip-unlock"],
  [{ keyType: "android-keystore", hardwareSecurityLevel: "tee", hardwareUnlockRequired: true }, true, "chip-unlock"],
  [{ keyType: "android-keystore", hardwareSecurityLevel: "tee", hardwareUnlockRequired: false }, true, "chip-locked"],
  [{ keyType: "android-keystore", hardwareSecurityLevel: "strongbox" }, true, "chip"],
  // The chip is never claimed on a reported SOFTWARE/UNKNOWN or missing level —
  // not even when the unlock binding was reported.
  [{ keyType: "android-keystore", hardwareSecurityLevel: "software", hardwareUnlockRequired: true }, true, "keystore-unconfirmed"],
  [{ keyType: "android-keystore", hardwareSecurityLevel: "unknown" }, true, "keystore-unconfirmed"],
  [{ keyType: "android-keystore" }, true, "keystore-unconfirmed"],
  [{ keyType: "webauthn" }, false, "passkey"],
  // Android shell, but the key is software (Keystore unavailable at creation).
  [{ keyType: "jwk" }, true, "software-android"],
  [{}, true, "software-android"],
  [{ keyType: "jwk" }, false, "software"],
  [{}, false, "software"],
];

for (const [identity, shell, expected] of cases) {
  assert.equal(
    deviceKeyProtection(identity, shell),
    expected,
    `${JSON.stringify(identity)} shell=${shell}`,
  );
}

// Counter-check: the chip helper is true exactly for the three chip states.
const all = ["chip-unlock", "chip-locked", "chip", "keystore-unconfirmed", "passkey", "software-android", "software", null];
assert.deepEqual(all.filter(isChipProtection), ["chip-unlock", "chip-locked", "chip"]);

console.log(`device-key-protection: ${cases.length} cases ok`);
