// Smoke for the lander's return of 2950 (2950x, card 11 Circle 11.48).
//
// The 2950 audit bundle lost data from legitimate peers in five places. The
// first (a vote or claim that overtook its poll or list) and the fifth (a
// successor missing from the roster) are driven in `group-area-sync.smoke.mjs`
// and `group-owner-succession.smoke.mjs`. This file holds the other three:
//
//   (1) OLD OFFER   — a share offer parked by an app before 2950 carries no
//                     `senderDeviceId`; „Annehmen" must not throw it away. The
//                     gate hands the parked share to `apply`, and the Circle
//                     handlers fall back to its line-checked `fromDeviceId`.
//   (2) OLD YES     — a guardian yes without a roster (or for a shortened one)
//                     makes the child ask its guardian again, once per roster —
//                     instead of waiting for good.
//   (3) FULL OUTBOX — every Circle `park` returns what its outbox said, so a
//                     post refused by the cap is not reported as waiting.
//
// Runs as:  npx tsx tests/circle-landing-2950x.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const src = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// ── (1) OLD OFFER ───────────────────────────────────────────────────────────
{
  const share = await import("../src/app/lib/share-consent.ts");
  const seen = [];
  share.registerShareHandler("poll", {
    isKnown: () => false,
    apply: (payload, parked) => { seen.push({ payload, from: parked?.fromDeviceId }); },
  });
  const old = {
    id: "poll:p-old", kind: "poll", objectId: "p-old", fromDeviceId: "AL-EVA", fromName: "Eva",
    title: "Grillen?", receivedAt: Date.now(), payload: { poll: { id: "p-old", groupId: "g1" } },
  };
  store.set("aregoland_pending_shares", JSON.stringify([old]));
  ok(share.acceptPendingShare("poll:p-old") === true, "(1) accepting an old offer goes through");
  ok(seen.length === 1 && seen[0].from === "AL-EVA", "(1) apply gets the parked share — its line-checked sender stands in");

  const hook = src("../src/app/hooks/use-p2p-handlers.ts");
  for (const [kind, call] of [
    ["bring_list", "applyReceivedBringList(d.list, d.senderDeviceId || oldOfferSender(share.fromDeviceId, d.list?.createdBy, d.list?.groupId, isBringSenderMember))"],
    ["poll", "applyReceivedPoll(d.poll, d.senderDeviceId || oldOfferSender(share.fromDeviceId, d.poll?.createdBy, d.poll?.groupId, isPollSenderMember))"],
    ["timetable", "applyReceivedTimetablePlan(d.plan, d.senderDeviceId || oldOfferSender(share.fromDeviceId, d.plan?.createdBy, d.plan?.groupId, isTimetableSenderMember))"],
  ]) ok(hook.includes(call), `(1) ${kind}: an offer without senderDeviceId falls back to the share's sender, or its creator when that is a member`);
  // 2950ah: the fallback itself — a re-park kept the FIRST sender and the LATEST payload.
  const at = hook.indexOf("function oldOfferSender(");
  const fn = hook.slice(at, hook.indexOf("\n}\n", at) + 2);
  const oldOfferSender = new Function("return " + fn.replace(/: string|: unknown|: \(groupId: string, deviceId: string\) => boolean/g, "").replace(/\): \w+ \{/, ") {"))();
  const members = (g, d) => g === "g1" && ["AL-CREATOR", "AL-VOTER"].includes(d);
  ok(oldOfferSender("AL-VOTER", "AL-CREATOR", "g1", members) === "AL-CREATOR", "(1) a voter's old offer replaced by the creator's poll is applied as the creator's");
  ok(oldOfferSender("AL-VOTER", "AL-STRANGER", "g1", members) === "AL-VOTER", "(1) a creator who is no member does not stand in");
  ok(oldOfferSender("AL-CREATOR", "AL-CREATOR", "g1", members) === "AL-CREATOR", "(1) the creator's own offer keeps its sender");
  ok(/const sender = typeof it\.senderDeviceId === "string" && it\.senderDeviceId \? it\.senderDeviceId : share\.fromDeviceId;/.test(hook),
    "(1) cost: an item without a sender falls back to the share's sender");
  // An apply call, not a log line (3509ao logs `shortId(String(msg.senderDeviceId ?? ''))`).
  ok(!/apply\w*\([^;\n]*senderDeviceId \?\? ''\)/.test(hook), "(1) no Circle apply passes an empty sender any more");
}

// ── (2) OLD YES ─────────────────────────────────────────────────────────────
{
  const child = src("../src/app/hooks/use-child-actions.ts");
  const at = child.indexOf("const rosterDigest = typeof msg.roster_digest === 'string' ? msg.roster_digest : null;");
  const branch = child.slice(at, child.indexOf("recordVerifiedGuardianAction(parentId, 'group_join_approval'", at));
  ok(at > 0 && /if \(!rosterDigest\) \{[\s\S]*groupJoinApprovalSignedData\(identity\.deviceId, groupId, '', timestamp\)[\s\S]*reaskGuardianForHeldInvitation\(groupId, identity\.deviceId\)/.test(branch),
    "(2) a genuinely signed yes without a roster asks the guardian again");
  const other = branch.indexOf("'other_list'");
  ok(other > 0 && branch.lastIndexOf("reaskGuardianForHeldInvitation(groupId, identity.deviceId)", other) > branch.indexOf("heldInvitationRosterDigest(held, identity.deviceId) !== rosterDigest"),
    "(2) a yes for another (shortened) roster asks again too");
  // 4012e: the re-ask runs on the core (`invitation_apply.rs`, `reask`); the
  // vectors `circle-invitation-apply.json` hold its behaviour equal to the web's.
  const core = src("../core/src/cards/house/invitation_apply.rs");
  const fn = core.slice(core.indexOf("fn reask("), core.indexOf("fn apply("));
  ok(/if same\(dot\(h, "reaskedFor"\)\?\.as_ref\(\), digest\.as_ref\(\)\) \{\s*return Ok\(Some\(Jv::Bool\(false\)\)\);/.test(fn), "(2) once per roster — a redelivered old yes does not ask again");
  ok(/put\(&mut req, "rosterDigest", digest\.clone\(\)\);/.test(fn) && /put\(&mut next, "reaskedFor", digest\);/.test(fn), "(2) the new question names the held roster and is remembered");
}

// ── (3) FULL OUTBOX ─────────────────────────────────────────────────────────
{
  const outbox = src("../src/app/hooks/use-calendar-sync-outbox.ts");
  const swallowed = outbox.match(/park: \(t, ack\) => \{ add(Moment|Pinboard|Bring|Poll|Timetable|Cost|Budget)Pending\(/g) ?? [];
  ok(swallowed.length === 0, `(3) no Circle park drops what its outbox said (${swallowed.length} left)`);
  const returned = outbox.match(/park: \(t, ack\) => add(Moment|Pinboard|Bring|Poll|Timetable|Cost|Budget)Pending\(/g) ?? [];
  ok(returned.length === 10, `(3) all ten Circle parks return the outbox's answer (${returned.length})`);
  const pipeline = src("../src/app/lib/delivery-pipeline.ts");
  // The second argument is the receipt id the entry is parked with (2912x); since 4454af the
  // core's door names it in its `park` step, and the driver answers „not parked" for `false`.
  ok(/answer = \(await wire\.park\?\.\(of\(s\.target\), s\.ack\)\) !== false;/.test(pipeline), "(3) the pipeline counts `false` as not parked");
}

console.log(`circle-landing-2950x: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
