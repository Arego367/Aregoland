// Identity creation safety at boot (2942, Tile 3 audit 3.1).
//
// Checks the properties, not the wording:
//   1) An unreadable identity blob is NOT "no identity": quarantined (raw value
//      copied aside, original untouched), and the first quarantine stays.
//   2) A stub blob without a device ID reads as no identity (loadIdentity null)
//      and is held the same way.
//   3) The blind writers (setVerwalterConfirmed, setKindStatus, removeVerwalter)
//      write nothing when there is no identity — no stub without keys.
//   4) setKindStatus on a store that refuses the write: returns false, and the
//      child lock still holds for the session (fails closed).
//   5) A 410 on /whoami counts only with the server's `account_deleted` body;
//      clearAccountEnded takes the marker away.
//   6) The native restore: a half-written restore is taken out again (all or
//      nothing) and the failure flag stands; its second way out sets the
//      mirror aside under held/ instead of deleting it (2942aj).
//   7) A staged link at boot (2942aj): the start asks the server about the
//      staged device before creating anything — no answer or "not linked"
//      keeps the staged copy and creates nothing; linked → it becomes the
//      identity; only the person's discard drops it. A staged copy for another
//      account is not thrown away while the server has not answered.
//
// Runs as:  npx tsx tests/identity-boot-safety.smoke.mjs

const store = new Map();
let refuseWrites = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuseWrites) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.fetch = async () => { throw new Error("offline"); };

const IDENTITY_KEY = "aregoland_identity";
const QUARANTINE_KEY = "aregoland_identity_quarantine";

const identity = await import("../src/app/auth/identity.ts");
const { isAccountDeletedAnswer, clearAccountEnded, markAccountEnded, isAccountEnded } = await import("../src/app/auth/account-ended.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.log(`✗ ${msg}`); }
}

// 1) unreadable blob
store.clear();
store.set(IDENTITY_KEY, "{not json");
ok(identity.loadIdentity() === null, "1: unreadable blob → loadIdentity null");
ok(identity.quarantineUnreadableIdentity() === true, "1: unreadable blob → held (no new account)");
ok(store.get(QUARANTINE_KEY) === "{not json", "1: raw value copied to the quarantine key");
ok(store.get(IDENTITY_KEY) === "{not json", "1: original left untouched");
store.set(IDENTITY_KEY, "{other garbage");
identity.quarantineUnreadableIdentity();
ok(store.get(QUARANTINE_KEY) === "{not json", "1: the first quarantined value stays");

// absent / fine
store.clear();
ok(identity.quarantineUnreadableIdentity() === false, "1: no blob → nothing held (creation may go on)");
const created = await identity.createIdentity("");
ok(identity.quarantineUnreadableIdentity() === false, "1: readable identity → nothing held");
ok(!store.has(QUARANTINE_KEY), "1: … and nothing quarantined");

// 2) stub without deviceId
store.clear();
store.set(IDENTITY_KEY, JSON.stringify({ is_child: true, guardians: ["abc"] }));
ok(identity.loadIdentity() === null, "2: stub without device ID → loadIdentity null");
ok(identity.quarantineUnreadableIdentity() === true, "2: stub → held, not run on");
store.clear();
store.set(IDENTITY_KEY, "null");
ok(identity.loadIdentity() === null && identity.quarantineUnreadableIdentity() === true, "2: \"null\" blob → held");

// 3) blind writers
store.clear();
identity.setVerwalterConfirmed(true);
ok(!store.has(IDENTITY_KEY), "3: setVerwalterConfirmed without identity writes nothing");
ok(identity.setKindStatus("p1") === false && !store.has(IDENTITY_KEY), "3: setKindStatus without identity writes nothing");
identity.removeVerwalter("p1");
ok(!store.has(IDENTITY_KEY), "3: removeVerwalter without identity writes nothing");
ok(identity.isChildAccount() === false, "3: … and no child status appears from nowhere");

// with identity: writers work
store.clear();
store.set(IDENTITY_KEY, JSON.stringify({ ...created, isMainDevice: undefined }));
ok(identity.setKindStatus("p1") === true, "3: setKindStatus with identity → stored");
ok(identity.isChildAccount() === true && identity.getVerwalter().includes("p1"), "3: … child with guardian");
identity.removeVerwalter("p1");
ok(identity.isChildAccount() === false, "3: removeVerwalter → no longer a child");
// 2958bo: the `false` an unlinked account got in every auth_ok does not outlive
// a new guardian — unknown until the server answers again.
store.set(IDENTITY_KEY, JSON.stringify({ ...created, isMainDevice: undefined, guardian_confirmed: false }));
ok(identity.hasConfirmedVerwalter() === false, "3: stale false read before the link");
identity.setKindStatus("p3");
ok(identity.hasConfirmedVerwalter() === true && identity.isVerwalterConfirmedByServer() === false,
   "3: new guardian → old answer dropped (display: open, strict: unknown = no)");
identity.setVerwalterConfirmed(false);
identity.setKindStatus("p3");
ok(identity.hasConfirmedVerwalter() === false, "3: the same guardian again keeps the server's answer");

// 4) fails closed on a refused write
refuseWrites = true;
const res = identity.setKindStatus("p2");
refuseWrites = false;
ok(res === false, "4: refused write → setKindStatus false");
store.set(IDENTITY_KEY, JSON.stringify({ ...created, is_child: false }));
ok(identity.isChildAccount() === true, "4: child lock holds for the session although nothing stored");

// 5) 410 body check
const resp = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
ok(await isAccountDeletedAnswer(resp(410, { error: "account_deleted" })) === true, "5: 410 + account_deleted → deleted");
ok(await isAccountDeletedAnswer(resp(410)) === false, "5: bare 410 → not deleted");
ok(await isAccountDeletedAnswer(resp(410, { error: "gone" })) === false, "5: 410 with another error → not deleted");
ok(await isAccountDeletedAnswer(resp(200, { error: "account_deleted" })) === false, "5: 200 → not deleted");
const r410 = resp(410, { error: "account_deleted" });
await isAccountDeletedAnswer(r410);
ok(!r410.bodyUsed, "5: body stays readable for the caller");
markAccountEnded();
ok(isAccountEnded() === true, "5: marker set");
clearAccountEnded();
ok(isAccountEnded() === false, "5: clearAccountEnded takes it away");

// 6) native restore, all or nothing
{
  store.clear();
  const enc = (s) => Buffer.from(s, "utf8").toString("base64");
  const fileOf = (key) => "kv/" + Buffer.from(key, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
  const mirror = new Map([
    [fileOf(IDENTITY_KEY), '{"deviceId":"x"}'],
    [fileOf("aregoland_contacts"), "[1,2,3]"],
    [fileOf("aregoland_big"), "zzz"],
  ]);
  globalThis.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      if (cmd === "app_storage_list") return [...mirror.keys()];
      if (cmd === "app_storage_stat") return mirror.has(args.storageKey) ? Buffer.byteLength(mirror.get(args.storageKey)) : null;
      if (cmd === "app_storage_read") return enc(mirror.get(args.storageKey).slice(args.offset, args.offset + args.maxLen));
      throw new Error("unknown " + cmd);
    },
    transformCallback: () => 0,
  };
  // the third key is refused by the store
  const realSet = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (k, v) => {
    if (k === "aregoland_big") { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    realSet(k, v);
  };
  const { restoreLocalStorageIfWiped } = await import("../src/app/lib/native/storage-mirror-boot.ts");
  await restoreLocalStorageIfWiped();
  globalThis.localStorage.setItem = realSet;
  ok(globalThis.__aregolandRestoreFailed === true, "6: refused write → restore marked failed");
  ok(!store.has(IDENTITY_KEY) && !store.has("aregoland_contacts"), "6: half restore taken out again (the retry restores anew)");
  delete globalThis.__aregolandRestoreFailed;
  await restoreLocalStorageIfWiped();
  ok(globalThis.__aregolandRestoreFailed !== true && store.get(IDENTITY_KEY) === '{"deviceId":"x"}' && store.get("aregoland_big") === "zzz", "6: retry with room → whole state back");

  // 2942aj: the second way out — the mirror is set aside (renamed), not deleted, anchor last.
  const renames = [];
  mirror.set("idb/signal.json", "{}");
  globalThis.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    if (cmd === "app_storage_list") return [...mirror.keys()].filter((k) => k.startsWith(args.prefix + "/"));
    if (cmd === "app_storage_rename") {
      renames.push(args.toKey);
      mirror.set(args.toKey, mirror.get(args.fromKey)); mirror.delete(args.fromKey);
      return;
    }
    throw new Error("unknown " + cmd);
  };
  const { holdMirrorAside } = await import("../src/app/lib/native/storage-mirror-boot.ts");
  await holdMirrorAside();
  ok(![...mirror.keys()].some((k) => k.startsWith("kv/") || k.startsWith("idb/")), "6: start fresh → nothing left under kv/ or idb/ for the restore");
  ok(renames.length === 4 && renames.every((k) => /^held\/\d+\//.test(k)) && mirror.size === 4, "6: … every file kept under held/<time>/");
  ok(renames.at(-1).endsWith(fileOf(IDENTITY_KEY)), "6: … the anchor is moved last");
  delete globalThis.__TAURI_INTERNALS__;
}

// 7) staged link at boot
{
  const STAGED_KEY = "aregoland_identity_link_staged";
  store.clear();
  const made = await identity.createIdentity("");
  const stagedIdentity = JSON.parse(store.get(IDENTITY_KEY));
  ok(stagedIdentity.deviceId === made.deviceId, "7: setup — a staged identity");
  const stage = (hash = "anchor-1") => {
    store.clear();
    store.set(STAGED_KEY, JSON.stringify({ hash, identity: stagedIdentity, attestationChain: null }));
  };
  const answers = (whoami, recover) => async (url) => {
    // 2955 (E): `/whoami` goes as a POST `Request` with an absolute URL.
    const u = url instanceof Request ? new URL(url.url).pathname : String(url);
    if (u.startsWith("/whoami/")) {
      if (whoami === "offline") throw new Error("offline");
      return new Response(whoami === 200 ? "{}" : JSON.stringify({ error: "not_found" }), { status: whoami });
    }
    if (u === "/eudi/recover") {
      if (recover === 429) return new Response("{}", { status: 429 });
      return new Response(JSON.stringify({ found: true, device_id: "primary-dev", fsk_level: 16, profile: null }), { status: 200 });
    }
    throw new Error("unexpected " + u);
  };

  stage(); globalThis.fetch = answers("offline");
  ok(await identity.resumeStagedLink() === "unknown", "7: no answer → unknown");
  ok(store.has(STAGED_KEY) && identity.loadIdentity() === null, "7: … staged copy kept, no identity created");

  stage(); globalThis.fetch = answers(404);
  ok(await identity.resumeStagedLink() === "not_linked", "7: server does not know the device → not_linked");
  ok(store.has(STAGED_KEY) && identity.loadIdentity() === null, "7: … still kept — only the person discards it");
  identity.discardStagedLink();
  ok(!store.has(STAGED_KEY), "7: discardStagedLink drops it");

  stage(); globalThis.fetch = answers(200, 429);
  ok(await identity.resumeStagedLink() === "unknown", "7: linked but recover braked → unknown, nothing half-adopted");
  ok(store.has(STAGED_KEY) && identity.loadIdentity() === null, "7: … staged copy kept");

  stage(); globalThis.fetch = answers(200, 200);
  ok(await identity.resumeStagedLink() === "adopted", "7: server holds the device → adopted");
  ok(identity.loadIdentity()?.deviceId === stagedIdentity.deviceId, "7: … the staged identity is now this device's identity");
  ok(!store.has(STAGED_KEY) && store.get("aregoland_eudi_hash") === "anchor-1", "7: … staged copy gone, anchor stored");

  stage("anchor-1"); globalThis.fetch = answers("offline");
  let threw = "";
  try { await identity.addThisDeviceToEudi("anchor-2", { deviceId: "p", alId: null, fskLevel: 0, profile: null, isChild: false, guardianIds: [], callsEnabled: true, maxCallParticipants: 2 }); }
  catch (e) { threw = e?.message ?? String(e); }
  ok(threw === "identity_link_pending" && store.has(STAGED_KEY), "7: another account, no answer → refused, staged copy for the first kept");

  const appSrc = (await import("node:fs")).readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  const boot = appSrc.slice(appSrc.indexOf("quarantineUnreadableIdentity()) {"));
  ok(boot.indexOf("resumeStagedLink()") > 0 && boot.indexOf("resumeStagedLink()") < boot.indexOf('createIdentity("")'),
    "7: the start asks about a staged link before it creates an identity");

  // A link staged OVER an identity (the silently created one linked to an
  // existing account): the stored identity stays until the server's yes. Died
  // after that yes, the start must still finish it — not run on as a device the
  // account no longer knows.
  const other = { ...stagedIdentity, deviceId: "silent-dev" };
  stage(); store.set(IDENTITY_KEY, JSON.stringify(other)); globalThis.fetch = answers(200, 200);
  ok(await identity.resumeStagedLink() === "adopted" && identity.loadIdentity()?.deviceId === stagedIdentity.deviceId,
    "7: staged over an existing identity, linked → the staged one replaces it");
  const tail = boot.slice(0, boot.indexOf("identityRef.current = existing;"));
  const elseAt = tail.lastIndexOf("} else {");
  ok(elseAt > tail.indexOf('createIdentity("")') && tail.indexOf("resumeStagedLink()", elseAt) > elseAt,
    "7: the start also resumes a staged link when an identity already exists");
  globalThis.fetch = async () => { throw new Error("offline"); };
}

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
if (fail) process.exit(1);
