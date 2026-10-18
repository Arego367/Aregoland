// 3382ao — a child's withdrawn wish to create a group leaves the guardian too.
//
// THE FINDING (full check, module 11): child Test-M11k (6, linked to Test-M11a)
// asks to create a group and withdraws it. The child's row is gone, but the
// guardian's Familie & Kinder kept „Gruppen, die dein Kind anlegen möchte …
// Annehmen / Ablehnen", and Annehmen created nothing. `withdrawGroupCreation`
// only dropped the local wish: `relayObjectGone` stops the child's own resends
// of the request, it never reached a request the guardian already held.
//
// WHAT IS DRIVEN, with real keys and real envelopes across two device worlds:
//
//   requestGroupCreation → relay outbox → sealed frame → handleGuardianRelay
//   → guardian inbox holds the wish; withdrawGroupCreation → frame
//   `group_create_withdrawn` → handleGuardianRelay → the row is gone.
//
// Counter-probes: the withdrawal is bound to the child that sent the wish (a
// sibling — also the guardian's child — sending the same request id removes
// nothing), and a frame for a child that is not mine removes nothing.
//
// Runs as:  npx tsx tests/group-create-withdraw.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
globalThis.WebSocket = { OPEN: 1 };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("ok:", msg); } else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const outbox = await import("../src/app/lib/guardian-relay-outbox.ts");
const parentInbox = await import("../src/app/lib/parent-inbox.ts");
const aufnahme = await import("../src/app/lib/group-guardian-admission.ts");
const { requestGroupCreation, withdrawGroupCreation } = await import("../src/app/lib/group-create-request.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
const { setProbeEnabled, clearProbe, getProbeText } = await import("../src/app/lib/diagnostics.ts");

async function echtesGeraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const MIA = await echtesGeraet("Mia");   // the child who wishes
const LUKA = await echtesGeraet("Luka"); // her brother, also Papa's child
const PAPA = await echtesGeraet("Papa"); // the guardian
const LEA = { deviceId: "lea".repeat(8), displayName: "Lea" };

// Each device keeps its own store; switching worlds swaps the whole map.
const welten = new Map();
function wechsle(name, aufbau) {
  const alt = welten.get(name);
  store.clear();
  if (alt) { for (const [k, v] of alt) store.set(k, v); return; }
  aufbau();
}
function merke(name) { welten.set(name, new Map(store)); }

function kindAufbau(kind) {
  return () => {
    store.set("aregoland_identity", JSON.stringify({ ...kind, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
    saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
    store.set("aregoland_contacts", JSON.stringify([{ deviceId: PAPA.deviceId, displayName: "Papa", publicKeyJwk: PAPA.publicKeyJwk }]));
  };
}
function papaAufbau() {
  store.set("aregoland_identity", JSON.stringify({ ...PAPA }));
  store.set("aregoland_linked_children", JSON.stringify([
    { childId: MIA.deviceId, displayName: "Mia", fskLevel: 6 },
    { childId: LUKA.deviceId, displayName: "Luka", fskLevel: 6 },
  ]));
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
}

/** Everything the child's queue gets out now, as wire frames. */
async function rahmenVomKind() {
  const rahmen = [];
  globalThis.__aregolandWs = { readyState: 1, send: (s) => rahmen.push(JSON.parse(s)) };
  outbox.noteGuardianPresence([PAPA.deviceId]);
  await outbox.flushGuardianRelayOutbox();
  return rahmen.filter((r) => r.type === "guardian_relay");
}

/** Hand frames to Papa's device (his world persists) and read his inbox. */
async function beiPapa(rahmen, { von } = {}) {
  wechsle("papa", papaAufbau);
  const handlers = createChildActionHandlers({
    identity: loadIdentity(),
    manager: null,
    updateContactStatus: () => {},
    setContactsVersion: () => {},
    setChatListVersion: () => {},
  });
  setProbeEnabled("guardian", true);
  for (const r of rahmen) {
    clearProbe("guardian");
    handlers.handleGuardianRelay({ child_id: von, sealed: r.sealed });
    const bis = Date.now() + 20000;
    while (!/unsealed|not_for_me|dropped_child_mismatch|dropped_not_my_child/.test(getProbeText("guardian", "smoke")) && Date.now() < bis) {
      await new Promise((res) => setTimeout(res, 10));
    }
    await new Promise((res) => setTimeout(res, 0));
  }
  const inbox = parentInbox.loadPendingChildGroupCreateRequests();
  merke("papa");
  return inbox;
}

// ── 1) The wish reaches the guardian ───────────────────────────────────────
wechsle("mia", kindAufbau(MIA));
buehne(aufnahme.groupAdmission() === "guardian", "Mia's verdict: the guardian decides");
const wunsch = requestGroupCreation({ name: "Fußball", members: [LEA] });
buehne(wunsch.kind === "held", "the wish is held and asked about");
const requestId = wunsch.creation.requestId;
const rahmen1 = await rahmenVomKind();
buehne(rahmen1.length === 1, "one frame carries the wish");
merke("mia");
{
  const inbox = await beiPapa(rahmen1, { von: MIA.deviceId });
  ok(inbox.length === 1 && inbox[0].requestId === requestId && inbox[0].childId === MIA.deviceId,
    "1a the wish stands in Papa's inbox — „Gruppen, die dein Kind anlegen möchte“");
}

// ── 2) Counter-probe: a sibling cannot take Mia's wish back ─────────────────
{
  wechsle("luka", kindAufbau(LUKA));
  parentInbox.sendGroupCreateWithdrawal(requestId);
  const rahmen = await rahmenVomKind();
  buehne(rahmen.length === 1, "Luka's (forged) withdrawal goes out as one frame");
  merke("luka");
  const inbox = await beiPapa(rahmen, { von: LUKA.deviceId });
  ok(inbox.length === 1 && inbox[0].requestId === requestId,
    "2a a withdrawal from ANOTHER child of the same guardian removes nothing — the row is bound to the child that sent it");
}

// ── 3) Mia withdraws: the row leaves Papa's inbox ──────────────────────────
wechsle("mia", kindAufbau(MIA));
ok(withdrawGroupCreation(requestId) === true, "3a Mia takes the wish back");
ok(aufnahme.heldGroupCreation(requestId) === null, "3b her own wish is gone");
const rahmen3 = await rahmenVomKind();
ok(rahmen3.length === 1, "3c and a withdrawal goes out to the guardian (the request itself is not resent)");
ok(!outbox.loadGuardianRelays().some((i) => i.payload?.t === "group_create_request"),
  "3d the request no longer waits in her queue (`relayObjectGone`)");
const withdrawal = outbox.loadGuardianRelays().find((i) => i.payload?.t === "group_create_withdrawn");
ok(withdrawal?.payload?.request_id === requestId && outbox.relayObjectGone(withdrawal.payload) === false,
  "3e the withdrawal itself waits until the guardian acknowledges it — its object is gone by design");
merke("mia");
{
  // A frame for a child that is not Papa's (outer id = a stranger) is dropped.
  const fremd = await beiPapa(rahmen3, { von: LEA.deviceId });
  ok(fremd.length === 1, "3f a withdrawal arriving for a child that is not mine removes nothing");
}
{
  const inbox = await beiPapa(rahmen3, { von: MIA.deviceId });
  ok(inbox.length === 0,
    "3g THE FINDING: after Mia withdrew, Papa's „Gruppen, die dein Kind anlegen möchte“ no longer lists the wish");
}

// ── 4) The guardian side alone: bound to child + request id ────────────────
{
  wechsle("papa", papaAufbau);
  const h = createChildActionHandlers({
    identity: loadIdentity(), manager: null,
    updateContactStatus: () => {}, setContactsVersion: () => {}, setChatListVersion: () => {},
  });
  parentInbox.addPendingChildGroupCreateRequest({ childId: MIA.deviceId, requestId: "r1", groupName: "A", members: [] });
  parentInbox.addPendingChildGroupCreateRequest({ childId: MIA.deviceId, requestId: "r2", groupName: "B", members: [] });
  ok(h.handleChildGroupCreateWithdrawn({ child_id: MIA.deviceId, request_id: "r1" }) === true,
    "4a the withdrawal is filed (acknowledged to the child)");
  const rest = parentInbox.loadPendingChildGroupCreateRequests().map((r) => r.requestId);
  ok(rest.length === 1 && rest[0] === "r2", "4b only the withdrawn wish goes, the child's other wish stays");
  ok(h.handleChildGroupCreateWithdrawn({ child_id: MIA.deviceId, request_id: "gibtesnicht" }) === true,
    "4c a withdrawal for a wish that is not (or no longer) here is still a filed answer — the child's resends stop");
  ok(h.handleChildGroupCreateWithdrawn({ child_id: LEA.deviceId, request_id: "r2" }) === false
    && parentInbox.loadPendingChildGroupCreateRequests().length === 1,
    "4d not my child: nothing filed, nothing removed");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
