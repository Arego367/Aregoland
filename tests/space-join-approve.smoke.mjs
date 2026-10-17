// 3329az — the guardian's own child goes into his house by itself.
//
// Aras (3329ar): „das Kind hat es sofort, wenn Eltern was machen." A join
// request the server marks `guardian_path` (said only to the requester's own
// guardian, and only when the request came over the guardian path — his
// consent, or since 3329au his own invite code) from one of MY linked children
// into a house I founded is approved without a tap (`space-join-approve.ts`).
// Every other request waits for the founder as before.
//
// Driven: `mayAutoApproveOwnChild` across its four conditions, and
// `approveOwnChildrenJoinRequests` against a recording fetch — the signed answer
// goes to the server only for the eligible row, the child lands on the roster
// once, a second run adds no second entry. 3382af: an approval takes the
// joiner in with the invite code's role (`invite_role` → `joinRequestRole`).
//
// Runs as:  npx tsx tests/space-join-approve.smoke.mjs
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
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const ME = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
const identity = { deviceId: ME, publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk, keyType: "jwk", displayName: "Papa", createdAt: "2026-01-01T00:00:00.000Z" };
const H = "space-papa-house", OTHER = "space-somebody-else", MIA = "MIA-GERAET", FREMD = "FREMD-GERAET";

function world() {
  store.clear();
  store.set("aregoland_identity", JSON.stringify(identity));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: MIA, displayName: "Mia", alId: "AL-MIA0001" }]));
  store.set("aregoland_spaces", JSON.stringify([
    { id: H, name: "Familienhaus", template: "community", founderId: ME, members: [{ deviceId: ME, displayName: "Papa", role: "founder" }] },
    { id: OTHER, name: "Fremdes Haus", template: "community", founderId: "SOMEBODY", members: [] },
  ]));
}
const row = (over = {}) => ({ id: 1, user_id: MIA, user_name: "", space_id: H, gruender_id: ME, status: "pending", erstellt_am: "2026-10-16T10:00:00Z", guardian_path: true, ...over });

const { mayAutoApproveOwnChild, approveOwnChildrenJoinRequests } = await import("../src/app/lib/space-join-approve.ts");

world();
ok(mayAutoApproveOwnChild(row(), ME), "my child, guardian path, my house, pending: by itself");
ok(!mayAutoApproveOwnChild(row({ guardian_path: undefined }), ME), "without the server's guardian_path: the founder decides");
ok(!mayAutoApproveOwnChild(row({ user_id: FREMD }), ME), "somebody else's child: the founder decides");
ok(!mayAutoApproveOwnChild(row({ space_id: OTHER }), ME), "a house I did not found: nothing");
ok(!mayAutoApproveOwnChild(row({ status: "answered" }), ME), "already answered: nothing again");

// The sweep against a recording fetch: the list, then the signed answer.
const calls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  calls.push({ u, method: init?.method ?? "GET", body: init?.body ? String(init.body) : "" });
  if (/\/join-requests\//.test(u)) {
    return new Response(JSON.stringify({ requests: [row(), row({ id: 2, user_id: FREMD })] }), { status: 200 });
  }
  if (/\/join-request\/respond$/.test(u)) return new Response(JSON.stringify({ ok: true }), { status: 200 });
  return new Response("{}", { status: 200 });
};
world();
const taken = await approveOwnChildrenJoinRequests(identity);
ok(taken.length === 1 && taken[0] === MIA, `the sweep takes in exactly my child (${JSON.stringify(taken)})`);
const answers = calls.filter((c) => /\/join-request\/respond$/.test(c.u));
ok(answers.length === 1 && answers[0].body.includes(MIA) && answers[0].body.includes('"approve"'), "one signed approval, for my child only");
const house = () => JSON.parse(store.get("aregoland_spaces")).find((s) => s.id === H);
ok(house().members.some((m) => m.deviceId === MIA && m.role === "guest"), "Mia stands on the house roster");
await approveOwnChildrenJoinRequests(identity);
ok(house().members.filter((m) => m.deviceId === MIA).length === 1, "a second run adds no second entry");

// Moved here from space-sync-authority part 4 (3329az): the server's answer
// decides — a refused approval writes no roster; the roster name is the
// SERVER row's.
{
  const { approveJoinRequestFromStore } = await import("../src/app/lib/space-join-approve.ts");
  world();
  globalThis.fetch = async (url) => /\/join-request\/respond$/.test(String(url))
    ? new Response(JSON.stringify({ error: "no_pending_request" }), { status: 403 })
    : new Response("{}", { status: 200 });
  const refused = await approveJoinRequestFromStore(identity, row({ user_id: FREMD, user_name: "Jo" }));
  ok(refused === false && !house().members.some((m) => m.deviceId === FREMD), "a refused approval answers false and writes no roster entry");
  globalThis.fetch = async (url) => /\/join-request\/respond$/.test(String(url))
    ? new Response(JSON.stringify({ ok: true }), { status: 200 })
    : new Response("{}", { status: 200 });
  ok(await approveJoinRequestFromStore(identity, row({ user_id: FREMD, user_name: "Jo" })), "an approved one answers true");
  ok(house().members.find((m) => m.deviceId === FREMD)?.displayName === "Jo", "the roster name comes from the server row");
  ok(house().members.find((m) => m.deviceId === FREMD)?.role === "guest", "a request without invite_role goes in as guest");
}

// 3382af: „Einladen als: Admin" — the server keeps the invite code's role on
// the request (`invite_role`); the approval takes the joiner in with it.
{
  const { approveJoinRequestFromStore } = await import("../src/app/lib/space-join-approve.ts");
  const { joinRequestRole } = await import("../src/app/lib/spaces-api.ts");
  ok(joinRequestRole({ invite_role: "admin" }) === "admin", "invite_role admin → admin");
  ok(joinRequestRole({ invite_role: "founder" }) === "guest" && joinRequestRole({}) === "guest", "anything else → guest (no code ever makes a founder)");
  world();
  globalThis.fetch = async (url) => /\/join-request\/respond$/.test(String(url))
    ? new Response(JSON.stringify({ ok: true }), { status: 200 })
    : new Response("{}", { status: 200 });
  ok(await approveJoinRequestFromStore(identity, row({ user_id: FREMD, user_name: "Jo", invite_role: "admin" })), "an admin-code request is approved");
  ok(house().members.find((m) => m.deviceId === FREMD)?.role === "admin", "…and stands on the roster as admin");
}

console.log(`\nspace-join-approve.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
