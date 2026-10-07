// 2702 — Wünsche records on the house-sync receive path, the REAL modules.
//
// What is held here (protocol 2702ac):
//   • A record counts only with a valid account-key signature over the WHOLE
//     record — a changed text, a copied signature, a far-future stamp: refused.
//   • The house comes from the envelope; the sender must be a member there.
//     A snapshot may carry OTHER people's records (checked against their own
//     signer, not against whoever delivered them).
//   • Author/voter/moderator is the signer's member: nobody writes in someone
//     else's name; a wish, sub-point, comment never changes after sending.
//   • One ballot per person: the newest stamp wins; votes taken back vanish.
//   • Verdicts and hides only from the founder or „Wünsche moderieren“ (its own
//     role right — „Sperren und bannen“ alone is not enough), and
//     never without a reason.
//   • Own writes: refused while the house has the feature off.
//
// Run:  npx tsx tests/space-wishes.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.indexedDB = undefined;
// Answer notices are counted here (postAppNotification needs the browser's Notification).
const notices = [];
globalThis.Notification = class { constructor(title, opts) { notices.push({ title, ...opts }); } static permission = "granted"; };
// Sending is not under test here (no session, no network): its failure lines would only bury the result.
for (const level of ["error", "warn"]) {
  const real = console[level];
  console[level] = (...a) => { if (!String(a[0] ?? "").startsWith("[space-sync]")) real(...a); };
}

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createWishWriteProof } = await import("../src/app/lib/space-wishes-signature.ts");
const {
  applyIncomingSpaceWishes, readWishRecords, isSpaceWishesMessage, buildWishSnapshots,
  postWish, castWishVote, setWishVerdicts, ballotId, verdictId, hideId, spaceHasWishes,
} = await import("../src/app/lib/space-wishes.ts");
const { featureHasContent, loadSpaces } = await import("../src/app/lib/spaces-domain.ts");
const {
  buildWishViews, sortWishes, filterWishes, wishPage, similarWishes, disputedScore, WISH_PAGE_SIZE,
} = await import("../src/app/lib/space-wishes-list.ts");
const {
  verdictAudience, readWishRules, setWishRules, rulesId, decisionId, mayHoldWishRecord,
  reportWishItem, decideWishReport, revokeWishPoints,
  lockId, lockNoteId, activeWishLock, setWishLock, liftWishLock, ownWishLockNotice,
} = await import("../src/app/lib/space-wishes.ts");
const { personWishPoints, previewWishDecision, wishReportQueue } = await import("../src/app/lib/space-wishes-moderation.ts");
const { WISH_RULE_DEFAULTS, lockDaysFor, banSuggested, pointsFor, wishRulesAreValid, sameWishRules } = await import("../src/app/lib/space-wishes-rules.ts");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

async function makeIdentity() {
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

async function actAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();
const mod = await makeIdentity();      // custom role with „Wünsche moderieren"
const anna = await makeIdentity();
const ben = await makeIdentity();
const me = await makeIdentity();       // the receiving device
const stranger = await makeIdentity();

const SPACE = "space-2702";
const OTHER = "space-other";
const member = (id, role) => ({ deviceId: id.deviceId, displayName: role, role, roles: [role], joinedAt: "2026-01-01T00:00:00.000Z" });
function seedSpaces(wishesOn = true) {
  store.set("aregoland_spaces", JSON.stringify([
    {
      id: SPACE, name: "Verein", founderId: founder.deviceId, createdAt: "2026-01-01T00:00:00.000Z",
      members: [member(founder, "founder"), member(mod, "moderator"), member(anna, "member"), member(ben, "member"), member(me, "member")],
      customRoles: [{ id: "r1", name: "moderator", color: "blue", permissions: { moderateWishes: true } },
        { id: "r2", name: "member", color: "grey", permissions: { moderateBlocks: true, moderateWishes: false } }],
      channels: [], rooms: [],
      features: { channels: false, rooms: false, tasks: false, events: false, news: false, timetable: false, absence: false, customRoles: true, fsk: true, publicVisibility: false, wishes: wishesOn },
    },
    {
      id: OTHER, name: "Andere", founderId: stranger.deviceId, createdAt: "2026-01-01T00:00:00.000Z",
      members: [member(stranger, "founder"), member(me, "member")], channels: [], rooms: [],
    },
  ]));
}
seedSpaces();

const iso = (ms) => new Date(ms).toISOString();
const T = Date.now() - 60_000;

/** A record signed by `id`. */
async function signed(id, kind, record) {
  await actAs(id);
  const proof = await createWishWriteProof(kind, record);
  if (!proof) throw new Error(`no proof for ${kind}`);
  return { ...record, writeProof: proof };
}
function clearWishes() { for (const k of [...store.keys()]) if (k.startsWith("aregoland_space_wish")) store.delete(k); }
const add = (kind, record) => ({ kind: "space-wishes", op: "add", space_id: record.spaceId, record_kind: kind, record, ts: iso(Date.now()) });
const env = (from, spaceId = SPACE) => ({ spaceId, senderDeviceId: from.deviceId });
async function receive(msg, from, spaceId) { await actAs(me); await applyIncomingSpaceWishes(msg, env(from, spaceId)); }

const wish = (author, id = "w1", text = "Zweites Training am Donnerstag") =>
  ({ id, spaceId: SPACE, text, category: "Training", authorId: author.deviceId, createdAt: iso(T), updatedAt: iso(T) });

console.log("\n── Message and envelope ──");
{
  clearWishes();
  const w = await signed(anna, "wish", wish(anna));
  ok(isSpaceWishesMessage(add("wish", w)), "a space-wishes message is recognised");
  ok(!isSpaceWishesMessage({ kind: "space-cloud-index" }), "another kind is not");
  await receive(add("wish", w), stranger);
  ok(readWishRecords("wish", SPACE).length === 0, "sender is no member of the house → nothing stored");
  await receive({ ...add("wish", w), space_id: OTHER }, anna, SPACE);
  ok(readWishRecords("wish", SPACE).length === 0, "message names another house than the envelope → nothing");
  await receive(add("wish", w), ben);
  ok(readWishRecords("wish", SPACE).length === 1, "Anna's signed wish delivered by Ben → stored (checked against its signer)");
  ok(spaceHasWishes(SPACE) && featureHasContent(loadSpaces().find((s) => s.id === SPACE), "wishes"),
    "the switch-off question sees the content (6.61)");
}

console.log("\n── Signature binds the whole record ──");
{
  clearWishes();
  const w = await signed(anna, "wish", wish(anna));
  await receive(add("wish", { ...w, text: "Etwas anderes" }), anna);
  ok(readWishRecords("wish", SPACE).length === 0, "text changed after signing → refused");
  const { writeProof: _p, ...bare } = w;
  await receive(add("wish", bare), anna);
  ok(readWishRecords("wish", SPACE).length === 0, "no signature → refused");
  const future = await signed(anna, "wish", { ...wish(anna, "wf"), updatedAt: iso(Date.now() + 3_600_000) });
  await receive(add("wish", future), anna);
  ok(readWishRecords("wish", SPACE).length === 0, "stamp an hour in the future → refused");
  const asBen = await signed(anna, "wish", wish(ben, "w2"));
  await receive(add("wish", asBen), anna);
  ok(readWishRecords("wish", SPACE).length === 0, "Anna signs a wish in Ben's name → refused");
}

console.log("\n── Write-once ──");
{
  clearWishes();
  await receive(add("wish", await signed(anna, "wish", wish(anna))), anna);
  const later = await signed(anna, "wish", { ...wish(anna, "w1", "Geändert"), updatedAt: iso(T + 10_000) });
  await receive(add("wish", later), anna);
  ok(readWishRecords("wish", SPACE)[0]?.text === "Zweites Training am Donnerstag", "a wish is never changed, not even by its author");
  const point = { id: "p1", spaceId: SPACE, wishId: "w1", text: "Von 17 bis 18:30 Uhr", authorId: ben.deviceId, createdAt: iso(T), updatedAt: iso(T) };
  await receive(add("point", await signed(ben, "point", point)), ben);
  await receive(add("point", await signed(ben, "point", { ...point, text: "Anders", updatedAt: iso(T + 5_000) })), ben);
  ok(readWishRecords("point", SPACE).length === 1 && readWishRecords("point", SPACE)[0].text === "Von 17 bis 18:30 Uhr",
    "a sub-point is never changed");
  const comment = { id: "c1", spaceId: SPACE, wishId: "w1", text: "Halle ist frei.", authorId: anna.deviceId, createdAt: iso(T), updatedAt: iso(T) };
  await receive(add("comment", await signed(anna, "comment", comment)), anna);
  ok(readWishRecords("comment", SPACE).length === 1, "a comment by its author is stored");
}

console.log("\n── One ballot per person ──");
{
  clearWishes();
  const b1 = { id: ballotId(anna.deviceId), spaceId: SPACE, voterId: anna.deviceId, votes: { w1: "ja", p1: "nein" }, updatedAt: iso(T) };
  await receive(add("ballot", await signed(anna, "ballot", b1)), anna);
  ok(readWishRecords("ballot", SPACE)[0]?.votes.w1 === "ja", "Anna's ballot is stored");
  const b2 = { ...b1, votes: { w1: "nein" }, updatedAt: iso(T + 1_000) };
  await receive(add("ballot", await signed(anna, "ballot", b2)), anna);
  const now = readWishRecords("ballot", SPACE);
  ok(now.length === 1 && now[0].votes.w1 === "nein" && !("p1" in now[0].votes), "newer ballot replaces: vote changed, vote taken back");
  await receive(add("ballot", await signed(anna, "ballot", { ...b1, updatedAt: iso(T + 500) })), anna);
  ok(readWishRecords("ballot", SPACE)[0].votes.w1 === "nein", "an older ballot arriving late does not win");
  const forged = { id: ballotId(ben.deviceId), spaceId: SPACE, voterId: ben.deviceId, votes: { w1: "ja" }, updatedAt: iso(T) };
  await receive(add("ballot", await signed(anna, "ballot", forged)), anna);
  ok(readWishRecords("ballot", SPACE).length === 1, "Anna writes Ben's ballot → refused");
  const badId = { ...b1, id: "ballot:someone-else", updatedAt: iso(T + 2_000) };
  await receive(add("ballot", await signed(anna, "ballot", badId)), anna);
  ok(readWishRecords("ballot", SPACE).length === 1, "a ballot whose id is not its voter's → refused");
  const badVote = { ...b1, votes: { w1: "vielleicht" }, updatedAt: iso(T + 3_000) };
  await receive(add("ballot", await signed(anna, "ballot", badVote)), anna);
  ok(readWishRecords("ballot", SPACE)[0].votes.w1 === "nein", "a vote other than ja/egal/nein → refused");
  const egalVote = { ...b1, votes: { w1: "egal", p1: "ja" }, updatedAt: iso(T + 4_000) };
  await receive(add("ballot", await signed(anna, "ballot", egalVote)), anna);
  ok(readWishRecords("ballot", SPACE)[0].votes.w1 === "egal", "„egal“ is a vote like ja/nein (2702dl; a dev ballot with it inside `votes` is still read)");
  const egalList = { ...b1, votes: { p1: "ja" }, egal: ["w1"], updatedAt: iso(T + 5_000) };
  await receive(add("ballot", await signed(anna, "ballot", egalList)), anna);
  ok(readWishRecords("ballot", SPACE)[0].egal?.[0] === "w1", "„egal“ in the ballot's `egal` list is taken (3004)");
  const both = { ...b1, votes: { w1: "ja" }, egal: ["w1"], updatedAt: iso(T + 6_000) };
  await receive(add("ballot", await signed(anna, "ballot", both)), anna);
  const twice = { ...b1, votes: {}, egal: ["w1", "w1"], updatedAt: iso(T + 7_000) };
  await receive(add("ballot", await signed(anna, "ballot", twice)), anna);
  ok(readWishRecords("ballot", SPACE)[0].updatedAt === iso(T + 5_000), "an item in `votes` and `egal`, or twice in `egal` → refused (one vote per item)");
}

console.log("\n── Verdicts and hides ──");
{
  clearWishes();
  const v = (by, status, reason, at = T) =>
    ({ id: verdictId("w1"), spaceId: SPACE, itemId: "w1", itemKind: "wish", status, reason, byId: by.deviceId, updatedAt: iso(at) });
  await receive(add("verdict", await signed(anna, "verdict", v(anna, "angenommen", "Weil ich es will"))), anna);
  ok(readWishRecords("verdict", SPACE).length === 0, "a plain member answers → refused");
  await receive(add("verdict", await signed(ben, "verdict", v(ben, "geplant", "Ben darf sperren, nicht antworten."))), ben);
  ok(readWishRecords("verdict", SPACE).length === 0, "„Sperren und bannen“ without „Wünsche moderieren“ → refused");
  await receive(add("verdict", await signed(mod, "verdict", v(mod, "geplant", "   "))), mod);
  ok(readWishRecords("verdict", SPACE).length === 0, "an answer without reason → refused");
  await receive(add("verdict", await signed(mod, "verdict", v(mod, "geplant", "Ab November, Halle ist frei."))), mod);
  ok(readWishRecords("verdict", SPACE)[0]?.status === "geplant", "„Wünsche moderieren“ answers with a reason → stored");
  await receive(add("verdict", await signed(founder, "verdict", v(founder, "gebaut", "Läuft seit heute.", T + 1_000))), anna);
  ok(readWishRecords("verdict", SPACE)[0]?.status === "gebaut", "the founder's newer answer replaces it");
  await receive(add("verdict", await signed(mod, "verdict", { ...v(mod, "fertig", "x", T + 2_000) })), mod);
  ok(readWishRecords("verdict", SPACE)[0]?.status === "gebaut", "an unknown status → refused");
  const h = { id: hideId("c1"), spaceId: SPACE, targetId: "c1", targetKind: "comment", hidden: true, reason: "Beleidigung", byId: mod.deviceId, updatedAt: iso(T) };
  await receive(add("hide", await signed(ben, "hide", { ...h, byId: ben.deviceId })), ben);
  ok(readWishRecords("hide", SPACE).length === 0, "a plain member hides → refused");
  await receive(add("hide", await signed(mod, "hide", h)), mod);
  ok(readWishRecords("hide", SPACE)[0]?.hidden === true, "the moderator hides a comment with a reason");
}

console.log("\n── Snapshot ──");
{
  clearWishes();
  await receive(add("wish", await signed(anna, "wish", wish(anna))), anna);
  await receive(add("ballot", await signed(anna, "ballot",
    { id: ballotId(anna.deviceId), spaceId: SPACE, voterId: anna.deviceId, votes: { w1: "ja" }, updatedAt: iso(T) })), anna);
  await actAs(me);
  const snaps = buildWishSnapshots(SPACE, ben.deviceId);
  ok(snaps.length === 2 && snaps.every((s) => s.op === "snapshot"), "one snapshot piece per kind that has records");
  const ballotBytes = JSON.stringify(readWishRecords("ballot", SPACE)[0]).length;
  console.log(`  (a signed ballot with one vote: ${ballotBytes} bytes)`);
  clearWishes();
  for (const s of snaps) await receive(s, ben);
  ok(readWishRecords("wish", SPACE).length === 1 && readWishRecords("ballot", SPACE).length === 1,
    "a snapshot from another member restores both, each checked against its signer");
}

console.log("\n── Own writes ──");
{
  clearWishes();
  seedSpaces(false);
  await actAs(anna);
  const off = await postWish(SPACE, { text: "Neue Bälle", category: "Idee" });
  ok(!off.ok && off.reason === "feature-off", "the house has Wünsche off → nothing is written");
  seedSpaces(true);
  const r = await postWish(SPACE, { text: "  Neue Bälle  ", category: "Idee" });
  ok(r.ok && r.record.text === "Neue Bälle" && !!r.record.writeProof, "a wish is stored trimmed and signed");
  const empty = await postWish(SPACE, { text: "   ", category: "Idee" });
  ok(!empty.ok && empty.reason === "invalid", "an empty wish is refused");
  const badCat = await postWish(SPACE, { text: "Neue Netze", category: "Verein" });
  ok(!badCat.ok && badCat.reason === "invalid", "a category that is not on the house's list is refused");
  const wid = r.ok ? r.record.id : "";
  await castWishVote(SPACE, wid, "ja");
  ok(readWishRecords("ballot", SPACE)[0]?.votes[wid] === "ja", "vote Ja");
  // 3004: an app from before „egal“ (2702dl) checks every entry of `votes`
  // for ja/nein and refuses the whole ballot otherwise — its check, verbatim
  // from adecd402^:src/app/lib/space-wishes.ts. „Egal“ must not land there.
  const olderAppTakes = (r) => {
    const v = r.votes;
    if (!v || typeof v !== "object" || Array.isArray(v)) return false;
    const entries = Object.entries(v);
    return entries.length <= 10_000 && entries.every(([k, x]) => k.length > 0 && k.length <= 128 && (x === "ja" || x === "nein"));
  };
  await castWishVote(SPACE, "p9", "nein");
  const eg = await castWishVote(SPACE, wid, "egal");
  const egB = readWishRecords("ballot", SPACE)[0];
  ok(eg.ok && !!egB.writeProof && egB.egal?.includes(wid) && !(wid in egB.votes) && egB.votes.p9 === "nein", "vote Egal: in the `egal` list, the other votes stay");
  ok(olderAppTakes(egB), "an app from before „egal“ still takes the ballot — the person's Ja/Nein do not vanish there");
  const view = buildWishViews(SPACE, anna.deviceId).find((w) => w.id === wid);
  ok(view?.mine === "egal" && view.counts.egal === 1 && view.counts.ja === 0, "this app reads Egal back: own vote and count");
  ok(verdictAudience(SPACE, [wid], null).includes(anna.deviceId), "who voted Egal hears the answer");
  await castWishVote(SPACE, wid, "ja");
  const jaB = readWishRecords("ballot", SPACE)[0];
  ok(jaB.votes[wid] === "ja" && !("egal" in jaB), "Egal → Ja: out of the list, the empty list is dropped");
  await castWishVote(SPACE, wid, null);
  ok(readWishRecords("ballot", SPACE)[0] && !(wid in readWishRecords("ballot", SPACE)[0].votes), "the vote is taken back");
  const denied = await setWishVerdicts(SPACE, [{ itemId: wid, itemKind: "wish" }], "angenommen", "Gute Idee");
  ok(denied.every((x) => !x.ok && x.reason === "not-allowed"), "a plain member cannot answer");
  await actAs(mod);
  const many = await setWishVerdicts(SPACE, [{ itemId: "p1", itemKind: "point" }, { itemId: "p2", itemKind: "point" }], "angenommen", "Erst diese zwei.");
  ok(many.every((x) => x.ok) && readWishRecords("verdict", SPACE).length === 2, "„first these“: one reason, a verdict per sub-point");
}

console.log("\n── What the list shows ──");
{
  clearWishes();
  const put = async (by, kind, rec) => receive(add(kind, await signed(by, kind, rec)), by);
  const W = (id, text, cat, at, author = anna) => ({ id, spaceId: SPACE, text, category: cat, authorId: author.deviceId, createdAt: iso(at), updatedAt: iso(at) });
  await put(anna, "wish", W("a", "Zweites Training am Donnerstag", "Training", T));
  await put(ben, "wish", W("b", "Trikots in Grün statt Blau", "Verein", T + 1_000, ben));
  await put(anna, "wish", W("c", "Sommerfest wieder am See", "Verein", T + 2_000));
  await put(anna, "point", { id: "a1", spaceId: SPACE, wishId: "a", text: "Von 17 bis 18:30 Uhr", authorId: anna.deviceId, createdAt: iso(T), updatedAt: iso(T) });
  await put(ben, "comment", { id: "ac", spaceId: SPACE, wishId: "a", text: "Ihr Spinner", authorId: ben.deviceId, createdAt: iso(T), updatedAt: iso(T) });
  await put(anna, "ballot", { id: ballotId(anna.deviceId), spaceId: SPACE, voterId: anna.deviceId, votes: { a: "ja", b: "ja", a1: "ja", c: "ja" }, updatedAt: iso(T) });
  await put(ben, "ballot", { id: ballotId(ben.deviceId), spaceId: SPACE, voterId: ben.deviceId, votes: { a: "ja", b: "nein" }, updatedAt: iso(T) });
  await put(mod, "ballot", { id: ballotId(mod.deviceId), spaceId: SPACE, voterId: mod.deviceId, votes: { a: "ja", c: "ja", b: "nein" }, updatedAt: iso(T) });
  await put(mod, "verdict", { id: verdictId("c"), spaceId: SPACE, itemId: "c", itemKind: "wish", status: "abgelehnt", reason: "Der See ist gesperrt.", byId: mod.deviceId, updatedAt: iso(T) });
  await put(mod, "hide", { id: hideId("ac"), spaceId: SPACE, targetId: "ac", targetKind: "comment", hidden: true, reason: "Beleidigung", byId: mod.deviceId, updatedAt: iso(T) });

  const views = buildWishViews(SPACE, anna.deviceId);
  const a = views.find((v) => v.id === "a");
  ok(a.counts.ja === 3 && a.counts.nein === 0 && a.mine === "ja", "counts come from the ballots, the own vote is known");
  ok(a.points[0].counts.ja === 1 && a.points[0].status === "neu", "a sub-point has its own count and status");
  ok(a.comments[0].hidden?.reason === "Beleidigung", "a hidden comment carries its reason");
  ok(views.find((v) => v.id === "c").status === "abgelehnt", "the answer gives the status");
  const active = filterWishes(views, false);
  ok(active.length === 2 && !active.some((v) => v.id === "c"), "default list: everything except Abgelehnt");
  ok(filterWishes(views, true).length === 3, "„Abgelehnte zeigen“ shows all");
  ok(sortWishes(views, "neu").map((v) => v.id).join() === "c,b,a", "Neu: newest first");
  ok(sortWishes(views, "stimmen").map((v) => v.id).join() === "b,a,c", "Stimmen: most Ja+Nein first, a tie newest first");
  ok(sortWishes(views, "umstritten")[0].id === "b", "Umstritten: 1 Ja / 2 Nein beats 3/0");
  ok(disputedScore({ ja: 31, nein: 29 }) > disputedScore({ ja: 84, nein: 6 }), "31/29 is more disputed than 84/6");
  ok(sortWishes(views, "kategorie").map((v) => v.category).join() === "Training,Verein,Verein", "Kategorie: by category name");
  const many = Array.from({ length: 25 }, (_, i) => i);
  ok(wishPage(many, 1).length === WISH_PAGE_SIZE && wishPage(many, 2).length === 20 && wishPage(many, 3).length === 25, "10 first, the next 10 on scroll");
  ok(similarWishes(views, "Tr").length === 0, "the search starts at 3 letters");
  ok(similarWishes(views, "training donnerstag")[0]?.id === "a", "„Gibt es das schon?“ finds the wish by its words");
  ok(similarWishes(views, "grun")[0]?.id === "b", "umlauts fold (grün = grun)");
  ok(verdictAudience(SPACE, ["a"], mod.deviceId).sort().join() === [anna.deviceId, ben.deviceId].sort().join(),
    "an answer reaches the author and the voters, not the one who answered");

  // 2702dl: „Egal“ — counted on its own, in „nach Stimmen“, not in „Umstritten“.
  await put(mod, "ballot", { id: ballotId(mod.deviceId), spaceId: SPACE, voterId: mod.deviceId, votes: { a: "egal", c: "ja", b: "nein", a1: "egal" }, updatedAt: iso(T + 1_000) });
  const e = buildWishViews(SPACE, mod.deviceId).find((v) => v.id === "a");
  ok(e.counts.ja === 2 && e.counts.egal === 1 && e.counts.nein === 0 && e.mine === "egal", "counts per item: ja, egal, nein; the own vote may be egal");
  ok(e.points[0].counts.egal === 1, "a sub-point counts egal too");
  ok(verdictAudience(SPACE, ["a"], null).includes(mod.deviceId), "who voted egal hears the answer too");
  const fake = (id, ja, egal, nein, createdAt) => ({ id, createdAt, category: "x", counts: { ja, egal, nein } });
  const fs = [fake("x", 2, 5, 2, iso(T)), fake("y", 1, 9, 1, iso(T + 1)), fake("z", 2, 0, 3, iso(T + 2))];
  ok(sortWishes(fs, "stimmen").map((v) => v.id).join() === "y,x,z", "Stimmen: Ja + Egal + Nein");
  ok(sortWishes(fs, "umstritten").map((v) => v.id).join() === "z,x,y", "Umstritten: Egal does not count, not even as the tie-break");
}

console.log("\n── House rules (founder only) ──");
{
  clearWishes();
  await actAs(me);
  const d = readWishRules(SPACE);
  ok(sameWishRules(d, WISH_RULE_DEFAULTS), "no rules record → our defaults");
  ok(lockDaysFor(1, d) === 0 && lockDaysFor(2, d) === 1 && lockDaysFor(5, d) === 7 && lockDaysFor(6, d) === 30, "ladder: 1 notice, 2–3 one day, 4–5 seven, 6+ thirty");
  ok(!banSuggested(9, d) && banSuggested(10, d), "„Hausverbot erwägen“ from 10");
  ok(pointsFor("spam", d) === 1 && pointsFor("insult", d) === 2, "spam 1, insult 2");
  ok(!wishRulesAreValid({ ...d, ladder: [{ from: 2, days: 7 }, { from: 4, days: 1 }] }), "a longer lock for fewer points → refused (steps cannot overtake)");
  ok(!wishRulesAreValid({ ...d, ladder: [{ from: 4, days: 1 }, { from: 4, days: 7 }] }), "two steps at the same threshold → refused");
  ok(!wishRulesAreValid({ ...d, windowDays: 0 }), "a window of 0 days → refused");
  ok(d.categories.join() === "Allgemein,Idee,Fehler,Sonstiges", "default categories: Allgemein, Idee, Fehler, Sonstiges");
  ok(!wishRulesAreValid({ ...d, categories: [] }) && !wishRulesAreValid({ ...d, categories: ["Idee", "idee"] }),
    "no categories, or the same one twice → refused");
  store.set("aregoland_space_wish_rules", JSON.stringify([{ id: rulesId(SPACE), spaceId: SPACE, byId: founder.deviceId,
    spamPoints: 1, insultPoints: 2, windowDays: 90, ladder: [{ from: 2, days: 1 }], banSuggestAt: 10, updatedAt: iso(T) }]));
  ok(readWishRules(SPACE).categories.join() === "Allgemein,Idee,Fehler,Sonstiges", "a stored rules record without categories (old form) reads the default categories");
  store.delete("aregoland_space_wish_rules");
  const mine = { ...d, spamPoints: 3, windowDays: 30, ladder: [{ from: 3, days: 2 }], banSuggestAt: null, categories: ["Training", "Spiele", "Verein"] };
  const R = (by, values, at = T) => ({ id: rulesId(SPACE), spaceId: SPACE, byId: by.deviceId, ...values, updatedAt: iso(at) });
  await receive(add("rules", await signed(mod, "rules", R(mod, mine))), mod);
  ok(sameWishRules(readWishRules(SPACE), WISH_RULE_DEFAULTS), "a moderator sets rules → refused (founder only)");
  await receive(add("rules", await signed(founder, "rules", R(founder, mine))), founder);
  const got = readWishRules(SPACE);
  ok(got.spamPoints === 3 && got.windowDays === 30 && lockDaysFor(4, got) === 2 && !banSuggested(99, got)
    && got.categories.join() === "Training,Spiele,Verein", "the founder's rules (and categories) are taken");
  await receive(add("rules", await signed(founder, "rules", R(founder, { ...mine, ladder: [{ from: 3, days: 9 }, { from: 5, days: 2 }] }, T + 1_000))), founder);
  ok(readWishRules(SPACE).ladder[0].days === 2, "an overtaking ladder from the founder → refused too");
  await actAs(founder);
  const reset = await setWishRules(SPACE, WISH_RULE_DEFAULTS);
  ok(reset.ok && sameWishRules(readWishRules(SPACE), WISH_RULE_DEFAULTS), "„Zurücksetzen“ writes the defaults");
  await actAs(mod);
  const denied = await setWishRules(SPACE, mine);
  ok(!denied.ok && denied.reason === "not-allowed", "a moderator's own write is refused before it leaves");
}

console.log("\n── Reports, decisions, points ──");
{
  clearWishes();
  const put = async (by, kind, rec, from = by) => receive(add(kind, await signed(by, kind, rec)), from);
  // Ben's comment, reported by Anna; the device `me` is a plain member.
  await put(ben, "comment", { id: "bc", spaceId: SPACE, wishId: "w1", text: "Ihr Spinner", authorId: ben.deviceId, createdAt: iso(T), updatedAt: iso(T) });
  const rep = { id: "r1", spaceId: SPACE, targetId: "bc", targetKind: "comment", offence: "insult", reporterId: anna.deviceId, createdAt: iso(T), updatedAt: iso(T) };
  await put(anna, "report", rep);
  ok(readWishRecords("report", SPACE).length === 0, "a plain member's device does not keep a report (moderators only)");
  const space = () => loadSpaces().find((x) => x.id === SPACE);
  ok(mayHoldWishRecord(space(), "report", rep, mod.deviceId) && !mayHoldWishRecord(space(), "report", rep, ben.deviceId),
    "a report may go to a moderator, not to the reported person");
  await put(anna, "report", { ...rep, id: "r2", reporterId: ben.deviceId });
  ok(readWishRecords("report", SPACE).length === 0, "Anna files a report in Ben's name → refused");

  // Make `me` a moderator for the rest of this block.
  const sp = JSON.parse(store.get("aregoland_spaces"));
  sp[0].members.find((m) => m.deviceId === me.deviceId).roles = ["moderator"];
  sp[0].members.find((m) => m.deviceId === me.deviceId).role = "moderator";
  store.set("aregoland_spaces", JSON.stringify(sp));
  await put(anna, "report", rep);
  await put(founder, "report", { ...rep, id: "r3", reporterId: founder.deviceId, offence: "spam" });
  const q = wishReportQueue(SPACE);
  ok(q.length === 1 && q[0].count === 2 && q[0].open && q[0].offences[0] === "insult", "the queue: one item, reported twice, open");
  ok(personWishPoints(SPACE, ben.deviceId).total === 0, "a report alone gives no points");

  const pv = previewWishDecision(SPACE, ben.deviceId, "insult");
  ok(pv.current === 0 && pv.add === 2 && pv.total === 2 && pv.lockDays === 1 && !!pv.until, "preview: +2 → 2 points → lock 1 day (default rules)");
  const D = (by, over = {}) => ({
    id: decisionId("bc"), spaceId: SPACE, targetId: "bc", targetKind: "comment", personId: ben.deviceId, offence: "insult",
    outcome: "violation", points: 2, decidedAt: iso(T), expiresAt: iso(T + 90 * 86_400_000), revoked: false, byId: by.deviceId, updatedAt: iso(T), ...over,
  });
  await put(anna, "decision", D(anna));
  ok(readWishRecords("decision", SPACE).length === 0, "a plain member decides → refused");
  await put(mod, "decision", D(mod, { personId: anna.deviceId }));
  ok(readWishRecords("decision", SPACE).length === 0, "points booked on someone who did not write the item → refused");
  await put(mod, "decision", D(mod, { outcome: "hide-only" }));
  ok(readWishRecords("decision", SPACE).length === 0, "„Nur ausblenden“ that still carries points → refused");
  await put(mod, "decision", D(mod));
  ok(personWishPoints(SPACE, ben.deviceId).total === 2, "a moderator's Verstoß gives Ben 2 points");
  ok(!wishReportQueue(SPACE)[0].open, "the decided item is no longer open");
  ok(personWishPoints(SPACE, ben.deviceId, T + 91 * 86_400_000).total === 0, "after its window the point no longer counts");
  await put(mod, "decision", D(mod, { revoked: true, updatedAt: iso(T + 1_000) }));
  ok(personWishPoints(SPACE, ben.deviceId).total === 0, "„Zurücknehmen“: the points no longer count");

  // Own path: the moderator decides; the item is hidden too.
  clearWishes();
  await put(ben, "comment", { id: "bc", spaceId: SPACE, wishId: "w1", text: "Ihr Spinner", authorId: ben.deviceId, createdAt: iso(T), updatedAt: iso(T) });
  await actAs(mod);
  const r = await decideWishReport(SPACE, { targetId: "bc", targetKind: "comment", offence: "insult", outcome: "violation", hideReason: "Beleidigung" });
  ok(r.ok && personWishPoints(SPACE, ben.deviceId).total === 2, "decideWishReport: Verstoß books the house's points");
  ok(readWishRecords("hide", SPACE)[0]?.hidden === true && readWishRecords("hide", SPACE)[0]?.reason === "Beleidigung", "… and hides the item with its reason");
  const back = await revokeWishPoints(SPACE, "bc");
  ok(back.ok && personWishPoints(SPACE, ben.deviceId).total === 0, "revokeWishPoints takes them back");
  await actAs(anna);
  const rr = await reportWishItem(SPACE, "bc", "comment", "spam");
  ok(rr.ok, "a member files a report");
  seedSpaces(true);
}

console.log("\n── Lock ──");
{
  clearWishes();
  seedSpaces(true);
  const put = async (by, kind, rec, from = by) => receive(add(kind, await signed(by, kind, rec)), from);
  const now = Date.now();
  const L = (by, over = {}) => ({ id: lockId(ben.deviceId), spaceId: SPACE, personId: ben.deviceId, setAt: iso(now - 1_000),
    until: iso(now + 7 * 86_400_000), lifted: false, byId: by.deviceId, updatedAt: iso(now - 1_000), ...over });
  // Ben voted before the lock.
  await put(ben, "ballot", { id: ballotId(ben.deviceId), spaceId: SPACE, voterId: ben.deviceId, votes: { w1: "ja" }, updatedAt: iso(T) });
  await put(anna, "lock", L(anna));
  ok(!activeWishLock(SPACE, ben.deviceId), "a plain member locks → refused");
  await put(mod, "lock", L(mod));
  ok(!!activeWishLock(SPACE, ben.deviceId), "a moderator's lock runs");
  const lockRec = readWishRecords("lock", SPACE)[0];
  ok(lockRec && !("reason" in lockRec), "the house-wide lock carries no reason");
  await put(mod, "lockNote", { id: lockNoteId(ben.deviceId), spaceId: SPACE, personId: ben.deviceId, lockSetAt: iso(now - 1_000), reason: "Zweimal Beleidigung", byId: mod.deviceId, updatedAt: iso(now - 1_000) });
  ok(readWishRecords("lockNote", SPACE).length === 0, "the reason does not reach a plain member's device");

  await put(ben, "wish", { ...wish(ben, "wb", "Neuer Wunsch"), updatedAt: iso(now), createdAt: iso(now) });
  ok(readWishRecords("wish", SPACE).length === 0, "while locked: Ben's new wish → refused");
  await put(ben, "wish", { ...wish(ben, "wold", "Rückdatiert") }, ben);
  ok(readWishRecords("wish", SPACE).length === 0, "a back-dated wish from Ben himself → refused too");
  await put(ben, "ballot", { id: ballotId(ben.deviceId), spaceId: SPACE, voterId: ben.deviceId, votes: { w1: "nein" }, updatedAt: iso(now) });
  ok(readWishRecords("ballot", SPACE)[0].votes.w1 === "ja", "while locked: the vote cannot change, the old vote stays");
  await put(ben, "wish", { ...wish(ben, "wsnap", "Vor der Sperre geschrieben") }, anna);
  ok(readWishRecords("wish", SPACE).some((w) => w.id === "wsnap"), "Ben's earlier wish handed on by another member → taken (history stays)");

  await put(mod, "lock", L(mod, { lifted: true, updatedAt: iso(now) }));
  ok(!activeWishLock(SPACE, ben.deviceId), "„Sperre aufheben“ ends it");
  await put(ben, "wish", { ...wish(ben, "wb2", "Nach der Sperre"), updatedAt: iso(now), createdAt: iso(now) });
  ok(readWishRecords("wish", SPACE).some((w) => w.id === "wb2"), "after the lock Ben writes again");
  await put(mod, "lock", L(mod, { setAt: iso(now - 9 * 86_400_000), until: iso(now - 86_400_000), updatedAt: iso(now + 1) }));
  ok(!activeWishLock(SPACE, ben.deviceId), "a lock past its end does not run");

  // Own path: the moderator gives a lock; Ben's own device refuses his write with the notice.
  await actAs(mod);
  const g = await setWishLock(SPACE, ben.deviceId, 7, "Zweimal Beleidigung");
  ok(g.ok && !!activeWishLock(SPACE, ben.deviceId), "setWishLock gives a 7-day lock");
  await actAs(ben);
  const blocked = await postWish(SPACE, { text: "Darf ich?", category: "Idee" });
  ok(!blocked.ok && blocked.reason === "locked" && Date.parse(blocked.until) > Date.now(), "Ben's own write: refused with the end date");
  const notice = ownWishLockNotice(SPACE);
  ok(notice && notice.reason === "Zweimal Beleidigung" && notice.points === 0, "Ben sees end, reason and his points where he is blocked");
  await actAs(mod);
  const lifted = await liftWishLock(SPACE, ben.deviceId);
  ok(lifted.ok && !activeWishLock(SPACE, ben.deviceId), "liftWishLock lifts it");

  // „Verstoß“ locks by the ladder, as the preview said.
  clearWishes();
  await put(ben, "comment", { id: "bc", spaceId: SPACE, wishId: "w1", text: "Ihr Spinner", authorId: ben.deviceId, createdAt: iso(T), updatedAt: iso(T) });
  await actAs(mod);
  const pv = previewWishDecision(SPACE, ben.deviceId, "insult");
  await decideWishReport(SPACE, { targetId: "bc", targetKind: "comment", offence: "insult", outcome: "violation", hideReason: "Beleidigung" });
  const lk = activeWishLock(SPACE, ben.deviceId);
  ok(pv.lockDays === 1 && lk && Math.abs(Date.parse(lk.until) - Date.parse(pv.until)) < 60_000, "Verstoß at 2 points: the 1-day lock the preview named");
}

console.log("\n── Answer notice: live and fresh only ──");
{
  clearWishes();
  seedSpaces(true);
  // The receiving device belongs to Anna, who wrote the wish (an adult account: the area is FSK 12).
  store.set("aregoland_fsk", JSON.stringify({ level: 18, verified: true, verifiedAt: null, method: "eudi" }));
  const annaWish = { ...wish(anna, "wn", "Neue Netze") };
  await actAs(anna);
  const put = async (by, kind, rec, msg = add) => { const r = await signed(by, kind, rec); await actAs(anna); await applyIncomingSpaceWishes(msg(kind, r), env(by)); };
  await put(anna, "wish", annaWish);
  const V = (status, at) => ({ id: verdictId("wn"), spaceId: SPACE, itemId: "wn", itemKind: "wish", status, reason: "Kommt.", byId: mod.deviceId, updatedAt: iso(at) });
  const snap = (kind, r) => ({ kind: "space-wishes", op: "snapshot", space_id: SPACE, records: { [kind]: [r] }, ts: iso(Date.now()) });
  notices.length = 0;
  await put(mod, "verdict", V("geplant", Date.now() - 2 * 86_400_000), snap);
  ok(notices.length === 0, "an old answer arriving in a snapshot (new device, late joiner) rings nothing");
  await put(mod, "verdict", V("angenommen", Date.now() - 2 * 86_400_000 + 1000));
  ok(notices.length === 0, "an answer older than a day rings nothing, even live");
  await put(mod, "verdict", V("gebaut", Date.now() - 1000));
  ok(notices.length === 1 && notices[0].tag === "aregoland-wish-wn", "a fresh live answer with a new status rings once for the author, tagged to its wish");
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall space-wishes checks passed");
process.exit(failed ? 1 : 0);
