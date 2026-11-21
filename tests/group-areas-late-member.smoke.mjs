// 3382ap — a member added AFTER the areas were switched on gets them.
//
// THE FINDING (full check, module 11): Test-M11a creates „M11 Zwei" with
// Test-M11b, switches Pinnwand and Abstimmungen on, then adds Test-M11c. M11c
// sees „Hier ist noch nichts eingeschaltet", M11b sees both areas. The same for
// a child added later — the areas appeared only after the founder flipped a
// switch again. Cause: the shared switch state (11.17) travelled ONLY as the
// `group_areas` packet a switch flip sends to the members of that moment; the
// invitation a new member gets (`group_announce`) carried name, picture and
// founder proof, not the areas.
//
// WHAT IS DRIVEN, with the real modules:
//
//  1. The founder's side: `member_added` through the real fan-out
//     (`sendGroupEventToMembers`); the new member's invitation carries the
//     current areas state (`groupWireMeta().areas`).
//  2. The new member's side: that very packet into `onGroupEvent`, CUT out of
//     `use-p2p-handlers.ts` (as `group-invite-delivery.smoke.mjs` does) — the
//     group stands AND its areas are switched on.
//  3. A child added later: the invitation waits for the guardian (held), and
//     the areas come with the group when it is let in (`applyHeldGroupInvitation`).
//  4. A member who missed the state gets it from the owner's next ordinary
//     group packet (same `applyGroupAreasFromWire`, read from the message path).
//  5. Counter-probes: not from a plain member, not an older state.
//
// Runs as:  npx tsx tests/group-areas-late-member.smoke.mjs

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

const { readFileSync } = await import("node:fs");
const ts = (await import("typescript")).default;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("ok:", msg); } else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const gruppen = await import("../src/app/lib/menschen-group-members.ts");
const chats = await import("../src/app/lib/chats.ts");
const raeume = await import("../src/app/lib/room-id.ts");
const anker = await import("../src/app/lib/group-founder-binding.ts");
const entfernt = await import("../src/app/lib/group-removal.ts");
const aufnahme = await import("../src/app/lib/group-guardian-admission.ts");
const { parkGroupInvitation, admitIfInvitedByGuardian, applyHeldGroupInvitation } = await import("../src/app/lib/group-invitation-apply.ts");
const { createGroupWithCard } = await import("../src/app/lib/group-create-request.ts");
const helfer = await import("../src/app/lib/app-helpers.ts");
const { NO_NAME } = await import("../src/app/lib/shareable-name.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof } = await import("../src/app/lib/task-invitations.ts");
const { decideNotif } = await import("../src/app/lib/notif-gate.ts");
const { followGroupMove, mayAnnounceGroupMove } = await import("../src/app/lib/group-move.ts");
const { sendGroupEventToMembers } = await import("../src/app/lib/group-fanout.ts");
const bereiche = await import("../src/app/lib/group-areas.ts");
const { applyGroupAreasFromWire } = await import("../src/app/lib/group-area-gate.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

async function geraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}
async function konto() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() };
}
const A = await geraet("M11a");        // founder
const A_KONTO = await konto();
const B = await geraet("M11b");        // member from the start
const C = await geraet("M11c");        // added after the areas were switched on
const PAPA = await geraet("Papa");     // C's guardian in part 3
const FSK = (level, verified = level > 0) =>
  saveFsk({ level, verified, verifiedAt: verified ? "2026-01-01T00:00:00.000Z" : null, method: verified ? "self" : null });
const sorted = (xs) => [...xs].sort().join(",");

// ── 1) The founder: group, two areas on, then a member added ───────────────
store.clear();
store.set("aregoland_identity", JSON.stringify(A));
store.set("aregoland_account_key", JSON.stringify(A_KONTO));
FSK(18);
const meta = await createGroupWithCard({
  name: "M11 Zwei",
  owner: { deviceId: A.deviceId, displayName: "M11a", role: "owner" },
  members: [{ deviceId: B.deviceId, displayName: "M11b", role: "member" }],
});
const G = meta.id;
buehne(raeume.isBoundGroupId(G), "the group is bound to the founder's account");
bereiche.setGroupAreaEnabled(G, "pinboard", true, A.deviceId);
bereiche.setGroupAreaEnabled(G, "polls", true, A.deviceId);
buehne(sorted(bereiche.enabledGroupAreas(G)) === "pinboard,polls", "the founder switched Pinnwand and Abstimmungen on");
const NEU = { deviceId: C.deviceId, displayName: "M11c", role: "member" };
gruppen.addGroupMember(G, NEU);
const gesendet = [];
await sendGroupEventToMembers({ deviceId: A.deviceId, displayName: "M11a" }, G, { action: "member_added", member: NEU },
  async (evt, an) => { gesendet.push({ evt, an: an.map((r) => r.deviceId) }); return true; });
await new Promise((r) => setTimeout(r, 20)); // the new member's announce is not awaited by the fan-out
const anC = gesendet.find((g) => g.an.includes(C.deviceId))?.evt;
buehne(anC?.action === "group_announce", "the new member gets the full invitation");
ok(sorted(anC?.groupMeta?.areas?.enabled ?? []) === "pinboard,polls",
  "1a the invitation to the member added later carries the switched-on areas");
const welteA = new Map(store);

// ── 2) The new member receives it: the cut `onGroupEvent` ──────────────────
function schneide(marke) {
  const quelle = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const start = quelle.indexOf(marke);
  if (start < 0) return "";
  let tiefe = 0;
  for (let i = start + marke.length - 1; i < quelle.length; i++) {
    const c = quelle[i];
    if (c === "(") tiefe++;
    else if (c === ")" && --tiefe === 0) return quelle.slice(start + marke.length, i);
  }
  return "";
}
function baue(quelle, bausteine) {
  const js = ts.transpileModule("(" + quelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020 } })
    .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "");
  return new Function(...Object.keys(bausteine), "return " + js + ";")(...Object.values(bausteine));
}
const empfangsQuelle = schneide("manager.onGroupEvent(");
buehne(empfangsQuelle.length > 1000, "the event handler could be cut out of the hook");
const bausteine = {
  ...gruppen, ...chats, ...raeume, ...anker, ...entfernt, ...aufnahme,
  parkGroupInvitation, admitIfInvitedByGuardian, loadIdentity, ownIdentityForRoom,
  getPeerIdFromRoomId: helfer.getPeerIdFromRoomId,
  resolveGroupSenderName: helfer.resolveGroupSenderName,
  ownShareableName: helfer.ownShareableName,
  ownShareableNameAs: helfer.ownShareableNameAs,
  ...(await import("../src/app/lib/receipt-verdict.ts")),
  NO_NAME, isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof,
  // 3509s: the invitation records whether a contact brought the group here.
  isUnknownSender: (await import("../src/app/lib/menschen-unknown.ts")).isUnknownSender,
  decideNotif, followGroupMove, mayAnnounceGroupMove,
  hasLocalRowFor: helfer.hasLocalRowFor,
  ...(await import("../src/app/lib/group-invite-uncheckable.ts")),
  ...(await import("../src/app/lib/diagnostics.ts")),
  ...(await import("../src/app/lib/clock-format.ts")),
  ...(await import("../src/app/lib/group-avatar.ts")),
  ...(await import("../src/app/lib/group-area-gate.ts")),
  // 5192: a group new here asks its members for what it holds.
  ...(await import("../src/app/lib/group-catch-up.ts")),
  ...(await import("../src/app/lib/group-membership-ended.ts")),
  setToast: () => {}, setChatListVersion: () => {},
  showAppToast: () => {}, i18n: { t: (k) => k },
};
delete bausteine.default;
const empfange = baue(empfangsQuelle, bausteine);
buehne(typeof empfange === "function", "…and built");

function alsC({ child = false, level = 18 } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    ...C, ...(child ? { is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true } : {}),
  }));
  FSK(level);
}
alsC();
await empfange(`${C.deviceId}:${A.deviceId}`, JSON.parse(JSON.stringify(anC)));
buehne(gruppen.loadGroupMeta(G) !== null && gruppen.loadGroupMembers(G).some((m) => m.deviceId === A.deviceId && m.role === "owner"),
  "M11c's device took the invitation: the group stands, M11a as owner");
ok(sorted(bereiche.enabledGroupAreas(G)) === "pinboard,polls",
  "2a THE FINDING: M11c sees Pinnwand and Abstimmungen — not „Hier ist noch nichts eingeschaltet“");
ok(bereiche.loadGroupAreaConfig(G)?.setBy === A.deviceId, "2b set by the bound sender, the owner");

// ── 3) A child added later: held for the guardian, areas come with the yes ──
alsC({ child: true, level: 6 });
buehne(aufnahme.groupAdmission() === "guardian", "M11c is a child under 12 here: the guardian decides");
await empfange(`${C.deviceId}:${A.deviceId}`, JSON.parse(JSON.stringify(anC)));
const gehalten = aufnahme.heldGroupInvitation(G);
buehne(!!gehalten && gruppen.loadGroupMeta(G) === null, "the invitation waits for the guardian, no group yet");
ok(sorted(gehalten.areas?.enabled ?? []) === "pinboard,polls", "3a the held invitation keeps the areas it came with");
const angelegt = await applyHeldGroupInvitation(gehalten, { deviceId: C.deviceId, displayName: "M11c" });
buehne(angelegt && typeof angelegt === "object", "the guardian's yes lets the group in");
ok(sorted(bereiche.enabledGroupAreas(G)) === "pinboard,polls",
  "3b the child's group comes WITH its areas — no switch flip by the founder needed");

// ── 4) A member who missed the state: the owner's next ordinary packet ─────
{
  // The message path applies the same state, after its mirror stands.
  const nachricht = schneide("manager.onGroupMessage(");
  const iSpiegel = nachricht.indexOf("healGroupMirror(");
  const iBereiche = nachricht.indexOf("applyGroupAreasFromWire(msg.groupId, msg.groupMeta?.areas, msg.senderDeviceId)");
  ok(iSpiegel > 0 && iBereiche > iSpiegel, "4a every group message takes the owner's areas state, after the mirror stands");
  // M11b's device: the group, but the switch packets never reached it.
  store.clear();
  store.set("aregoland_identity", JSON.stringify(B));
  FSK(18);
  gruppen.saveGroupMeta({ id: G, name: "M11 Zwei", createdAt: new Date().toISOString() });
  gruppen.saveGroupMembers(G, [
    { deviceId: A.deviceId, displayName: "M11a", role: "owner" },
    { deviceId: B.deviceId, displayName: "M11b", role: "member" },
  ]);
  buehne(bereiche.enabledGroupAreas(G).length === 0, "M11b missed the switches");
  const welteB = new Map(store);
  store.clear(); for (const [k, v] of welteA) store.set(k, v);
  const draht = JSON.parse(JSON.stringify(gruppen.groupWireMeta(G)));
  store.clear(); for (const [k, v] of welteB) store.set(k, v);
  ok(applyGroupAreasFromWire(G, draht.areas, A.deviceId) && sorted(bereiche.enabledGroupAreas(G)) === "pinboard,polls",
    "4b the founder's next group packet heals M11b — nobody flips a switch");

  // ── 5) Counter-probes ──
  store.clear(); for (const [k, v] of welteB) store.set(k, v);
  ok(!applyGroupAreasFromWire(G, draht.areas, B.deviceId) && bereiche.enabledGroupAreas(G).length === 0,
    "5a the same state from a plain member is not taken (owner only, 3329at)");
  ok(applyGroupAreasFromWire(G, draht.areas, A.deviceId), "stage: taken from the owner");
  const alt = { enabled: ["events"], updatedAt: new Date(Date.parse(draht.areas?.updatedAt ?? "") - 60000 || 0).toISOString() };
  ok(!applyGroupAreasFromWire(G, alt, A.deviceId) && sorted(bereiche.enabledGroupAreas(G)) === "pinboard,polls",
    "5b an OLDER state riding on a late packet does not roll the switches back (LWW)");
  ok(!applyGroupAreasFromWire(G, { enabled: "pinboard", updatedAt: draht.areas?.updatedAt }, A.deviceId),
    "5c a malformed state is refused");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
