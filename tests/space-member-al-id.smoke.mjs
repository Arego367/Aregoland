// 2945 — the roster AL-ID path: central shape check, no look-alike duplicate,
// and the own announcement is retried after a failed send.
//
// Runs as:  npx tsx tests/space-member-al-id.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Netz stilllegen. Der Versandweg selbst ist hier NICHT der Prüfgegenstand —
// das ist der E2E-Envelope, den alle Haus-Nachrichten teilen (und der ohne
// libsignal-Session hier ohnehin fail-closed abbricht, bevor ein fetch fliegt).
// Geprüft wird, WEN `markSpaceVisited` adressiert: genau den Gründer, sonst
// niemanden. Dafür gibt die Funktion ihre Entscheidung zurück.
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });

const {
  publishSpaceAlId,
  applyIncomingMemberAlId,
} = await import("../src/app/lib/space-member-al-id.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const FOUNDER = "founder@aregoland";
const MEMBER = "member@aregoland";
const OTHER = "other@aregoland";
const SPACE_ID = "space-2945";
const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.now();

function seed(members, identityId, ownAlId) {
  store.clear();
  localStorage.setItem("aregoland_spaces", JSON.stringify([{
    id: SPACE_ID, name: "Haus", founderId: FOUNDER, createdAt: iso(NOW - 1e9),
    members, removedMembers: [], channels: [], rooms: [], posts: [], reports: [], tags: [], visibility: "private",
  }]));
  if (identityId) localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: identityId, displayName: "Ich" }));
  if (ownAlId) localStorage.setItem("aregoland_al_id", ownAlId);
}
const member = (id) => JSON.parse(localStorage.getItem("aregoland_spaces"))[0].members.find((m) => m.deviceId === id);
const base = () => [
  { deviceId: FOUNDER, displayName: "G", role: "founder", joinedAt: iso(NOW - 1e9) },
  { deviceId: MEMBER, displayName: "M", role: "guest", joinedAt: iso(NOW - 1e9) },
  { deviceId: OTHER, displayName: "O", role: "guest", joinedAt: iso(NOW - 1e9), alId: "AL-Mia-7", alIdAt: iso(NOW - 1e6) },
];
const msg = (alId) => ({ kind: "space-member-al-id", space_id: SPACE_ID, device_id: MEMBER, al_id: alId, al_id_at: iso(NOW) });

// ── 1. Central shape check ──────────────────────────────────────────────────
seed(base(), FOUNDER);
applyIncomingMemberAlId(msg("AL-Max\u202e1"), MEMBER);
ok(member(MEMBER).alId === undefined, "a bidi control character is refused");
applyIncomingMemberAlId(msg("AL Max"), MEMBER);
ok(member(MEMBER).alId === undefined, "a space inside is refused");
applyIncomingMemberAlId(msg("AL-\u041c\u0430\u0445"), MEMBER);
ok(member(MEMBER).alId === undefined, "Cyrillic look-alike letters are refused");
applyIncomingMemberAlId(msg("A".repeat(50)), MEMBER);
ok(member(MEMBER).alId === undefined, "an over-long value is refused");
applyIncomingMemberAlId(msg("  AL-Max-3  "), MEMBER);
ok(member(MEMBER).alId === "AL-Max-3", "a well-formed AL-ID is taken (trimmed)");

// ── 2. No duplicate of another member ───────────────────────────────────────
seed(base(), FOUNDER);
applyIncomingMemberAlId(msg("AL-Mia-7"), MEMBER);
ok(member(MEMBER).alId === undefined, "another member's AL-ID is refused");
applyIncomingMemberAlId(msg("al-mia-7"), MEMBER);
ok(member(MEMBER).alId === undefined, "also in other letter case");
{
  const ms = base();
  ms[2].memberDevices = { devices: [{ deviceId: MEMBER }] };
  seed(ms, FOUNDER);
  applyIncomingMemberAlId(msg("AL-Mia-7"), MEMBER);
  ok(member(MEMBER).alId === "AL-Mia-7", "the same person's sibling device (device proof) may carry it");
}

// ── 3. Own announcement: retried after a failed send ───────────────────────
seed(base(), MEMBER, "AL-Max-3");
{
  const r = publishSpaceAlId(SPACE_ID);
  ok(r.stamped && r.announcedTo === FOUNDER && r.sent instanceof Promise, "own AL-ID stamped and sent to the founder");
  ok(member(MEMBER).alId === "AL-Max-3", "the own entry carries it right away");
  ok((await r.sent) === false, "without a session the send fails");
  ok(member(MEMBER).alId === undefined && member(MEMBER).alIdAt === undefined, "the failed stamp is rolled back");
  const again = publishSpaceAlId(SPACE_ID);
  ok(again.stamped && again.announcedTo === FOUNDER, "so the next opening announces again");
  await again.sent;
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
