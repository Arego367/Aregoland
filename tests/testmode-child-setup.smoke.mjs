// 3964i — family.child-setup: the server child (skript-kind) becomes
// elternteil's child below 12 (card 2 2.5.3a, P152's child), on the tester's
// order only:
//   1. the child-link text has one exact form, `[Testlauf-Kind] <nonce> AG1k:…`,
//      and only that whole message is one (no code inside other text);
//   2. the scenario runs on order only, in the catalog and the core's table
//      in the same place, under the category „family";
//   3. it walks the guardian's way: ticket in its own stamped code, the
//      child's request through the receive gate, the guardian's own yes, the
//      level 6 the guardian sets — and names a child at 12 instead of trying;
//      a child linked below 12 passes without anything issued or sent again;
//      a request that never came names the code for `server-child.mjs link`;
//      5735: a child that is no contact (a fresh one, at 0) is not a stop —
//      the run ends at once naming the code, the next run takes the waiting
//      request without a new ticket, and it ends on the child as contact;
//   4. the child's partner half asks to be linked as „Verknüpfen" does, only
//      on its sender's own code, and not again once linked;
//   5. the setup drive leaves the server child at 0, as a child begins (5735).
//
// Counter-check (tests/mutants/tests/testmode-child-setup.smoke.mjs.patch):
// the text's form loses its start anchor → 1 goes red.
//
// Runs as:  npx tsx tests/testmode-child-setup.smoke.mjs

import { readFileSync } from "node:fs";

globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: () => null, get length() { return store.size; } };
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// 1
const { childLinkText, readChildLinkText } = await import("../src/app/lib/testmode/child-link-partner.ts");
const code = "AG1k:0a1b2c3d4e5f6a7b.0a1b2c3d4e5f";
const text = childLinkText("abcd1234", code);
ok("the text is written in its form", text === `[Testlauf-Kind] abcd1234 ${code}`);
ok("and read back", JSON.stringify(readChildLinkText(`  ${text} `)) === JSON.stringify({ nonce: "abcd1234", code }));
ok("only the whole message is one", readChildLinkText(`Hallo ${text}`) === null && readChildLinkText(`${text} danke`) === null);
ok("a broken nonce or code is none", readChildLinkText(`[Testlauf-Kind] abc ${code}`) === null && readChildLinkText("[Testlauf-Kind] abcd1234 AG1s:0a1b2c3d4e5f") === null);

// 2
const cat = read("src/app/lib/testmode/catalog.ts");
const table = read("core/src/testmode/table.rs");
ok("on order only, in the catalog after house.call-questions", /id: 'family\.child-setup',\s*onOrder: true,/.test(cat) && /houseCallQuestions,\s*familyChildSetup,/.test(cat));
ok("its row follows house.call-questions in the core's table, category family",
  /row\("house\.call-questions"[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*row\("family\.child-setup", "family", &\["partner"\]/.test(table));
ok("„family“ is a category of the core and the web", /"location", "family"\]/.test(read("core/src/testmode/rules.rs")) && /'location',\s*\/\/[^\n]*\n\s*'family',/.test(read("src/app/lib/testmode/scenarios.ts")));

// 3
const body = cat.slice(cat.indexOf("const familyChildSetup = scenarioOf("), cat.indexOf("const houseFamily = scenarioOf("));
ok("the ticket goes into this device's own stamped code", /issueChildLinkTicket\(\)/.test(body) && /createChildLinkPayload\(identity, issued\.ticket\)/.test(body) && /if \(!issued\.stored\) throw/.test(body));
ok("the child's request comes through the receive gate, the guardian confirms himself", /loadIncomingChildLinkRequests\(\)\.find\(\(r\) => r\.childId === child\.deviceId\)/.test(body) && /confirmChildLinkRequest\(identity, req\)/.test(body));
ok("the guardian sets 6 the way FamilyTab does", /sendGuardianSettingToChildDevices\(identity, group\.map\(\(r\) => r\.child_id\), 'fsk', 'update',/.test(body) && /CHILD_SETUP_LEVEL = 6/.test(cat));
ok("a child at 12 is named, not tried", /if \(level >= 12\) throw new Error/.test(body));
ok("a child already linked passes: no ticket, no request, no confirm", /if \(linkedBefore \|\| waiting\(\)\) return;/.test(body) && /if \(linkedBefore\) return null;/.test(body) && /if \(!req\) return;/.test(body));
ok("a request that never came names the code for the hand", /server-child\.mjs link \$\{code\}/.test(body));
ok("5735: the partner step needs no contact; a child that is none ends the run at once with the code",
  !/isContact\(p\.deviceId\)/.test(body) && /if \(!isContact\(child\.deviceId\)\) \{\s*throw new Error\([^\n]*server-child\.mjs link \$\{code\}/.test(body));
ok("5735: a waiting request is taken without a new ticket or text", /if \(linkedBefore \|\| waiting\(\)\) return;/.test(body) && /if \(waiting\(\)\) return waiting\(\);/.test(body));
ok("5735: it ends on the child as contact here (the link's family cards)", /await pollFor\(async \(\) => isContact\(child\.deviceId\), CHILD_CONTACT_WAIT_MS, ctx\.signal\)/.test(body));
ok("it ends on isMyChild, below 12", /isMyChild\(child\.deviceId\)/.test(body) && /isLinkedChildSelfDetermined\(child\.deviceId\)/.test(body));

// 4
const partner = read("src/app/lib/testmode/child-link-partner.ts");
const half = read("src/app/lib/testmode/partner-half.ts");
ok("the partner half hands the text on", /const link = readChildLinkText\(m\.text\);/.test(half) && /await linkOnCode\(peer, link\.nonce, link\.code\)/.test(half));
ok("it asks as „Verknüpfen“ does, only on its sender's own code", /requestGuardianLink\(getTestBridge\(\)\.identity, read\.parentId, read\.ticket\)/.test(partner) && /if \(read\.parentId !== peer\)/.test(partner));
ok("not again once linked", /if \(getVerwalter\(\)\.includes\(peer\)\) return sendText\(peer, receiptText\(nonce\)\);/.test(partner));

// 5
const { roleLevel } = await import("../src/app/lib/testmode/setup-drive.ts");
ok("the setup drive leaves the server child at 0 (no level picked, 5685)", roleLevel("skript-kind") === null);

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
