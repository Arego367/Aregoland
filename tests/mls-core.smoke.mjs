// 3901a — the core's MLS module (card 0.134.5, CEO 3901n) as the web loads it.
//
// The module `aregoland_mls` runs the house groups on openmls
// (`core/src/wasm_mls.rs` over `core/src/mls/ops.rs`). Driven here through
// its loader `src/app/lib/core/mls-core.ts`, with the stored forms of the
// ts-mls days from `native/shared/generated/vectors/mls-legacy.json`.
//
// HOLDS:
//   M0  the loader says the module stands only once it was loaded (a sync
//       caller answers its closed side until then)
//   M1  key packages come in pairs; a private half opens beside its own
//       public package only
//   M2  found, add (commit + Welcome), join, encrypt, read: the text and the
//       sender arrive, epochs move as the commits say
//   M3  a removal: the removed device reads nothing after it and learns it
//       is out (no state comes back for it)
//   M4  a ts-mls group record opens once into a core state and reads the
//       messages it had skipped; a ts-mls bag value joins from its Welcome
//   M5  the house cloud's file key: mls_exporter over the opened record's
//       exporter secret gives what ts-mls gave
//   M6  a state of another house is refused
//
// Runs as:  npx tsx tests/mls-core.smoke.mjs
// Mutant:   tests/mutants/tests/mls-core.smoke.mjs.patch — the loader never
//           marks the module as standing: M0 goes red. (The face's own rules
//           are proven by the core's tests on its source: vectors_mls_legacy,
//           attack_mls_legacy, each with its mutant.)
import { readFileSync } from "node:fs";
import { loadMlsModule, mlsModuleReady } from "../src/app/lib/core/mls-core.ts";

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  XX  ${m}`); } };
const b64 = (u) => Buffer.from(u).toString("base64");
const unb64 = (s) => new Uint8Array(Buffer.from(s, "base64"));
const unhex = (s) => new Uint8Array(Buffer.from(s, "hex"));
const text = (s) => Buffer.from(s, "base64").toString("utf8");
const throws = (f) => { try { f(); return false; } catch { return true; } };

ok(!mlsModuleReady(), "M0 the module does not stand before it is loaded");
const m = await loadMlsModule();
ok(mlsModuleReady(), "M0 … and stands once loaded");
const SPACE = "smoke-haus";

const [a] = JSON.parse(m.mls_key_packages("AL-SM-A", 1));
const [b, b2] = JSON.parse(m.mls_key_packages("AL-SM-B", 2));
const [c] = JSON.parse(m.mls_key_packages("AL-SM-C", 1));
ok(a && b && b2 && c, "M1 key packages come in pairs");
ok(m.mls_key_package_identity(unb64(b.public)) === "AL-SM-B", "M1 a key package names its device");
ok(m.mls_private_open(unb64(b.public), b.private).length > 0, "M1 a private half opens beside its public package");
ok(throws(() => m.mls_private_open(unb64(b2.public), b.private)), "M1 … and beside no other");

const founded = JSON.parse(m.mls_found(unb64(a.private), SPACE));
ok(founded.epoch === 0 && founded.members.join() === "AL-SM-A", "M2 founded: epoch 0, the founder alone");
const added = JSON.parse(m.mls_add(unb64(founded.state), SPACE, JSON.stringify([b.public, c.public])));
ok(added.epoch === 1 && added.welcome && added.commit, "M2 one commit adds two devices, with a Welcome");
const jb = JSON.parse(m.mls_join(unb64(b.private), unb64(added.welcome), SPACE));
const jc = JSON.parse(m.mls_join(unb64(c.private), unb64(added.welcome), SPACE));
ok(jb.members.join() === "AL-SM-A,AL-SM-B,AL-SM-C" && jb.epoch === 1, "M2 the Welcome joins at epoch 1 with all three");
const said = JSON.parse(m.mls_encrypt(unb64(added.state), SPACE, new TextEncoder().encode("Hallo Haus äöü")));
const heard = JSON.parse(m.mls_process(unb64(jb.state), SPACE, unb64(said.message)));
ok(heard.kind === "application" && heard.sender === "AL-SM-A" && text(heard.plaintext) === "Hallo Haus äöü", "M2 the text arrives with its sender");
ok(throws(() => m.mls_process(unb64(heard.after.state), SPACE, unb64(said.message))), "M2 … once");

const removed = JSON.parse(m.mls_remove(unb64(said.state), SPACE, JSON.stringify(["AL-SM-C", "AL-SM-X"])));
ok(removed.removed === 1 && removed.epoch === 2, "M3 the removal takes the device that is in the group");
ok(m.mls_remove(unb64(removed.state), SPACE, JSON.stringify(["AL-SM-X"])) === undefined, "M3 nothing to remove: no commit");
const out = JSON.parse(m.mls_process(unb64(jc.state), SPACE, unb64(removed.commit)));
ok(out.kind === "commit" && out.stillMember === false && out.after === null, "M3 the removed device learns it is out, no state comes back");
const bIn = JSON.parse(m.mls_process(unb64(heard.after.state), SPACE, unb64(removed.commit)));
ok(bIn.stillMember === true && bIn.epoch === 2, "M3 the remaining member moves to epoch 2");
const later = JSON.parse(m.mls_encrypt(unb64(removed.state), SPACE, new TextEncoder().encode("ohne C")));
ok(throws(() => m.mls_process(unb64(jc.state), SPACE, unb64(later.message))), "M3 the removed device reads nothing after it");

const legacy = JSON.parse(readFileSync(new URL("../native/shared/generated/vectors/mls-legacy.json", import.meta.url), "utf8"));
const OLD = "alt-haus";
const opened = JSON.parse(m.mls_group_open(unb64(legacy.records.bob.encodedState), OLD));
ok(opened.legacy === true, "M4 a ts-mls record opens as such");
ok(JSON.parse(m.mls_group_open(unb64(opened.state), OLD)).legacy === false, "M4 … once: what comes out is a core state");
let st = opened.state;
for (const late of legacy.late) {
  const r = JSON.parse(m.mls_process(unb64(st), OLD, unhex(late.hex)));
  ok(r.kind === "application" && text(r.plaintext) === late.text, `M4 a skipped message reads after the switch: ${late.text}`);
  st = r.after.state;
}
const erin = legacy.erin;
const erinPrivate = m.mls_private_open(unhex(erin.keyPackageHex), erin.bagValue);
const erinIn = JSON.parse(m.mls_join(erinPrivate, unhex(erin.welcomeHex), OLD));
ok(erinIn.members.includes("AL-ALT-E"), "M4 a ts-mls bag value joins from its Welcome");

const alice = JSON.parse(m.mls_info(unb64(legacy.records.alice.encodedState), OLD));
const key = m.mls_exporter(unb64(alice.exporterSecret), legacy.cloud.label, unhex(legacy.cloud.contextHex), 32);
ok(Buffer.from(key).toString("hex") === legacy.cloud.keyHex, "M5 the house cloud's file key is the one ts-mls gave");

ok(throws(() => m.mls_group_open(unb64(legacy.records.bob.encodedState), "anderes-haus")), "M6 a record of another house is refused");
ok(throws(() => m.mls_encrypt(unb64(added.state), "anderes-haus", new Uint8Array([1]))), "M6 so is a state");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nmls-core: all checks passed");
