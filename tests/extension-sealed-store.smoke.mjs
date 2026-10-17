// Browser extension (597au) — the sealed store behind the PIN.
//
// Guards:
//   • before the PIN: the device key lies in the clear (needed for pairing),
//     made once and kept; after the PIN it is gone from the clear;
//   • the PIN has at least 6 digits; with it the state opens, with a wrong one not;
//   • nothing of the state is readable in the stored blob;
//   • 5 free tries, the 6th wrong one waits 30 s, doubling (like the app lock);
//   • locked → nothing reads, nothing writes; 15 min without use → locked;
//     `touch` pushes it back; a closed browser (empty session) is locked;
//   • Windows Hello / Touch ID: a second wrap of the same data key, opened only
//     by the same PRF output; the PIN keeps working; a new PIN drops it;
//   • wipe forgets everything.
//
// Runs as:  npx tsx tests/extension-sealed-store.smoke.mjs

const { SealedStore, AUTO_LOCK_MS, isValidPin } = await import("../extension/src/sealed-store.ts");
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { failed++; console.log(`  ✗ ${m}`); } };
function kv() {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); }, remove: async (k) => { m.delete(k); } };
}
let clock = 1_000_000;
const now = () => clock;
const local = kv(), session = kv();
const store = new SealedStore(local, session, now, 1000);

ok((await store.lockState()) === "unpaired", "fresh: not paired");
const dev = await store.clearDeviceKey(deriveDeviceIdFromJwk);
ok(dev.deviceId === (await deriveDeviceIdFromJwk(dev.publicKeyJwk)), "device id is the key's fingerprint");
ok((await store.clearDeviceKey(deriveDeviceIdFromJwk)).deviceId === dev.deviceId, "made once, kept");

ok(!isValidPin("12345") && !isValidPin("12a456") && isValidPin("123456"), "PIN: at least 6 digits");
let threw = false; try { await store.setPin("12345", { device: dev }); } catch { threw = true; }
ok(threw, "a short PIN is refused");

await store.setPin("246810", { device: dev, channel: "chan-xyz", peers: ["p1"], snapshot: { items: [{ name: "GitHub", password: "s3cret" }] } });
ok(!local.m.has("device_clear"), "the clear device key is gone after the PIN");
const blob = JSON.stringify([...local.m.values()]);
ok(!blob.includes("s3cret") && !blob.includes("chan-xyz") && !blob.includes(dev.privateKeyJwk.d), "nothing readable in what is stored");
ok((await store.lockState()) === "unlocked" && (await store.read())?.channel === "chan-xyz", "unlocked right after setting the PIN");

await store.lock();
ok((await store.lockState()) === "locked" && (await store.read()) === null && !(await store.write({ device: dev })), "locked: nothing reads, nothing writes");
for (let i = 1; i <= 5; i++) ok((await store.unlock("000000")).reason === "wrong_pin", `wrong PIN ${i}: refused, no wait yet (5 free)`);
const fifth = await store.unlock("000000");
ok(fifth.reason === "wait" && fifth.waitMs === 30_000, "6th wrong PIN: wait 30 s");
ok((await store.unlock("246810")).reason === "wait", "even the right PIN waits");
clock += 30_001;
const sixth = await store.unlock("111111");
ok(sixth.reason === "wait" && sixth.waitMs === 60_000, "next wrong PIN: 60 s");
clock += 60_001;
ok((await store.unlock("246810")).ok, "right PIN opens after the wait");
ok((await store.read())?.snapshot?.items?.[0]?.password === "s3cret", "state intact");
ok(!local.m.has("pin_failures"), "failures cleared");

clock += AUTO_LOCK_MS - 1000;
await store.touch();
clock += AUTO_LOCK_MS - 1000;
ok((await store.lockState()) === "unlocked", "touch pushes the auto lock back");
clock += 2000;
ok((await store.lockState()) === "locked", "15 min without use: locked");

ok((await store.unlock("246810")).ok, "unlock again");
session.m.clear();
ok((await store.lockState()) === "locked", "browser closed (session gone): locked");

ok((await store.unlock("246810")).ok, "unlock for quick setup");
const prf = crypto.getRandomValues(new Uint8Array(32));
ok(await store.enableQuick(prf, "cred-1"), "Windows Hello / Touch ID wraps the data key too");
ok((await store.quickCredential()) === "cred-1", "credential remembered");
await store.lock();
ok(!(await store.unlockQuick(crypto.getRandomValues(new Uint8Array(32)))), "another PRF output does not open");
ok(await store.unlockQuick(prf), "the same PRF output opens");
await store.lock();
ok((await store.unlock("246810")).ok, "the PIN keeps working beside it");
await store.setPin("135791", (await store.read()));
ok((await store.quickCredential()) === null, "a new PIN drops the quick unlock");
await store.lock();
ok((await store.unlock("246810")).reason === "wrong_pin" && (await store.unlock("135791")).ok, "only the new PIN opens");

await store.wipe();
ok((await store.lockState()) === "unpaired" && local.m.size === 0, "wipe forgets everything");

if (failed) { console.log(`\n✗ ${failed} failed`); process.exit(1); }
console.log("\n✓ extension-sealed-store smoke green");
