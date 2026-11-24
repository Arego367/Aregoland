// Aufgabe 863 — Rollen-/Gründer-Signatur im Haus-Sync.
//
// Sichert ab, dass Rollen- und Gründer-Änderungen die Unterschrift der
// BERECHTIGTEN Quelle tragen und ein Empfänger jede unberechtigte Änderung
// verwirft, während echte Gründer-Änderungen weiter greifen:
//   • RoleGrant: der Gründer signiert die Rollen eines Mitglieds (Konto-Kette 834);
//     Manipulation / fremder Gründer / falsches Ziel → abgelehnt.
//   • computeBestGrants + applyRosterRoles: eine GEFÄLSCHTE Rollen-Änderung von
//     einem nicht berechtigten Gerät (kein/ungültiger Grant) wird verworfen
//     (grandfather der lokalen Rolle, Unbekannte → guest); eine ECHTE, gültig
//     signierte Rolle greift. Die `founder`-Rolle ist am `founderId` verankert.
//   • FounderTransfer: eine vom abgebenden Gründer signierte manuelle Übergabe
//     wird akzeptiert; eine unsignierte/gefälschte NICHT.
//   • 1617: Die zwei NACHFOLGE-Wege sind ausgebaut (Aras: „Keine Automatisierung,
//     keine Erbfolge, nichts der gleichen"). Gemessen wird das an der Lage, in
//     der sie früher griffen — sie muss jetzt verworfen werden. Das ist die
//     eigentliche Wirkung des Ausbaus: die zwei waren die einzigen Wege, auf
//     denen ein Gründerwechsel OHNE Unterschrift des Abgebenden durchkam.
//   • monotonicFounderLastSeen: der spätere Stempel gewinnt (kein Rückdrehen).
//
// Läuft als:  npx tsx tests/space-role-signature.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const {
  roleGrantCanonical, createRoleGrant, verifyRoleGrant,
  createFounderTransfer, verifyFounderTransfer,
  resolveIncomingFounderId,
  computeBestGrants, applyRosterRoles, monotonicFounderLastSeen,
  // 863f: Rollen-Vollmacht (Weg b)
  createRoleDelegation, verifyRoleDelegation, delegationAllowsAt,
  mergeRoleDelegations, planDelegationChanges,
  CAP_ASSIGN_ROLES, entitledRoleManagers,
} = await import("../src/app/lib/space-role-signature.ts");
// A delegation's run is the core's (roles.rs; 5202h dropped the web copy).
const DELEGATION_TTL_DAYS = 30;

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten: Gründer, Angreifer (beide echte Signierer) ──────────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub); // 24-hex, self-zertifizierend
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

// Installiert eine Identität als „aktuelles Konto" + frisches Konto-Zertifikat,
// damit createRoleGrant/createFounderTransfer als GENAU diese Person signieren.
async function signAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false }); // Software → touch-frei
  if (!cert) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();
const attacker = await makeIdentity();
const SPACE = "space-863";
const MEMBER = "aaaa1111bbbb2222cccc3333"; // Ziel-Mitglied (Nicht-Signierer → beliebige ID)
const HEIR = "dddd4444eeee5555ffff6666";
const NEW_FOUNDER = "9999888877776666aaaabbbb";

// ── 1) RoleGrant: signieren + prüfen ─────────────────────────────────────────
console.log("\n── RoleGrant ──");
await signAs(founder);
const grantAdmin = await createRoleGrant({ spaceId: SPACE, targetDeviceId: MEMBER, roles: ["admin"], allowTouch: false });
ok(!!grantAdmin, "Gründer stellt einen Rollen-Grant aus");
ok(grantAdmin.founder_id === founder.deviceId, "founder_id = Gründer-Geräte-ID");
ok(!grantAdmin.roles.includes("founder"), "Grant trägt NIE die founder-Rolle");
ok(await verifyRoleGrant(grantAdmin, { spaceId: SPACE, founderId: founder.deviceId, targetDeviceId: MEMBER }), "gültiger Grant wird akzeptiert");
ok(!(await verifyRoleGrant(grantAdmin, { spaceId: SPACE, founderId: attacker.deviceId, targetDeviceId: MEMBER })), "Grant gegen falschen Gründer → abgelehnt");
ok(!(await verifyRoleGrant(grantAdmin, { spaceId: SPACE, founderId: founder.deviceId, targetDeviceId: "someone-else" })), "Grant für falsches Ziel-Gerät → abgelehnt");
ok(!(await verifyRoleGrant(grantAdmin, { spaceId: "anderer-raum", founderId: founder.deviceId })), "Grant für falsches Haus → abgelehnt");
ok(!(await verifyRoleGrant({ ...grantAdmin, roles: ["founder"] }, { spaceId: SPACE, founderId: founder.deviceId })), "manipulierte Rollen (Signatur bricht) → abgelehnt");
ok(!(await verifyRoleGrant({ ...grantAdmin, target_device_id: "x" }, { spaceId: SPACE, founderId: founder.deviceId })), "manipuliertes Ziel (Signatur bricht) → abgelehnt");

// KERNZIEL: ein Angreifer stellt einen Grant „von sich" aus und behauptet Gründer zu sein.
await signAs(attacker);
const fakeGrant = await createRoleGrant({ spaceId: SPACE, targetDeviceId: attacker.deviceId, roles: ["founder", "admin"], allowTouch: false });
ok(!(await verifyRoleGrant(fakeGrant, { spaceId: SPACE, founderId: founder.deviceId })), "Angreifer-Grant (fremder Gründer) → gegen echten Gründer abgelehnt");

// ── 2) computeBestGrants + applyRosterRoles: gefälscht vs. echt ──────────────
console.log("\n── Rollen-Autorisierung (Empfang) ──");
const localMembers = [
  { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
  { deviceId: MEMBER, role: "guest", roles: ["guest"] },
];
const localById = new Map(localMembers.map((m) => [m.deviceId, m]));

// (a) GEFÄLSCHT: Angreifer schickt MEMBER mit role=admin OHNE gültigen Grant.
{
  const incoming = [{ deviceId: MEMBER, role: "admin", roles: ["admin"] }];
  const best = await computeBestGrants(SPACE, founder.deviceId, localMembers, incoming);
  ok(best.size === 0, "kein gültiger Grant im gefälschten Sync");
  const merged = [
    { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
    { deviceId: MEMBER, role: "admin", roles: ["admin"] }, // so, wie es der LWW ROH übernähme
  ];
  const authed = applyRosterRoles(merged, { founderId: founder.deviceId, bestGrants: best, localById });
  const m = authed.find((x) => x.deviceId === MEMBER);
  ok(m.role === "guest" && !m.roles.includes("admin"), "gefälschte Rollen-Änderung verworfen (grandfather auf guest)");
  ok(authed.find((x) => x.deviceId === founder.deviceId).role === "founder", "Gründer-Rolle bleibt am founderId verankert");
}

// (b) ECHT: Gründer-signierter admin-Grant reist mit → MEMBER wird admin.
{
  await signAs(founder);
  const grant = await createRoleGrant({ spaceId: SPACE, targetDeviceId: MEMBER, roles: ["admin"], allowTouch: false });
  const incoming = [{ deviceId: MEMBER, role: "admin", roles: ["admin"], roleGrant: grant }];
  const best = await computeBestGrants(SPACE, founder.deviceId, localMembers, incoming);
  ok(best.get(MEMBER)?.roles.includes("admin"), "gültiger admin-Grant erkannt");
  const merged = [
    { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
    { deviceId: MEMBER, role: "admin", roles: ["admin"], roleGrant: grant },
  ];
  const authed = applyRosterRoles(merged, { founderId: founder.deviceId, bestGrants: best, localById });
  ok(authed.find((x) => x.deviceId === MEMBER)?.role === "admin", "echte, signierte Rolle greift (MEMBER wird admin)");
}

// (c) UNBEKANNTES Mitglied ohne Grant → guest (keine Elevation ins Blaue).
{
  const merged = [
    { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
    { deviceId: "neuling-1234", role: "admin", roles: ["admin"] },
  ];
  const authed = applyRosterRoles(merged, { founderId: founder.deviceId, bestGrants: new Map(), localById });
  ok(authed.find((x) => x.deviceId === "neuling-1234")?.role === "guest", "unbekanntes ungeprüftes Mitglied → guest (fail-closed)");
}

// (d) NEWER Grant (Herabstufung) gewinnt über älteren.
{
  await signAs(founder);
  const older = await createRoleGrant({ spaceId: SPACE, targetDeviceId: MEMBER, roles: ["admin"], allowTouch: false, now: 1_000 });
  const newer = await createRoleGrant({ spaceId: SPACE, targetDeviceId: MEMBER, roles: ["guest"], allowTouch: false, now: 2_000 });
  const best = await computeBestGrants(SPACE, founder.deviceId, [{ deviceId: MEMBER, roleGrant: older }], [{ deviceId: MEMBER, roleGrant: newer }]);
  ok(best.get(MEMBER)?.granted_at === 2_000 && best.get(MEMBER)?.roles.includes("guest"), "neuerer Grant (Herabstufung) gewinnt über älteren");
}

// ── 3) FounderTransfer: echte manuelle Übergabe vs. gefälscht ────────────────
//
// 1617s: Eine Übergabe wirkt nur noch mit UNSERER Freigabe daran. Der Lauf
// braucht dafür ein eigenes Schlüsselpaar — den echten privaten Schlüssel des
// Servers kennt er nicht und soll er nicht kennen. Was hier gemessen wird, ist
// die Mechanik; dass die ausgelieferte Konstante zum Server passt, zeigt erst
// ein echter Durchlauf (steht so auch im Kopf von
// `tests/founder-transfer-approval.smoke.mjs`).
const freigabePaar = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const freigabePub = await crypto.subtle.exportKey("jwk", freigabePaar.publicKey);
const FREIGABE_KEYS = [{ kty: "EC", crv: "P-256", x: freigabePub.x, y: freigabePub.y }];
const { approvalCanonical } = await import("../src/app/lib/founder-transfer-approval.ts");

/** Hängt eine gültige Freigabe an eine Urkunde — so, wie es der Server tut. */
async function mitFreigabe(t, extra = {}) {
  const daten = {
    request_id: 1, space_id: t.space_id,
    old_founder_id: t.old_founder_id, new_founder_id: t.new_founder_id,
    approved_at: "2026-09-09T10:00:00.000Z", ...extra,
  };
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, freigabePaar.privateKey,
    new TextEncoder().encode(approvalCanonical(daten)));
  return { ...t, approval: { v: 1, ...daten, signature: Buffer.from(sig).toString("base64") } };
}

console.log("\n── FounderTransfer ──");
await signAs(founder);
const transfer = await createFounderTransfer({ spaceId: SPACE, newFounderId: NEW_FOUNDER, allowTouch: false });
ok(!!transfer && transfer.old_founder_id === founder.deviceId, "Gründer signiert die Übergabe");
const transferOk = await mitFreigabe(transfer);
ok(await verifyFounderTransfer(transferOk, { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: NEW_FOUNDER }, FREIGABE_KEYS), "gültige Übergabe akzeptiert");
// 1617s: DIESELBE Urkunde ohne unsere Freigabe trägt nicht. Das ist der Befund
// aus 1617p — der Abgebende konnte sie jederzeit selbst herstellen, auch nach
// unserer Ablehnung, und den Wechsel auf allen Geräten durchsetzen.
ok(!(await verifyFounderTransfer(transfer, { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: NEW_FOUNDER }, FREIGABE_KEYS)), "dieselbe Übergabe OHNE unsere Freigabe → abgelehnt");
ok(!(await verifyFounderTransfer(transferOk, { spaceId: SPACE, currentFounderId: attacker.deviceId, newFounderId: NEW_FOUNDER }, FREIGABE_KEYS)), "Übergabe von falschem aktuellen Gründer → abgelehnt");
ok(!(await verifyFounderTransfer({ ...transferOk, new_founder_id: attacker.deviceId }, { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: attacker.deviceId }, FREIGABE_KEYS)), "manipuliertes Ziel (Signatur bricht) → abgelehnt");
// Angreifer signiert eine Übergabe „von sich" auf sich selbst.
await signAs(attacker);
const fakeTransfer = await createFounderTransfer({ spaceId: SPACE, newFounderId: attacker.deviceId, allowTouch: false });
ok(!(await verifyFounderTransfer(await mitFreigabe(fakeTransfer), { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: attacker.deviceId }, FREIGABE_KEYS)), "Angreifer-Übergabe (nicht der Gründer) → abgelehnt, auch MIT Freigabe");
// 2373c: the old founder's OWN signature, with a VALID approval attached. Every
// case above that breaks the signature also breaks the approval (it covers
// space, old and new founder), so the approval alone kept them red and the
// account-chain check was never measured. These three keep the approval intact
// and break only the founder's side; `transferOk` above is the counter-probe
// that the same approval does let a genuine transfer through.
const sollFT = { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: NEW_FOUNDER };
ok(!(await verifyFounderTransfer({ ...transferOk, transferred_at: transferOk.transferred_at + 1 }, sollFT, FREIGABE_KEYS)),
  "valid approval, but the founder's signature no longer covers the transfer (time changed) → rejected");
ok(!(await verifyFounderTransfer({ ...transferOk, account_signature: fakeTransfer.account_signature }, sollFT, FREIGABE_KEYS)),
  "valid approval, but a foreign account signature → rejected");
ok(!(await verifyFounderTransfer({
  ...transferOk,
  old_founder_identity_public_key_jwk: fakeTransfer.old_founder_identity_public_key_jwk,
  old_founder_account_key_jwk: fakeTransfer.old_founder_account_key_jwk,
  old_founder_account_key_cert: fakeTransfer.old_founder_account_key_cert,
  account_signature: fakeTransfer.account_signature,
}, sollFT, FREIGABE_KEYS)), "valid approval, but the attacker's whole key chain under the founder's id → rejected");

// ── 4) resolveIncomingFounderId: behalten / Übergabe / verwerfen ─────────────
console.log("\n── resolveIncomingFounderId ──");
const roster = [
  { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
  { deviceId: HEIR, role: "admin", roles: ["admin"] },
];
const NOW = Date.UTC(2026, 6, 1);
{
  const r = await resolveIncomingFounderId({ spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: founder.deviceId, localMembers: roster, now: NOW });
  ok(r.founderId === founder.deviceId && !r.changed, "unveränderter Gründer bleibt");
}
{
  // GEFÄLSCHT: Angreifer behauptet founderId = er selbst, ohne Übergabe/Nachfolge.
  const r = await resolveIncomingFounderId({ spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: attacker.deviceId, localMembers: roster, now: NOW });
  ok(r.founderId === founder.deviceId && !r.changed, "gefälschter Gründer-Wechsel (kein Nachweis) → verworfen (lokaler Gründer bleibt)");
}
{
  // ECHT: signierte manuelle Übergabe.
  await signAs(founder);
  const t = await mitFreigabe(await createFounderTransfer({ spaceId: SPACE, newFounderId: NEW_FOUNDER, allowTouch: false }));
  const r = await resolveIncomingFounderId({ spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: NEW_FOUNDER, incomingTransfer: t, localMembers: roster, now: NOW, approvalKeys: FREIGABE_KEYS });
  ok(r.founderId === NEW_FOUNDER && r.changed && r.via === "transfer" && r.oldFounderId === founder.deviceId, "gültige Übergabe wechselt den Gründer (alt → admin merkbar)");
}

// ── 4b) 2945: an old hand-over cannot be replayed ───────────────────────────
// A → B (T1), later B → A (T2). B still holds T1: at a device whose founder is
// A again, T1 passes every check of verifyFounderTransfer. Only "strictly newer
// than the hand-over accepted last" stops it.
console.log("\n── Übergabe-Replay (2945) ──");
{
  await signAs(founder);
  const t1 = await mitFreigabe(await createFounderTransfer({ spaceId: SPACE, newFounderId: attacker.deviceId, allowTouch: false, now: NOW - 2000 }));
  await signAs(attacker);
  const t2 = await mitFreigabe(await createFounderTransfer({ spaceId: SPACE, newFounderId: founder.deviceId, allowTouch: false, now: NOW - 1000 }));
  const base = { spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: attacker.deviceId, incomingTransfer: t1, now: NOW, approvalKeys: FREIGABE_KEYS };
  const without = await resolveIncomingFounderId(base);
  ok(without.via === "transfer", "control: without the local hand-over T1 still verifies (the replay this closes)");
  const replay = await resolveIncomingFounderId({ ...base, localTransfer: t2 });
  ok(replay.founderId === founder.deviceId && !replay.changed && replay.via === "rejected",
    "replayed T1 against a device that accepted the newer T2 → rejected, A stays founder");
  const older = { ...t2, transferred_at: NOW - 5000 };
  const fresh = await resolveIncomingFounderId({ ...base, localTransfer: older });
  ok(fresh.via === "transfer", "a hand-over newer than the one accepted last still goes through");
  const otherHouse = await resolveIncomingFounderId({ ...base, localTransfer: { ...t2, space_id: "space-other" } });
  ok(otherHouse.via === "transfer", "a stored hand-over of another house puts no floor");
}

// ── 5) 1617: Die zwei Nachfolge-Wege sind ausgebaut ──────────────────────────
//
// Bis 1617 sagte `resolveIncomingFounderId` auf VIER Wegen ja: `first-sync`,
// `transfer`, `succession-a` (Inaktivität, re-deriviert aus `heirOrder` +
// `founderLastSeen`) und `succession-b` (der vom Server geführte Erbe). Übrig
// sind die ersten beiden. Gemessen wird hier die Lage, in der die zwei
// entfallenen früher GRIFFEN — genau die muss jetzt verworfen werden.
//
// Die Alt-Angaben stehen absichtlich noch in den Aufrufen: ein Alt-Client
// schickt sie weiter mit, und sie dürfen nichts mehr bewirken.
console.log("\n── keine Nachfolge mehr (1617) ──");
const DAY = 24 * 60 * 60 * 1000;
const seenLongAgo = new Date(NOW - 100 * DAY).toISOString(); // 100 Tage weg (> 90)
{
  const r = await resolveIncomingFounderId({
    spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: HEIR,
    localMembers: roster, heirOrder: [HEIR], founderLastSeen: seenLongAgo,
    inactivityDays: 90, now: NOW,
  });
  ok(r.founderId === founder.deviceId && !r.changed && r.via === "rejected",
    "Inaktivitäts-Nachfolge (Erbe Pos 0, Gründer 100 Tage still) → verworfen");
}
{
  const r = await resolveIncomingFounderId({
    spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: HEIR,
    localMembers: roster, heirOrder: [HEIR], founderLastSeen: seenLongAgo,
    inactivityDays: 90,
    founderDeletion: { oldFounderId: founder.deviceId, currentHeirIndex: 0 },
    now: NOW,
  });
  ok(r.founderId === founder.deviceId && !r.changed && r.via === "rejected",
    "Erben-Übergabe des Servers (vollständiger Übergabe-Stand) → verworfen");
}
{
  // DER ANKER zu den zwei Zeilen darüber. Ohne ihn wären sie auch dann grün,
  // wenn die Funktion GAR nichts mehr durchließe — dann stünde hier ein Haus,
  // das keine Übergabe mehr annimmt, und niemand sähe es.
  await signAs(founder);
  const t2roh = await createFounderTransfer({ spaceId: SPACE, newFounderId: NEW_FOUNDER, allowTouch: false });
  const t2 = await mitFreigabe(t2roh);
  const r = await resolveIncomingFounderId({
    spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: NEW_FOUNDER,
    incomingTransfer: t2, localMembers: roster, heirOrder: [HEIR],
    founderLastSeen: seenLongAgo, inactivityDays: 90, now: NOW,
    approvalKeys: FREIGABE_KEYS,
  });
  ok(r.founderId === NEW_FOUNDER && r.changed && r.via === "transfer",
    "der EINE verbliebene Weg trägt weiter: unterschriebene Übergabe");
  // Und der Rollen-Schwenk hängt daran, nicht an der Nachfolge.
  const authed = applyRosterRoles(
    [ { deviceId: founder.deviceId, role: "founder", roles: ["founder"] }, { deviceId: NEW_FOUNDER, role: "founder", roles: ["founder"] } ],
    { founderId: r.founderId, oldFounderId: r.oldFounderId, bestGrants: new Map(), localById: new Map(roster.map((m) => [m.deviceId, m])) },
  );
  ok(authed.find((x) => x.deviceId === NEW_FOUNDER)?.role === "founder", "neuer Gründer trägt founder");
  ok(authed.find((x) => x.deviceId === founder.deviceId)?.role === "admin", "alter Gründer wird admin");
}

// ── 6) monotonicFounderLastSeen ──────────────────────────────────────────────
console.log("\n── monotonicFounderLastSeen ──");
const t1 = new Date(NOW).toISOString();
const t0 = new Date(NOW - DAY).toISOString();
ok(monotonicFounderLastSeen(t1, t0) === t1, "älterer eingehender Stempel verliert (kein Rückdrehen)");
ok(monotonicFounderLastSeen(t0, t1) === t1, "neuerer eingehender Stempel gewinnt");
ok(monotonicFounderLastSeen(undefined, t1) === t1, "ohne lokalen Stempel → eingehender");
ok(monotonicFounderLastSeen(t1, undefined) === t1, "ohne eingehenden Stempel → lokaler bleibt");

// ── Kanonischer String stabil (Reihenfolge egal) ─────────────────────────────
ok(
  roleGrantCanonical({ space_id: "s", target_device_id: "d", roles: ["b", "a"], granted_at: 1, founder_id: "f" }) ===
  roleGrantCanonical({ space_id: "s", target_device_id: "d", roles: ["a", "b"], granted_at: 1, founder_id: "f" }),
  "roleGrantCanonical: Rollen-Reihenfolge ändert die Signatur nicht",
);
ok(
  roleGrantCanonical({ space_id: "s", target_device_id: "d", roles: ["a"], granted_at: 1, founder_id: "f" }) !==
  roleGrantCanonical({ space_id: "s", target_device_id: "d", roles: ["a"], granted_at: 1, founder_id: "f", issuer_id: "i" }),
  "Gründer- und Vollmacht-Form haben getrennte Canonicals (kein Umdeuten)",
);

// ═══════════════════════════════════════════════════════════════════════════
// 863f — ROLLEN-VOLLMACHT (Aras-Entscheidung Weg b)
// Ein Mitglied mit dem Recht „Rollen verwalten" darf wieder Rollen vergeben —
// abgesichert durch eine vom GRÜNDER signierte Vollmacht.
// ═══════════════════════════════════════════════════════════════════════════

const DELEGATE = await makeIdentity();   // der Bevollmächtigte (Admin)
const TARGET = "7777aaaa8888bbbb9999cccc"; // Mitglied, dem eine Rolle gegeben wird
const DEL_NOW = Date.UTC(2026, 6, 10);
const TTL_MS = DELEGATION_TTL_DAYS * DAY;

// ── 7) Vollmacht signieren + prüfen ──────────────────────────────────────────
console.log("\n── Vollmacht (RoleDelegation) ──");
await signAs(founder);
const vollmacht = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: DELEGATE.deviceId, allowTouch: false, now: DEL_NOW });
ok(!!vollmacht && vollmacht.founder_id === founder.deviceId, "Gründer stellt eine Vollmacht aus");
ok(vollmacht.capabilities.includes(CAP_ASSIGN_ROLES), "Vollmacht trägt das Vergabe-Recht");
ok(vollmacht.expires_at === DEL_NOW + TTL_MS, "Vollmacht hat eine Laufzeit (läuft von selbst ab)");
ok(await verifyRoleDelegation(vollmacht, { spaceId: SPACE, founderId: founder.deviceId }), "gültige Vollmacht wird akzeptiert");
ok(!(await verifyRoleDelegation(vollmacht, { spaceId: SPACE, founderId: attacker.deviceId })), "Vollmacht gegen falschen Gründer → abgelehnt");
ok(!(await verifyRoleDelegation({ ...vollmacht, capabilities: [CAP_ASSIGN_ROLES, "x"] }, { spaceId: SPACE, founderId: founder.deviceId })), "manipulierte Capabilities (Signatur bricht) → abgelehnt");
ok(!(await verifyRoleDelegation({ ...vollmacht, expires_at: vollmacht.expires_at + DAY }, { spaceId: SPACE, founderId: founder.deviceId })), "verlängerte Laufzeit (Signatur bricht) → abgelehnt");

// KERNZIEL: Ein Bevollmächtigter kann KEINE Vollmacht ausstellen (kein Weitergeben).
await signAs(DELEGATE);
const weitergabe = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: attacker.deviceId, allowTouch: false, now: DEL_NOW });
ok(!(await verifyRoleDelegation(weitergabe, { spaceId: SPACE, founderId: founder.deviceId })), "Bevollmächtigter kann KEINE Vollmacht weitergeben (founder_id ≠ Gründer)");

// ── 8) Vergabe MIT Vollmacht greift, OHNE verpufft ───────────────────────────
console.log("\n── Vergabe durch den Bevollmächtigten ──");
const localForDel = [
  { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
  { deviceId: DELEGATE.deviceId, role: "admin", roles: ["admin"] },
  { deviceId: TARGET, role: "guest", roles: ["guest"] },
];
const localByIdDel = new Map(localForDel.map((m) => [m.deviceId, m]));
const GRANT_AT = DEL_NOW + DAY; // einen Tag nach Ausstellung der Vollmacht

{
  // MIT gültiger Vollmacht → greift.
  await signAs(DELEGATE);
  const g = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["schueler"], allowTouch: false, now: GRANT_AT, delegation: vollmacht });
  ok(!!g && g.issuer_id === DELEGATE.deviceId && g.founder_id === founder.deviceId, "Bevollmächtigter signiert einen Grant (issuer_id gesetzt, Haus-Gründer als Anker)");
  const best = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: g }], [vollmacht], GRANT_AT);
  ok(best.get(TARGET)?.roles.includes("schueler"), "Vergabe MIT gültiger Vollmacht wird anerkannt");
  const authed = applyRosterRoles(
    [...localForDel.slice(0, 2), { deviceId: TARGET, role: "schueler", roles: ["schueler"], roleGrant: g }],
    { founderId: founder.deviceId, bestGrants: best, localById: localByIdDel },
  );
  ok(authed.find((m) => m.deviceId === TARGET)?.role === "schueler", "die vergebene Rolle greift beim Empfänger");
}

{
  // OHNE Vollmacht (Angreifer/nicht bevollmächtigtes Mitglied) → verpufft.
  await signAs(attacker);
  const gNo = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["admin"], allowTouch: false, now: GRANT_AT });
  const best = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gNo }], [vollmacht], GRANT_AT);
  ok(best.size === 0, "Vergabe OHNE Vollmacht verpufft (kein gültiger Nachweis)");
  const authed = applyRosterRoles(
    [...localForDel.slice(0, 2), { deviceId: TARGET, role: "admin", roles: ["admin"] }],
    { founderId: founder.deviceId, bestGrants: best, localById: localByIdDel },
  );
  ok(authed.find((m) => m.deviceId === TARGET)?.role === "guest", "ohne Vollmacht bleibt die alte Rolle (grandfather)");
}

{
  // Selbst-gebastelte Vollmacht des Angreifers am eigenen Grant → verpufft.
  await signAs(attacker);
  const selbst = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: attacker.deviceId, allowTouch: false, now: DEL_NOW });
  const gSelf = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["admin"], allowTouch: false, now: GRANT_AT, delegation: selbst });
  const best = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gSelf }], [vollmacht], GRANT_AT);
  ok(best.size === 0, "selbst ausgestellte Vollmacht → Grant verpufft");
}

{
  // Geklaute Vollmacht: Angreifer hängt die ECHTE Vollmacht des Bevollmächtigten
  // an SEINEN Grant. Die Kette wird gegen issuer_id geprüft → bricht.
  await signAs(attacker);
  const gStolen = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["admin"], allowTouch: false, now: GRANT_AT });
  const forged = { ...gStolen, issuer_id: DELEGATE.deviceId, delegation: vollmacht };
  ok(!(await verifyRoleGrant(forged, { spaceId: SPACE, founderId: founder.deviceId, knownDelegations: [vollmacht], now: GRANT_AT })), "geklaute fremde Vollmacht → Grant abgelehnt (Signatur passt nicht zum Bevollmächtigten)");
}

// ── 9) `founder` bleibt unvergebbar — auch mit Vollmacht ─────────────────────
console.log("\n── founder bleibt unvergebbar ──");
{
  await signAs(DELEGATE);
  const gFounder = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["founder", "admin"], allowTouch: false, now: GRANT_AT, delegation: vollmacht });
  ok(!gFounder.roles.includes("founder"), "`founder` wird schon beim Ausstellen aus dem Grant entfernt");
  const best = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gFounder }], [vollmacht], GRANT_AT);
  const authed = applyRosterRoles(
    [...localForDel.slice(0, 2), { deviceId: TARGET, role: "founder", roles: ["founder"], roleGrant: gFounder }],
    { founderId: founder.deviceId, bestGrants: best, localById: localByIdDel },
  );
  ok(authed.find((m) => m.deviceId === TARGET)?.role !== "founder", "Bevollmächtigter kann niemanden zum Gründer machen");
  ok(authed.find((m) => m.deviceId === founder.deviceId)?.role === "founder", "die Gründer-Rolle bleibt am echten Gründer");
}

// ── 10) Widerruf + Ablauf ────────────────────────────────────────────────────
console.log("\n── Widerruf + Ablauf ──");
{
  // WIDERRUF = neuere Vollmacht mit leeren Capabilities.
  await signAs(founder);
  const REVOKE_AT = GRANT_AT + DAY;
  const widerruf = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: DELEGATE.deviceId, capabilities: [], allowTouch: false, now: REVOKE_AT });
  ok(await verifyRoleDelegation(widerruf, { spaceId: SPACE, founderId: founder.deviceId }), "Widerruf ist selbst eine gültig signierte Vollmacht");
  const pool = [vollmacht, widerruf];
  ok(!delegationAllowsAt(pool, DELEGATE.deviceId, REVOKE_AT + 60_000), "nach dem Widerruf darf er nicht mehr vergeben");
  ok(delegationAllowsAt(pool, DELEGATE.deviceId, GRANT_AT), "VOR dem Widerruf durfte er vergeben (Punkt-in-der-Zeit)");

  // Vergabe NACH dem Widerruf verpufft …
  await signAs(DELEGATE);
  const gAfter = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["admin"], allowTouch: false, now: REVOKE_AT + 60_000, delegation: vollmacht });
  const bestAfter = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gAfter }], pool, REVOKE_AT + 120_000);
  ok(bestAfter.size === 0, "Vergabe mit WIDERRUFENER Vollmacht verpufft");

  // … eine VOR dem Widerruf vergebene und bei uns BEREITS GESPEICHERTE Rolle
  // bleibt stehen (863f-Vorgabe „vor dem Widerruf vergebene Rollen bleiben").
  const gBefore = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["schueler"], allowTouch: false, now: GRANT_AT, delegation: vollmacht });
  const bestStored = await computeBestGrants(SPACE, founder.deviceId, [...localForDel, { deviceId: TARGET, roleGrant: gBefore }], [], pool, REVOKE_AT + 120_000);
  ok(bestStored.get(TARGET)?.roles.includes("schueler"), "vor dem Widerruf vergebene, bereits gespeicherte Rolle bleibt stehen (Bestandsschutz)");

  // ANTI-RÜCKDATIERUNG: derselbe Nachweis, aber NEU eingehend nach dem Widerruf →
  // abgelehnt. `granted_at` steht im selbst signierten Canonical; ohne diese
  // Prüfung könnte ein Ex-Bevollmächtigter beliebig viele frische Nachweise in
  // sein früheres Gültigkeitsfenster zurückdatieren und Widerruf wie Ablauf wären
  // wirkungslos.
  const bestIncoming = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gBefore }], pool, REVOKE_AT + 120_000);
  ok(bestIncoming.size === 0, "zurückdatierter Nachweis (neu eingehend nach Widerruf) wird abgelehnt");

  // Auch die SELBST-Hochstufung des Ex-Bevollmächtigten per Rückdatierung scheitert.
  const gSelfBack = await createRoleGrant({ spaceId: SPACE, targetDeviceId: DELEGATE.deviceId, roles: ["admin"], allowTouch: false, now: GRANT_AT, delegation: vollmacht });
  const bestSelfBack = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: DELEGATE.deviceId, roleGrant: gSelfBack }], pool, REVOKE_AT + 120_000);
  ok(bestSelfBack.size === 0, "Ex-Bevollmächtigter kann sich nicht per Rückdatierung selbst hochstufen");

  // Der Sender lässt den Widerruf weg → die separat bekannte Vollmacht-Liste greift trotzdem.
  const bestHidden = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gAfter }], pool, REVOKE_AT + 120_000);
  ok(bestHidden.size === 0, "verschwiegener Widerruf greift über die lokal bekannte Vollmacht-Liste");
}
{
  // ABLAUF: nach expires_at ist Schluss, auch ohne Widerruf.
  ok(!delegationAllowsAt([vollmacht], DELEGATE.deviceId, DEL_NOW + TTL_MS + 1), "abgelaufene Vollmacht erlaubt nichts mehr");
  await signAs(DELEGATE);
  const gExpired = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["admin"], allowTouch: false, now: DEL_NOW + TTL_MS + 60_000, delegation: vollmacht });
  const best = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gExpired }], [vollmacht], DEL_NOW + TTL_MS + 120_000);
  ok(best.size === 0, "Vergabe mit ABGELAUFENER Vollmacht verpufft");

  // Rückdatierung IN das abgelaufene Fenster hinein → ebenfalls abgelehnt (sonst
  // könnte ein Ex-Bevollmächtigter Jahre später noch beliebig Rollen vergeben).
  const gBackdated = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["admin"], allowTouch: false, now: DEL_NOW + DAY, delegation: vollmacht });
  const bestBack = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gBackdated }], [vollmacht], DEL_NOW + TTL_MS + 120_000);
  ok(bestBack.size === 0, "Rückdatierung in das abgelaufene Vollmacht-Fenster wird abgelehnt");
}

// ── 10b) Wer ist überhaupt „berechtigt"? (Eingabe der Gründer-Automatik) ─────
console.log("\n── entitledRoleManagers (Härtung der Planer-Eingabe) ──");
{
  const F = founder.deviceId, A = DELEGATE.deviceId;
  const mem = [
    { deviceId: F, role: "founder", roles: ["founder"] },
    { deviceId: A, role: "admin", roles: ["admin"] },
    { deviceId: TARGET, role: "guest", roles: ["guest"] },
    { deviceId: "lehrer-1", role: "lehrer", roles: ["lehrer"] },
  ];
  const e1 = entitledRoleManagers({ members: mem, customRoles: [], founderId: F });
  ok(e1.length === 1 && e1[0] === A, "admin ist berechtigt, guest nicht, Gründer nicht mitgezählt");

  // KERNZIEL (Befund B): eine eingeschleuste Custom-Rolle mit dem Namen einer
  // EINGEBAUTEN Rolle darf niemanden berechtigen — sonst bekäme jeder Gast
  // automatisch eine echte Gründer-Vollmacht.
  const boese = [{ id: "x", name: "guest", permissions: { manageRoles: true } }];
  const e2 = entitledRoleManagers({ members: mem, customRoles: boese, founderId: F });
  ok(!e2.includes(TARGET), "eingeschleuste Rolle namens `guest` berechtigt NIEMANDEN (kein Auto-Vollmacht an Gäste)");
  ok(e2.length === 1 && e2[0] === A, "…und ändert am echten Berechtigten nichts");

  // Echte Custom-Rolle mit dem Recht zählt weiter (Feature bleibt erhalten).
  const echt = [{ id: "y", name: "lehrer", permissions: { manageRoles: true } }];
  const e3 = entitledRoleManagers({ members: mem, customRoles: echt, founderId: F });
  ok(e3.includes("lehrer-1"), "echte Custom-Rolle mit `manageRoles` berechtigt weiterhin");
  const e4 = entitledRoleManagers({ members: mem, customRoles: [{ id: "y", name: "lehrer", permissions: {} }], founderId: F });
  ok(!e4.includes("lehrer-1"), "Custom-Rolle ohne das Recht berechtigt nicht");
}

// ── 11) Zukunfts-Grenze (kein LWW-Dauersieg per Vordatierung) ────────────────
console.log("\n── Zukunfts-Grenze ──");
{
  await signAs(DELEGATE);
  const far = DEL_NOW + 20 * DAY; // weit in der Zukunft, aber noch in der Vollmacht-Laufzeit
  const gFuture = await createRoleGrant({ spaceId: SPACE, targetDeviceId: TARGET, roles: ["admin"], allowTouch: false, now: far, delegation: vollmacht });
  const best = await computeBestGrants(SPACE, founder.deviceId, localForDel, [{ deviceId: TARGET, roleGrant: gFuture }], [vollmacht], GRANT_AT);
  ok(best.size === 0, "vordatierter Grant wird verworfen (kann keinen späteren Gründer-Grant überstimmen)");
}

// ── 12) mergeRoleDelegations ─────────────────────────────────────────────────
console.log("\n── mergeRoleDelegations ──");
{
  await signAs(founder);
  const alt = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: DELEGATE.deviceId, allowTouch: false, now: DEL_NOW });
  const neu = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: DELEGATE.deviceId, capabilities: [], allowTouch: false, now: DEL_NOW + 5 * DAY });
  await signAs(attacker);
  const fake = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: attacker.deviceId, allowTouch: false, now: DEL_NOW });

  const merged = await mergeRoleDelegations(SPACE, founder.deviceId, [alt], [neu, fake]);
  ok(merged.length === 1, "pro Bevollmächtigtem bleibt genau ein Eintrag (LWW), Fremd-Vollmacht fliegt raus");
  ok(merged[0].issued_at === neu.issued_at && merged[0].capabilities.length === 0, "der NEUERE Eintrag (Widerruf) gewinnt");
  const back = await mergeRoleDelegations(SPACE, founder.deviceId, [neu], [alt]);
  ok(back[0].issued_at === neu.issued_at, "Merge ist reihenfolge-unabhängig (der Widerruf lässt sich nicht wegdrücken)");
}

// ── 13) planDelegationChanges (automatische Pflege durch den Gründer) ────────
console.log("\n── planDelegationChanges ──");
{
  const p1 = planDelegationChanges({ delegations: [], entitledDeviceIds: [DELEGATE.deviceId], now: DEL_NOW });
  ok(p1.issue.includes(DELEGATE.deviceId) && p1.revoke.length === 0, "Recht ohne Vollmacht → ausstellen");

  const p2 = planDelegationChanges({ delegations: [vollmacht], entitledDeviceIds: [DELEGATE.deviceId], now: DEL_NOW + DAY });
  ok(p2.issue.length === 0 && p2.revoke.length === 0, "gültige Vollmacht + Recht → nichts zu tun (idempotent)");

  const p3 = planDelegationChanges({ delegations: [vollmacht], entitledDeviceIds: [], now: DEL_NOW + DAY });
  ok(p3.revoke.includes(DELEGATE.deviceId) && p3.issue.length === 0, "Recht entzogen → Widerruf einplanen");

  const p4 = planDelegationChanges({ delegations: [vollmacht], entitledDeviceIds: [DELEGATE.deviceId], now: vollmacht.expires_at - DAY });
  ok(p4.issue.includes(DELEGATE.deviceId), "Vollmacht läuft bald ab → erneuern");

  const p5 = planDelegationChanges({ delegations: [vollmacht], entitledDeviceIds: [], now: vollmacht.expires_at + DAY });
  ok(p5.revoke.length === 0, "bereits abgelaufene Vollmacht braucht keinen Widerruf mehr");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed > 0) { console.error(`${failed} Prüfung(en) FEHLGESCHLAGEN`); process.exit(1); }
console.log("Alle Prüfungen grün.");
