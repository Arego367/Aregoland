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
//   • Verdicts and hides only from the founder or „Sperren und bannen“, and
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
const mod = await makeIdentity();      // custom role with „Sperren und bannen"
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
      customRoles: [{ id: "r1", name: "moderator", color: "blue", permissions: { moderateBlocks: true } },
        { id: "r2", name: "member", color: "grey", permissions: { moderateBlocks: false } }],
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
  ok(readWishRecords("ballot", SPACE)[0].votes.w1 === "nein", "a vote other than ja/nein → refused");
}

console.log("\n── Verdicts and hides ──");
{
  clearWishes();
  const v = (by, status, reason, at = T) =>
    ({ id: verdictId("w1"), spaceId: SPACE, itemId: "w1", itemKind: "wish", status, reason, byId: by.deviceId, updatedAt: iso(at) });
  await receive(add("verdict", await signed(anna, "verdict", v(anna, "angenommen", "Weil ich es will"))), anna);
  ok(readWishRecords("verdict", SPACE).length === 0, "a plain member answers → refused");
  await receive(add("verdict", await signed(mod, "verdict", v(mod, "geplant", "   "))), mod);
  ok(readWishRecords("verdict", SPACE).length === 0, "an answer without reason → refused");
  await receive(add("verdict", await signed(mod, "verdict", v(mod, "geplant", "Ab November, Halle ist frei."))), mod);
  ok(readWishRecords("verdict", SPACE)[0]?.status === "geplant", "„Sperren und bannen“ answers with a reason → stored");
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
  const snaps = buildWishSnapshots(SPACE);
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
  const off = await postWish(SPACE, { text: "Neue Bälle", category: "Verein" });
  ok(!off.ok && off.reason === "feature-off", "the house has Wünsche off → nothing is written");
  seedSpaces(true);
  const r = await postWish(SPACE, { text: "  Neue Bälle  ", category: "Verein" });
  ok(r.ok && r.record.text === "Neue Bälle" && !!r.record.writeProof, "a wish is stored trimmed and signed");
  const empty = await postWish(SPACE, { text: "   ", category: "Verein" });
  ok(!empty.ok && empty.reason === "invalid", "an empty wish is refused");
  const wid = r.ok ? r.record.id : "";
  await castWishVote(SPACE, wid, "ja");
  ok(readWishRecords("ballot", SPACE)[0]?.votes[wid] === "ja", "vote Ja");
  await castWishVote(SPACE, wid, null);
  ok(readWishRecords("ballot", SPACE)[0] && !(wid in readWishRecords("ballot", SPACE)[0].votes), "the vote is taken back");
  const denied = await setWishVerdicts(SPACE, [{ itemId: wid, itemKind: "wish" }], "angenommen", "Gute Idee");
  ok(denied.every((x) => !x.ok && x.reason === "not-allowed"), "a plain member cannot answer");
  await actAs(mod);
  const many = await setWishVerdicts(SPACE, [{ itemId: "p1", itemKind: "point" }, { itemId: "p2", itemKind: "point" }], "angenommen", "Erst diese zwei.");
  ok(many.every((x) => x.ok) && readWishRecords("verdict", SPACE).length === 2, "„first these“: one reason, a verdict per sub-point");
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall space-wishes checks passed");
process.exit(failed ? 1 : 0);
