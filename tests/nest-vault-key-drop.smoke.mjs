// The Nest vault gives way to the recovery key (5356bx, CEO option A).
//
// Driven through the REAL `refreshRecoveryDepositIfStale` (nest-recovery.ts)
// with the real core; only the Nest transport is a stub that records calls.
//   1. no key, a stale vault → refreshed as before (old way stays without a key)
//   2. with a key (record v:2) and a vault memo → the vault is dropped on
//      every Nest, the memo goes; nothing is pushed
//   3. one Nest did not confirm → the memo stays, the next start drops again
//   4. with a key and no memo → nothing at all
//
// Runs as:  npx tsx tests/nest-vault-key-drop.smoke.mjs
import { installEnv } from "../scripts/native-shared/vectors/env.ts";

installEnv("nest-vault-key-drop-5356bx");
const core = await import("../src/app/lib/core/app-core.ts");
await core.whenCards();
const rec = await import("../src/app/lib/nest/nest-recovery.ts");
const er = await import("../src/app/auth/eudi-recovery.ts");
const { ACCOUNT_PROOF_FP_KEY } = await import("../src/app/auth/account-proof-fp.ts");
const { newRecoveryKey } = await import("../src/app/lib/crypto/recovery-key.ts");
const transport = (await import("../src/app/lib/nest/nest-byte-transport.ts")).getNestByteTransport();

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const NESTS = ["http://192.168.1.60:1", "http://192.168.1.60:2"];
const calls = [];
let drops = {};
transport.getEndpoints = () => NESTS.map((url) => ({ url }));
transport.pushRecoveryVault = async (url) => { calls.push(`push ${url.slice(-1)}`); return "ok"; };
transport.dropRecoveryVault = async (url) => { calls.push(`drop ${url.slice(-1)}`); return drops[url] ?? false; };
transport.fetchRecoveryState = async () => null;
localStorage.setItem("aregoland_eudi_hash", "eudi-hash-5356bx");
localStorage.setItem("aregoland_account_secret", "account-secret-5356bx-0123456789");
const proof = { source: "self", value: "AAAA-BBBB-CCCC-DDDD-EEEE" };
er.setLocalEudiProof(proof);

// ── 1 ──
await rec.depositRecoveryVault({ proof });
localStorage.setItem("aregoland_account_secret", "account-secret-5356bx-rotated-0123");
calls.length = 0;
await rec.refreshRecoveryDepositIfStale();
ok(calls.filter((c) => c.startsWith("push")).length === 2 && !!rec.getDepositState(), "1. no key: a stale vault is refreshed as before");

// ── 2 / 3 ──
const key = await newRecoveryKey();
localStorage.setItem(ACCOUNT_PROOF_FP_KEY, JSON.stringify({ v: 2, fp: key.fingerprint, pub: key.publicKey, kdf: key.record, links: [] }));
drops = { [NESTS[0]]: true, [NESTS[1]]: false };
calls.length = 0;
await rec.refreshRecoveryDepositIfStale();
ok(calls.join(",") === "drop 1,drop 2" && !!rec.getDepositState(), "3. with a key: dropped on every Nest; one did not confirm → the memo stays");
drops = { [NESTS[0]]: true, [NESTS[1]]: true };
calls.length = 0;
await rec.refreshRecoveryDepositIfStale();
ok(calls.join(",") === "drop 1,drop 2" && rec.getDepositState() === null, "2. next start: all confirmed → the memo goes, nothing pushed");

// ── 4 ──
calls.length = 0;
await rec.refreshRecoveryDepositIfStale();
ok(calls.length === 0, "4. with a key and no memo: nothing at all");

if (failed) { console.error(`\n${failed} check(s) FAILED`); process.exit(1); }
console.log("\nAll checks passed.");
