// Aufgabe 863 — Rollen-/Gründer-Signatur im Haus-Sync.
//
// Sichert ab, dass Rollen- und Gründer-Änderungen die Unterschrift der
// BERECHTIGTEN Quelle tragen und ein Empfänger jede unberechtigte Änderung
// verwirft, während echte Gründer-Änderungen und die legitime Nachfolge weiter
// greifen:
//   • RoleGrant: der Gründer signiert die Rollen eines Mitglieds (Konto-Kette 834);
//     Manipulation / fremder Gründer / falsches Ziel → abgelehnt.
//   • computeBestGrants + applyRosterRoles: eine GEFÄLSCHTE Rollen-Änderung von
//     einem nicht berechtigten Gerät (kein/ungültiger Grant) wird verworfen
//     (grandfather der lokalen Rolle, Unbekannte → guest); eine ECHTE, gültig
//     signierte Rolle greift. Die `founder`-Rolle ist am `founderId` verankert.
//   • FounderTransfer: eine vom abgebenden Gründer signierte manuelle Übergabe
//     wird akzeptiert; eine unsignierte/gefälschte NICHT.
//   • Nachfolge (System A): der Erbe an seiner Staffel-Position übernimmt NACH
//     Ablauf der Inaktivitätsfrist (Re-Derivation), vorher / als Nicht-Erbe nicht.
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
  isLegitimateSuccessionA, resolveIncomingFounderId,
  computeBestGrants, applyRosterRoles, monotonicFounderLastSeen,
} = await import("../src/app/lib/space-role-signature.ts");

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
console.log("\n── FounderTransfer ──");
await signAs(founder);
const transfer = await createFounderTransfer({ spaceId: SPACE, newFounderId: NEW_FOUNDER, allowTouch: false });
ok(!!transfer && transfer.old_founder_id === founder.deviceId, "Gründer signiert die Übergabe");
ok(await verifyFounderTransfer(transfer, { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: NEW_FOUNDER }), "gültige Übergabe akzeptiert");
ok(!(await verifyFounderTransfer(transfer, { spaceId: SPACE, currentFounderId: attacker.deviceId, newFounderId: NEW_FOUNDER })), "Übergabe von falschem aktuellen Gründer → abgelehnt");
ok(!(await verifyFounderTransfer({ ...transfer, new_founder_id: attacker.deviceId }, { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: attacker.deviceId })), "manipuliertes Ziel (Signatur bricht) → abgelehnt");
// Angreifer signiert eine Übergabe „von sich" auf sich selbst.
await signAs(attacker);
const fakeTransfer = await createFounderTransfer({ spaceId: SPACE, newFounderId: attacker.deviceId, allowTouch: false });
ok(!(await verifyFounderTransfer(fakeTransfer, { spaceId: SPACE, currentFounderId: founder.deviceId, newFounderId: attacker.deviceId })), "Angreifer-Übergabe (nicht der Gründer) → abgelehnt");

// ── 4) resolveIncomingFounderId: behalten / Übergabe / verwerfen ─────────────
console.log("\n── resolveIncomingFounderId ──");
const roster = [
  { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
  { deviceId: HEIR, role: "admin", roles: ["admin"] },
];
const NOW = Date.UTC(2026, 6, 1);
{
  const r = await resolveIncomingFounderId({ spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: founder.deviceId, localMembers: roster, heirOrder: [HEIR], founderLastSeen: new Date(NOW).toISOString(), inactivityDays: 90, now: NOW });
  ok(r.founderId === founder.deviceId && !r.changed, "unveränderter Gründer bleibt");
}
{
  // GEFÄLSCHT: Angreifer behauptet founderId = er selbst, ohne Übergabe/Nachfolge.
  const r = await resolveIncomingFounderId({ spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: attacker.deviceId, localMembers: roster, heirOrder: [HEIR], founderLastSeen: new Date(NOW).toISOString(), inactivityDays: 90, now: NOW });
  ok(r.founderId === founder.deviceId && !r.changed, "gefälschter Gründer-Wechsel (kein Nachweis) → verworfen (lokaler Gründer bleibt)");
}
{
  // ECHT: signierte manuelle Übergabe.
  await signAs(founder);
  const t = await createFounderTransfer({ spaceId: SPACE, newFounderId: NEW_FOUNDER, allowTouch: false });
  const r = await resolveIncomingFounderId({ spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: NEW_FOUNDER, incomingTransfer: t, localMembers: roster, heirOrder: [HEIR], founderLastSeen: new Date(NOW).toISOString(), inactivityDays: 90, now: NOW });
  ok(r.founderId === NEW_FOUNDER && r.changed && r.via === "transfer" && r.oldFounderId === founder.deviceId, "gültige Übergabe wechselt den Gründer (alt → admin merkbar)");
}

// ── 5) Nachfolge (System A): Re-Derivation ───────────────────────────────────
console.log("\n── Nachfolge (System A) ──");
const DAY = 24 * 60 * 60 * 1000;
const seenLongAgo = new Date(NOW - 100 * DAY).toISOString(); // 100 Tage weg (> 90)
const seenRecently = new Date(NOW - 10 * DAY).toISOString();  // 10 Tage weg (< 90)
{
  ok(isLegitimateSuccessionA({ localMembers: roster, heirOrder: [HEIR], localFounderId: founder.deviceId, founderLastSeen: seenLongAgo, inactivityDays: 90, newFounderId: HEIR, now: NOW }), "Erbe (Pos 0) nach Fristablauf → Nachfolge legitim");
  ok(!isLegitimateSuccessionA({ localMembers: roster, heirOrder: [HEIR], localFounderId: founder.deviceId, founderLastSeen: seenRecently, inactivityDays: 90, newFounderId: HEIR, now: NOW }), "Gründer noch aktiv (Frist nicht gerissen) → keine Nachfolge");
  ok(!isLegitimateSuccessionA({ localMembers: roster, heirOrder: [HEIR], localFounderId: founder.deviceId, founderLastSeen: seenLongAgo, inactivityDays: 90, newFounderId: attacker.deviceId, now: NOW }), "Nicht-Erbe (nicht in heirOrder/kein Admin) → keine Nachfolge");
  ok(!isLegitimateSuccessionA({ localMembers: roster, heirOrder: [], localFounderId: founder.deviceId, founderLastSeen: seenLongAgo, inactivityDays: 90, newFounderId: HEIR, now: NOW }), "leere heirOrder → keine Nachfolge");
}
{
  // Über resolveIncomingFounderId: legitime Nachfolge greift, applyRosterRoles schwenkt die Rollen.
  const r = await resolveIncomingFounderId({ spaceId: SPACE, localFounderId: founder.deviceId, incomingFounderId: HEIR, localMembers: roster, heirOrder: [HEIR], founderLastSeen: seenLongAgo, inactivityDays: 90, now: NOW });
  ok(r.founderId === HEIR && r.via === "succession-a", "legitime Nachfolge greift (founderId → Erbe)");
  const authed = applyRosterRoles(
    [ { deviceId: founder.deviceId, role: "founder", roles: ["founder"] }, { deviceId: HEIR, role: "founder", roles: ["founder"] } ],
    { founderId: r.founderId, oldFounderId: r.oldFounderId, bestGrants: new Map(), localById: new Map(roster.map((m) => [m.deviceId, m])) },
  );
  ok(authed.find((x) => x.deviceId === HEIR)?.role === "founder", "neuer Gründer trägt founder");
  ok(authed.find((x) => x.deviceId === founder.deviceId)?.role === "admin", "alter Gründer wird admin");
}
{
  // Staffelung: Erbe an Position 1 erst nach zusätzlicher Stagger-Frist.
  const HEIR2 = "1111222233334444aaaabbbb";
  const roster2 = [
    { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
    { deviceId: HEIR, role: "admin", roles: ["admin"] },
    { deviceId: HEIR2, role: "admin", roles: ["admin"] },
  ];
  const seen95 = new Date(NOW - 95 * DAY).toISOString(); // > 90, < 90+7
  ok(isLegitimateSuccessionA({ localMembers: roster2, heirOrder: [HEIR, HEIR2], localFounderId: founder.deviceId, founderLastSeen: seen95, inactivityDays: 90, newFounderId: HEIR, now: NOW }), "Pos 0 übernimmt bei 95 Tagen");
  ok(!isLegitimateSuccessionA({ localMembers: roster2, heirOrder: [HEIR, HEIR2], localFounderId: founder.deviceId, founderLastSeen: seen95, inactivityDays: 90, newFounderId: HEIR2, now: NOW }), "Pos 1 noch nicht (Staffel-Frist 90+7 nicht erreicht)");
  const seen100 = new Date(NOW - 100 * DAY).toISOString(); // > 90+7
  ok(isLegitimateSuccessionA({ localMembers: roster2, heirOrder: [HEIR, HEIR2], localFounderId: founder.deviceId, founderLastSeen: seen100, inactivityDays: 90, newFounderId: HEIR2, now: NOW }), "Pos 1 übernimmt bei 100 Tagen (Staffel-Frist erreicht)");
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

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed > 0) { console.error(`${failed} Prüfung(en) FEHLGESCHLAGEN`); process.exit(1); }
console.log("Alle Prüfungen grün.");
