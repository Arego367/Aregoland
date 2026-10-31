// 4115t: whom an assigned Kreis item goes to, and whose view decides my name on it.
// Runs as: npx tsx tests/item-audience.smoke.mjs
import assert from "node:assert/strict";
const { audienceRecipients, audienceOf } = await import("../src/app/lib/item-audience.ts");
const { groupAudience } = await import("../src/app/lib/own-name-gate.ts");

let n = 0;
const ok = (name, cond) => { assert.ok(cond, name); n++; console.log("ok -", name); };

ok("no audience: all group devices", audienceRecipients(["a", "b", "c"], undefined).join() === "a,b,c");
ok("empty audience counts as none", audienceRecipients(["a", "b"], []).join() === "a,b");
ok("audience narrows the group devices", audienceRecipients(["a", "b", "c"], ["a", "c", "x"]).join() === "a,c");
ok("an audience id the group does not prove is not sent to", !audienceRecipients(["a"], ["x"]).includes("x"));

const devs = { anna: ["anna", "anna-2"], bene: ["bene"], caro: ["caro"] };
const of = (m) => devs[m] ?? [];
const members = ["anna", "bene", "caro"];
ok("everybody chosen: no audience (the whole group)", audienceOf(members, new Set(members), of, ["me"]) === undefined);
const two = audienceOf(members, new Set(["anna", "bene"]), of, ["me", ""]);
ok("chosen people with their devices and me as author", two.join() === "me,anna,anna-2,bene");
ok("a person chosen through one of their devices counts", audienceOf(members, new Set(["anna-2"]), of, ["me"]).includes("anna"));
ok("nobody else chosen: only me", audienceOf(members, new Set([]), of, ["me"]).join() === "me");

ok("gate without audience: all members decide", groupAudience(["anna", "caro"], ["anna", "caro"]).join() === "anna,caro");
ok("gate with audience: only its members decide", groupAudience(["anna", "caro"], ["anna"], ["me", "anna"]).join() === "anna");
ok("gate with audience, members unknown: its recipients", groupAudience([], ["anna", "caro"], ["anna"]).join() === "anna");
console.log(`item-audience: ${n} checks green`);
