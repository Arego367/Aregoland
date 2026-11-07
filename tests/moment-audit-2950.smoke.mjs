// Smoke for the Circle audit 2950d — moments, attachments, share consent.
//
// Held here:
//   1. A received moment is only filed when it is meant for ME (I am a
//      recipient), comes from someone I know (contact or group member), and
//      has the shape of a moment (text cap, stamps, media kind).
//   2. Hearts and comments: shape checked, and only from someone who belongs to
//      THAT moment (author, recipient, member of its vetted group).
//   3. Outbox: a revoke always waits (also while the post is in flight); a send
//      success clears exactly its own entry (heart on/off); full means the NEW
//      entry is refused, never the oldest pushed out.
//   4. Tombstones: a hard-removed moment does not come back via a late post; a
//      revoke that overtook its post keeps that post out — for the author only.
//   5. Leaving a group also takes moments that only CLAIM it (`groupIdClaimed`).
//   6. A heart for a moment in the cold archive merges there.
//   7. Share consent: "accept" with no handler keeps the share; every ShareKind
//      has its German name in de.json.
//   8. Attachment orphan sweep: only blobs without a live container, only after
//      the grace period.
//
// Runs as:  npx tsx tests/moment-audit-2950.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
const idb = makeIndexedDB();
globalThis.indexedDB = idb.indexedDB;

const setup = () => {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "ICH", displayName: "Ich" }));
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: "MIA", name: "Mia" }]));
};
setup();

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const M = await import("../src/app/lib/moments.ts");
const { readAllArchivedMoments, archiveMoments, readArchivedMoment } = await import("../src/app/lib/moment-archive.ts");
const SC = await import("../src/app/lib/share-consent.ts");
const GA = await import("../src/app/lib/group-attachments.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("  ok:", msg); } else { fail++; console.error("FAIL:", msg); } };

const at = (min) => new Date(Date.now() - 3_600_000 + min * 60_000).toISOString();
const moment = (id, extra = {}) => ({
  id, authorDeviceId: "MIA", authorName: "Mia", text: "Hallo",
  createdAt: at(1), updatedAt: at(1), recipients: [{ deviceId: "ICH", name: "Ich" }], ...extra,
});
const has = (id) => M.loadMoments().some((m) => m.id === id);

// ── 1) Door of a received moment ────────────────────────────────────────────
console.log("── 1) Received moments ──");
ok(await M.applyReceivedMoment(moment("m-ok"), "MIA") === true, "counter-probe: a contact's moment to me is filed");
ok(await M.applyReceivedMoment(moment("m-not-me", { recipients: [{ deviceId: "OTTO", name: "Otto" }] }), "MIA") === false
  && !has("m-not-me"), "a moment I am not a recipient of is dropped");
ok(await M.applyReceivedMoment(moment("m-stranger", { authorDeviceId: "FREMD" }), "FREMD") === false
  && !has("m-stranger"), "a moment from a stranger (no contact, no group member) is dropped");
ok(await M.applyReceivedMoment(moment("m-long", { text: "x".repeat(5_001) }), "MIA") === false, "text over the cap is refused");
ok(await M.applyReceivedMoment(moment("m-stamp", { updatedAt: "kein-datum" }), "MIA") === false, "a moment without a readable stamp is refused");
ok(await M.applyReceivedMoment(moment("m-media", { photo: "data:text/html;base64,AAAA" }), "MIA") === false, "a 'photo' that is no image is refused");
ok(await M.applyReceivedMoment(moment("m-badhearts", { updatedAt: at(2), hearts: [{ deviceId: 5 }, { deviceId: "MIA", name: "Mia", at: at(2), on: true }] }), "MIA") === true
  && (M.loadMoments().find((m) => m.id === "m-badhearts")?.hearts ?? []).length === 1,
  "a misshaped heart riding along falls out, the well-formed one stays");

// ── 2) Hearts and comments ─────────────────────────────────────────────────
console.log("── 2) Hearts and comments ──");
store.set("aregoland_contacts", JSON.stringify([{ deviceId: "MIA", name: "Mia" }, { deviceId: "OTTO", name: "Otto" }]));
const react = (deviceId, extra = {}) => ({ _t: "moment_react", momentId: "m-ok", deviceId, name: deviceId, on: true, at: at(5), ...extra });
ok(M.applyMomentReaction(react("OTTO"), "OTTO") === false, "a heart from someone outside the moment is refused");
ok(M.applyMomentReaction(react("MIA"), "MIA") === true, "counter-probe: the author's heart is taken");
ok(M.applyMomentReaction(react("MIA", { at: "nope" }), "MIA") === false, "a heart without a valid stamp is refused");
ok(M.applyMomentReaction(react("MIA", { on: "yes" }), "MIA") === false, "a heart without on/off is refused");
const comment = (author, extra = {}) => ({ _t: "moment_comment", momentId: "m-ok", comment: { id: `c-${author}`, authorDeviceId: author, authorName: author, text: "Schön", createdAt: at(6), ...extra } });
ok(M.applyMomentComment(comment("OTTO"), "OTTO") === false, "a comment from someone outside the moment is refused");
ok(M.applyMomentComment(comment("MIA", { text: 42 }), "MIA") === false, "a comment with a number as text is refused");
ok(M.applyMomentComment(comment("MIA"), "MIA") === true, "counter-probe: the author's comment is taken");

// ── 3) Outbox ──────────────────────────────────────────────────────────────
console.log("── 3) Outbox ──");
const R = "ICH:room-x"; // 4348c: a pair room of this device (the pot addresses the target)
const post = { kind: "post", momentId: "m-out", moment: moment("m-out", { authorDeviceId: "ICH" }) };
M.addMomentPending(R, post, null);
// The post is in flight (its entry still lies); the person withdraws now.
const revoke = { kind: "revoke", momentId: "m-out", msg: { _t: "moment_revoke", momentId: "m-out", authorDeviceId: "ICH", deletedAt: at(7) } };
ok(M.addMomentPending(R, revoke, null) === true, "the revoke is queued");
ok(M.loadMomentPending(R).some((x) => x.kind === "revoke"), "… and WAITS although the post never got a receipt (in flight)");
M.removeMomentPending(R, post); // the in-flight post's send success arrives
ok(M.loadMomentPending(R).some((x) => x.kind === "revoke"), "the post's send success does not take the revoke with it");
const heartOn = { kind: "react", momentId: "m-h", msg: { _t: "moment_react", momentId: "m-h", deviceId: "ICH", name: "Ich", on: true, at: at(8) } };
const heartOff = { kind: "react", momentId: "m-h", msg: { ...heartOn.msg, on: false, at: at(9) } };
M.addMomentPending(R, heartOn, null);
M.addMomentPending(R, heartOff, null);
M.removeMomentPending(R, heartOn); // "on" went out, "off" waits
ok(M.loadMomentPending(R).some((x) => x.kind === "react" && x.msg.on === false), "heart on/off: the success of 'on' leaves the waiting 'off'");
for (let i = 0; i < 300; i++) {
  if (!M.addMomentPending("ICH:room-cap", { kind: "react", momentId: `m-${i}`, msg: { ...heartOn.msg, momentId: `m-${i}` } }, null)) break;
}
const full = M.loadMomentPending("ICH:room-cap");
ok(full.length === 200 && full[0].momentId === "m-0", "the cap refuses the NEW entry; the oldest stays");

// ── 4) Tombstones ──────────────────────────────────────────────────────────
console.log("── 4) Tombstones ──");
ok(M.applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "m-ok", authorDeviceId: "MIA", deletedAt: at(10) }, "MIA") === true, "the author withdraws her moment");
ok(await M.applyReceivedMoment(moment("m-ok", { updatedAt: at(3) }), "MIA") === false && !has("m-ok"), "a late post from her outbox does not bring it back");
// The revoke overtakes its post.
M.applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "m-early", authorDeviceId: "MIA", deletedAt: at(10) }, "MIA");
ok(await M.applyReceivedMoment(moment("m-early"), "MIA") === false, "a post that arrives AFTER its own revoke stays out");
// Someone else cannot pre-block a moment.
M.applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "m-otto-blocks", authorDeviceId: "OTTO", deletedAt: at(10) }, "OTTO");
ok(await M.applyReceivedMoment(moment("m-otto-blocks"), "MIA") === true, "counter-probe: a revoke by someone else does not block Mia's post");

// ── 4222f) the door names why it refused ───────────────────────────────────
// A report said only „not placed" for a dozen exits; the receipt now follows
// the exit (removed here / not to me = never, the rest = not yet).
console.log("── 4222f) Door exits ──");
{
  const exitOf = async (m, peer) => { let e = null; const r = await M.applyReceivedMoment(m, peer, undefined, undefined, (x) => { e = x; }); return r ? "taken" : e; };
  ok(await exitOf(moment("x-not-me", { recipients: [{ deviceId: "OTTO", name: "Otto" }] }), "MIA") === "notMine", "not addressed to me → notMine");
  ok(await exitOf(moment("x-unbound"), "OTTO") === "unbound", "Mia's moment over Otto's line → unbound");
  ok(await exitOf(moment("x-stranger", { authorDeviceId: "FREMD" }), "FREMD") === "unknownSender", "a stranger outside a vetted group → unknownSender");
  ok(await exitOf(moment("x-long", { text: "x".repeat(5_001) }), "MIA") === "malformed", "over the cap → malformed");
  const tombExit = await exitOf(moment("m-ok", { updatedAt: at(3) }), "MIA");
  ok(tombExit === "tombstoned", `withdrawn here → tombstoned (${tombExit})`);
  const fresh = moment("x-fresh");
  ok(await exitOf(fresh, "MIA") === "taken", "counter-probe: a fresh moment is taken, no exit");
  const againExit = await exitOf(fresh, "MIA");
  ok(againExit === "older", `the same again → older (${againExit})`);
}


// ── 5) Leaving a group takes claimed moments ───────────────────────────────
console.log("── 5) groupIdClaimed ──");
const all = JSON.parse(store.get("aregoland_moments"));
all.unshift({ ...moment("m-claimed"), groupIdClaimed: "g-left" });
store.set("aregoland_moments", JSON.stringify(all));
M.removeGroupMomentsLocal("g-left");
ok(!has("m-claimed"), "a moment that only claims the group goes with it");

// ── 6) Hearts on the cold archive ──────────────────────────────────────────
console.log("── 6) Cold archive ──");
await archiveMoments([moment("m-cold", { updatedAt: at(1) })]);
ok(await M.applyArchivedMomentReaction({ _t: "moment_react", momentId: "m-cold", deviceId: "MIA", name: "Mia", on: true, at: at(11) }, "MIA") === true,
  "a heart for an archived moment is taken");
ok(((await readArchivedMoment("m-cold"))?.hearts ?? []).some((h) => h.deviceId === "MIA"), "… and lies in the cold copy");
ok(await M.applyArchivedMomentReaction({ _t: "moment_react", momentId: "m-cold", deviceId: "OTTO", name: "Otto", on: true, at: at(11) }, "OTTO") === false,
  "… but not from someone outside the moment");
void readAllArchivedMoments;

// ── 6b) 4219: a heart whose moment will never take it here gets its receipt ─
console.log("── 6b) No moment for the heart (4219) ──");
const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
ok(await M.reactionFindsNoMoment("m-cold", daysAgo(30)) === false,
  "an unremoved copy in the archive keeps the heart waiting, however old (its sender may still get bound)");
ok(await M.reactionFindsNoMoment("m-never", daysAgo(1)) === false,
  "no copy yet and the heart is young: it may have overtaken its post — it waits");
ok(await M.reactionFindsNoMoment("m-never", daysAgo(8)) === true,
  "no copy and the heart is older than the sender's deadline: the receipt goes");
ok(await M.reactionFindsNoMoment("m-never", "kein Datum") === false, "a heart without a readable stamp waits (in doubt)");
ok(await M.reactionFindsNoMoment("m-ok", daysAgo(0)) === true,
  "the moment stands on the removal trace (the author's proven withdrawal): the receipt goes at once");
ok(await M.reactionFindsNoMoment("m-early", daysAgo(0)) === false,
  "counter-probe: a trace that only names an author (revoke before post) is a claim — a young heart still waits");
await archiveMoments([moment("m-cold-removed", { updatedAt: at(2), removedBy: { name: "Mia", at: at(3) } })]);
ok(await M.reactionFindsNoMoment("m-cold-removed", daysAgo(0)) === true,
  "the archived copy carries the removal line: nothing takes the heart, the receipt goes");
ok(M.REACTION_WAITS_FOR_MOMENT_MS === 7 * 86_400_000,
  "the wait is the sender's own seven-day deadline");

// ── 7) Share consent ───────────────────────────────────────────────────────
console.log("── 7) Share consent ──");
setup();
store.set("aregoland_pending_shares", JSON.stringify([{
  id: "shopping_list:L1", kind: "shopping_list", objectId: "L1", fromDeviceId: "MIA", fromName: "Mia",
  title: "Einkauf", receivedAt: Date.now(), payload: { x: 1 },
}]));
ok(SC.acceptPendingShare("shopping_list:L1") === false && !!SC.getPendingShare("shopping_list:L1"),
  "accept with no handler registered keeps the share instead of dropping it");
let applied = 0;
SC.registerShareHandler("shopping_list", { isKnown: () => false, apply: () => { applied++; } });
ok(SC.acceptPendingShare("shopping_list:L1") === true && applied === 1 && !SC.getPendingShare("shopping_list:L1"),
  "counter-probe: with the handler, accept applies and clears");
const src = readFileSync(new URL("../src/app/lib/share-consent.ts", import.meta.url), "utf8");
const union = src.match(/export type ShareKind =([\s\S]*?);/)?.[1] ?? "";
const kinds = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
ok(kinds.length >= 10, `ShareKind read from the source (${kinds.join(", ")})`);
const missing = kinds.filter((k) => typeof de.shareConsent?.[`kind_${k}`] !== "string" || !de.shareConsent[`kind_${k}`].trim());
ok(missing.length === 0, `every ShareKind has shareConsent.kind_<kind> in de.json (missing: ${missing.join(", ") || "none"})`);

// ── 8) Attachment orphan sweep ─────────────────────────────────────────────
console.log("── 8) Attachment orphans ──");
idb.reset();
const blob = (groupId, scope) => ({ dataUrl: "data:image/jpeg;base64,AAAA", mime: "image/jpeg", groupId, ...(scope ? { scope } : {}) });
await GA.putAttachment("att-00000000000000000001", blob("g-live"));
await GA.putAttachment("att-00000000000000000002", blob("g-gone"));
await GA.putAttachment("att-00000000000000000003", blob("t-gone", "task"));
const live = (id, scope) => (scope === "task" ? false : id === "g-live");
const t0 = Date.now();
ok((await GA.sweepOrphanedAttachments(live, t0)).length === 0, "first sight: nothing is deleted (grace period)");
ok((await GA.sweepOrphanedAttachments(live, t0 + 13 * 86_400_000)).length === 0, "still inside the grace period: nothing deleted");
const gone = await GA.sweepOrphanedAttachments(live, t0 + 15 * 86_400_000);
ok(gone.length === 2 && !gone.includes("att-00000000000000000001"), `after the grace period only the orphans fall (${gone.join(", ")})`);
ok(await GA.hasAttachment("att-00000000000000000001"), "the blob of a live group stays");
ok(!(await GA.hasAttachment("att-00000000000000000002")), "the blob of a gone group is deleted");
const throwing = () => { throw new Error("cannot read"); };
await GA.putAttachment("att-00000000000000000004", blob("g-x"));
ok((await GA.sweepOrphanedAttachments(throwing, t0 + 99 * 86_400_000)).length === 0 && await GA.hasAttachment("att-00000000000000000004"),
  "a container check that throws deletes nothing");

console.log(`\n${fail === 0 ? "✓" : "✗"} ${pass} checks passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
