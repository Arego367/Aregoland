// 1291 — the net under the bundle exchange on the house meta line.
//
// THE FINDING THIS RUN HOLDS DOWN. Two people who are only fellow house members
// — never contacts, never connected 1:1 — had NO libsignal session and no way
// to get one. `establishSession` reads the other side's pre-key bundle out of
// the `peer-bundle-store`, and a bundle was learned at exactly two places: the
// P2P id handshake and contact pairing. Without one, `encryptSpaceSync` returns
// `null` and `sendSpaceSync` answers `no_session` BEFORE any `fetch` — not a
// single `POST /space-sync` ever left the founder, which is exactly what the
// tester measured (1197ad/1197ah). One cause, three symptoms: role change,
// removal notice and house death all came into being correctly signed at the
// sender and could never be posted.
//
// WHAT IS MEASURED HERE, step by step:
//   1. The wall is there BEFORE: `establishSession` gives `null` for an unknown
//      peer. Without that line the run could not tell whether anything after it
//      changed a thing.
//   2. The announcement is accepted, the bundle is in the store afterwards, and
//      `establishSession` builds a REAL X3DH session out of it (libsignal
//      `processPreKey` on real key material, not on dummies).
//   3. The counter-probes: wrong sender name, foreign signature, foreign house,
//      own echo — none of the four may learn anything. A green accept path is
//      worth only as much as the red ones beside it.
//   4. No answer ping-pong (an answer is never answered again) and no probe
//      storm (the same bundle twice is learned once).
//   5. The line really calls all of it. A faultless part nobody calls looks, in
//      every module test, exactly like one that runs. The meta line's socket
//      builder is cut out of SpacesScreen.tsx and driven; what it sends is
//      what is measured (2373c).
//
// Runs as:  npx tsx tests/space-bundle-exchange.smoke.mjs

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

// IndexedDB stand-in. The key carries the DATABASE and the OBJECT STORE with it:
// two databases run side by side here (`aregoland-signal-peer-bundles` and
// `aregoland-signal`), and the second one holds a trust store keyed by the very
// same device ids. A flat pot handed the learned bundle back as an identity
// record — the run died on "Identity key changed" with nothing wrong about what
// it was measuring.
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
const peerBundleStored = (deviceId) => idbRows.has(idbKey("aregoland-signal-peer-bundles", "bundles", deviceId));

const { acceptSpaceBundleFrame, buildSpaceBundleFrame, isSpaceBundleFrame } =
  await import("../src/app/lib/space-bundle-exchange.ts");
const { canonicalBundleString } = await import("../src/app/lib/signal/key-manager.ts");
const { getLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { establishSession } = await import("../src/app/lib/signal/session-manager.ts");
const { SignalStore } = await import("../src/app/lib/signal/signal-store.ts");
const { deriveDeviceIdFromJwk, signData, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { KeyHelper } = await import("@privacyresearch/libsignal-protocol-typescript");
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SPACE = "space-1291";

function b64(buf) {
  return Buffer.from(new Uint8Array(buf)).toString("base64");
}

/** A whole member: account key plus real libsignal material. */
async function makeMember(signedPreKeyId = 1) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
  );
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);

  const identityKeyPair = await KeyHelper.generateIdentityKeyPair();
  const registrationId = KeyHelper.generateRegistrationId();
  const signedPreKey = await KeyHelper.generateSignedPreKey(identityKeyPair, signedPreKeyId);

  const unsigned = {
    v: 1,
    deviceId,
    signalIdentityKey: b64(identityKeyPair.pubKey),
    registrationId,
    signedPreKeyId,
    signedPreKey: b64(signedPreKey.keyPair.pubKey),
    signedPreKeySignature: b64(signedPreKey.signature),
  };
  const accountSig = await signData({ privateKeyJwk }, canonicalBundleString(unsigned));
  return {
    deviceId,
    identity: { deviceId, publicKeyJwk },
    bundle: { ...unsigned, accountSig },
    signOwn: (data) => signData({ privateKeyJwk }, data),
  };
}

const founder = await makeMember();
const member = await makeMember();

// ONE device for before and after — two freshly set up stores would be two
// different devices, and a comparison between them would say nothing.
const myStore = new SignalStore();
await myStore.init(await KeyHelper.generateIdentityKeyPair(), KeyHelper.generateRegistrationId());

// ── 1. The wall BEFORE — without it the rest measures nothing ───────────────
{
  const session = await establishSession(myStore, member.deviceId, 1);
  ok(session === null, "before: with no learned bundle establishSession gives null (the measured wall)");
}

// 2945: the gate only learns from devices of the house's own roster.
const stranger = await makeMember();
{
  const res = await acceptSpaceBundleFrame(buildSpaceBundleFrame(SPACE, stranger.identity, stranger.bundle, false), SPACE, founder.deviceId);
  ok(res.peerId === null && !peerBundleStored(stranger.deviceId), "house unknown on this device: nothing learned");
}
localStorage.setItem("aregoland_spaces", JSON.stringify([{
  id: SPACE, name: "Haus", founderId: founder.deviceId, createdAt: "2026-01-01T00:00:00.000Z",
  members: [
    { deviceId: founder.deviceId, displayName: "G", role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: member.deviceId, displayName: "M", role: "guest", joinedAt: "2026-01-01T00:00:00.000Z" },
  ],
  channels: [], rooms: [], posts: [], reports: [], tags: [], visibility: "private",
}]));
{
  const res = await acceptSpaceBundleFrame(buildSpaceBundleFrame(SPACE, stranger.identity, stranger.bundle, false), SPACE, founder.deviceId);
  ok(res.peerId === null && res.wantsReply === false, "a genuine bundle of a device NOT in our roster: refused, no answer");
  ok(!peerBundleStored(stranger.deviceId), "and nothing stored");
}

// ── 2. Build the announcement and accept it ─────────────────────────────────
const announce = buildSpaceBundleFrame(SPACE, member.identity, member.bundle, false);
ok(!!announce, "the member builds an announcement out of its own bundle");
ok(announce.responderId === member.deviceId, "the announcement names its sender in the field the server has checked since 1273");
ok(isSpaceBundleFrame(announce), "the announcement is recognised as a bundle frame");

{
  const res = await acceptSpaceBundleFrame(announce, SPACE, founder.deviceId);
  ok(res.peerId === member.deviceId, "the founder accepts the announcement and knows the sender");
  ok(res.learned === true, "the bundle is new — which is why the founder says its version probe again");
  ok(res.wantsReply === true, "an announcement (no `reply`) wants our own bundle back");
  const stored = await getLearnedBundle(member.deviceId);
  ok(!!stored && stored.accountSig === member.bundle.accountSig, "the bundle is in the peer bundle store afterwards");
}

// ── 3. And now the way really carries: a real X3DH session ──────────────────
{
  const session = await establishSession(myStore, member.deviceId, 1);
  ok(!!session && session.isSignalSession === true,
     "after: establishSession builds a real X3DH session out of the learned bundle");
}

// ── 4. The counter-probes — four ways on which nothing may be learned ───────
{
  // (a) The sender name does not match the enclosed key.
  const wrongName = { ...announce, responderId: founder.deviceId };
  const res = await acceptSpaceBundleFrame(wrongName, SPACE, "anybody");
  ok(res.peerId === null, "wrong sender name: nothing learned (the id is derived from the key)");
  ok(!peerBundleStored(founder.deviceId), "and nothing stored");
}
{
  // (b) The bundle is signed with a FOREIGN account key.
  const foreignSig = await founder.signOwn(canonicalBundleString(member.bundle));
  const forged = buildSpaceBundleFrame(
    SPACE, member.identity, { ...member.bundle, accountSig: foreignSig }, false,
  );
  const before = (await getLearnedBundle(member.deviceId))?.accountSig ?? null;
  const res = await acceptSpaceBundleFrame(forged, SPACE, founder.deviceId);
  ok(res.peerId === null, "foreign signature: nothing learned");
  const after = (await getLearnedBundle(member.deviceId))?.accountSig ?? null;
  ok(before === after, "and the genuine bundle was not overwritten");
}
{
  // (c) The announcement belongs to another house.
  const res = await acceptSpaceBundleFrame(announce, "space-foreign", founder.deviceId);
  ok(res.peerId === null, "foreign house: nothing learned");
}
{
  // (d) Our own echo — otherwise the device would talk to itself.
  const res = await acceptSpaceBundleFrame(announce, SPACE, member.deviceId);
  ok(res.peerId === null, "own echo: nothing learned, no answer");
}

// ── 5. No ping-pong, no probe storm ─────────────────────────────────────────
{
  const answer = buildSpaceBundleFrame(SPACE, founder.identity, founder.bundle, true);
  ok(answer.reply === true, "an answer is marked as an answer");
  const res = await acceptSpaceBundleFrame(answer, SPACE, member.deviceId);
  ok(res.peerId === founder.deviceId, "the member learns the founder's bundle from the answer");
  ok(res.wantsReply === false, "an answer is never answered again (no ping-pong)");
}
{
  const res = await acceptSpaceBundleFrame(announce, SPACE, founder.deviceId);
  ok(res.peerId === member.deviceId, "the same bundle again is still accepted");
  ok(res.learned === false, "but not counted as new a second time (no probe storm)");
}
{
  // A genuinely new bundle of the same person (rotation every 7 days) counts again.
  const rotated = await makeMember(2);
  const fresh = { ...rotated.bundle, deviceId: member.deviceId };
  fresh.accountSig = await member.signOwn(canonicalBundleString(fresh));
  const res = await acceptSpaceBundleFrame(
    buildSpaceBundleFrame(SPACE, member.identity, fresh, false), SPACE, founder.deviceId,
  );
  ok(res.learned === true, "a rotated bundle of the same member counts as new again");
}

// ── 6. With no bundle of its own the line stays silent (fingerprint account) ─
{
  ok(buildSpaceBundleFrame(SPACE, member.identity, null, false) === null,
     "no bundle of our own → no announcement (silent instead of half)");
  ok(buildSpaceBundleFrame(SPACE, member.identity, { ...founder.bundle }, false) === null,
     "a bundle that does not belong to this device is not announced in the first place");
}

// ── 7. And the line really calls it ─────────────────────────────────────────
//
// The lines that make the finding go away: announce, accept, answer, and after
// learning say the version probe again. 2373c: these used to be regexes over
// SpacesScreen.tsx, and a `// ` in front of `sendOwnBundle(false)` kept them
// green. Now the meta line's real `open` builder is cut out of
// `connectSpaceMeta` and driven over a recording socket: what it SENDS is the
// measurement. The builder of the frame is the real `buildSpaceBundleFrame`
// (through the file's own imports); the accept step is handed in with a chosen
// result, because what is measured here is what the line does with it.
{
  const { ts, parse, findAll, cut, drive, importsFor, settle, code } = await import("./harness/source-reader.mjs");
  const SCREEN = "src/app/components/SpacesScreen.tsx";
  const sf = parse(SCREEN);
  // `const connectSpaceMeta = useCallback((spaceId) => { … keepSocketOpen({ open: () => … }) … })`
  const connectDecl = findAll(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText() === "connectSpaceMeta")[0];
  const openProp = connectDecl
    ? findAll(connectDecl, (n) => ts.isPropertyAssignment(n) && n.name.getText() === "open"
      && ts.isObjectLiteralExpression(n.parent) && ts.isCallExpression(n.parent.parent)
      && /keepSocketOpen$/.test(n.parent.parent.expression.getText()))[0]
    : undefined;
  const openCut = openProp ? cut(SCREEN, (n) => n === openProp.initializer) : { node: null };
  ok(!!openCut.node, "7-0 the meta line's open builder is cut out of connectSpaceMeta");

  if (openCut.node) {
    const real = await importsFor(SCREEN, ["buildSpaceBundleFrame", "SPACE_BUNDLE_FRAME"]);
    class FakeSocket {
      static OPEN = 1;
      constructor(url) { this.url = url; this.readyState = 1; this.sent = []; }
      send(s) { this.sent.push(JSON.parse(s)); }
      close() { this.readyState = 3; }
      addEventListener() {}
    }
    let onReady = null;
    const timers = [];
    const remembered = [];
    let acceptResult = null;
    const accepted = [];
    const scope = {
      ...real,
      WebSocket: FakeSocket,
      signalingWsUrl: () => "wss://test/ws-signal",
      spaceId: SPACE,
      roomId: `space-meta:${SPACE}`,
      identity: member.identity,
      loadLocalSignalBundle: () => member.bundle,
      SpaceVersionStore: { get: () => ({ version: 3, lastChangedBy: "", lastChangedRole: "guest", lastChangedAt: "" }), shouldAccept: () => false },
      attachSpaceSocketAuth: (_ws, _id, ready) => { onReady = ready; return () => false; },
      setTimeout: (fn) => { timers.push(fn); return 0; },
      acceptSpaceBundleFrame: async (data, sp, me) => { accepted.push({ data, sp, me }); return acceptResult; },
      rememberMemberBundle: (sp, peer) => { remembered.push({ sp, peer }); },
      metaWsRef: { current: null },
      spacesRef: { current: [] },
    };
    const line = drive(openCut.text, scope, { name: SCREEN });
    const ws = line.value();
    ok(ws instanceof FakeSocket, "7a the driven open builds a socket (the path runs)");
    const kinds = (list) => list.map((f) => (f.type === real.SPACE_BUNDLE_FRAME ? `bundle:${f.reply ? "reply" : "announce"}` : f.type));

    // Joining: after auth, the join goes out, then (on the 200 ms timer) the
    // version probe and our own bundle as an announcement.
    onReady?.();
    timers.splice(0).forEach((fn) => fn());
    const onJoin = kinds(ws.sent);
    ok(onJoin.includes("join") && onJoin.includes("space-version-probe"),
       "7b counter-probe: joining sends join and the version probe (the join path runs)");
    ok(onJoin.includes("bundle:announce"),
       "the house meta line announces its own bundle on joining");
    const ann = ws.sent.find((f) => f.type === real.SPACE_BUNDLE_FRAME);
    ok(!!ann && ann.responderId === member.deviceId && ann.bundle?.accountSig === member.bundle.accountSig,
       "7c the announcement carries our own real bundle");

    // An announcement from another member that is new to us: accept, answer, re-probe.
    const incoming = buildSpaceBundleFrame(SPACE, founder.identity, founder.bundle, false);
    const deliver = async (res) => {
      ws.sent.length = 0; accepted.length = 0; remembered.length = 0;
      acceptResult = res;
      ws.onmessage({ data: JSON.stringify(incoming) });
      await settle();
      return kinds(ws.sent);
    };
    let out = await deliver({ peerId: founder.deviceId, learned: true, wantsReply: true });
    ok(accepted.length === 1 && accepted[0].sp === SPACE && accepted[0].me === member.deviceId,
       "and accepts the other side's announcement (for this house, as this device)");
    ok(out.includes("bundle:reply"), "it answers an announcement with its own bundle");
    ok(out.includes("space-version-probe"),
       "and re-runs the version negotiation after a NEWLY learned bundle");
    ok(remembered.length === 1 && remembered[0].peer === founder.deviceId,
       "7d a newly learned bundle goes into the roster as well");

    // Counter-probes: a known bundle as an answer — no reply, no re-probe; a
    // refused frame — nothing at all.
    out = await deliver({ peerId: founder.deviceId, learned: false, wantsReply: false });
    ok(accepted.length === 1 && out.length === 0 && remembered.length === 0,
       "7e an already known answer sends nothing back (no ping-pong, no probe storm)");
    out = await deliver({ peerId: null, learned: false, wantsReply: false });
    ok(accepted.length === 1 && out.length === 0 && remembered.length === 0,
       "7f a refused frame sends nothing and remembers nothing");
  }
  warnPoint(code(SCREEN).includes("data.type === SPACE_BUNDLE_FRAME"),
     "the frame is recognised through the constant, not through a typed string");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
