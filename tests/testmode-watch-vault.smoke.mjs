// Check run (3683): the test device's secret scan reads the store as it lies on
// disk. With the vault open, `localStorage` answers from a decrypted view in
// memory (`0 App Module.md` 0.88); a scan through it found the sealed
// `aregoland_identity` and `aregoland_account_key` as „plaintext" on safari-mac
// — an alarm about the watch, not the store.
//
// Measured mutant (watch.ts): scanOwnStorage scans `localStorage` -> red.
//
// Runs as:  npx tsx tests/testmode-watch-vault.smoke.mjs

import path from "node:path";
import { pathToFileURL } from "node:url";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✓ ${m}`); } else { fail++; console.error(`✗ ${m}`); } };

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const { installEnv } = await import(pathToFileURL(path.join(ROOT, "scripts/native-shared/vectors/env.ts")).href);

const JWK = JSON.stringify({ kty: "EC", crv: "P-256", x: "x".repeat(43), y: "y".repeat(43), d: "z".repeat(43) });

const env = installEnv("testmode-watch-vault");
const watch = await import(pathToFileURL(path.join(ROOT, "src/app/lib/testmode/watch.ts")).href);
const lv = await import(pathToFileURL(path.join(ROOT, "src/app/lib/vault/local-vault.ts")).href);

ok(lv.rawStoreView() === null, "no vault open: there is no raw view, the page's store is the disk");
localStorage.setItem("aregoland_identity", JWK);
ok(watch.scanOwnStorage().some((f) => f.k === "aregoland_identity" && f.kind === "jwk-private"), "without a vault a private key in the store is found [core]");

const opened = await lv.openDeviceVault();
ok(opened.state === "open", `the vault opens (${opened.state})`);
localStorage.setItem("aregoland_account_key", JWK);
ok(localStorage.getItem("aregoland_account_key") === JWK, "the page still reads its key");
ok(watch.scanStorage(localStorage).length === 2, "the page's decrypted view shows both keys (the false alarm of 3683)");
const funde = watch.scanOwnStorage();
ok(funde.length === 0, `the scan of the store on disk finds nothing sealed (${JSON.stringify(funde)}) [core]`);
const raw = lv.rawStoreView();
let names = [];
for (let i = 0; i < raw.length; i++) names.push(raw.key(i));
ok(!names.includes("aregoland_identity") && !names.includes("aregoland_account_key"), "the raw view holds no clear key names");
env.restore();

console.log(`\ntestmode-watch-vault: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
