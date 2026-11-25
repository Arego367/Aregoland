// 2943cz — what a guardian releases reaches the child complete.
//
// THE FINDING (tester, dev, 06.10.2026). A stranger B wrote to child C (FSK 6)
// from a shared group. C saw nothing (right), guardian A got the request as
// „Unbekannt", and after A's „Annehmen" C's list showed B as an anonymous
// „Unbekannt" row with „Blockieren" — although C's own group roster knows B's
// name. Two holes:
//   1. The message and call paths forwarded the request WITHOUT B's key, and
//      the child saves an approved contact only with its key.
//   2. They froze the placeholder „Unbekannt" as B's name (0.1.60: a
//      placeholder in a record can never be resolved again).
//
// DRIVEN, not read: the real `routeStrangerForChildLock` (app-helpers.ts) runs
// with stand-ins for its sources; checked is what it hands to
// `forwardStrangerRequestToGuardians`. The child side is checked in its source:
// an approval without a key falls back to the self-certified learned key.
//
// Run: npx tsx tests/stranger-release-complete.smoke.mjs

import { readFileSync } from "node:fs";
import { cut, drive } from "./harness/source-reader.mjs";

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`✓ ${label}`);
  else { failed++; console.error(`✗ ${label}`); }
};

const B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const KEY = { kty: "EC", crv: "P-256", x: "x", y: "y" };
const fn = cut("src/app/lib/app-helpers.ts", "routeStrangerForChildLock").text;
ok(!!fn, "setup: routeStrangerForChildLock found");

// 4931c: the routing is the core's (card App part `names`); the cut function
// asks it through `namesAsk` and reads its facts through `deviceFacts` —
// here the real core with the stand-ins as the stores' facts.
const { CoreCard, queryCard } = await import("../src/app/lib/core/app-core.ts");
const helpers = cut("src/app/lib/app-helpers.ts", "namesAsk").text;
const namesAsk = drive(helpers, { CoreCard, queryCard, NAMES_MAX_ROUNDS: 10 }, { strict: true }).value;

function run({ senderName, publicKeyJwk, known = null, roster = null, learnedName = null, learnedKey = KEY, screened = true, strangersOff = false }) {
  const sent = [];
  const facts = {
    nick: null, child: null, contact: known ? { displayName: known } : null, shared: null, chat: [],
    roster, learned: learnedName, screened, strangersOff,
  };
  const route = drive(fn, {
    namesAsk,
    deviceFacts: () => (fact) => facts[fact],
    unknownLabel: () => "Unbekannt",
    forwardStrangerRequestToGuardians: (req) => sent.push(req),
    getLearnedIdentityKey: () => learnedKey,
  }, { strict: true }).value;
  const routed = route({ senderId: B, senderName, myId: "c", request: { kind: "message", preview: "Hallo" }, publicKeyJwk });
  return { routed, req: sent[0] };
}

{
  const { routed, req } = run({ senderName: "Unbekannt", roster: "Prüf-B" });
  ok(routed === true, "below 12 the stranger goes to the guardians");
  ok(req?.fromPublicKeyJwk === KEY, "1) no key handed in → the learned (self-certified) key travels");
  ok(req?.fromDisplayName === "Prüf-B", "2) the placeholder is no name → the group roster's name travels");
}
{
  // 3404i: the guardian switched „Nachrichten von Unbekannten" off — intercepted
  // (the caller acknowledges it as never filed), and nothing goes to the guardians.
  const { routed, req } = run({ senderName: "Unbekannt", roster: "Prüf-B", strangersOff: true });
  ok(routed === true && req === undefined, "3404i switch off → intercepted, nothing forwarded");
}
{
  const { req } = run({ senderName: "Unbekannt", known: "Bea" , roster: "Prüf-B" });
  ok(req?.fromDisplayName === "Bea", "a name this device knows wins over the roster");
}
{
  const { req } = run({ senderName: "Unbekannt", learnedKey: null });
  ok(req?.fromDisplayName === "", "nothing known → no name (never the frozen placeholder)");
  ok(req?.fromPublicKeyJwk === undefined, "…and no key is invented");
}
{
  const own = { kty: "EC", crv: "P-256", x: "own", y: "own" };
  const { req } = run({ senderName: "Bernd", publicKeyJwk: own });
  ok(req?.fromDisplayName === "Bernd" && req?.fromPublicKeyJwk === own, "counter-probe: a real name and key handed in stay as they are");
}
{
  const { routed, req } = run({ senderName: "Bernd", screened: false });
  ok(routed === false && !req, "counter-probe: from 12 nothing is forwarded (2943ai)");
}

const child = readFileSync(new URL("../src/app/hooks/use-child-actions.ts", import.meta.url), "utf8");
ok(/contact_public_key_jwk as JsonWebKey : getLearnedIdentityKey\(contactId\)/.test(child),
  "child side: an approval without a key falls back to the learned key (then checked self-certifying)");
ok(/if \(!displayName\) displayName = resolveKnownSenderName\(contactId, \{ withLocalNickname: false \}\) \?\? groupRosterNameOf\(contactId\)/.test(child),
  "child side: no name in the approval → what the device knows, the roster included");

console.log(failed ? `\n${failed} rot.` : "\nAlles grün.");
process.exit(failed ? 1 : 0);
