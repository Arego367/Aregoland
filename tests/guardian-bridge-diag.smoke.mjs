// The „Verwalter-Brücke" probe — does it really write on BOTH sides, and does
// it keep its promise (2025, Support #128, Card 11.45).
//
// WHY THIS RUN EXISTS. A father invites his children into a group. On their
// devices the invitation says the guardian has to confirm; on his side nothing
// ever arrives. He sent his diagnostics along — and they had categories for
// calls, delivery, push, device sync and Alltag, and not one line about the
// bridge the report was about. From his device nobody could see whether a
// request ever arrived, from the child's nobody whether one ever went out.
// Both sides were silent about the same thing (**P14**).
//
// The probe that closed that gap was itself held by nothing: no file under
// `tests/` named `logGuardianOut`, `logGuardianIn` or the category at all
// (counter-measured by the tester, 2025g). A probe nobody measures is the one
// thing you cannot notice going quiet — it is only ever read when something is
// already wrong, and then it is too late to find out it says nothing.
//
// WHAT IS HELD DOWN HERE:
//   • the child side writes the whole way — queued → sent → acked → done;
//   • the guardian side writes at all — arrived → unsealed → acked. That is the
//     half that was missing in Support #128;
//   • the kind stands on both sides, so two devices can be matched up;
//   • and NOTHING else does: no display name, no group name, no device
//     identifier ever reaches the text (**R2**, **S2**). The secrets below are
//     carried through the real envelope on purpose — searching for them in the
//     output is the only way to prove they did not come out the other end.
//
// THREE COUNTER-PROBES, because a green probe run is worth nothing without
// them: switched OFF the category stays silent (so the good lines measured the
// probe and not a default — the path trap); a REFUSAL is written too, not only
// the good case; and a FORGED acknowledgement writes no `acked` (so the round
// trip above measured the real signature, not the attempt).
//
// The run grew out of the tester's own throwaway probe at 2025g and keeps its
// shape; the stage, the secrets and the counter-probes are his.
//
// Runs as:  npx tsx tests/guardian-bridge-diag.smoke.mjs

const store = new Map();
// 1885k: ein Schluessel, den der Speicher ABLEHNT — ohne ihn kann kein Lauf
// messen, was die Sonde bei vollem Geraet schreibt, und genau dort log sie.
let verweigert = null;
// 1989f: Was der Server auf `/identity/list` antwortet — die Frage eines Geräts
// nach seinem EIGENEN Cluster, die die Quittung seitdem stellt.
let eigenerCluster = [];
const echterFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes("/identity/list")) {
    return {
      ok: true, status: 200,
      json: async () => ({ linked_identities: eigenerCluster.map((id) => ({ device_id: id, is_separated: 0 })) }),
    };
  }
  return echterFetch ? echterFetch(url, init) : { ok: true, status: 200, json: async () => ({}) };
};
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (verweigert && String(k).includes(verweigert)) {
      const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
    }
    store.set(k, String(v));
  },
  _set: (k, v) => store.set(k, String(v)),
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
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const diag = await import("../src/app/lib/diagnostics.ts");
const outbox = await import("../src/app/lib/guardian-relay-outbox.ts");
const krypto = await import("../src/app/lib/guardian-relay-crypto.ts");
const parentInbox = await import("../src/app/lib/parent-inbox.ts");
const { parkGroupInvitation } = await import("../src/app/lib/group-invitation-apply.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");

async function echtesGeraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const MIA = await echtesGeraet("Mia");
const PAPA = await echtesGeraet("Papa");
const EVA = await echtesGeraet("Eva");

// DIE GEHEIMNISSE. Sie reisen durch den ECHTEN Umschlag — nur so belegt das
// Suchen unten, dass sie am anderen Ende wirklich nicht herauskommen. Ein
// ausgedachter Text, der nie eingespeist wurde, fehlt von selbst.
const GEHEIM_GRUPPE = "Skatclub Rosenheim";
const GEHEIM_NAME = "Eva Mustermann";

function alsMia() {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
  saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: PAPA.deviceId, displayName: "Papa", publicKeyJwk: PAPA.publicKeyJwk }]));
  // Papas geteilte Geräte-Liste. Ohne sie kann `done` nie geschrieben werden —
  // der Eintrag wartet dann mit Absicht auf ein Zweitgerät, das noch kommen mag.
  store.set("aregoland_contact_device_rosters", JSON.stringify({
    [PAPA.deviceId]: { devices: [{ deviceId: PAPA.deviceId, publicKeyJwk: PAPA.publicKeyJwk }] },
  }));
  diag.setProbeEnabled("guardian", true);
}

function alsVerwalter(geraet) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...geraet }));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: MIA.deviceId, displayName: "Mia", fskLevel: 6 }]));
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
  // 1989f: Seine eigene Konto-Geräte-Liste und sein Konto-Anker. Die Quittung
  // nennt seit 1989f die Größe seines Kontos, und sie nennt sie nur, wenn sie
  // einen Grund hat: die eigene Liste UND die Antwort des Servers über den
  // eigenen Cluster. Ohne beides quittiert er ohne Zahl, und dann schreibt die
  // Kind-Seite mit Absicht kein `done` — das misst Fall 7c hier nicht.
  store.set("aregoland_account_devices", JSON.stringify({
    [geraet.deviceId]: { deviceId: geraet.deviceId, publicKeyJwk: geraet.publicKeyJwk, isMain: true },
  }));
  store.set("aregoland_eudi_hash", "eudi-diag");
  eigenerCluster = [geraet.deviceId];
  diag.setProbeEnabled("guardian", true);
}

const text = () => diag.getProbeText("guardian", "Verwalter-Bruecke");
/** One probe line whose RESULT is exactly `wort` — `/acked/` alone also read
 *  `not_acked` (2592). A line: `<time>  <delta>  <direction> <kind>  <result>[ · <detail>]`. */
const ergebnis = (richtung, wort) => new RegExp(`^.*  ${richtung} \\S+  ${wort}(?: · .*)?$`, "m");

// ── 1) The category exists and is switchable ───────────────────────────────
alsMia();
ok(diag.DIAG_PROBES.includes("guardian"), "1a `guardian` stands in the probe list");
ok(diag.isProbeEnabled("guardian") === true, "1b and it can be switched on");

// ── 2) CHILD SIDE: queued → sent ───────────────────────────────────────────
alsMia();
buehne(krypto.guardianRecipients().length === 1, "the child holds its guardian's key");
parkGroupInvitation(
  {
    groupId: "group-" + "b".repeat(50), name: GEHEIM_GRUPPE, avatar: "",
    members: [{ deviceId: EVA.deviceId, displayName: GEHEIM_NAME }, { deviceId: MIA.deviceId, displayName: "Mia" }],
    senderDeviceId: EVA.deviceId, founderProof: null, fromInvitation: true, heldAt: Date.now(),
  },
  { inviterName: GEHEIM_NAME, me: MIA.deviceId },
);
let kindText = text();
ok(/child→guardian group_join_request/.test(kindText), "2a the child side names the kind AND the direction");
ok(/queued/.test(kindText), "2b and says it was queued");

const rahmen = [];
globalThis.__aregolandWs = { readyState: 1, send: (s) => rahmen.push(JSON.parse(s)) };
outbox.noteGuardianPresence([PAPA.deviceId]);
await outbox.flushGuardianRelayOutbox();
kindText = text();
buehne(rahmen.length === 1, "exactly one frame went out");
ok(/sent/.test(kindText), "2c and says it was SENT, with how many guardian devices were served");

const relayId = outbox.loadGuardianRelays()[0]?.relayId;
buehne(!!relayId, "the entry is still waiting for its acknowledgement");
const kindStoreNachSenden = new Map(store);

// ── 3) GUARDIAN SIDE: arrived → unsealed → acked ───────────────────────────
//
// This is the half Support #128 had no line for at all.
alsVerwalter(PAPA);
const handlers = createChildActionHandlers({
  identity: loadIdentity(), manager: null,
  updateContactStatus() {}, setContactsVersion() {}, setChatListVersion() {},
});
handlers.handleGuardianRelay({ child_id: MIA.deviceId, sealed: rahmen[0].sealed });
// Waits on the unsealing, not on the state under test — and on the handler's own
// probe line for its end (everything after it runs without `await`), not a fixed
// 600 ms: under gate load the clock lost (2585).
{
  const bis = Date.now() + 20_000;
  while (!/unsealed|not_for_me|dropped_child_mismatch/.test(text()) && Date.now() < bis) {
    await new Promise((r) => setTimeout(r, 10));
  }
  await new Promise((r) => setTimeout(r, 0));
}
const verwalterText = text();
buehne(parentInbox.loadPendingChildGroupJoinRequests().length === 1, "the request really landed in his inbox");
ok(/guardian←child/.test(verwalterText), "3a the guardian side writes at all — the half that was missing");
ok(/arrived/.test(verwalterText), "3b it says something ARRIVED");
ok(/unsealed/.test(verwalterText), "3c and that it could be opened");
ok(ergebnis("guardian←child", "acked").test(verwalterText), "3d and that it acknowledged");
ok(/group_join_request/.test(verwalterText), "3e naming the kind, so both sides can be matched up");

// ── 4) THE PROMISE: no name, no group, no human identifier ─────────────────
for (const [seite, t] of [["child", kindText], ["guardian", verwalterText]]) {
  ok(!t.includes(GEHEIM_GRUPPE), `4·${seite} carries no group name`);
  ok(!t.includes(GEHEIM_NAME), `4·${seite} carries no display name`);
  ok(!t.includes(MIA.deviceId) && !t.includes(PAPA.deviceId) && !t.includes(EVA.deviceId),
    `4·${seite} carries no device identifier`);
}

// ── 5) COUNTER-PROBE: switched off, the category stays silent ──────────────
//
// Without this, everything above would be just as green if the probe wrote
// nothing and the text came from somewhere else.
alsMia();
diag.setProbeEnabled("guardian", false);
diag.clearProbe("guardian");
outbox.enqueueGuardianRelay({ t: "fsk_request", level: 12 });
ok(!/child→guardian/.test(text()), "5a switched off nothing is written — so 2–3 measured the probe, not a default");

// ── 6) The REFUSAL is written too, not only the good case ──────────────────
alsMia();
diag.clearProbe("guardian");
const zuGross = outbox.enqueueGuardianRelay({ t: "fsk_request", level: 12, fuell: "x".repeat(4000) });
ok(zuGross === false, "6a an oversized entry is refused at the door");
ok(/refused_too_big/.test(text()), "6b and the refusal stands in the probe — the person can see WHY (**P14**)");

// ── 6c) 1885k: DER VOLLE SPEICHER — die Sonde sagte hier das Gegenteil ─────
//
// Bis 1885k schrieb sie `refused_not_stored`, sobald der SCHLUESSEL-SPEICHER
// ablehnte — auch dann, wenn das Nachhol-Brett den Stand aufgefangen hatte und
// die Meldung sehr wohl wartete und zustellbar war. Gemessen: 11 von 20
// eingereihten Fremd-Anfragen wurden so als abgewiesen gemeldet, waehrend alle
// 20 in der Warteschlange standen. Eine Sonde, die das Gegenteil sagt, ist
// schlimmer als keine (**P14**).
alsMia();
diag.clearProbe("guardian");
verweigert = "aregoland_pending_guardian_relays";
outbox.enqueueGuardianRelay({ t: "fsk_request", level: 12 });
verweigert = null;
const aufBrett = outbox.loadGuardianRelays().some((i) => i.payload?.t === "fsk_request");
ok(aufBrett, "6c Anker: der Speicher lehnte ab, das Brett fing auf — die Meldung WARTET wirklich");
ok(/queued_on_shelf/.test(text()),
   "6d und die Sonde sagt genau das: aufgenommen, aber auf dem Brett");
ok(!/refused_not_stored/.test(text()),
   "6e und NICHT mehr „nicht abgelegt“ — das war die Aussage, die dem Gegenteil entsprach");

// ── 7) The acknowledgement comes back and the CHILD side records it ────────
//
// Built on the guardian device, which holds the signing key, then handed to
// the child's own store — the two halves of the real round trip, not a
// rebuilt stand-in.
alsVerwalter(PAPA);
const quittung = await outbox.buildGuardianRelayAck(loadIdentity(), MIA.deviceId, relayId);
buehne(!!quittung, "the guardian could build a signed acknowledgement");
store.clear();
for (const [k, v] of kindStoreNachSenden) store.set(k, v);
diag.setProbeEnabled("guardian", true);
ok(await outbox.handleGuardianRelayAck(quittung) === true, "7a the child accepts the signed acknowledgement");
const nachQuittung = text();
ok(ergebnis("child→guardian", "acked").test(nachQuittung), "7b and the CHILD side records `acked` — the third of queued/sent/acknowledged");
ok(/done/.test(nachQuittung), "7c and `done` once every known guardian device has acknowledged");

// ── 8) COUNTER-PROBE: a FORGED acknowledgement is not recorded ─────────────
store.clear();
for (const [k, v] of kindStoreNachSenden) store.set(k, v);
diag.setProbeEnabled("guardian", true);
diag.clearProbe("guardian");
const gefaelscht = await outbox.handleGuardianRelayAck({ ...quittung, signature: "AAAA" + String(quittung.signature).slice(4) });
ok(gefaelscht === false, "8a a wrong signature is refused");
ok(!ergebnis("child→guardian", "acked").test(text()), "8b and writes no `acked` — so 7b measured the real round trip, not the attempt");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
