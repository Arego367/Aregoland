// Smoke-Test 4868c — a failed signature names the shell's code word.
//
// The Android shell rejects a keystore signature with a plain string, its
// one-word code (`device_locked` on a locked phone, the expected case of 4117).
// The connection probe wrote only the JS type: „Unterschrift nicht möglich
// fehler=string“ (diagnose #230/#231), and the case could not be told apart
// from a real fault.
//
//   1. An Error names its name.
//   2. A code word string names itself. [core]
//   3. Free text from the keystore is not written — only its type.
//   4. Anything else names its type.
//
// Run:  npx tsx tests/sign-error-word.smoke.mjs
let failed = 0;
const ok = (label, cond, extra) => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || extra === undefined ? "" : `  (${JSON.stringify(extra)})`));
  if (!cond) failed++;
};

const { errorName } = await import("../src/app/auth/ownership-proof.ts");

ok("1 an Error names its name", errorName(new TypeError("x")) === "TypeError", errorName(new TypeError("x")));
ok("2 the shell's code word names itself [core]", errorName("device_locked") === "device_locked", errorName("device_locked"));
ok("3 free keystore text stays out", errorName("Key user not authenticated for alias aregoland-1") === "string");
ok("4 anything else names its type", errorName(undefined) === "undefined" && errorName(7) === "number");

console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
process.exit(failed ? 1 : 0);
