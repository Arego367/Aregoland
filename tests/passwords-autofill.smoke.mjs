// Passwort-Tresor (597j) — what the app hands Android's autofill service.
//
// Guards:
//   • only entries with a web address/app AND something to fill go over —
//     nothing else can ever be matched to a page, so nothing else leaves the
//     vault's storage;
//   • each item carries exactly the fields `AutofillVault.save` reads (id,
//     name, user, url, color, password, otp{secret,algorithm,digits,period});
//   • a password is passed exactly, spaces included; no password → no field.
//
// Runs as:  npx tsx tests/passwords-autofill.smoke.mjs

globalThis.window = globalThis;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};

const { autofillItems } = await import("../src/app/lib/passwords/autofill-sync.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { failed++; console.log(`  ✗ ${m}`); } };
const base = { tone: "violet", createdAt: "2026-10-15T00:00:00Z", updatedAt: "2026-10-15T00:00:00Z" };
const otp = { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", account: "me", issuer: "GitHub", algorithm: "SHA1", digits: 6, period: 30 };
const entries = [
  { ...base, id: "gh", name: "GitHub", username: "aras", password: " pw x ", url: "github.com", otp, note: "secret note" },
  { ...base, id: "wl", name: "WLAN Zuhause", password: "Fenster-Bank" },
  { ...base, id: "dx", name: "Dropbox", url: "dropbox.com", otp },
  { ...base, id: "nt", name: "Nur Notiz", url: "example.com", note: "x" },
];
const items = autofillItems(entries, () => "#123456");
ok(items.map((i) => i.id).join() === "gh,dx", "only entries with an address and something to fill");
const gh = items[0];
ok(JSON.stringify(Object.keys(gh).sort()) === JSON.stringify(["color", "id", "name", "otp", "password", "url", "user"]), "exactly the fields the shell reads");
ok(gh.password === " pw x " && gh.user === "aras" && gh.url === "github.com" && gh.color === "#123456", "values passed exactly");
ok(JSON.stringify(gh.otp) === JSON.stringify({ secret: otp.secret, algorithm: "SHA1", digits: 6, period: 30 }), "2FA key with its parameters, no account or issuer");
ok(!("note" in gh), "the note never leaves the vault");
const dx = items[1];
ok(!("password" in dx) && dx.user === "" && dx.otp, "code-only entry: no password field, empty user");

if (failed) { console.log(`\n✗ ${failed} failed`); process.exit(1); }
console.log("\n✓ passwords-autofill smoke green");
