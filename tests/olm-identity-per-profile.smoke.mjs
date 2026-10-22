// 3534d — every identity on a device has its own Olm account, as it has its
// own Signal store (3277). The Olm side of signal-identity-per-profile.
//
// What it holds down:
//   1. The main identity keeps `aregoland-olm`; a separated one gets
//      `aregoland-olm.<id>` — and a different Olm identity key in its bundle.
//   2. Sessions do not cross: what one identity stored for a peer is not in
//      the other's database.
//   3. The native mirror knows both (fixed list + the family), with the
//      account as the store whose emptiness means „wiped".
//   4. Dropping an identity (profile deleted) drops its Olm database too; the
//      start sweep drops an Olm store whose identity is gone — also one left
//      alone, without a Signal store beside it — and never the main one.
//
// Runs as:  npx tsx tests/olm-identity-per-profile.smoke.mjs
// Mutant:   tests/mutants/tests/olm-identity-per-profile.smoke.mjs.patch (the drop forgets the Olm store)

const env = await import("./olm-test-env.mjs");
const { ok, row, dbNames, finish, makeAccount } = env;

const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { storeLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { dropSignalIdentity, sweepLeftSignalIdentities } = await import("../src/app/lib/signal/identity-sweep.ts");
const { mirrorSpecFor, mirroredDbSpecs, IDB_MIRROR_DBS } = await import("../src/app/lib/native/idb-mirror.ts");
const { initializeOlm, olmEncrypt } = await import("../src/app/lib/olm/sessions.ts");

const settle = () => new Promise((r) => setTimeout(r, 20));
const acc = await makeAccount();
const main = await initializeKeyManager(acc.deviceId, acc.signingKey, null);
const sep = await initializeKeyManager(acc.deviceId, acc.signingKey, "profil-b");

// ── 1 ──
ok(dbNames.has("aregoland-olm") && dbNames.has("aregoland-olm.profil-b"), "1: aregoland-olm and aregoland-olm.<id>");
ok(main.bundle.olm.identityKey !== sep.bundle.olm.identityKey, "1: the separated identity publishes its own Olm key");
ok(row("aregoland-olm.profil-b", "account", "account")?.pickleKey?.length === 32, "1: with its own account and pickle key");

// ── 2 ──
const peer = await makeAccount();
const peerBundle = (await initializeKeyManager(peer.deviceId, peer.signingKey, "peer")).bundle;
await storeLearnedBundle(peer.deviceId, peerBundle);
await olmEncrypt(peer.deviceId, new TextEncoder().encode("von B"), "profil-b");
ok(row("aregoland-olm.profil-b", "sessions", peer.deviceId)?.sessions.length === 1, "2: B's session lies in B's database");
ok(row("aregoland-olm", "sessions", peer.deviceId) === undefined, "2: the main identity does not see it");

// ── 3 ──
ok(IDB_MIRROR_DBS.some((s) => s.db === "aregoland-olm" && s.primaryStore === "account"), "3: the main Olm store is mirrored, account = primary");
ok(mirrorSpecFor("aregoland-olm.profil-b")?.stores.map((s) => s.name).join(",") === "account,sessions,trusted",
  "3: a separated identity's Olm store has the same spec");
ok(mirrorSpecFor("aregoland-olm.") === undefined && mirrorSpecFor("aregoland-olmx") === undefined, "3: only the family, nothing else");
localStorage.setItem("aregoland_identity_keys", JSON.stringify({}));
ok(mirroredDbSpecs().some((s) => s.db === "aregoland-olm"), "3: in the dump/restore list");

// ── 4 ──
ok(await dropSignalIdentity("profil-b"), "4: dropping B succeeds");
await settle();
ok(!dbNames.has("aregoland-olm.profil-b"), "4: B's Olm database is gone with its Signal store");
ok(dbNames.has("aregoland-olm"), "4: the main one stays");
await initializeOlm("gone-olm-only"); // an Olm store with nothing beside it
await settle();
ok(dbNames.has("aregoland-olm.gone-olm-only"), "4: setup — a left-over Olm store");
const swept = await sweepLeftSignalIdentities([acc.deviceId, "peer"]);
ok(swept.includes("gone-olm-only") && !dbNames.has("aregoland-olm.gone-olm-only"), "4: the sweep drops an Olm store whose identity is gone");
ok(dbNames.has("aregoland-olm.peer"), "4: and keeps one whose identity is kept");
ok(dbNames.has("aregoland-olm"), "4: the main Olm store is never swept");

finish();
