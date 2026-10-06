// Smoke test: a linked child is named by its own name at the guardian when the
// guardian set none (src/app/lib/guardian-children.ts `childOwnName`, and the
// fallback chain in `saveLinkedChildrenFromServer`).
//
// The case behind it (2958bk/bt): a child set its first name before linking. The
// guardian's Menschen list showed that name (shared profile), but „Verknüpfte
// Kinder" and the child picker of „Beim Kind einfügen" showed only its AL-ID.
//
// Runs as:  npx tsx tests/linked-child-own-name.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const events = [];
globalThis.window = globalThis.window ?? {
  addEventListener() {}, removeEventListener() {},
  dispatchEvent(e) { events.push(e.type); return true; },
};
globalThis.CustomEvent = globalThis.CustomEvent ?? class extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const { childOwnName, saveLinkedChildrenFromServer, loadLinkedChildren, writeChildProfileEntry, reapplyChildOwnNamesToCache } =
  await import("../src/app/lib/guardian-children.ts");

let failed = 0;
function check(label, cond) {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
}

const CHILD = "c0ffee00c0ffee00c0ffee00";
const AL = "AL-100Z6";
const setShared = (map) => localStorage.setItem("aregoland_shared_contact_profiles", JSON.stringify(map));

// 1. No source → empty, never the AL-ID.
check("no source → empty", childOwnName(CHILD, { alId: AL }) === "");

// 2. The child's shared profile name.
setShared({ [CHILD]: { displayName: "Prüf-C", updatedAt: "2026-10-06T10:00:00Z" } });
check("shared profile name", childOwnName(CHILD, { alId: AL }) === "Prüf-C");

// 3. A shared name that is only a device ID or the AL-ID is no name.
setShared({ [CHILD]: { displayName: CHILD, nickname: AL, updatedAt: "2026-10-06T10:00:00Z" } });
check("device ID / AL-ID filtered", childOwnName(CHILD, { alId: AL }) === "");

// 4. The cache from the server list takes the child's own name before the AL-ID.
setShared({ [CHILD]: { displayName: "Prüf-C", updatedAt: "2026-10-06T10:00:00Z" } });
events.length = 0;
saveLinkedChildrenFromServer([{ child_id: CHILD, fsk_stufe: 0, al_id: AL }]);
const cached = loadLinkedChildren();
check("cache holds the child", cached.length === 1 && cached[0].childId === CHILD);
check("cache name is the own name", cached[0]?.displayName === "Prüf-C");
check("update event fired", events.includes("aregoland-linked-children-updated"));

// 5. A name the guardian set wins over the child's own.
writeChildProfileEntry(CHILD, { firstName: "Clara" });
saveLinkedChildrenFromServer([{ child_id: CHILD, fsk_stufe: 0, al_id: AL }]);
check("guardian's name wins", loadLinkedChildren()[0]?.displayName === "Clara");

// 6. Without any name: the AL-ID, as before.
store.clear();
saveLinkedChildrenFromServer([{ child_id: CHILD, fsk_stufe: 0, al_id: AL }]);
check("AL-ID as last resort", loadLinkedChildren()[0]?.displayName === AL);

// 7. 2958ij: the list was cached before the child's name arrived (AL-ID);
// the name lands later (contact entry from the family contact_reverse).
store.clear();
saveLinkedChildrenFromServer([{ child_id: CHILD, fsk_stufe: 0, al_id: AL }]);
check("cached first with the AL-ID", loadLinkedChildren()[0]?.displayName === AL);
setShared({ [CHILD]: { displayName: "Prüf-C", updatedAt: "2026-10-06T10:00:00Z" } });
events.length = 0;
reapplyChildOwnNamesToCache();
check("the name arriving later replaces the AL-ID", loadLinkedChildren()[0]?.displayName === "Prüf-C");
check("… and the update event fires", events.includes("aregoland-linked-children-updated"));
// A real name is never replaced.
setShared({ [CHILD]: { displayName: "Anders", updatedAt: "2026-10-06T11:00:00Z" } });
reapplyChildOwnNamesToCache();
check("a real cached name stays", loadLinkedChildren()[0]?.displayName === "Prüf-C");

if (failed) { console.error(`linked-child-own-name: ${failed} failed`); process.exit(1); }
console.log("linked-child-own-name: all ok");
