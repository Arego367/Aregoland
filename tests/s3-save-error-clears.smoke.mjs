// 2952jc (test written in 3006a) — an S3/WebDAV save refusal no longer sticks
// once the person edits a field.
//
// Before: „Übernehmen" failed (wrong bucket, bad key, refused URL), the red
// line said so — and stayed while the person fixed the field, so it claimed the
// NEW value was refused too. `setCredField` in CloudProviderSettingsSheet.tsx
// now clears the error together with the stale test result.
//
// The two callbacks are cut out of the component and driven against a small
// state holder (no React):
//   1  both callbacks are found in the component
//   2  a failing save writes the save-failed text into `error`
//   3  a refused URL (providerConfigProblem) also lands in `error`, unsaved
//   4  precondition: the refusal still stands before any edit
//   5  editing a field after that clears `error`              (the 2952jc fix)
//   6  … clears the stale connection-test result
//   7  … and keeps the other fields while setting the new one
//   8  the fields component gets exactly this `setCredField` as its setter
//   9  the error panel renders `error` (so 2–5 are what the person sees)
//
// Runs as:  npx tsx tests/s3-save-error-clears.smoke.mjs

import { cut, drive, code, importsFor, ts } from "./harness/source-reader.mjs";

let passed = 0;
let failed = 0;
let n = 0;
const ok = (cond, label) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n}  ${label}`); }
  else { failed++; console.error(`  XX ${n}  ${label}`); }
};

const FILE = "src/app/components/CloudProviderSettingsSheet.tsx";

// The `useCallback(...)` initializer of a top-level-in-component const.
function cutCallback(name) {
  const r = cut(FILE, (node) =>
    ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && !!node.initializer);
  if (!r.node) return "";
  return r.node.initializer.getText(r.sf);
}

// A tiny state holder with React-style setters (value or updater).
function makeState(init) {
  const s = { ...init };
  const setter = (key) => (v) => { s[key] = typeof v === "function" ? v(s[key]) : v; };
  return { s, setter };
}

// 3835ch: the provider rules (`ensureUrlScheme`, `providerConfigProblem`) are card 10's
// core part since 3835h — they answer once the cards module stands.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const real = await importsFor(FILE, ["providerConfigProblem", "normalizeProviderConfig", "providerUrlProblemText", "URL_INSECURE_HTTP", "URL_BAD_SCHEME"]);
const walletErrorTextSrc = cut(FILE, "walletErrorText").text;
const t = (key) => `T(${key})`;
const useCallback = (fn) => fn;

const goodCfg = { endpoint: "https://s3.example.org", bucket: "wrong-bucket", accessKey: "AK", secretKey: "SK", region: "eu" };

const submitSrc = cutCallback("handleSubmitCred");
const setFieldSrc = cutCallback("setCredField");
ok(submitSrc.length > 0 && setFieldSrc.length > 0, "both callbacks found in the component");

const { s, setter } = makeState({ error: null, credTest: { ok: false, detail: "old test" }, credCfg: { ...goodCfg }, credBusy: false });
const walletErrorText = drive(walletErrorTextSrc, { ...real }).value;

function scopeFor(cfg, create) {
  return {
    useCallback,
    signingKey: { k: 1 },
    owner: "AC-OWNER",
    credProvider: "custom-s3",
    credEditId: undefined,
    credCfg: cfg,
    credCapNum: "",
    credCapUnit: "TB",
    t,
    onAccountsChanged: undefined,
    handleTest: () => {},
    setCredBusy: setter("credBusy"),
    setError: setter("error"),
    setAccounts: setter("accounts"),
    setAddState: setter("addState"),
    setStatusNote: setter("statusNote"),
    createCredProviderAccount: create,
    updateWalletAccount: async () => { throw new Error("not here"); },
    capacityToBytes: () => null,
    providerDisplayName: (p) => p,
    providerConfigProblem: real.providerConfigProblem,
    normalizeProviderConfig: real.normalizeProviderConfig,
    walletErrorText,
  };
}

// 1  the save is refused by the provider.
{
  const submit = drive(submitSrc, scopeFor(s.credCfg, async () => { throw new Error("s3_put_failed: NoSuchBucket"); })).value;
  await submit();
  ok(s.error === "T(cloud.providers.saveFailed)", `a failed save shows the save-failed text (got ${JSON.stringify(s.error)})`);
}

// 2  a refused URL (plain http with a secret) never reaches the provider.
{
  const s2 = makeState({ error: null });
  let called = false;
  const scope = { ...scopeFor({ ...goodCfg, endpoint: "http://s3.example.org" }, async () => { called = true; }), setError: s2.setter("error") };
  await drive(submitSrc, scope).value();
  ok(typeof s2.s.error === "string" && s2.s.error.length > 0 && !called, `a refused URL lands in error and is not saved (got ${JSON.stringify(s2.s.error)})`);
}

// 3–5  the person fixes the bucket.
{
  const setCredField = drive(setFieldSrc, {
    useCallback,
    setCredCfg: setter("credCfg"),
    setCredTest: setter("credTest"),
    setError: setter("error"),
  }).value;
  ok(s.error !== null, "precondition: the refusal is still shown before any edit");
  setCredField("bucket", "right-bucket");
  ok(s.error === null, "editing a field clears the old save refusal (2952jc)");
  ok(s.credTest === null, "editing a field clears the stale test result");
  ok(s.credCfg.bucket === "right-bucket" && s.credCfg.accessKey === "AK" && s.credCfg.endpoint === goodCfg.endpoint,
    "the new value is set and the other fields stay");
}

// 6–7  wiring in the rendered sheet.
const src = code(FILE);
ok(/<CredProviderFields\b[^>]*\bset=\{setCredField\}/.test(src), "CredProviderFields edits go through setCredField");
const panelAt = src.indexOf('<LiveRegion tone="assertive">');
ok(panelAt > 0 && /\{error \? \([^]*?\{error\}/.test(src.slice(panelAt, panelAt + 400)), "the assertive error panel renders `error`");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
