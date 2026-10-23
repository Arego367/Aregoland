// Smoke 3641g — a „Gelöschtes Konto" row offers „Entfernen", not „Blockieren".
//
// Aras (3641f): blocking a deleted account is pointless. The row of a person
// who deleted their account — contact or not; calling it is as pointless —
// shows „Entfernen",
// which asks twice and then runs the same full removal as „Kontakt löschen"
// (purgeContactEverywhere → person_removed to the own devices). A stranger
// whose account lives („Unbekannt") keeps „Blockieren".
//
// Checked:
//   1. buildMenschenEntries marks the deleted account's row, not the stranger's.
//   2. MenschenScreen: the deleted-account branch stands before the block
//      branch and the call buttons, says common.delete, opens a two-stage
//      delete question.
//   3. App.tsx wires it to purgeContactEverywhere.
//
// CROSS-CHECKED: with `entry.deletedAccount = true;` taken out of menschen.ts,
// 1 goes red.
//
// Run: npx tsx tests/menschen-deleted-account-remove.smoke.mjs

import { readFileSync } from "node:fs";

let store = new Map();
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const ME = "AC-MMMM-1111-2222-3333-4444-0001";
const GONE = "AC-GGGG-1111-2222-3333-4444-0001";
const STRANGER = "AC-SSSS-1111-2222-3333-4444-0001";
const pair = (a, b) => [a, b].sort().join(":");
const row = (id) => ({ id, name: id, avatarUrl: "", isGroup: false, lastMessage: "bu", time: "", sortKey: 100, unreadCount: 0, roomId: pair(ME, id) });

store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
store.set("aregoland_chats", JSON.stringify([row(GONE), row(STRANGER)]));
const { markContactAccountDeleted } = await import("../src/app/lib/shared-contact-profiles.ts");
markContactAccountDeleted(GONE);
const { buildMenschenEntries } = await import("../src/app/lib/menschen.ts");
const entries = buildMenschenEntries();
ok(entries.find((e) => e.id === GONE)?.deletedAccount === true, "1 the deleted account's row is marked");
ok(!entries.find((e) => e.id === STRANGER)?.deletedAccount, "1 a living stranger's row is not");

const screen = read("src/app/components/MenschenScreen.tsx");
const removeAt = screen.indexOf("entry.deletedAccount && onRemoveDeletedAccount ? (");
const blockAt = screen.indexOf("handleBlockUnknown(entry); }}");
ok(removeAt > 0 && blockAt > removeAt, "2 the „Entfernen“ branch stands before „Blockieren“");
const branch = screen.slice(removeAt, blockAt);
ok(branch.includes('t("common.delete")') && branch.includes("setRemoveEntry(entry)"), "2 it says common.delete and asks first");
const dialog = screen.slice(screen.indexOf("open={removeEntry !== null}") - 200);
ok(/variant="delete"/.test(dialog.slice(0, 900)) && dialog.includes("onConfirm={confirmRemoveDeletedAccount}"), "2 the question is the two-stage delete question");

ok(/onRemoveDeletedAccount=\{\(entry\) => purgeContactEverywhere\(entry\.id\)\}/.test(read("src/app/App.tsx")), "3 App.tsx removes through purgeContactEverywhere");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
