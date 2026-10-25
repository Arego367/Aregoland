// Passwort-Tresor (597) — the entry store.
//
// Guards:
//   • create/update/remove write first and report honestly; a cleared field
//     disappears; the tile colour and createdAt survive an edit.
//   • a full store (QuotaExceeded) gives `undefined`/`false`/0 and leaves the
//     list as it was — nothing half-written.
//   • the Google transfer lands in ONE write; „schon im Tresor" by secret.
//   • filter counts, search over name/user/address/2FA account, sorting.
//   • what is read back or arrives from another device is shape-checked.
//
// Runs as:  npx tsx tests/passwords-entries.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const {
  addPasswordEntry,
  updatePasswordEntry,
  removePasswordEntry,
  loadPasswordEntries,
  importOtpAccounts,
  hasOtpSecret,
  countPasswordEntries,
  visiblePasswordEntries,
  isPasswordEntry,
  PASSWORDS_CHANGED_EVENT,
  initPasswordsSync,
} = await import("../src/app/lib/passwords/entries.ts");
initPasswordsSync();
// 3642z: the entries run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { resetLocalWriteState } = await import("../src/app/lib/local-store.ts");

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ✓ ${msg}`);
  else { fail++; console.log(`  ✗ ${msg}`); }
}
const realSet = localStorage.setItem;
const full = () => { localStorage.setItem = () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }; };
const unfull = () => { localStorage.setItem = realSet; };
const fresh = () => { store.clear(); resetLocalWriteState(); };
const otp = (secret, issuer, account = "me@example.com") => ({ secret, issuer, account, algorithm: "SHA1", digits: 6, period: 30 });

let events = 0;
addEventListener(PASSWORDS_CHANGED_EVENT, () => events++);

fresh();
ok(addPasswordEntry({ name: "   " }) === undefined, "a name is required");
const gh = addPasswordEntry({ name: " GitHub ", username: " aras ", password: " pw with spaces ", url: "github.com", otp: otp("JBSWY3DPEHPK3PXP", "GitHub") });
ok(gh && gh.name === "GitHub" && gh.username === "aras", "trimmed name and user");
ok(gh.password === " pw with spaces ", "the password is kept exactly, spaces included");
ok(isPasswordEntry(gh) && loadPasswordEntries().length === 1 && events > 0, "stored, shape valid, change event");
const tone = gh.tone;
const edited = updatePasswordEntry(gh.id, { name: "GitHub", username: "", password: "new", url: "github.com" });
ok(edited && edited.username === undefined && edited.otp === undefined, "cleared user and removed 2FA disappear");
ok(edited.tone === tone && edited.createdAt === gh.createdAt && edited.updatedAt >= gh.updatedAt, "tone and createdAt kept");
ok(updatePasswordEntry("nope", { name: "x" }) === undefined, "unknown id");

// full store
const before = JSON.stringify(loadPasswordEntries());
full();
ok(addPasswordEntry({ name: "Bank" }) === undefined, "full: create refused");
ok(updatePasswordEntry(gh.id, { name: "Renamed" }) === undefined, "full: update refused");
ok(removePasswordEntry(gh.id) === false, "full: delete refused");
ok(importOtpAccounts([otp("GEZDGNBVGY3TQOJQ", "X")], "2FA-Code") === 0, "full: transfer refused");
unfull();
resetLocalWriteState();
ok(JSON.stringify(loadPasswordEntries()) === before, "full: nothing half-written");

// transfer
fresh();
addPasswordEntry({ name: "GitHub", otp: otp("AAAAAAAAAAAAAAAA", "GitHub") });
const n = importOtpAccounts([otp("BBBBBBBBBBBBBBBB", "Discord"), otp("CCCCCCCCCCCCCCCC", "", "steam-user"), otp("DDDDDDDDDDDDDDDD", "", "")], "2FA-Code");
const all = loadPasswordEntries();
ok(n === 3 && all.length === 4, "three accounts in one go");
ok(all.some((e) => e.name === "Discord") && all.some((e) => e.name === "steam-user") && all.some((e) => e.name === "2FA-Code"), "names: issuer, else account, else fallback");
ok(hasOtpSecret(all, "AAAAAAAAAAAAAAAA") && !hasOtpSecret(all, "ZZZZZZZZZZZZZZZZ"), "already in the vault by secret");
ok(new Set(all.map((e) => e.id)).size === 4, "distinct ids");

// list
fresh();
addPasswordEntry({ name: "sparkasse", username: "aras.w", password: "x", url: "sparkasse.de" });
addPasswordEntry({ name: "Amazon", password: "y", otp: otp("EEEEEEEEEEEEEEEE", "Amazon", "shop@example.com") });
addPasswordEntry({ name: "Dropbox", otp: otp("FFFFFFFFFFFFFFFF", "Dropbox") });
const list = loadPasswordEntries();
const c = countPasswordEntries(list);
ok(c.all === 3 && c.passwords === 2 && c.codes === 2, "counts per filter");
ok(visiblePasswordEntries(list, "all", "", "de").map((e) => e.name).join() === "Amazon,Dropbox,sparkasse", "sorted by name, case-insensitive");
ok(visiblePasswordEntries(list, "codes", "", "de").length === 2 && visiblePasswordEntries(list, "passwords", "", "de").length === 2, "filters");
ok(visiblePasswordEntries(list, "all", "SPARKASSE.DE", "de").length === 1, "search the address");
ok(visiblePasswordEntries(list, "all", "shop@", "de")[0]?.name === "Amazon", "search the 2FA account");
ok(visiblePasswordEntries(list, "passwords", "dropbox", "de").length === 0, "filter and search together");

// shape check
ok(!isPasswordEntry({ id: "1", name: "x", tone: "red", createdAt: "", updatedAt: "" }), "unknown tone refused");
ok(!isPasswordEntry({ id: "1", name: "x", tone: "blue", createdAt: "", updatedAt: "", otp: { secret: "A", account: "", issuer: "", algorithm: "MD5", digits: 6, period: 30 } }), "unknown algorithm refused");
store.set("aregoland_passwords", JSON.stringify([...loadPasswordEntries(), { junk: true }]));
ok(loadPasswordEntries().length === 3, "junk in the store is skipped, the rest stays");

if (fail) {
  console.log(`\n✗ ${fail} failed`);
  process.exit(1);
}
console.log("\n✓ passwords-entries smoke green");
