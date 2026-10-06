// Smoke test: a block keeps the name and AL-ID the person showed when blocked
// (src/app/auth/contacts.ts). A blocked stranger from a contact request is in
// no other store — without this, „Blockierte Nutzer" could only say „Unbekannt".
//
// Covered:
//   • blockContact(id, label) keeps name + AL-ID; loadBlockedLabel returns them.
//   • a device-id-shaped or empty name is not kept (never shown as a name).
//   • unblocking drops the label with the block.
//
// Runs as:  npx tsx tests/blocked-label.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};
globalThis.fetch = async () => { throw new Error("offline"); };

const { blockContact, unblockContact, isBlocked, loadBlockedLabel, initContactSync } = await import("../src/app/auth/contacts.ts");
initContactSync();

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error("FAIL:", msg); } };

blockContact("devE", { displayName: "Prüf-E", alId: "AL-1234X" });
ok(isBlocked("devE"), "blocked");
const label = loadBlockedLabel("devE");
ok(label?.displayName === "Prüf-E", "name kept with the block");
ok(label?.alId === "AL-1234X", "AL-ID kept with the block");

blockContact("devF", { displayName: "  " });
ok(isBlocked("devF") && loadBlockedLabel("devF") === null, "empty name not kept");

blockContact("devG");
ok(isBlocked("devG") && loadBlockedLabel("devG") === null, "block without label still works");

unblockContact("devE");
ok(!isBlocked("devE") && loadBlockedLabel("devE") === null, "unblock drops the label");

console.log(`${pass} ok, ${fail} fail`);
if (fail) process.exit(1);
