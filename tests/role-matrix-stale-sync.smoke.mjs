// Task 5730 — a role right switched OFF and ON again never came back to its holder.
//
// The founder edited „Helfer“: „Sperren und bannen“ OFF, then ON. The editor
// showed ON, but the holder kept the right off — not after a reload, not after
// being re-added to the role. Cause: the house sync's stale path (version not
// newer than the receiver's) let the roster, the delegations, the AL-ID, the
// FSK grant, the folder policies and the node grants through the version gate
// — but not the signed role matrix. A member whose counter stood level with or
// ahead of the founder's lost the role edit there for good (the founder's silent
// re-sign `maintainRoleMatrix` bumps no version at all).
//
// Guards:
//   A. the matrix gate itself takes the OFF→ON sequence (strictly newer wins,
//      a replay of the OFF does not turn it back), and the holder's right
//      follows the taken matrix (`memberCanModerateBlocks`);
//   B. the stale path of the inbox writes EVERY signed record the full path
//      writes — the role matrix included — so no signed record is lost there;
//   C. the role form: closing an editor and opening „Rolle erstellen“ start
//      empty (a new role never carries the editor's switches).
//
// Runs as:  npx tsx tests/role-matrix-stale-sync.smoke.mjs

import { readFileSync } from "node:fs";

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "en", onLine: true }, configurable: true }); } catch { /* set already */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { signSpaceRoleMatrix, resolveIncomingRoleMatrix, roleMatrixSenderBehind } = await import("../src/app/lib/space-role-matrix-signature.ts");
const { memberCanModerateBlocks } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ── A. the gate takes OFF → ON ───────────────────────────────────────────────
console.log("\n── A. matrix gate: OFF then ON ──");
{
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  store.set("aregoland_identity", JSON.stringify({ deviceId, publicKeyJwk: idPub, privateKeyJwk: idPriv, keyType: "jwk", displayName: "F", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acctPub, privateKeyJwk: acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("cert-setup-failed");

  const SPACE = "space-5730";
  const T0 = Date.parse("2026-12-01T10:00:00.000Z");
  const helfer = (on) => [{ id: "role-h", name: "Helfer", color: "blue", permissions: {
    inviteMembers: false, removeMembers: false, manageChats: false, postNews: false, createEvents: false,
    reactNews: false, viewSettings: false, visibleSettingsSections: [], manageSchedule: false,
    reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, moderateCalls: false,
    manageRoles: false, moderateBlocks: on, moderateWishes: false } }];
  const sp = { id: SPACE, founderId: deviceId, roleDelegations: [] };
  const gOn1 = await signSpaceRoleMatrix({ ...sp, customRoles: helfer(true) }, { now: T0 });
  const gOff = await signSpaceRoleMatrix({ ...sp, customRoles: helfer(false), roleMatrix: gOn1 }, { now: T0 + 60_000 });
  const gOn2 = await signSpaceRoleMatrix({ ...sp, customRoles: helfer(true), roleMatrix: gOff }, { now: T0 + 120_000 });
  ok(!!gOn1 && !!gOff && !!gOn2, "the founder signs ON, OFF, ON");
  const base = { spaceId: SPACE, founderId: deviceId, knownDelegations: [], now: T0 + 180_000 };
  const off = await resolveIncomingRoleMatrix({ ...base, localCustomRoles: helfer(true), localGrant: gOn1, incomingCustomRoles: helfer(false), incomingGrant: gOff });
  ok(off.via === "incoming" && off.customRoles[0].permissions.moderateBlocks === false, "OFF is taken");
  const on = await resolveIncomingRoleMatrix({ ...base, localCustomRoles: off.customRoles, localGrant: off.roleMatrix, incomingCustomRoles: helfer(true), incomingGrant: gOn2 });
  ok(on.via === "incoming" && on.customRoles[0].permissions.moderateBlocks === true, "ON again is taken (strictly newer)");
  const replay = await resolveIncomingRoleMatrix({ ...base, localCustomRoles: on.customRoles, localGrant: on.roleMatrix, incomingCustomRoles: helfer(false), incomingGrant: gOff });
  ok(replay.via === "local" && replay.customRoles[0].permissions.moderateBlocks === true, "a replay of the OFF does not turn it back");
  const again = await resolveIncomingRoleMatrix({ ...base, localCustomRoles: on.customRoles, localGrant: on.roleMatrix, incomingCustomRoles: helfer(true), incomingGrant: gOn2 });
  ok(again.via === "local", "the same ON once more → local (no write churn on the stale path)");
  const holder = { deviceId: "b".repeat(24), role: "Helfer", roles: ["Helfer"] };
  ok(!memberCanModerateBlocks(holder, off.customRoles, false), "holder after OFF: no block right");
  ok(memberCanModerateBlocks(holder, on.customRoles, false), "holder after ON: block right back");
}

// ── B. the stale path writes every signed record ─────────────────────────────
console.log("\n── B. stale path of the house sync ──");
{
  const inbox = src("src/app/hooks/use-inbox-listener.ts");
  const start = inbox.indexOf("if (Array.isArray(msg.removedMembers)) {");
  const end = inbox.indexOf("// 1172c (Alt-Sender ohne Tombstone-Feld)");
  ok(start > 0 && end > start, "the stale roster bypass is found");
  const bypass = inbox.slice(start, end);
  // Every signed record the full path takes from its gate (925, 863f, 1107,
  // 1151, 2957, 3510am) must be written on the stale path as well.
  const signed = [
    ["role matrix", /customRoles: matrix925\.customRoles, roleMatrix: matrix925\.roleMatrix/],
    ["delegations", /roleDelegations: delegations863/],
    ["AL-ID grant", /alIdGrant: alIdRes1107\.alIdGrant/],
    ["FSK grant", /fskGrant: fskRes1151\.fskGrant/],
    ["folder policies", /folderSharePolicies: folderPoliciesNext2957/],
    ["node grants", /nodeGrants: nodeGrantsNext3510/],
  ];
  for (const [name, re] of signed) ok(re.test(bypass), `stale path writes the ${name}`);
  ok(/matrixChanged5730 = bypassFounderId863 === resolvedFounderId863\s*&& matrix925\.via === 'incoming'/.test(bypass),
    "the matrix only when the gate took it, against the local founder");
  ok(/canonicalRoleMatrix\(localSpace\.customRoles\) === matrixSnapCanon925/.test(bypass),
    "and only when no local edit happened since the snapshot");
  ok(/\|\| matrixChanged5730\) \{/.test(bypass), "a matrix change alone is reason to write");
  // The full path's own gate results: each one has its counterpart above.
  const full = inbox.slice(end);
  for (const [name, needle] of [["role matrix", "matrix925.roleMatrix"], ["AL-ID grant", "alIdRes1107.alIdGrant"], ["FSK grant", "fskRes1151.fskGrant"]]) {
    ok(full.includes(needle) && bypass.includes(needle), `${name}: full path and stale path both apply it`);
  }
}

// ── C. the role form starts empty ────────────────────────────────────────────
console.log("\n── C. role form ──");
{
  const screen = src("src/app/components/SpacesScreen.tsx");
  const reset = screen.match(/const resetRoleForm = \(\) => \{([\s\S]*?)\n  \};/);
  ok(!!reset && /setNewRolePerms\(emptyRolePerms\(\)\)/.test(reset[1]) && /setEditingRoleId\(null\)/.test(reset[1]),
    "resetRoleForm clears the switches and the edited role");
  const empty = screen.match(/const emptyRolePerms = \(\): CustomRole\["permissions"\] => \((\{[^)]*\})\);/);
  ok(!!empty && !/: true/.test(empty[1]) && /moderateBlocks: false/.test(empty[1]) && /moderateWishes: false/.test(empty[1]),
    "every right of a new role starts off");
  ok(/const startCreateRole = \(\) => \{\s*resetRoleForm\(\);\s*setShowCreateRole\(true\);/.test(screen), "„Rolle erstellen“ opens an empty form");
  ok(/label=\{t\('spaces\.createRole'\)\}\s*onClick=\{startCreateRole\}/.test(screen), "the create button uses it");
  ok(/onClick=\{\(\) => \{ setShowCreateRole\(false\); resetRoleForm\(\); \}\} aria-label=\{t\('common\.close'\)\}/.test(screen), "closing the editor clears it");
  ok(!/setShowCreateRole\(true\)\}/.test(screen), "no other path opens the form with old state");
}

// ── D. a sender with an older matrix is shown mine (5921) ────────────────────
// An Admin + „Helfer“ holder stood one matrix state behind (4011ao, card 6 P1):
// a member whose version counter is level with or ahead of the founder's never
// asks for the founder's sync, and when the founder pulls ITS state the newer
// matrix went nowhere. The inbox now sends this device's state back to a
// sender whose matrix is older than the one held here.
console.log("\n── D. push-back to a sender behind ──");
{
  const inbox = src("src/app/hooks/use-inbox-listener.ts");
  const at = inbox.indexOf("// 5921: the sender holds an OLDER role matrix");
  const gate = inbox.indexOf("const versionIn2945 =");
  ok(at > 0 && gate > at, "the push-back sits before the version gate (both paths reach it)");
  const block = inbox.slice(at, gate);
  ok(/roleMatrixSenderBehind\(matrix925, \(msg as any\)\.roleMatrix, resolvedFounderId863\)/.test(block),
    "the decision is roleMatrixSenderBehind over the gate's answer");
  ok(/existing\[idx\]\?\.founderId === resolvedFounderId863/.test(block), "only against the house's own founder");
  const F = "f".repeat(24);
  const kept = (at) => ({ via: "local", roleMatrix: { updated_at: at, founder_id: F } });
  ok(roleMatrixSenderBehind(kept(2000), { updated_at: 1000 }, F), "older sender matrix → behind");
  ok(roleMatrixSenderBehind(kept(2000), undefined, F), "sender without a matrix → behind");
  ok(!roleMatrixSenderBehind(kept(2000), { updated_at: 2000 }, F), "equal stamps → nothing (no ping-pong)");
  ok(!roleMatrixSenderBehind(kept(2000), { updated_at: 3000 }, F), "newer sender matrix the gate refused → nothing");
  ok(!roleMatrixSenderBehind({ via: "incoming", roleMatrix: { updated_at: 3000, founder_id: F } }, { updated_at: 3000 }, F), "a taken matrix → nothing");
  ok(!roleMatrixSenderBehind(kept(2000), { updated_at: 1000 }, "e".repeat(24)), "a matrix of another founder → nothing");
  ok(!roleMatrixSenderBehind({ via: "local" }, { updated_at: 1000 }, F), "no local matrix → nothing to show");
  ok(/findSpaceMember\(existing\[idx\]\?\.members, sender2945\)/.test(block), "only to a sender of my roster");
  ok(/matrixShown5921\(\)\.tryAcquire\(/.test(block) && /\.finally\(\(\) => matrixShown5921\(\)\.release\(\)\)/.test(block),
    "throttled per house and sender, slot released after the send");
  ok(/void sendSpaceSyncTo\(to5921, house\)/.test(block), "the stored house goes to the sender");
}

console.log(failed ? `\n${failed} FAILED` : "\nall green");
process.exit(failed ? 1 : 0);
