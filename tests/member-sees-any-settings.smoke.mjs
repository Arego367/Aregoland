// 3041m (Tages-Review 3040, T6; commit 45405746, 2702cc) — the house tile
// „Einstellungen" is shown only to a member the settings view would show at
// least one section (`memberSeesAnySettings`, spaces-domain.ts). A role with
// „Einstellungen sehen" on and no section picked sees none: the tile would
// lead to an empty page.
//
// HOLDS (real spaces-domain.ts):
//   S1  no member → no tile; founder and admin → tile (bypass), also as a
//       secondary role
//   S2  a plain member, a guest → no tile
//   S3  each own right opens a section: invite, chats, roles → tile
//   S4  „Einstellungen sehen" with sections → tile; with NO section → none
//   S5  every role of the member counts (multi-role), only roles he holds
//
// Runs as:  npx tsx tests/member-sees-any-settings.smoke.mjs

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

const { memberSeesAnySettings } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const role = (name, permissions) => ({ id: `r-${name}`, name, color: "blue", permissions });
const roles = [
  role("Einlader", { inviteMembers: true }),
  role("Chatwart", { manageChats: true }),
  role("Rollenwart", { manageRoles: true }),
  role("Leser", { viewSettings: true, visibleSettingsSections: ["appearance"] }),
  role("Leer", { viewSettings: true, visibleSettingsSections: [] }),
  role("OhneListe", { viewSettings: true }),
  role("Nichts", {}),
];
const m = (...r) => ({ role: r[0], roles: r });
const sees = (member) => memberSeesAnySettings(member, roles);

ok(sees(undefined) === false, "S1 no member → no tile");
ok(sees(m("founder")) === true, "S1 founder → tile");
ok(sees(m("admin")) === true, "S1 admin → tile");
ok(sees(m("Nichts", "admin")) === true, "S1 admin as a secondary role → tile");
ok(sees({ role: "founder" }) === true, "S1 a record without `roles` falls back to `role`");

ok(sees(m("member")) === false, "S2 plain member → no tile");
ok(sees(m("guest")) === false, "S2 guest → no tile");
ok(sees(m("Nichts")) === false, "S2 a custom role without any right → no tile");

ok(sees(m("Einlader")) === true, "S3 „Mitglieder einladen\" opens its section → tile");
ok(sees(m("Chatwart")) === true, "S3 „Chats verwalten\" → tile");
ok(sees(m("Rollenwart")) === true, "S3 „Rollen verwalten\" → tile");

ok(sees(m("Leser")) === true, "S4 „Einstellungen sehen\" with a section → tile");
ok(sees(m("Leer")) === false, "S4 „Einstellungen sehen\" with NO section picked → no tile (no empty page)");
ok(sees(m("OhneListe")) === false, "S4 … also when the section list is missing");

ok(sees(m("Leer", "Leser")) === true, "S5 the second role's sections count");
ok(sees(m("Nichts", "Einlader")) === true, "S5 the second role's own right counts");
ok(memberSeesAnySettings(m("Fremd"), roles) === false, "S5 a role name the house does not define opens nothing");
ok(memberSeesAnySettings(m("Leser"), undefined) === false, "S5 no custom roles in the house → a custom role name opens nothing");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
