// 1291 (step F) — the bundle that travels WITHOUT anybody being online at the
// same time, and the roster that hands it on.
//
// WHAT THE STEP BEFORE THIS ONE LEFT OPEN. The meta line gets two members a
// session, but only while both have the house OPEN on the screen. That is the
// third case of the cover sheet: the founder accepts while the joining member is
// closed, and afterwards the member waits on a coincidence it cannot see. The
// join path has no such condition — both rows lie at the server until they are
// collected (1220) — and once the founder holds a bundle of every member it can
// seal to each of them, so it hands the bundles on in the roster.
//
// WHAT IS MEASURED HERE:
//   1. THE EXPECTED ID IS COMPARED, NEVER ADOPTED. The one gate takes the id
//      from the caller's own record; a bundle checked against a different id is
//      rejected, even though it is perfectly genuine for its own owner.
//   2. The roster carries it: verified in, stripped out of the merge, written
//      back after it, and forwarded in the next payload.
//   3. `buildSyncPayload` puts THIS device's live bundle on its own entry and
//      the verified one on everybody else's.
//   4. (3534g) The question of a CONSUMED PRE-KEY — does a session off an old
//      learned bundle still open after a rotation? — was the Signal port's; on
//      Olm it is the stale fallback key, held by tests/olm-attack-stale-key
//      (vodozemac keeps the previous key; an older one asks for a fresh bundle).
//   5. The wiring: request, answer and both delivery paths really carry it.
//      Read with comments blanked; the joiner's own-mark check is driven
//      (section 8b, 2373c).
//
// Runs as:  npx tsx tests/space-join-bundle.smoke.mjs

// ── Browser globals (set before the imports) ────────────────────────────────
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Same db+store-scoped stand-in as the step before: the peer bundle store and
// the signal trust store use the SAME device ids as keys, and a flat pot hands
// a learned bundle back as an identity record ("Identity key changed").
const idbRows = new Map();
const SEP = String.fromCharCode(0);
const idbKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const makeStore = (storeName) => ({
        put: (value, key) => { idbRows.set(idbKey(dbName, storeName, key), value); return {}; },
        get: (key) => {
          const r = {};
          queueMicrotask(() => { r.result = idbRows.get(idbKey(dbName, storeName, key)); r.onsuccess?.(); });
          return r;
        },
        delete: (key) => { idbRows.delete(idbKey(dbName, storeName, key)); return {}; },
      });
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: (storeName) => makeStore(storeName),
        transaction: (storeName) => {
          const tx = { objectStore: () => makeStore(storeName) };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const { ownBundleOffer, learnPeerBundleOffer } = await import("../src/app/lib/space-bundle-exchange.ts");
const { computeBestMemberBundles, applyMemberBundles, rememberMemberBundle } =
  await import("../src/app/lib/space-member-bundles.ts");
const { canonicalBundleString } = await import("../src/app/lib/signal/key-manager.ts");
const { getLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { deriveDeviceIdFromJwk, signData, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

/** An Olm public key's form (32 bytes, unpadded base64) — no session is built here. */
const olmKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64").replace(/=+$/, "");

/** A whole person: account key and a v2 bundle (3534g) with its Olm keys. */
async function makePerson(rotation = 1) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
  );
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  const identityKey = olmKey();
  const registrationId = 1 + (crypto.getRandomValues(new Uint16Array(1))[0] % 16380);

  const person = {
    deviceId,
    identity: { deviceId, publicKeyJwk },
    registrationId,
    sign: (data) => signData({ privateKeyJwk }, data),
  };
  /** A fresh fallback key under the same Olm identity — the weekly rotation. */
  person.rotate = async () => {
    const unsigned = { v: 2, deviceId, registrationId, olm: { identityKey, fallbackKey: olmKey() } };
    const accountSig = await person.sign(canonicalBundleString(unsigned));
    return { ...unsigned, accountSig };
  };
  void rotation;
  person.bundle = await person.rotate();
  person.offer = () => ownBundleOffer(person.identity, person.bundle);
  return person;
}

const founder = await makePerson();
const joiner = await makePerson();
const other = await makePerson();

const SPACE = "space-1291f";

// ── 1. The expected id is compared, never adopted ───────────────────────────
//
// This is the whole difference between a bundle that proves something and one
// that proves nothing. The joiner's offer is genuine — and it must still be
// refused when it is held against somebody else's name, because in the join
// path that name comes out of the founder's own row.
{
  const offer = joiner.offer();
  ok(!!offer, "the joiner builds an offer out of its own bundle");

  const wrong = await learnPeerBundleOffer(other.deviceId, offer);
  ok(wrong.ok === false, "a genuine offer held against the WRONG expected id is refused");
  ok((await getLearnedBundle(other.deviceId)) === null, "and nothing was stored under that id");

  const right = await learnPeerBundleOffer(joiner.deviceId, offer);
  ok(right.ok === true && right.learned === true, "held against the id of the founder's own row it is accepted");
  const stored = await getLearnedBundle(joiner.deviceId);
  ok(stored?.accountSig === joiner.bundle.accountSig, "and it is in the peer bundle store");

  ok((await learnPeerBundleOffer(joiner.deviceId, offer)).learned === false,
     "the same offer a second time is accepted but not counted as new");
  ok((await learnPeerBundleOffer("", offer)).ok === false, "no expected id at all: nothing is learned");
  ok((await learnPeerBundleOffer(joiner.deviceId, { bundle: joiner.bundle })).ok === false,
     "an offer without its key is no offer (the key IS the anchor)");
}

// ── 2. The founder can now seal to the joiner — the point of the whole thing ─
// 3534g: what an Olm session opens on is the learned bundle's Olm keys
// (`olmUsableFor` → `bundleOlmKey`); the session itself is held by tests/olm-*.
{
  const learned = await getLearnedBundle(joiner.deviceId);
  ok(learned?.olm?.identityKey === joiner.bundle.olm.identityKey && learned.olm.fallbackKey === joiner.bundle.olm.fallbackKey,
     "the founder holds the joiner's Olm keys from what the join request carried");
  ok((await getLearnedBundle(other.deviceId)) === null,
     "and for a device whose bundle never arrived there are none (the wall stays where it belongs)");
}

// ── 3. The roster carries it on ─────────────────────────────────────────────
{
  const localMembers = [
    { deviceId: founder.deviceId },
    { deviceId: joiner.deviceId, signalBundle: joiner.offer() },
  ];
  // The founder sends the roster; `other` receives it and learns the joiner.
  const incoming = [
    { deviceId: founder.deviceId, signalBundle: founder.offer() },
    { deviceId: joiner.deviceId, signalBundle: joiner.offer() },
  ];
  const best = await computeBestMemberBundles([{ deviceId: other.deviceId }], incoming);
  ok(best.size === 2, "both bundles of the incoming roster survive the check");
  ok((await getLearnedBundle(founder.deviceId))?.accountSig === founder.bundle.accountSig,
     "the founder's bundle is learned out of the roster");

  const applied = applyMemberBundles(
    [{ deviceId: other.deviceId }, { deviceId: founder.deviceId }, { deviceId: joiner.deviceId }],
    best,
  );
  ok(applied.find(m => m.deviceId === joiner.deviceId)?.signalBundle?.bundle?.accountSig === joiner.bundle.accountSig,
     "and it is written back onto the roster entry, so this device hands it on in turn");
  ok(applied.find(m => m.deviceId === other.deviceId)?.signalBundle === undefined,
     "a member without a bundle keeps none (fail-closed)");

  // A FORGED entry: `other` claims the joiner's id with its own key.
  const forged = [{ deviceId: joiner.deviceId, signalBundle: other.offer() }];
  const bestForged = await computeBestMemberBundles(undefined, forged);
  ok(bestForged.size === 0, "a roster entry whose bundle does not belong to its device id learns nothing");

  // And it does NOT overwrite what is already held.
  const bestOverwrite = await computeBestMemberBundles(localMembers, forged);
  ok(bestOverwrite.get(joiner.deviceId)?.bundle?.accountSig === joiner.bundle.accountSig,
     "and it does not push the genuine one out either");
  ok(localMembers.length === 2, "nothing about the local roster was mutated in place");
}

// ── 4. The merge strips, exactly like the device proof ──────────────────────
{
  const { mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");
  const merged = mergeSpaceRoster(
    { members: [{ deviceId: joiner.deviceId, displayName: "J", role: "guest", signalBundle: joiner.offer() }] },
    { members: [{ deviceId: joiner.deviceId, displayName: "J", role: "guest", signalBundle: other.offer() }] },
  );
  const m = merged.members.find((x) => x.deviceId === joiner.deviceId);
  ok(m?.signalBundle?.bundle?.accountSig === joiner.bundle.accountSig,
     "the merge keeps the LOCAL (verified) bundle and drops the incoming one unseen");
  // And with nothing local, the incoming one does not slip in either.
  const fresh = mergeSpaceRoster(
    { members: [] },
    { members: [{ deviceId: joiner.deviceId, displayName: "J", role: "guest", signalBundle: joiner.offer() }] },
  );
  ok(fresh.members.find((x) => x.deviceId === joiner.deviceId)?.signalBundle === undefined,
     "a member that is only in the incoming roster arrives WITHOUT a bundle (verified later, never here)");
}

// ── 5. What goes out: own entry live, the others verified ───────────────────
{
  const { buildSyncPayload } = await import("../src/app/lib/spaces-domain.ts");
  const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
  // This device IS the founder for this section.
  ls.set("aregoland_identity", JSON.stringify({
    deviceId: founder.deviceId, displayName: "F", publicKeyJwk: founder.identity.publicKeyJwk,
    createdAt: new Date().toISOString(),
  }));
  saveLocalSignalBundle(founder.bundle);

  const space = {
    id: SPACE, name: "H", description: "", template: "community", color: "c",
    founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "F", role: "founder" },
      { deviceId: joiner.deviceId, displayName: "J", role: "guest", signalBundle: joiner.offer() },
    ],
    channels: [], rooms: [], posts: [], customRoles: [], tags: [],
  };
  const payload = buildSyncPayload(space, joiner.deviceId);
  const own = payload?.members?.find((m) => m.deviceId === founder.deviceId);
  const theirs = payload?.members?.find((m) => m.deviceId === joiner.deviceId);
  ok(own?.signalBundle?.bundle?.accountSig === founder.bundle.accountSig,
     "the own entry carries the LIVE bundle from the mirror, not a stored copy");
  ok(theirs?.signalBundle?.bundle?.accountSig === joiner.bundle.accountSig,
     "every other entry carries what this device verified");

  // The mirror is the source for the own entry: rotate it and the payload follows.
  const rotated = await founder.rotate();
  saveLocalSignalBundle(rotated);
  const after = buildSyncPayload(space, joiner.deviceId)?.members
    ?.find((m) => m.deviceId === founder.deviceId);
  ok(after?.signalBundle?.bundle?.olm?.fallbackKey === rotated.olm.fallbackKey,
     "after a rotation the fresh bundle goes out, not the one in the stored roster");
}

// ── 6. Written into the roster from outside a roster exchange ───────────────
{
  ls.set("aregoland_spaces", JSON.stringify([{
    id: SPACE,
    members: [{ deviceId: joiner.deviceId, displayName: "J", role: "guest" }],
  }]));
  ok(rememberMemberBundle(SPACE, joiner.deviceId, joiner.offer()) === true,
     "a learned bundle can be written into one member's roster entry");
  const stored = JSON.parse(ls.get("aregoland_spaces"))[0].members[0];
  ok(stored.signalBundle?.bundle?.accountSig === joiner.bundle.accountSig, "and it is there afterwards");
  ok(rememberMemberBundle(SPACE, joiner.deviceId, joiner.offer()) === false,
     "writing the same one again changes nothing (no churn)");
  ok(rememberMemberBundle(SPACE, other.deviceId, other.offer()) === false,
     "for somebody who is not in this house nothing is written");
  ok(rememberMemberBundle("space-unknown", joiner.deviceId, joiner.offer()) === false,
     "and for a house this device does not have, nothing either");
}

// ── 8. And the join path really carries it ─────────────────────────────────
//
// Files are read one by one, never the tree — a NUL byte makes a source file
// invisible to the search, a read file not (CC Contents, trap 2). 2373c: they
// are read through the shared source reader with every comment blanked, so a
// `// ` in front of a line no longer keeps its wording. The one check that
// carries the S17 point — the joiner holds the answer's bundle against the id
// in ITS OWN mark — is no longer a regex at all: section 8b drives it.
{
  const { code } = await import("./harness/source-reader.mjs");
  const { fileURLToPath } = await import("node:url");
  const read = (rel) => code(fileURLToPath(new URL(rel, import.meta.url)));

  const api = read("../src/app/lib/spaces-api.ts");
  // The spread has to be GUARDED BY `ownBundle` itself — a check that only
  // looks for the field name stays green when somebody disables the branch.
  warnPoint(/\.\.\.\(ownBundle \? \{ user_bundle: ownBundle \} : \{\}\)/.test(api),
     "the join request carries the requester's own bundle");
  warnPoint(/\.\.\.\(ownBundle \? \{ gruender_bundle: ownBundle \} : \{\}\)/.test(api),
     "the answer carries the responder's own bundle");

  const server = read("../signaling-server/server.js");
  warnPoint(/ALTER TABLE join_requests ADD COLUMN user_bundle/.test(server)
     && /ALTER TABLE join_requests ADD COLUMN response_bundle/.test(server),
     "the server keeps both halves in the row that lies there until it is collected");
  warnPoint(/response_bundle = \?/.test(server), "the answer's bundle is written when the founder answers");
  warnPoint(/SELECT space_id, response_action, gruender_id, response_sealed, response_bundle/.test(server),
     "the PULLED answer carries it too — that is the path without any simultaneity");
  warnPoint(/gruender_bundle: joinBundleValue/.test(server), "and the live answer carries it as an object");

  const inbox = read("../src/app/hooks/use-inbox-listener.ts");
  warnPoint(/learnPeerBundleOffer\(\s*reqUserId/.test(inbox),
     "the founder learns the requester's bundle before the first sync goes out");
  warnPoint(/for \(const r of stand\?\.responses \?\? \[\]\) applyServerJoinResponse\(r\)/.test(inbox),
     "the collected answer is applied as the server handed it out — bundle included (1297: the only way in)");
  warnPoint(/computeBestMemberBundles\(/.test(inbox) && /applyMemberBundles\(/.test(inbox),
     "an incoming roster is checked and the verified bundles are written back");

  const domain = read("../src/app/lib/spaces-domain.ts");
  warnPoint(/signalBundle: undefined/.test(domain), "the merge strips every incoming bundle unseen");
  // 4007a: the roster rows are put together in the core (`payload.rs`, `member_row`).
  const payload = read("../core/src/cards/house/sync/payload.rs");
  warnPoint(/bundle_field\(ask, Some\(m\), me, &mut o\)/.test(payload), "and the payload carries the verified ones on");

  const screen = read("../src/app/components/SpacesScreen.tsx");
  warnPoint(/learnPeerBundleOffer\(req\.user_id, req\.user_bundle\)/.test(screen),
     "the members tab learns it on approval too (the founder's other way in)");
  warnPoint(/bundle: ownBundleOffer\(identity, loadLocalSignalBundle\(identity\?\.deviceId\)\)/.test(screen),
     "a child under 12 sends its bundle along to its guardian");

  const approval = read("../src/app/lib/space-join-approval.ts");
  warnPoint(/child_bundle: args\.childBundle/.test(approval),
     "and the guardian passes it through unchanged");
}

// ── 8b. The joiner holds the answer's bundle against its OWN mark (driven) ──
//
// 2373c. The block in the inbox listener's join-response branch is cut out and
// run with the real `learnPeerBundleOffer` (through the listener's own import)
// behind a recorder. The frame names a DIFFERENT founder than the joiner's own
// mark (what a founder transfer — or a forger — looks like) and carries that
// other person's perfectly genuine offer. The mark decides: the offer is held
// against the mark's id and refused. A line that copies the frame's id into the
// mark (or passes `msg.gruender_id`) makes the call go out with the frame's id.
{
  const { ts, parse, findAll, cut, drive, importsFor, settle, isLive, lineOf } = await import("./harness/source-reader.mjs");
  const INBOX = "src/app/hooks/use-inbox-listener.ts";
  const isFn = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);
  const block = findAll(parse(INBOX), (n) => ts.isBlock(n) && !isFn(n.parent)
    && n.statements.some((s) => ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => d.name.getText() === "ownMark")))[0];
  ok(!!block, "8b-0 the joiner's own-mark block is found in the inbox listener");
  if (block) {
    let fn = block.parent;
    while (fn && !isFn(fn)) fn = fn.parent;
    warnPoint(!!fn && isLive(block, fn), `8b-1 the own-mark block (line ${lineOf(block)}) stands on a path that runs`);
    const { learnPeerBundleOffer: realLearn } = await importsFor(INBOX, ["learnPeerBundleOffer"]);
    const calls = [];
    const results = [];
    const learnSpy = (id, offer) => { calls.push({ id, offer }); const p = realLearn(id, offer); results.push(p); return p; };
    const cutBlock = cut(INBOX, (n) => n === block);
    const run = async (markFounder, frameFounder, offer) => {
      calls.length = 0; results.length = 0;
      const mark = { space_id: SPACE, gruender_id: markFounder };
      const msg = { type: "space_join_response", space_id: SPACE, gruender_id: frameFounder, gruender_bundle: offer };
      const d = drive(`() => ${cutBlock.text}`, {
        loadPendingRequests: () => [mark],
        msg,
        learnPeerBundleOffer: learnSpy,
      }, { name: INBOX });
      d.value();
      await settle();
      return { calls: [...calls], res: await Promise.all(results) };
    };

    // Counter-probe: mark and frame agree — the founder's own offer is learned.
    const agree = await run(founder.deviceId, founder.deviceId, founder.offer());
    ok(agree.calls.length === 1 && agree.calls[0].id === founder.deviceId && agree.res[0]?.ok === true,
       "8b-2 counter-probe: mark and frame agree — the answer's bundle is learned (the block really runs)");

    // The case: the frame names somebody else, with that somebody's genuine offer.
    const before = await getLearnedBundle(other.deviceId);
    const split = await run(founder.deviceId, other.deviceId, other.offer());
    ok(split.calls.length === 1 && split.calls[0].id === founder.deviceId,
       "the joiner checks the answer's bundle against the id in ITS OWN mark, not the one in the frame");
    ok(split.res[0]?.ok === false, "8b-3 held against the own mark, the other person's offer is refused");
    ok((await getLearnedBundle(other.deviceId))?.accountSig === before?.accountSig,
       "8b-4 and nothing was stored under the id the frame named");

    // No own mark with a founder: nothing is learned at all.
    const none = await run("", other.deviceId, other.offer());
    ok(none.calls.length === 0, "8b-5 without a founder id in the own mark nothing is learned");
  }
}

// ── 9. 3510bh: the bundles of a member's OTHER devices ──────────────────────
//
// A fellow member had a bundle only for the entry's own device; the first
// message from the founder's second device was refused. The founder entry now
// carries its siblings' bundles — learned only for a device the VERIFIED proof
// lists, stripped in the merge, narrowed on the way back.
{
  const { computeBestDeviceBundles } = await import("../src/app/lib/space-member-bundles.ts");
  const { mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");
  const sibling = await makePerson();
  const stranger = await makePerson();
  const verified = new Map([[founder.deviceId, { devices: [{ deviceId: sibling.deviceId }] }]]);
  const incoming = [{
    deviceId: founder.deviceId,
    deviceBundles: { [sibling.deviceId]: sibling.offer(), [stranger.deviceId]: stranger.offer() },
  }];
  ok((await getLearnedBundle(sibling.deviceId)) === null, "9-1 before: the sibling's bundle is unknown here");
  const best = await computeBestDeviceBundles([{ deviceId: other.deviceId }], incoming, verified);
  ok((await getLearnedBundle(sibling.deviceId))?.accountSig === sibling.bundle.accountSig,
     "9-2 the sibling's bundle is learned out of the founder entry");
  ok(!!best.get(founder.deviceId)?.[sibling.deviceId], "9-3 and kept for the founder entry");
  ok((await getLearnedBundle(stranger.deviceId)) === null && !best.get(founder.deviceId)?.[stranger.deviceId],
     "9-4 a device the proof does not list is not even checked");
  const noProof = await computeBestDeviceBundles(undefined, incoming, new Map());
  ok(!noProof.get(founder.deviceId)?.[sibling.deviceId], "9-5 without a verified proof nothing counts");
  const forged = await computeBestDeviceBundles(undefined,
    [{ deviceId: founder.deviceId, deviceBundles: { [sibling.deviceId]: other.offer() } }], verified);
  ok(!forged.get(founder.deviceId)?.[sibling.deviceId], "9-6 another key under the sibling's id is refused");

  const applied = applyMemberBundles(
    [{ deviceId: founder.deviceId, memberDevices: { devices: [] } }], new Map(), best);
  ok(applied[0].deviceBundles === undefined, "9-7 a sibling the merged proof no longer lists loses its bundle");
  const kept = applyMemberBundles(
    [{ deviceId: founder.deviceId, memberDevices: { devices: [{ deviceId: sibling.deviceId }] } }], new Map(), best);
  ok(kept[0].deviceBundles?.[sibling.deviceId]?.bundle?.accountSig === sibling.bundle.accountSig,
     "9-8 one it still lists keeps it, so this device hands it on");

  const merged = mergeSpaceRoster(
    { members: [] },
    { members: [{ deviceId: founder.deviceId, displayName: "F", role: "founder", deviceBundles: { [sibling.deviceId]: other.offer() } }] },
  );
  ok(merged.members.find((x) => x.deviceId === founder.deviceId)?.deviceBundles === undefined,
     "9-9 the merge strips an incoming other-device bundle unseen");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
