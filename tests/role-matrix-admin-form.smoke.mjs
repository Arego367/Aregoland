// 2912bu (2912am) / 3006a — the NEW signed form of a house's role matrix,
// the parts tests/space-role-matrix-signature.smoke.mjs does not pin down.
//
// Since 2912am the canonical matrix string has two forms: the old bare list
// (no admin switch on) and the object `{"roles":[…],"admin":[…]}` when the
// founder switched an admin right on. Rights after the first 13 flags are
// written only up to the last one set, so old signatures keep verifying.
// The neighbour smoke checks signing/verifying and "different bytes"; this
// one pins the exact form and the parser of the admin part, which decides
// what a signature covers and what `roleMatrixAdminAllows` reads.
//
// HOLDS (real module src/app/lib/space-role-matrix-signature.ts, no crypto):
//   A1  roleMatrixAdminFlags reads only the object form: non-string, the bare
//       list, broken JSON and an oversized string give no admin right
//   A2  unknown admin names are dropped and doubles collapse — on parse AND
//       when building the canonical form (an unknown name gives the old form)
//   A3  the admin frame is exactly {"roles":<the bare rows>,"admin":[…]},
//       also for an empty/absent role list
//   A4  the newer flags: written only up to the last one set — moderateWishes
//       alone keeps the zero for moderateBlocks in front of it
//   A5  roleMatrixIsCurrent compares in the form the stored grant names
//       (admin form current; changed roles or another founder: not current)
//   A6  roleMatrixAdminAllows: only from the current founder's grant, only
//       when the grant's string names the right
//
// Run:  npx tsx tests/role-matrix-admin-form.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const {
  canonicalRoleMatrix, roleMatrixAdminFlags, roleMatrixAdminAllows, roleMatrixIsCurrent, ROLE_MATRIX_ADMIN_FLAGS,
} = await import("../src/app/lib/space-role-matrix-signature.ts");

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const role = (id, name, on = []) => {
  const permissions = { visibleSettingsSections: [] };
  for (const k of on) permissions[k] = true;
  return { id, name, color: "blue", permissions };
};
const ROLES = [role("r-2", "Kasse", ["removeMembers"]), role("r-1", "Helfer", ["postNews"])];
const BARE = canonicalRoleMatrix(ROLES);

// A1
ok(same(ROLE_MATRIX_ADMIN_FLAGS, ["moderateBlocks"]), "A1a the admin switches are exactly [moderateBlocks]");
ok(same(roleMatrixAdminFlags(undefined), []) && same(roleMatrixAdminFlags(42), []), "A1b non-string → no admin right");
ok(same(roleMatrixAdminFlags(BARE), []), "A1c the bare list form carries no admin right");
ok(same(roleMatrixAdminFlags('{"admin":["moderateBlocks"]'), []), "A1d broken JSON → no admin right");
const huge = JSON.stringify({ roles: [], admin: ["moderateBlocks"], pad: "x".repeat(2_000_001) });
ok(same(roleMatrixAdminFlags(huge), []), "A1e an oversized string is not parsed");
ok(same(roleMatrixAdminFlags('{"roles":[],"admin":"moderateBlocks"}'), []), "A1f admin not a list → none");

// A2
ok(same(roleMatrixAdminFlags('{"roles":[],"admin":["bogus","moderateBlocks","moderateBlocks"]}'), ["moderateBlocks"]),
  "A2a parse: unknown names dropped, doubles collapse");
ok(canonicalRoleMatrix(ROLES, { admin: ["bogus"] }) === BARE, "A2b only unknown admin names → the old bare form");
ok(canonicalRoleMatrix(ROLES, { admin: ["moderateBlocks", "moderateBlocks", "bogus"] })
  === canonicalRoleMatrix(ROLES, { admin: ["moderateBlocks"] }), "A2c doubles/unknown names do not change the bytes");

// A3
const withAdmin = canonicalRoleMatrix(ROLES, { admin: ["moderateBlocks"] });
let parsed = null;
try { parsed = JSON.parse(withAdmin); } catch { /* stays null */ }
ok(!!parsed && same(Object.keys(parsed), ["roles", "admin"]), "A3a admin form = an object with exactly roles, admin (in that order)");
ok(!!parsed && same(parsed.roles, JSON.parse(BARE)) && same(parsed.admin, ["moderateBlocks"]),
  "A3b its roles are the bare rows, its admin the switch");
ok(canonicalRoleMatrix(undefined, { admin: ["moderateBlocks"] }) === '{"roles":[],"admin":["moderateBlocks"]}'
  && canonicalRoleMatrix([], { admin: ["moderateBlocks"] }) === '{"roles":[],"admin":["moderateBlocks"]}',
  "A3c no roles + admin switch → {\"roles\":[],\"admin\":[…]}");
ok(canonicalRoleMatrix(undefined) === "[]", "A3d no roles, no switch → []");

// A4
const flagsOf = (on) => JSON.parse(canonicalRoleMatrix([role("r", "R", on)]))[0][3];
ok(flagsOf([]) === "0".repeat(13), "A4a no new flag → the 13 fixed flags only");
ok(flagsOf(["moderateBlocks"]) === "0".repeat(13) + "1", "A4b moderateBlocks alone → one more digit");
ok(flagsOf(["moderateWishes"]) === "0".repeat(13) + "01", "A4c moderateWishes alone keeps the zero of moderateBlocks before it");
ok(flagsOf(["moderateBlocks", "moderateWishes"]) === "0".repeat(13) + "11", "A4d both → 11");
ok(flagsOf(["manageRoles"]) === "0".repeat(12) + "1", "A4e a set fixed flag at the end is not trimmed");

// A5
const F = "a".repeat(24);
const space = { founderId: F, customRoles: ROLES };
ok(roleMatrixIsCurrent({ ...space, roleMatrix: { founder_id: F, matrix: withAdmin } }), "A5a admin-form grant over the same roles → current");
ok(roleMatrixIsCurrent({ ...space, roleMatrix: { founder_id: F, matrix: BARE } }), "A5b bare grant over the same roles → current");
ok(!roleMatrixIsCurrent({ ...space, customRoles: [role("r-1", "Helfer", ["postNews", "manageRoles"])], roleMatrix: { founder_id: F, matrix: withAdmin } }),
  "A5c roles changed under an admin-form grant → not current");
ok(!roleMatrixIsCurrent({ ...space, roleMatrix: { founder_id: "b".repeat(24), matrix: withAdmin } }), "A5d grant of another founder → not current");

// A6
ok(roleMatrixAdminAllows({ ...space, roleMatrix: { founder_id: F, matrix: withAdmin } }, "moderateBlocks"), "A6a founder's admin-form grant → allowed");
ok(!roleMatrixAdminAllows({ ...space, roleMatrix: { founder_id: F, matrix: BARE } }, "moderateBlocks"), "A6b bare grant → not allowed");
ok(!roleMatrixAdminAllows({ ...space, roleMatrix: { founder_id: "b".repeat(24), matrix: withAdmin } }, "moderateBlocks"), "A6c another founder's grant → not allowed");
ok(!roleMatrixAdminAllows({ ...space }, "moderateBlocks"), "A6d no grant → not allowed");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
