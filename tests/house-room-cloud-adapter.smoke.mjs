// 4015a — the house cloud's room gate runs on the core (card 6 part 8a):
// `space-room-cloud.ts` and `house-cloud-rights.ts` are adapters. This drives
// the real adapters over the real core, with the cloud index (card 10) in the
// real stores and the bridges from the real delegation policy.
//
//   1 the bridge lets a member with the room's tick upload, refuses one without,
//     refuses a removed member and a stranger, and lets itself and a bridge through
//   2 a folder's room along its parent chain; a cycle and a missing parent fail closed
//   3 a guest only reads in the room-less area; the attachment storage is everyone's
//   4 the write gate: the founder alone switches a download public, a writer
//     cannot take over the founder's file, a fresh folder chain waits (unresolved)
//   5 the delete gate: an ex-delegate's back-dated delete falls to the member rules
//   6 setting a room's folder stores the house stamped; the same again changes nothing
//   7 the house cloud's rights from a role
//
// MUTANT (tests/mutants/tests/house-room-cloud-adapter.smoke.mjs.patch):
// the adapter tells the core nobody is a bridge → ✗ 1.
//
// Lauf: npx tsx tests/house-room-cloud-adapter.smoke.mjs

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

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const RC = await import("../src/app/lib/space-room-cloud.ts");
const { houseCloudRights } = await import("../src/app/lib/house-cloud-rights.ts");
const { loadSpaces } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const NOW = Date.now();
const DAY = 86_400_000;
const F = "f0f0f0f0f0f0f0f0f0f0f0f0";
const W = "a1a1a1a1a1a1a1a1a1a1a1a1";
const N = "a3a3a3a3a3a3a3a3a3a3a3a3";
const G = "b1b1b1b1b1b1b1b1b1b1b1b1";
const DX = "d2d2d2d2d2d2d2d2d2d2d2d2";
const B = "e1e1e1e1e1e1e1e1e1e1e1e1";
const ME = "c1c1c1c1c1c1c1c1c1c1c1c1";
const RM = "888888888888888888888888";
const X = "999999999999999999999999";
const S = "space-smoke-cloud";
const HASH = "ab".repeat(32);
const iso = (ms) => new Date(ms).toISOString();

const house = {
  id: S, name: "H", founderId: F, createdAt: iso(NOW - 30 * DAY),
  members: [
    { deviceId: F, role: "founder" }, { deviceId: W, role: "schreiber" }, { deviceId: N, role: "schreiber" },
    { deviceId: G, role: "guest" }, { deviceId: DX, role: "schreiber" }, { deviceId: B, roles: ["schreiber", "verwalter"] }, { deviceId: ME, role: "schreiber" },
  ],
  removedMembers: [{ deviceId: RM }],
  rooms: [{ id: "room-a", name: "A", cloudFolderId: "fold-a" }, { id: "room-b", name: "B" }],
  attachmentCloudFolder: { folderId: "fold-att" },
  roleDelegations: [{ v: 1, space_id: S, founder_id: F, delegate_device_id: DX, capabilities: ["assign-room-rights"], issued_at: NOW - 40 * DAY, expires_at: NOW - 10 * DAY }],
};
const right = (room, member, up) => ({ id: `${room}:${member}`, spaceId: S, roomId: room, memberDeviceId: member, canSee: true, canUpload: up, canDelete: false, updatedAt: iso(NOW - DAY) });
const folder = (id, parentFolderId, by = F) => ({ id, spaceId: S, name: id, parentFolderId, createdByDeviceId: by, updatedAt: iso(NOW - DAY) });
const file = (id, folderId, by, extra = {}) => ({ id, spaceId: S, folderId, name: id, createdByDeviceId: by, updatedAt: iso(NOW - DAY), deletedAt: null, ...extra });

ls.set("aregoland_spaces", JSON.stringify([house]));
ls.set("aregoland_space_room_rights", JSON.stringify([right("room-a", W, true), right("room-a", N, false), right("room-a", RM, true)]));
ls.set("aregoland_space_index_folders", JSON.stringify([folder("fold-a", null), folder("fold-a-sub", "fold-a"), folder("fold-free", null), folder("cyc-1", "cyc-2"), folder("cyc-2", "cyc-1"), folder("orphan", "gone")]));
ls.set("aregoland_space_index_files", JSON.stringify([file("file-founder", "fold-free", F), file("file-mine", "fold-free", W)]));
ls.set(`aregoland_space_delegation:${S}`, JSON.stringify({ roles: ["verwalter"], issuedDeviceIds: [B], lastIssuedAt: iso(NOW - DAY), expiresAt: NOW + DAY }));
ls.set("aregoland_identity", JSON.stringify({ deviceId: ME, publicKeyJwk: {}, privateKeyJwk: {}, keyType: "jwk", displayName: "V", createdAt: iso(NOW) }));

// 1
{
  const at = (who, op = "upload") => RC.evaluateRoomCloudAccess(S, "fold-a-sub", op, who);
  ok(at(W).allowed === true && at(W).reason === "granted" && at(W).roomId === "room-a", "1 a member with the tick uploads in the room", JSON.stringify(at(W)));
  ok(at(N).allowed === false && at(N).reason === "denied", "1 one without the tick does not", JSON.stringify(at(N)));
  ok(at(RM).reason === "not-member" && at(X).reason === "not-member", "1 a removed member and a stranger are refused", `${JSON.stringify(at(RM))} ${JSON.stringify(at(X))}`);
  ok(at(ME).reason === "self" && at(null).reason === "self", "1 the bridge's own operation passes");
  ok(at(B).reason === "bridge" && at(F).reason === "bridge", "1 a bridge and the founder pass as bridges", `${JSON.stringify(at(B))} ${JSON.stringify(at(F))}`);
  ok(RC.evaluateRoomAccess(S, "room-a", "upload", W) === true && RC.evaluateRoomAccess(S, "room-a", "upload", N) === false, "1 the same per room");
}
// 2
{
  ok(RC.resolveRoomForFolder(S, "fold-a-sub") === "room-a", "2 a sub-folder inherits its room");
  const free = RC.resolveRoomForFolderStrict(S, "fold-free");
  ok(free.known === true && free.roomId === null, "2 a room-less folder is known and room-less", JSON.stringify(free));
  const cyc = RC.resolveRoomForFolderStrict(S, "cyc-1");
  const orphan = RC.resolveRoomForFolderStrict(S, "orphan");
  ok(cyc.known === false && orphan.known === false, "2 a cycle and a missing parent fail closed", `${JSON.stringify(cyc)} ${JSON.stringify(orphan)}`);
}
// 3
{
  ok(RC.evaluateRoomCloudAccess(S, "fold-free", "see", G).allowed === true, "3 a guest reads the room-less area");
  ok(RC.evaluateRoomCloudAccess(S, "fold-free", "upload", G).allowed === false, "3 a guest does not upload there");
  const att = RC.evaluateRoomCloudAccess(S, "fold-att", "upload", G);
  ok(att.allowed === true && att.reason === "no-room", "3 the attachment storage takes everyone's attachments", JSON.stringify(att));
}
// 4
{
  const pub = { id: "dl", spaceId: S, roomId: "room-a", access: "open", contentHash: HASH, sizeBytes: 1, entryKeyId: null, publicListed: true, seal: { space_id: S, entry_id: "dl", content_hash: HASH, access: "open" } };
  const w = (kind, record, signer) => RC.mayDeviceWriteIndexRecord({ spaceId: S, kind, record, signerDeviceId: signer, at: NOW });
  ok(w("download", pub, F) === "allow" && w("download", pub, W) === "deny" && w("download", pub, B) === "deny", "4 only the founder switches a download public");
  ok(w("file", file("file-founder", "fold-free", W), W) === "deny", "4 a writer cannot take over the founder's file");
  ok(w("file", file("file-mine", "fold-free", W, { name: "neu" }), W) === "allow", "4 a writer renames his own");
  ok(w("file", file("file-new", "fold-later", W), W) === "unresolved", "4 a file in a folder still on its way waits");
}
// 5
{
  const d = (signer, at) => RC.mayDeviceDeleteIndexRecord({ spaceId: S, kind: "file", recordId: "file-founder", claimedRoomId: null, signerDeviceId: signer, at });
  ok(d(DX, NOW - 20 * DAY) === false, "5 an ex-delegate's back-dated delete does not pass");
  ok(d(F, NOW) === true, "5 the founder's does");
  ok(RC.mayDeviceDeleteIndexRecord({ spaceId: S, kind: "file", recordId: "file-mine", claimedRoomId: null, signerDeviceId: W, at: NOW }) === true, "5 a writer deletes his own room-less file");
}
// 6
{
  ok(RC.setRoomCloudFolder(S, "room-b", "fold-free") === true, "6 a room gets a folder");
  const room = loadSpaces().find((s) => s.id === S)?.rooms?.find((r) => r.id === "room-b");
  ok(room?.cloudFolderId === "fold-free" && typeof room?.cloudFolderSetAt === "string", "6 stored with its stamp", JSON.stringify(room));
  ok(RC.setRoomCloudFolder(S, "room-b", "fold-free") === false, "6 the same again changes nothing");
  ok(RC.setRoomCloudFolder(S, "room-none", "fold-free") === false, "6 an unknown room changes nothing");
}
// 7
{
  const r = houseCloudRights("guest");
  const a = houseCloudRights("admin");
  ok(r.canWrite === false && a.canDelete === true && a.isFounder === false && houseCloudRights("founder").isFounder === true, "7 the rights from a role", JSON.stringify({ r, a }));
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
