// 4015d — the download records and their way to the public page run on the
// core (card 6 part 8d): `space-downloads.ts` and `space-download-publish.ts`
// are adapters. This drives the real adapters over the real core with real
// keys and the real cloud index.
//
//   1 a record is built and saved stamped, its stale write proof dropped; a
//     public record without a seal is refused before it is written
//   2 the founder seals it, the seal holds, the founder lists it publicly —
//     the public row links into the house's own storage
//   3 a writer with the room's tick may publish, a stranger may not; only a
//     founder device lists publicly
//   4 a chunked record lies in pieces and has no public link
//   5 the sweep forgets only what a deletion note proves
//
// MUTANT (tests/mutants/tests/house-download-records-adapter.smoke.mjs.patch):
// the adapter names a stranger a bridge → ✗ 3.
//
// Lauf: npx tsx tests/house-download-records-adapter.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.fetch = async () => { throw new TypeError("offline"); };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const dl = await import("../src/app/lib/space-downloads.ts");
const pub = await import("../src/app/lib/space-download-publish.ts");
const { markTombstone } = await import("../src/app/lib/device-sync-tombstones.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const F = await deriveDeviceIdFromJwk(id.publicKeyJwk);
const W = "a1a1a1a1a1a1a1a1a1a1a1a1";
const X = "999999999999999999999999";
ls.set("aregoland_identity", JSON.stringify({ deviceId: F, publicKeyJwk: id.publicKeyJwk, privateKeyJwk: id.privateKeyJwk, keyType: "jwk", displayName: "F", createdAt: "2026-01-01T00:00:00.000Z" }));
ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });

const S = "space-smoke-shelf";
const HASH = "ab".repeat(32);
ls.set("aregoland_spaces", JSON.stringify([{
  id: S, name: "Regal", founderId: F,
  members: [{ deviceId: F, role: "founder" }, { deviceId: W, role: "schreiber" }],
  rooms: [{ id: "r-1", name: "Offen", memberIds: [W] }],
  attachmentCloudFolder: { folderId: "fold-att", providers: [{ position: 0, provider: "custom-s3" }] },
}]));
ls.set("aregoland_space_room_rights", JSON.stringify([{ id: `r-1:${W}`, spaceId: S, roomId: "r-1", memberDeviceId: W, canSee: true, canUpload: true, canDelete: false, updatedAt: "2026-10-01T00:00:00.000Z" }]));
ls.set("aregoland_space_cloud_folder_secrets", JSON.stringify([{ id: `${S}:fold-att:0`, spaceId: S, folderId: "fold-att", position: 0, provider: "custom-s3", secrets: {}, config: { endpoint: "https://s3.example.eu", bucket: "regal" }, setByDeviceId: F, updatedAt: "2026-10-01T00:00:00.000Z" }]));

// 1
const built = dl.buildSpaceDownload({ spaceId: S, roomId: "r-1", entryId: "dl-1", title: "Plan", fileName: "plan.pdf", mimeType: "application/pdf", sizeBytes: 10, contentHash: HASH, storageProvider: "custom-s3", storageKey: dl.downloadStorageKey(S, "dl-1"), access: "open", createdByDeviceId: F });
ok(built.id === "dl-1" && built.storageKey === `space-downloads/${S}/dl-1` && built.entryKeyId === null && built.publicListed === false, "1 a record is built", JSON.stringify(built));
const saved = dl.saveSpaceDownload({ ...built, writeProof: { stale: true } }, "add");
ok(!("writeProof" in saved) && typeof saved.updatedAt === "string", "1 saved stamped, the stale proof dropped");
let refused = "";
try { dl.saveSpaceDownload({ ...built, publicListed: true }); } catch (e) { refused = e.message; }
ok(refused === "space_download_public_needs_seal", "1 a public record without a seal is refused", refused);
// 2
const seal = await dl.sealSpaceDownload(saved, { allowTouch: false });
ok(seal?.entry_id === "dl-1", "2 the founder seals it");
dl.saveSpaceDownload({ ...dl.getSpaceDownload("dl-1"), seal });
ok(await dl.downloadSealIsValid(dl.getSpaceDownload("dl-1")), "2 the seal holds");
const listed = await dl.setSpaceDownloadPublic("dl-1", true);
ok(listed?.publicListed === true, "2 the founder lists it publicly", JSON.stringify(listed)?.slice(0, 160));
const rows = await pub.publicDownloadsWire(S);
ok(rows.length === 1 && rows[0].public_url === `https://s3.example.eu/regal/space-downloads/${S}/dl-1`, "2 the public row links into the house's storage", JSON.stringify(rows));
// 3
ok(dl.mayPublishDownload(S, "r-1", W) === true, "3 a writer with the tick may publish");
ok(dl.mayPublishDownload(S, "r-1", X) === false, "3 a stranger may not");
ok(dl.mayListPublicly(S, F) === true && dl.mayListPublicly(S, W) === false, "3 only a founder device lists publicly");
// 4
const chunked = { spaceId: S, storageProvider: "custom-s3", storageKey: "k", sizeBytes: 20, chunkBytes: 8 };
ok(JSON.stringify(dl.downloadObjectKeys(chunked)) === '["k.c0","k.c1","k.c2"]' && dl.expectedChunkLength(chunked, 2, 3) === 4, "4 a chunked record lies in three pieces");
ok(pub.toWire({ ...listed, chunkBytes: 8 }).public_url === null, "4 and has no public link");
// 5
ls.set("aregoland_space_download_grants", JSON.stringify([
  { spaceId: S, entryId: "dl-gone", memberDeviceId: W, accountId: null, grantedAt: "2026-10-01T00:00:00.000Z", expiresAt: null },
  { spaceId: S, entryId: "dl-unproven", memberDeviceId: W, accountId: null, grantedAt: "2026-10-01T00:00:00.000Z", expiresAt: null },
]));
markTombstone("spaceidx_download", `${S}:dl-gone`, Date.now() - 1000);
const swept = await dl.sweepRemovedDownloads(S);
const left = JSON.parse(ls.get("aregoland_space_download_grants")).map((l) => l.entryId);
ok(swept === 1 && left.join() === "dl-unproven", "5 the sweep forgets only what a note proves", `${swept} ${left}`);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
