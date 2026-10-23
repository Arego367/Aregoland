// Guard: a vault value that starts with U+FEFF reads back unchanged (3642k,
// `0 App Module.md` 0.88).
//
// The sealed localStorage decodes each entry's UTF-8 with one shared
// TextDecoder. Without `ignoreBOM` a decoder treats a leading U+FEFF as a
// byte-order mark and drops it, so a value like "﻿abc" came back as
// "abc" after the vault was opened again — found when the core's vault
// format (`core/src/formats/vault.rs`) was proven against the web's.
//
// Two instances of the real `local-vault.ts` (an import with a query is a
// separate module) on the seeded stand-in browser of the native vectors: the
// first writes, the second opens the same raw store as the next start would.
//
// Measured mutant (local-vault.ts): `ignoreBOM: true` removed -> red.
//
// Runs as:  npx tsx tests/vault-bom.smoke.mjs

import path from "node:path";
import { pathToFileURL } from "node:url";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✓ ${m}`); } else { fail++; console.error(`✗ ${m}`); } };

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const { installEnv } = await import(pathToFileURL(path.join(ROOT, "scripts/native-shared/vectors/env.ts")).href);
const LV = pathToFileURL(path.join(ROOT, "src/app/lib/vault/local-vault.ts")).href;

const VALUES = { bom: "﻿abc", bomOnly: "﻿", twoBoms: "﻿﻿x", plain: "abc" };

const env = installEnv("vault-bom|write");
const proto = env.StorageClass.prototype;
const rawKey = proto.key, rawGet = proto.getItem;
const len = Object.getOwnPropertyDescriptor(proto, "length").get;
const first = await import(`${LV}?write`);
await first.openDeviceVault();
for (const [k, v] of Object.entries(VALUES)) localStorage.setItem(`aregoland_bom_${k}`, v);
const raw = [];
for (let i = 0; i < len.call(env.storage); i++) { const k = rawKey.call(env.storage, i); raw.push([k, rawGet.call(env.storage, k)]); }
env.restore();

ok(!raw.some(([, v]) => typeof v === "string" && v.includes("abc")), "the values lie sealed in the raw store");

const env2 = installEnv("vault-bom|read");
const proto2 = env2.StorageClass.prototype;
for (const [k, v] of raw) proto2.setItem.call(env2.storage, k, v);
const second = await import(`${LV}?read`);
await second.openDeviceVault();
for (const [k, v] of Object.entries(VALUES)) {
  const got = localStorage.getItem(`aregoland_bom_${k}`);
  ok(got === v, `${k}: reads back as written (${JSON.stringify(v)} → ${JSON.stringify(got)})`);
}
env2.restore();

console.log(`\nvault-bom: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
