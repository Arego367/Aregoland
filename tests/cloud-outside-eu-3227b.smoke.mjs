// 3227b (Leitbild 27) — a provider whose storage we know to lie outside the EU
// says so wherever it is picked or listed: the badge „Außerhalb der EU" next to
// its name, and the one sentence behind it where the provider is chosen
// (src/app/components/cloud/CredProviderFields.tsx OutsideEuBadge/Notice).
//
// The notice is a legal promise, so it must not vanish silently — by someone
// dropping it from a sheet, or by the provider id drifting away from the one in
// the set. Checked:
//   N1) the id the real Google Drive adapter carries is outside the EU; the
//       providers whose server the person chose themselves are not
//   N2) the rendered badge says „Außerhalb der EU" for Google Drive and renders
//       nothing for the others (a badge on every provider would be as wrong)
//   N3) the rendered notice carries its sentence (it names Google and the EU)
//   N4) the three places wire it: the first-setup wizard and the provider
//       settings show badge + notice beside the Google Drive choice, the
//       account list and the folder chain show the badge per entry's provider
//
// Mutant (tests/mutants/tests/cloud-outside-eu-3227b.smoke.mjs.patch): the
// provider id in the set drifts (`googledrive`) → N1 and N2 go red.
//
// Run:  npx tsx tests/cloud-outside-eu-3227b.smoke.mjs

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { code } from "./harness/source-reader.mjs";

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
const { i18nReady } = await import("../src/i18n/i18n.ts");
await i18nReady;
const { OutsideEuBadge, OutsideEuNotice, providerOutsideEu } = await import("../src/app/components/cloud/CredProviderFields.tsx");
const { resolveStorageAdapter } = await import("../src/app/lib/cloud-storage-adapter.ts");

let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) console.log(`  ok ${n} - ${label}`);
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

// ── N1 ──────────────────────────────────────────────────────────────────────
const drive = resolveStorageAdapter("google-drive", { accountId: "konto-1" });
ok(`N1 the real Google Drive adapter (kind ${drive?.kind}) counts as outside the EU`, !!drive && providerOutsideEu(drive.kind));
for (const own of ["custom-s3", "webdav", "nextcloud", "aregoland-desktop"]) {
  ok(`N1 ${own} (a server the person chose) is not marked`, !providerOutsideEu(own));
}

// ── N2 ──────────────────────────────────────────────────────────────────────
const badge = (provider) => renderToStaticMarkup(React.createElement(OutsideEuBadge, { provider }));
ok(`N2 the badge says „Außerhalb der EU" for Google Drive (${badge("google-drive")})`, badge("google-drive").includes("Außerhalb der EU"));
ok("N2 … and renders nothing for an own S3 server", badge("custom-s3") === "");
ok("N2 … nor for NextCloud", badge("nextcloud") === "");

// ── N3 ──────────────────────────────────────────────────────────────────────
const notice = renderToStaticMarkup(React.createElement(OutsideEuNotice));
ok("N3 the notice carries its sentence (Google, outside the EU)", notice.includes("Google") && notice.includes("außerhalb der EU"));

// ── N4 ──────────────────────────────────────────────────────────────────────
const wizard = code("src/app/components/CloudFirstSetupWizard.tsx");
ok("N4 first setup: the Google Drive choice carries the badge",
  /gdriveChoice[\s\S]{0,200}badge=\{<OutsideEuBadge provider="google-drive" \/>\}/.test(wizard));
ok("N4 first setup: the notice stands beside the choices when Google Drive is offered",
  /\{gdriveReady \? <OutsideEuNotice\b/.test(wizard));
const settings = code("src/app/components/CloudProviderSettingsSheet.tsx");
ok("N4 provider settings: the Google Drive add button carries the badge",
  /handleStartGoogleDrive[\s\S]{0,600}<OutsideEuBadge provider="google-drive" \/>/.test(settings));
ok("N4 provider settings: the notice stands below the add choices",
  /\{gdriveReady \? <OutsideEuNotice\b/.test(settings));
ok("N4 provider settings: each listed account carries the badge for its provider",
  /<OutsideEuBadge provider=\{a\.provider\}/.test(settings));
const chain = code("src/app/components/ProviderChainSheet.tsx");
ok("N4 folder chain: each entry carries the badge for its provider",
  /<OutsideEuBadge provider=\{entry\.provider\}/.test(chain));

console.log(failed === 0 ? `\nAll ${n} checks green` : `\n${failed} of ${n} checks red`);
process.exit(failed === 0 ? 0 : 1);
