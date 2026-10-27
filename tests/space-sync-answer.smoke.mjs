// 3901u — a role given to a member while that member was offline reaches it
// when it comes back.
//
// The way back is the member's ask on opening the house (`space_sync_request`,
// 3510gg/2957cl); the founder's inbox answers it with
// `answerSpaceSyncRequest` (src/app/lib/space-sync-answer.ts). That answer was
// a hand-built copy of the house sync whose roster rows had lost `roleGrant`
// (the founder-signed role proof, 863) — the receiver takes no role change
// without it, so the member stayed a guest (tester on dev, 3764t → 3901u).
//
// HOLDS:
//   A1  the answer to the member carries its new roles WITH the founder's
//       role proof
//   A2  the answer is the one house sync of every other path
//       (`buildSyncPayload` for that member) — no second copy that can drift
//   A3  it goes out to the asker, the house as stored now
//   A4  a stranger's ask on a private house gets nothing, and nothing is sent
//       (S10, `buildSyncPayload` decides)
//
// Mutant: tests/mutants/tests/space-sync-answer.smoke.mjs.patch — the answer
//         drops `roleGrant` from the roster rows (the old copy): A1 and A2 red.
//
// Runs as:  npx tsx tests/space-sync-answer.smoke.mjs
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set already */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };

const { saveSpaces, loadSpaces, buildSyncPayload } = await import("../src/app/lib/spaces-domain.ts");
const { answerSpaceSyncRequest } = await import("../src/app/lib/space-sync-answer.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  XX  ${m}`); } };

const F = "AL-FOUNDER-1", C = "AL-TRAINER-C", X = "AL-STRANGER-X";
const grant = { v: 1, spaceId: "verein-1", memberId: C, roles: ["trainer"], signedBy: F, signedAt: "2026-10-27T08:00:00.000Z", sig: "c2lnbmF0dXJl" };
saveSpaces([{
  id: "verein-1", name: "Prüf-Verein", description: "", template: "verein", color: "#4f46e5",
  founderId: F, visibility: "private", createdAt: "2026-10-27T07:00:00.000Z",
  members: [
    { deviceId: F, displayName: "Prüf-A", role: "founder", roles: ["founder"], joinedAt: "2026-10-27T07:00:00.000Z" },
    // The role was given while C was offline: the row carries the new roles and the proof.
    { deviceId: C, displayName: "Prüf-C", role: "trainer", roles: ["trainer"], joinedAt: "2026-10-27T07:10:00.000Z", updatedAt: "2026-10-27T08:00:00.000Z", roleGrant: grant },
  ],
  customRoles: [{ id: "trainer", name: "Trainer", permissions: ["read", "write"] }],
  channels: [], rooms: [], posts: [], removedMembers: [],
}]);
const house = loadSpaces().find((s) => s.id === "verein-1");
ok(!!house, "stage: the house is stored");

const sent = [];
const send = (to, space) => { sent.push({ to, space }); return Promise.resolve(); };
const answer = answerSpaceSyncRequest(C, "verein-1", send);
const row = answer?.members?.find((m) => m.deviceId === C);
ok(JSON.stringify(row?.roles) === JSON.stringify(["trainer"]), "A1 the member's new roles are in the answer");
ok(JSON.stringify(row?.roleGrant) === JSON.stringify(grant), "A1 … with the founder's role proof");
ok(JSON.stringify(answer) === JSON.stringify(buildSyncPayload(house, C)), "A2 the answer is the house sync every other path sends");
ok(sent.length === 1 && sent[0].to === C && sent[0].space.id === "verein-1", "A3 it goes out to the asker, once");

sent.length = 0;
const stranger = answerSpaceSyncRequest(X, "verein-1", send);
ok(stranger === null && sent.length === 0, "A4 a stranger's ask on a private house gets nothing");
ok(answerSpaceSyncRequest(C, "kein-haus", send) === null && sent.length === 0, "A4 an unknown house: nothing");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nspace-sync-answer: all checks passed");
