// 5798 — a failed provider connection test never shows an internal code.
//
// Before: the house folder's „Eigener S3-Server" form answered „Verbindung
// fehlgeschlagen: storage_adapter_s3_config_incomplete" — the raw code of the
// core (P9 / 2996k: never an internal code), and without saying what is missing.
//
//   1-2  the core's incomplete codes are the ones the interface maps (S3, WebDAV)
//   3-4  an incomplete config names the missing fields, with and without the form
//   5    a filled config (region empty) is not incomplete — region defaults in the core
//   6    whitespace alone counts as empty; normalize trims pasted names and keys
//   7-9  HTTP refusals (401/403, 404, other) become sentences
//   10   every code the storage adapter throws ends as a sentence without a code
//   11   a detail that is already a sentence keeps its place
//   12-13 both forms check for missing fields before any request, and hand the
//        form to the sentence
//
// Runs as:  npx tsx tests/cloud-test-failed-text-5798.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

store.set("aregoland_language", "de");
const { i18nReady, default: i18n } = await import("../src/i18n/i18n.ts");
await i18nReady;
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const F = await import("../src/app/components/cloud/CredProviderFields.tsx");
const { resolveStorageAdapter } = await import("../src/app/lib/cloud-storage-adapter.ts");
const t = (k, o) => i18n.t(k, o);

let failed = 0;
let n = 0;
const ok = (label, cond, extra) => {
  n++;
  if (cond) console.log(`  ok ${n} - ${label}`);
  else { failed++; console.log(`  FAIL ${n} - ${label}${extra ? ` — ${extra}` : ""}`); }
};
const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e instanceof Error ? e.message : String(e); } };
const CODE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/;

const s3 = { endpoint: "https://s3.example.org", bucket: "b", accessKey: "AK", secretKey: "SK" };

// 1-2 — the codes the core throws are the ones mapped here.
ok("core S3 incomplete code is S3_CONFIG_INCOMPLETE",
  codeOf(() => resolveStorageAdapter("custom-s3", { ...s3, bucket: "" })) === F.S3_CONFIG_INCOMPLETE);
const wd = codeOf(() => resolveStorageAdapter("webdav", { url: "", username: "", password: "" }));
ok("core WebDAV incomplete code is WEBDAV_CONFIG_INCOMPLETE (thrown on construction or first use)",
  wd === null || wd === F.WEBDAV_CONFIG_INCOMPLETE, String(wd));

// 3-4 — the sentence names the missing fields.
const partial = { endpoint: "https://s3.example.org", bucket: "", accessKey: "AK", secretKey: "" };
const named = F.providerTestFailedText(t, F.S3_CONFIG_INCOMPLETE, "custom-s3", partial);
ok("incomplete S3 names bucket and secret key, no code",
  named.includes(t("cloud.providers.setup.s3.bucket")) && named.includes(t("cloud.providers.setup.s3.secretKey")) && !CODE.test(named), named);
const bare = F.providerTestFailedText(t, `${F.WEBDAV_CONFIG_INCOMPLETE}`);
ok("incomplete without the form: a sentence, no code", bare === t("cloud.providers.setup.testIncomplete") && !CODE.test(bare), bare);

// 5 — region is optional (the core defaults it).
ok("filled S3 with empty region is complete", F.providerIncompleteCode("custom-s3", { ...s3, region: "" }) === null);
ok("the core takes that config too", codeOf(() => resolveStorageAdapter("custom-s3", F.normalizeProviderConfig("custom-s3", { ...s3, region: "" }))) === null);

// 6 — whitespace is empty; normalize trims.
ok("whitespace-only access key counts as missing",
  F.providerConfigMissing("custom-s3", { ...s3, accessKey: "  " }).join() === "cloud.providers.setup.s3.accessKey");
const norm = F.normalizeProviderConfig("custom-s3", { ...s3, accessKey: " AK\n", bucket: "b " });
ok("normalize trims pasted key and bucket", norm.accessKey === "AK" && norm.bucket === "b");
ok("normalize keeps a WebDAV password as typed", F.normalizeProviderConfig("webdav", { url: "https://d.example", username: "u ", password: " p " }).password === " p ");

// 7-9 — HTTP refusals.
ok("403 → denied", F.providerTestFailedText(t, "s3_put_403: <Error>AccessDenied</Error>") === t("cloud.providers.setup.testDenied"));
ok("401 WebDAV → denied", F.providerTestFailedText(t, "webdav_put_401") === t("cloud.providers.setup.testDenied"));
ok("404 → not found", F.providerTestFailedText(t, "s3_put_404: <Error>NoSuchBucket</Error>") === t("cloud.providers.setup.testNotFound"));
const other = F.providerTestFailedText(t, "s3_put_500: boom");
ok("500 → refused with the number, no code", other.includes("500") && !CODE.test(other), other);

// 10 — every code the adapter throws ends as a sentence without a code.
const src = readFileSync("src/app/lib/cloud-storage-adapter.ts", "utf8") + readFileSync("core/src/cards/cloud/storage.rs", "utf8");
const thrown = new Set();
for (const m of src.matchAll(/(?:StorageAdapter(?:Unavailable)?Error\(\s*[`'"]|fail\(")([a-z][a-z0-9_]*?)(?:\$\{[^}]*\})?[`'":]/g)) thrown.add(m[1].replace(/_$/, "_500"));
thrown.add("url_bad_scheme");
thrown.add("url_insecure_http");
thrown.add("provider_not_directly_testable");
const leaks = [...thrown].filter((c) => {
  const text = F.providerTestFailedText(t, `${c}: detail_with_code`, "custom-s3", s3);
  return CODE.test(text);
});
ok(`no thrown code (${thrown.size}) reaches the sentence`, thrown.size > 20 && leaks.length === 0, leaks.join(", "));
ok("a foreign English error with a code is not shown either", !CODE.test(F.providerTestFailedText(t, "TypeError: some_internal_thing failed")));

// 11 — a detail that is already a sentence keeps its place.
const sentence = t("cloud.providers.setup.s3.httpRefused");
ok("a sentence detail is shown", F.providerTestFailedText(t, sentence).includes(sentence));

// 12-13 — both forms check before any request and hand the form to the sentence.
for (const file of ["src/app/components/ProviderChainSheet.tsx", "src/app/components/CloudProviderSettingsSheet.tsx"]) {
  const s = readFileSync(file, "utf8");
  const check = s.indexOf("providerIncompleteCode(");
  const call = s.indexOf("await onTestConnection(");
  ok(`${file}: incomplete check before the request, form handed to the sentence`,
    check > 0 && call > check && /providerTestFailedText\(t, \w+\.detail, [^)]+\)/.test(s));
}

console.log(failed ? `\n${failed} of ${n} FAILED` : `\nall ${n} ok`);
process.exit(failed ? 1 : 0);
