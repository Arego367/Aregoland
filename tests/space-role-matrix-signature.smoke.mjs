// Aufgabe 925 — Signatur der RECHTE-MATRIX eines Hauses.
//
// Die Matrix (`space.customRoles` mit ihren Häkchen: „darf Rollen verwalten",
// „darf Mitglieder entfernen", „darf Meldungen sehen" …) reiste im Haus-Sync
// UNSIGNIERT und wurde beim Empfang ROH ersetzt — das einzige Tor davor war die
// Versionsnummer, und die setzt der Absender selbst. Wer eine echte eigene Rolle
// trug (vom Gründer vergeben), konnte ihr damit nachträglich BELIEBIGE Rechte
// anhängen, auf allen Geräten inklusive dem des Gründers.
//
// Der Test fährt den ECHTEN Modul-Code und sichert ab:
//   • Kanonische Form: gleiche Matrix → gleiche Bytes (Reihenfolge egal), jede
//     inhaltliche Änderung → andere Bytes, und die SPEICHER-Runde (Normalisierung
//     in `loadSpaces`) verändert sie nicht (sonst bräche die Unterschrift beim
//     Weitersenden — Lehre „gespeicherte Form ≠ signierte Form").
//   • Nachweis: Gründer signiert, Empfänger prüft; fremder Gründer, fremdes Haus,
//     abgeschriebener Nachweis mit veränderter Matrix, Zukunfts-Stempel → alles ab.
//   • Empfangs-Gate: die manipulierte Matrix wird verworfen (lokale bleibt),
//     die echte greift, ein Replay eines älteren Nachweises verliert, und ein
//     BESTANDS-Haus (noch ohne Nachweis) verliert seine Rollen-Rechte NICHT.
//   • Vollmacht-Pfad: ein Bevollmächtigter darf unterschreiben; nach dem WIDERRUF
//     wird ein neu eingehender Nachweis abgelehnt, der lokal gespeicherte bleibt;
//     die Raum-Rechte-Befugnis allein reicht NICHT (Capability-Trennung).
//   • 2912am: das neue Recht `moderateBlocks` (Sperren/Bannen) und der
//     Admin-Schalter des Gründers: ohne sie bleibt die kanonische Form die alte
//     (Matrizen älterer Clients prüfen weiter), mit ihnen ist sie gedeckt; die
//     Liste `__moderate__` (computeModerateAcl) folgt genau diesen Schaltern.
//   • 3005d: putting a member INTO a role that carries a founder-only right is
//     founder-only — a delegate's role grant that does so is refused on receive,
//     and a stored delegate grant does not count for `__moderate__`.
//
// Läuft als:  npx tsx tests/space-role-matrix-signature.smoke.mjs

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
  createRoleDelegation, CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS,
  createRoleGrant, verifyRoleGrant, computeBestGrants, applyRosterRoles,
} = await import("../src/app/lib/space-role-signature.ts");
const {
  canonicalRoleMatrix, createRoleMatrixGrant, verifyRoleMatrixGrant,
  resolveRoleMatrixSigner, signSpaceRoleMatrix, roleMatrixIsCurrent,
  resolveIncomingRoleMatrix,
  roleMatrixAdminFlags, roleMatrixAdminAllows, founderOnlyRoleNames,
} = await import("../src/app/lib/space-role-matrix-signature.ts");
// The matrix cap is the core's (`MAX_ROLE_MATRIX_ENTRIES`, roles.rs; 5202h).
const MAX_ROLE_MATRIX_ENTRIES = 200;
const { loadSpaces, memberCanModerateBlocks, computeModerateAcl, MODERATE_ACL_CHANNEL, memberCanModerateCalls } = await import("../src/app/lib/spaces-domain.ts");
const { mayModerateWishes } = await import("../src/app/lib/space-wishes.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten: Gründer, Bevollmächtigter, Angreifer ────────────────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub); // 24-hex, self-zertifizierend
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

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
const delegate = await makeIdentity();
const attacker = await makeIdentity();
const SPACE = "space-925";
const T0 = Date.parse("2026-07-01T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

/** Eine Rolle mit allen Häkchen aus, außer den benannten. */
function role(id, name, on = []) {
  const perms = {
    inviteMembers: false, removeMembers: false, manageChats: false, postNews: false,
    createEvents: false, reactNews: false, viewSettings: false, visibleSettingsSections: [],
    manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false,
    manageBookingSlots: false, moderateCalls: false, manageRoles: false,
  };
  for (const k of on) perms[k] = true;
  return { id, name, color: "blue", permissions: perms };
}

// Die echte Matrix des Hauses: „Betreuer" darf Neuigkeiten schreiben — mehr nicht.
const MATRIX = [role("role-1", "Betreuer", ["postNews"])];
// Die manipulierte Fassung: derselben echten Rolle sind Rechte angehängt.
const MATRIX_TAMPERED = [role("role-1", "Betreuer", ["postNews", "manageRoles", "removeMembers"])];

// ── 1) Kanonische Form ───────────────────────────────────────────────────────
console.log("\n── Kanonische Form ──");
ok(canonicalRoleMatrix(MATRIX) === canonicalRoleMatrix([...MATRIX]), "gleiche Matrix → gleiche Bytes");
ok(canonicalRoleMatrix(MATRIX) !== canonicalRoleMatrix(MATRIX_TAMPERED), "ein zusätzliches Häkchen → andere Bytes");
ok(canonicalRoleMatrix([]) === canonicalRoleMatrix(undefined), "leere und fehlende Matrix sind dasselbe");
{
  // Reihenfolge der Rollen und der sichtbaren Sektionen darf nichts ändern.
  const a = [role("role-1", "A", ["postNews"]), role("role-2", "B", ["viewSettings"])];
  const b = [role("role-2", "B", ["viewSettings"]), role("role-1", "A", ["postNews"])];
  ok(canonicalRoleMatrix(a) === canonicalRoleMatrix(b), "Rollen-Reihenfolge ist egal");
  const s1 = [{ ...role("role-3", "C", ["viewSettings"]), permissions: { ...role("role-3", "C", ["viewSettings"]).permissions, visibleSettingsSections: ["roles", "tags"] } }];
  const s2 = [{ ...role("role-3", "C", ["viewSettings"]), permissions: { ...role("role-3", "C", ["viewSettings"]).permissions, visibleSettingsSections: ["tags", "roles", "tags"] } }];
  ok(canonicalRoleMatrix(s1) === canonicalRoleMatrix(s2), "Sektions-Reihenfolge/Dopplung ist egal");
  const s3 = [{ ...role("role-3", "C", ["viewSettings"]), permissions: { ...role("role-3", "C", ["viewSettings"]).permissions, visibleSettingsSections: ["tags"] } }];
  ok(canonicalRoleMatrix(s1) !== canonicalRoleMatrix(s3), "eine andere Sektions-MENGE → andere Bytes");
}
ok(canonicalRoleMatrix("nope") === null, "Nicht-Liste → unbrauchbar");
ok(canonicalRoleMatrix(Array.from({ length: MAX_ROLE_MATRIX_ENTRIES + 1 }, (_, i) => role(`r${i}`, `R${i}`))) === null,
  "über der Rollen-Obergrenze → unbrauchbar (kein Einfrieren durch Flut-Payload)");

// SPEICHER-RUNDE: die Normalisierung in `loadSpaces` füllt fehlende Häkchen mit
// `false` auf. Käme dabei eine andere kanonische Form heraus, bräche die
// Unterschrift beim bloßen Weitersenden aus dem Speicher.
{
  const sparse = [{ id: "role-1", name: "Betreuer", color: "blue", permissions: { postNews: true } }];
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Haus", description: "", template: "community", color: "c",
    founderId: founder.deviceId, members: [], posts: [], channels: [], rooms: [],
    customRoles: sparse, tags: [], createdAt: "2026-01-01T00:00:00.000Z", visibility: "private", fsk: 18,
  }]));
  const loaded = loadSpaces().find((s) => s.id === SPACE);
  ok(!!loaded, "Haus aus dem Speicher gelesen");
  ok(canonicalRoleMatrix(loaded.customRoles) === canonicalRoleMatrix(sparse),
    "Speicher-Runde (loadSpaces-Normalisierung) verändert die kanonische Form NICHT");
  ok(canonicalRoleMatrix(loaded.customRoles) === canonicalRoleMatrix(MATRIX),
    "aufgefüllte Häkchen ergeben dieselbe Matrix wie die ausgeschriebene");
  store.delete("aregoland_spaces");
}

// ── 2) Gründer-Nachweis ──────────────────────────────────────────────────────
console.log("\n── Gründer-Nachweis ──");
await signAs(founder);
const grant = await createRoleMatrixGrant({
  spaceId: SPACE, customRoles: MATRIX, founderId: founder.deviceId, updatedAt: T0,
});
ok(!!grant, "Gründer unterschreibt die Matrix");
ok(grant.founder_id === founder.deviceId && !grant.issuer_id, "Gründer-Pfad (kein Bevollmächtigter)");
ok(grant.matrix === canonicalRoleMatrix(MATRIX), "der Nachweis trägt die kanonische Form der Matrix");
const expectOk = { spaceId: SPACE, founderId: founder.deviceId, customRoles: MATRIX, now: T0 + 1000 };
ok(await verifyRoleMatrixGrant(grant, expectOk), "gültiger Nachweis wird akzeptiert");
ok(!(await verifyRoleMatrixGrant(grant, { ...expectOk, founderId: attacker.deviceId })), "gegen falschen Gründer → abgelehnt");
ok(!(await verifyRoleMatrixGrant(grant, { ...expectOk, spaceId: "anderes-haus" })), "für falsches Haus → abgelehnt");

// KERNZIEL: echten Nachweis abschreiben, Matrix drumherum verändern.
ok(!(await verifyRoleMatrixGrant(grant, { ...expectOk, customRoles: MATRIX_TAMPERED })),
  "echter Nachweis + manipulierte Matrix → abgelehnt");
ok(!(await verifyRoleMatrixGrant({ ...grant, matrix: canonicalRoleMatrix(MATRIX_TAMPERED) }, { ...expectOk, customRoles: MATRIX_TAMPERED })),
  "Matrix IM Nachweis mitgefälscht (Signatur bricht) → abgelehnt");
ok(!(await verifyRoleMatrixGrant({ ...grant, updated_at: T0 + 5 * DAY }, expectOk)),
  "Stempel nachträglich hochgedreht (Signatur bricht) → abgelehnt");

// Zukunfts-Stempel: sonst überstimmte er per LWW jede spätere echte Änderung.
const futureGrant = await createRoleMatrixGrant({
  spaceId: SPACE, customRoles: MATRIX_TAMPERED, founderId: founder.deviceId, updatedAt: T0 + 60 * 60 * 1000,
});
ok(!(await verifyRoleMatrixGrant(futureGrant, { spaceId: SPACE, founderId: founder.deviceId, customRoles: MATRIX_TAMPERED, now: T0 })),
  "weit vorausdatierter Nachweis → abgelehnt");

// Angreifer unterschreibt „seine" Matrix.
await signAs(attacker);
const fakeGrant = await createRoleMatrixGrant({
  spaceId: SPACE, customRoles: MATRIX_TAMPERED, founderId: attacker.deviceId, updatedAt: T0 + DAY,
});
ok(!!fakeGrant, "Angreifer kann für SICH unterschreiben");
ok(!(await verifyRoleMatrixGrant(fakeGrant, { spaceId: SPACE, founderId: founder.deviceId, customRoles: MATRIX_TAMPERED, now: T0 + DAY })),
  "Angreifer-Nachweis (fremder Gründer) → gegen echten Gründer abgelehnt");
// Und ohne Gründerschaft/Vollmacht entsteht gar kein Nachweis auf das echte Haus.
ok((await createRoleMatrixGrant({ spaceId: SPACE, customRoles: MATRIX_TAMPERED, founderId: founder.deviceId, updatedAt: T0 + DAY })) === null,
  "Nicht-Gründer ohne Vollmacht bekommt keinen Nachweis (fail-closed)");

// ── 3) Empfangs-Gate ─────────────────────────────────────────────────────────
console.log("\n── Empfangs-Gate (resolveIncomingRoleMatrix) ──");
const base = { spaceId: SPACE, founderId: founder.deviceId, knownDelegations: [] };

// (a) KERNZIEL: manipulierte Matrix OHNE Nachweis gegen einen unterschriebenen Stand.
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX, localGrant: grant,
    incomingCustomRoles: MATRIX_TAMPERED, incomingGrant: undefined, now: T0 + DAY,
  });
  ok(res.via === "local", "unsignierte Änderung → lokale Matrix bleibt");
  ok(canonicalRoleMatrix(res.customRoles) === canonicalRoleMatrix(MATRIX), "die angehängten Rechte kommen nicht an");
  ok(res.roleMatrix === grant, "der eigene Nachweis bleibt angeheftet");
}

// (b) Angreifer legt SEINEN Nachweis bei.
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX, localGrant: grant,
    incomingCustomRoles: MATRIX_TAMPERED, incomingGrant: fakeGrant, now: T0 + DAY,
  });
  ok(res.via === "local" && canonicalRoleMatrix(res.customRoles) === canonicalRoleMatrix(MATRIX),
    "selbst unterschriebene Matrix eines Mitglieds → verworfen");
}

// (c) Echte, neuere Gründer-Änderung greift.
await signAs(founder);
const MATRIX_V2 = [role("role-1", "Betreuer", ["postNews", "createEvents"]), role("role-2", "Kasse", ["viewSettings"])];
const grantV2 = await createRoleMatrixGrant({
  spaceId: SPACE, customRoles: MATRIX_V2, founderId: founder.deviceId, updatedAt: T0 + DAY,
});
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX, localGrant: grant,
    incomingCustomRoles: MATRIX_V2, incomingGrant: grantV2, now: T0 + DAY + 1000,
  });
  ok(res.via === "incoming" && canonicalRoleMatrix(res.customRoles) === canonicalRoleMatrix(MATRIX_V2),
    "echte, neuere Gründer-Matrix → übernommen");
  ok(res.roleMatrix === grantV2, "und ihr Nachweis wandert mit");
}

// (d) Replay: ein ECHTER, aber älterer Nachweis darf die neuere Lage nicht zurückdrehen.
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX_V2, localGrant: grantV2,
    incomingCustomRoles: MATRIX, incomingGrant: grant, now: T0 + 2 * DAY,
  });
  ok(res.via === "local" && canonicalRoleMatrix(res.customRoles) === canonicalRoleMatrix(MATRIX_V2),
    "Replay eines älteren echten Nachweises → verliert per LWW");
}

// (d2) 2945: the local grant no longer fits the local matrix (changed since) —
// it still is the time floor. Before, `localFits === false` let ANY older
// signed matrix back in.
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX_TAMPERED, localGrant: grantV2,
    incomingCustomRoles: MATRIX, incomingGrant: grant, now: T0 + 2 * DAY,
  });
  ok(res.via === "local" && canonicalRoleMatrix(res.customRoles) === canonicalRoleMatrix(MATRIX_TAMPERED),
    "older signed matrix against a non-fitting but newer local grant → not replayed");
  ok(res.roleMatrix === grantV2, "the non-fitting local grant stays on the house as the time floor");
}

// (e) BESTANDS-Haus: lokal noch ohne Nachweis, Gegenseite auch → nichts geht verloren.
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX, localGrant: undefined,
    incomingCustomRoles: MATRIX_TAMPERED, incomingGrant: undefined, now: T0 + DAY,
  });
  ok(res.via === "local" && canonicalRoleMatrix(res.customRoles) === canonicalRoleMatrix(MATRIX),
    "Bestands-Haus behält seine Rollen-Rechte (kein Verlust beim Update)");
  ok(res.roleMatrix === undefined, "ohne Nachweis wird auch keiner erfunden");
}

// (f) BESTANDS-Haus + nachbeglaubigte Matrix vom Gründer → wird übernommen.
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX, localGrant: undefined,
    incomingCustomRoles: MATRIX_V2, incomingGrant: grantV2, now: T0 + DAY + 1000,
  });
  ok(res.via === "incoming" && !!res.roleMatrix, "nachbeglaubigte Matrix erreicht ein Bestands-Gerät");
}

// (g) Nachweis passt nicht zur mitgereisten Matrix (abgeschrieben) → lokal bleibt.
{
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX, localGrant: grant,
    incomingCustomRoles: MATRIX_TAMPERED, incomingGrant: grantV2, now: T0 + 2 * DAY,
  });
  ok(res.via === "local", "echter Nachweis eines ANDEREN Stands + fremde Matrix → verworfen");
}

// ── 4) Vollmacht-Pfad ────────────────────────────────────────────────────────
console.log("\n── Vollmacht-Pfad ──");
await signAs(founder);
const del = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: delegate.deviceId, capabilities: [CAP_ASSIGN_ROLES], now: T0,
});
ok(!!del, "Gründer stellt dem Bevollmächtigten eine Rollen-Vollmacht aus");
const delRoomOnly = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: attacker.deviceId, capabilities: [CAP_ASSIGN_ROOM_RIGHTS], now: T0,
});

await signAs(delegate);
const MATRIX_V3 = [role("role-1", "Betreuer", ["postNews", "createEvents", "manageChats"])];
const grantDel = await createRoleMatrixGrant({
  spaceId: SPACE, customRoles: MATRIX_V3, founderId: founder.deviceId,
  updatedAt: T0 + 2 * DAY, delegation: del,
});
ok(!!grantDel && grantDel.issuer_id === delegate.deviceId, "Bevollmächtigter unterschreibt die Matrix");
{
  const res = await resolveIncomingRoleMatrix({
    ...base, knownDelegations: [del],
    localCustomRoles: MATRIX_V2, localGrant: grantV2,
    incomingCustomRoles: MATRIX_V3, incomingGrant: grantDel, now: T0 + 2 * DAY + 1000,
  });
  ok(res.via === "incoming", "Matrix vom Bevollmächtigten → angenommen");
}

// Capability-Trennung: „darf Raum-Rechte vergeben" ist NICHT „darf die Matrix ändern".
await signAs(attacker);
const grantRoomOnly = await createRoleMatrixGrant({
  spaceId: SPACE, customRoles: MATRIX_TAMPERED, founderId: founder.deviceId,
  updatedAt: T0 + 3 * DAY, delegation: delRoomOnly,
});
{
  const res = await resolveIncomingRoleMatrix({
    ...base, knownDelegations: [delRoomOnly],
    localCustomRoles: MATRIX_V2, localGrant: grantV2,
    incomingCustomRoles: MATRIX_TAMPERED, incomingGrant: grantRoomOnly, now: T0 + 3 * DAY + 1000,
  });
  ok(res.via === "local", "nur Raum-Rechte-Befugnis → Matrix-Änderung abgelehnt");
}

// WIDERRUF: der Gründer nimmt die Vollmacht zurück.
await signAs(founder);
const revoke = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: delegate.deviceId, capabilities: [], now: T0 + 4 * DAY,
});
ok(!!revoke, "Gründer widerruft die Vollmacht");
{
  // Ein NEU eingehender Nachweis des Ex-Bevollmächtigten zählt nicht mehr —
  // auch nicht in sein früheres Gültigkeitsfenster zurückdatiert.
  const res = await resolveIncomingRoleMatrix({
    ...base, knownDelegations: [del, revoke],
    localCustomRoles: MATRIX_V2, localGrant: grantV2,
    incomingCustomRoles: MATRIX_V3, incomingGrant: grantDel, now: T0 + 5 * DAY,
  });
  ok(res.via === "local", "nach dem Widerruf: neu eingehender Nachweis → abgelehnt");
}
{
  // Was VOR dem Widerruf schon bei uns lag, bleibt stehen (Bestandsschutz).
  const res = await resolveIncomingRoleMatrix({
    ...base, knownDelegations: [del, revoke],
    localCustomRoles: MATRIX_V3, localGrant: grantDel,
    incomingCustomRoles: MATRIX_TAMPERED, incomingGrant: undefined, now: T0 + 5 * DAY,
  });
  ok(res.via === "local" && res.roleMatrix === grantDel,
    "nach dem Widerruf: der schon gespeicherte Nachweis bleibt gültig");
}

// ── 5) Unterzeichner-Auflösung + Aktualitäts-Prüfung ─────────────────────────
console.log("\n── Wer darf unterschreiben ──");
{
  const sp = { id: SPACE, founderId: founder.deviceId, customRoles: MATRIX_V2, roleDelegations: [del] };
  await signAs(founder);
  ok((await resolveRoleMatrixSigner({ spaceId: SPACE, founderId: founder.deviceId, roleDelegations: [del], myDeviceId: founder.deviceId, now: T0 + DAY })).allowed,
    "der Gründer darf");
  await signAs(delegate);
  ok((await resolveRoleMatrixSigner({ spaceId: SPACE, founderId: founder.deviceId, roleDelegations: [del], myDeviceId: delegate.deviceId, now: T0 + DAY })).allowed,
    "der Bevollmächtigte darf");
  ok(!(await resolveRoleMatrixSigner({ spaceId: SPACE, founderId: founder.deviceId, roleDelegations: [del], myDeviceId: attacker.deviceId, now: T0 + DAY })).allowed,
    "ein gewöhnliches Mitglied darf nicht");
  ok(!(await resolveRoleMatrixSigner({ spaceId: SPACE, founderId: founder.deviceId, roleDelegations: [del, revoke], myDeviceId: delegate.deviceId, now: T0 + 5 * DAY })).allowed,
    "nach dem Widerruf darf der Ex-Bevollmächtigte nicht mehr");
  await signAs(attacker);
  ok((await signSpaceRoleMatrix(sp, { now: T0 + DAY })) === null, "signSpaceRoleMatrix liefert Fremden nichts");
  await signAs(founder);
  const fresh = await signSpaceRoleMatrix(sp, { now: T0 + DAY });
  ok(!!fresh, "signSpaceRoleMatrix unterschreibt für den Gründer");
  ok(roleMatrixIsCurrent({ ...sp, roleMatrix: fresh }), "roleMatrixIsCurrent: frisch unterschrieben → aktuell");
  ok(!roleMatrixIsCurrent({ ...sp, customRoles: MATRIX_V3, roleMatrix: fresh }), "Matrix danach geändert → nicht mehr aktuell");
  ok(!roleMatrixIsCurrent({ ...sp, founderId: attacker.deviceId, roleMatrix: fresh }), "Gründer gewechselt → nicht mehr aktuell");
  ok(!roleMatrixIsCurrent({ ...sp, roleMatrix: undefined }), "Bestands-Haus ohne Nachweis → nachbeglaubigen");
}

// ── 6) 2912am: Sperren/Bannen als Rollen-Recht + Admin-Schalter ──────────────
console.log("\n── 2912am: moderateBlocks ──");
// Die kanonische Form, wie ein Client VOR 2912am sie baute (13 Häkchen, 0/1).
const LEGACY_FLAGS = ["inviteMembers", "removeMembers", "manageChats", "postNews", "createEvents", "reactNews",
  "viewSettings", "manageSchedule", "reportAbsence", "viewAbsenceDetails", "manageBookingSlots", "moderateCalls", "manageRoles"];
function legacyCanonical(customRoles) {
  const rows = customRoles.map((cr) => {
    const perms = cr.permissions ?? {};
    const sections = [...new Set((perms.visibleSettingsSections ?? []).filter((x) => typeof x === "string"))].sort();
    return [cr.id, cr.name, cr.color, LEGACY_FLAGS.map((k) => (perms[k] === true ? "1" : "0")).join(""), sections];
  });
  rows.sort((a, b) => { const ka = `${a[0]}\u0000${a[1]}`, kb = `${b[0]}\u0000${b[1]}`; return ka < kb ? -1 : ka > kb ? 1 : 0; });
  return JSON.stringify(rows);
}
const withFlag = (r, v) => ({ ...r, permissions: { ...r.permissions, moderateBlocks: v } });
{
  ok(canonicalRoleMatrix(MATRIX_V2) === legacyCanonical(MATRIX_V2), "ohne das neue Recht: kanonische Form = die eines alten Clients");
  ok(canonicalRoleMatrix(MATRIX_V2.map((r) => withFlag(r, false))) === legacyCanonical(MATRIX_V2),
    "moderateBlocks: false → dieselben Bytes wie ohne Feld");
  ok(canonicalRoleMatrix(MATRIX_V2, { admin: [] }) === legacyCanonical(MATRIX_V2), "Admin-Schalter aus → alte Form");
  // Ein Nachweis eines alten Clients: seine Matrix-Zeichenkette prüft weiter.
  ok(grantV2.matrix === legacyCanonical(MATRIX_V2), "ein Nachweis ohne das Recht trägt die alte Form");
  ok(await verifyRoleMatrixGrant(grantV2, { spaceId: SPACE, founderId: founder.deviceId, customRoles: MATRIX_V2.map((r) => withFlag(r, false)), now: T0 + DAY + 1000 }),
    "alter Nachweis prüft gegen die aufgefüllte (moderateBlocks: false) Matrix");
  const on = [withFlag(MATRIX_V2[0], true), MATRIX_V2[1]];
  ok(canonicalRoleMatrix(on) !== canonicalRoleMatrix(MATRIX_V2), "moderateBlocks: true → andere Bytes (gedeckt)");
  ok(legacyCanonical(on) !== canonicalRoleMatrix(on), "ein alter Empfänger kommt nicht auf dieselbe Form → fail-closed");
  ok(!(await verifyRoleMatrixGrant(grantV2, { spaceId: SPACE, founderId: founder.deviceId, customRoles: on, now: T0 + DAY + 1000 })),
    "Recht nachträglich an eine Rolle gehängt → Nachweis passt nicht");

  // Speicher-Runde: loadSpaces füllt moderateBlocks mit false auf, Bytes bleiben.
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Haus", description: "", template: "community", color: "c",
    founderId: founder.deviceId, members: [], posts: [], channels: [], rooms: [],
    customRoles: [{ id: "role-1", name: "Betreuer", color: "blue", permissions: { postNews: true } }],
    tags: [], createdAt: "2026-01-01T00:00:00.000Z", visibility: "private", fsk: 18,
  }]));
  const loaded = loadSpaces().find((x) => x.id === SPACE);
  ok(loaded.customRoles[0].permissions.moderateBlocks === false, "loadSpaces: fehlendes moderateBlocks → false");
  ok(canonicalRoleMatrix(loaded.customRoles) === legacyCanonical(MATRIX), "und die Form bleibt die alte");
  store.delete("aregoland_spaces");

  // Admin-Schalter: reist IN der signierten Matrix.
  await signAs(founder);
  const sp = { id: SPACE, founderId: founder.deviceId, customRoles: MATRIX_V2, roleDelegations: [] };
  const offGrant = await signSpaceRoleMatrix(sp, { now: T0 + 6 * DAY });
  ok(!roleMatrixAdminAllows({ ...sp, roleMatrix: offGrant }, "moderateBlocks"), "Standard aus (explizit gefragt)");
  const adminGrant = await signSpaceRoleMatrix({ ...sp, roleMatrix: offGrant }, { now: T0 + 7 * DAY, admin: ["moderateBlocks"] });
  ok(!!adminGrant && roleMatrixAdminFlags(adminGrant.matrix).includes("moderateBlocks"), "Gründer schaltet es für Admins ein");
  ok(roleMatrixAdminAllows({ ...sp, roleMatrix: adminGrant }, "moderateBlocks"), "roleMatrixAdminAllows liest es aus dem Nachweis");
  ok(!roleMatrixAdminAllows({ ...sp, founderId: attacker.deviceId, roleMatrix: adminGrant }, "moderateBlocks"), "Nachweis eines anderen Gründers zählt nicht");
  ok(await verifyRoleMatrixGrant(adminGrant, { spaceId: SPACE, founderId: founder.deviceId, customRoles: MATRIX_V2, now: T0 + 7 * DAY + 1000 }),
    "Matrix mit Admin-Schalter prüft beim Empfänger");
  ok(roleMatrixIsCurrent({ ...sp, roleMatrix: adminGrant }), "roleMatrixIsCurrent: mit Admin-Schalter aktuell");
  ok(!(await verifyRoleMatrixGrant({ ...offGrant, matrix: adminGrant.matrix }, { spaceId: SPACE, founderId: founder.deviceId, customRoles: MATRIX_V2, now: T0 + 7 * DAY })),
    "Admin-Schalter in einen Nachweis OHNE ihn geschrieben → Signatur bricht");
  // Rolle bearbeiten (ohne `admin`) lässt den Schalter stehen; `admin: []` schaltet ab.
  const edited = await signSpaceRoleMatrix({ ...sp, customRoles: MATRIX_V3, roleMatrix: adminGrant }, { now: T0 + 8 * DAY });
  ok(roleMatrixAdminAllows({ ...sp, customRoles: MATRIX_V3, roleMatrix: edited }, "moderateBlocks"), "Rollen-Bearbeitung behält den Admin-Schalter");
  const offAgain = await signSpaceRoleMatrix({ ...sp, roleMatrix: adminGrant }, { now: T0 + 9 * DAY, admin: [] });
  ok(!roleMatrixAdminAllows({ ...sp, roleMatrix: offAgain }, "moderateBlocks") && offAgain.matrix === legacyCanonical(MATRIX_V2),
    "wieder aus → alte Form");
  // Replay: der ältere Stand OHNE Schalter dreht den neueren nicht zurück.
  const res = await resolveIncomingRoleMatrix({
    ...base, localCustomRoles: MATRIX_V2, localGrant: adminGrant,
    incomingCustomRoles: MATRIX_V2, incomingGrant: offGrant, now: T0 + 7 * DAY + 2000,
  });
  ok(res.via === "local" && res.roleMatrix === adminGrant, "älterer Nachweis ohne Schalter → verliert per LWW");

  // Wer darf — und was steht in `__moderate__`?
  const HELFER = withFlag(role("role-9", "Helfer"), true);
  const FAKE_ADMIN = withFlag(role("role-8", "admin"), true);
  const roles = [HELFER, FAKE_ADMIN, role("role-7", "Kasse", ["removeMembers"])];
  const members = [
    { deviceId: "F1", role: "founder" },
    { deviceId: "A1", role: "admin", memberDevices: { devices: [{ deviceId: "A2" }] } },
    { deviceId: "H1", role: "Helfer" },
    { deviceId: "K1", role: "Kasse" },
    { deviceId: "G1", role: "guest" },
  ];
  ok(memberCanModerateBlocks(members[0], roles, false), "Gründer darf immer");
  ok(!memberCanModerateBlocks(members[1], roles, false), "Admin ohne Schalter darf NICHT (kein Admin-Bypass)");
  ok(memberCanModerateBlocks(members[1], roles, true), "Admin mit Schalter darf");
  ok(memberCanModerateBlocks(members[2], roles, false), "Rolle mit dem Recht darf");
  ok(!memberCanModerateBlocks(members[3], roles, false), "Rolle ohne das Recht darf nicht");
  ok(!memberCanModerateBlocks(members[4], roles, true), "Gast darf nicht");
  const off = computeModerateAcl(members, roles, false);
  ok(off.channel_id === MODERATE_ACL_CHANNEL && MODERATE_ACL_CHANNEL === "__moderate__", "Liste unter __moderate__");
  ok(JSON.stringify([...off.reader_ids].sort()) === JSON.stringify(["F1", "H1"]), "Schalter aus: Gründer + Rollen-Träger");
  const onAcl = computeModerateAcl(members, roles, true);
  ok(JSON.stringify([...onAcl.reader_ids].sort()) === JSON.stringify(["A1", "A2", "F1", "H1"]), "Schalter an: Admin samt Zweitgerät dazu");
}

console.log("\n── 2702: moderateWishes ──");
{
  const wishFlag = (r, v) => ({ ...r, permissions: { ...r.permissions, moderateWishes: v } });
  ok(canonicalRoleMatrix(MATRIX_V2.map((r) => wishFlag(r, false))) === legacyCanonical(MATRIX_V2),
    "moderateWishes: false → dieselben Bytes wie ohne Feld (alte Nachweise prüfen weiter)");
  const wishOn = [wishFlag(MATRIX_V2[0], true), MATRIX_V2[1]];
  ok(canonicalRoleMatrix(wishOn) !== canonicalRoleMatrix(MATRIX_V2), "moderateWishes: true → andere Bytes (gedeckt)");
  ok(canonicalRoleMatrix(wishOn) !== canonicalRoleMatrix([withFlag(MATRIX_V2[0], true), MATRIX_V2[1]]),
    "Wünsche moderieren ist nicht dasselbe wie Sperren und bannen");
  ok(!(await verifyRoleMatrixGrant(grantV2, { spaceId: SPACE, founderId: founder.deviceId, customRoles: wishOn, now: T0 + DAY + 1000 })),
    "Recht nachträglich an eine Rolle gehängt → Nachweis passt nicht");
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Haus", description: "", template: "community", color: "c",
    founderId: founder.deviceId, members: [], posts: [], channels: [], rooms: [],
    customRoles: [{ id: "role-1", name: "Betreuer", color: "blue", permissions: { postNews: true } }],
    tags: [], createdAt: "2026-01-01T00:00:00.000Z", visibility: "private", fsk: 18,
  }]));
  ok(loadSpaces().find((x) => x.id === SPACE).customRoles[0].permissions.moderateWishes === false,
    "loadSpaces: fehlendes moderateWishes → false");
  store.delete("aregoland_spaces");
}

// ── 3005: founder-only rights — a delegate carries them, never adds them ────
console.log("\n── 3005: founder-only rights via the delegate ──");
{
  const NOW = T0 + 20 * DAY;
  await signAs(founder);
  const del2 = await createRoleDelegation({
    spaceId: SPACE, delegateDeviceId: delegate.deviceId, capabilities: [CAP_ASSIGN_ROLES], now: NOW - DAY,
  });
  const kd = { ...base, knownDelegations: [del2] };
  const mb = (r) => ({ ...r, permissions: { ...r.permissions, moderateBlocks: true } });
  const mw = (r) => ({ ...r, permissions: { ...r.permissions, moderateWishes: true } });
  const HELFER = role("role-9", "Helfer", ["postNews"]);
  const KASSE = role("role-7", "Kasse", ["removeMembers"]);
  // The founder's own state: Helfer may block, admins too.
  const FOUNDER_ROLES = [mb(HELFER), KASSE];
  const founderGrant = await createRoleMatrixGrant({
    spaceId: SPACE, customRoles: FOUNDER_ROLES, founderId: founder.deviceId, updatedAt: NOW - 3 * DAY, admin: ["moderateBlocks"],
  });
  ok(!!founderGrant && !founderGrant.issuer_id, "founder signs a matrix with founder-only rights");
  const founderPlain = await createRoleMatrixGrant({
    spaceId: SPACE, customRoles: [HELFER, KASSE], founderId: founder.deviceId, updatedAt: NOW - 3 * DAY,
  });

  await signAs(delegate);
  const asDelegate = (customRoles, admin, at) => createRoleMatrixGrant({
    spaceId: SPACE, customRoles, founderId: founder.deviceId, updatedAt: at, delegation: del2, admin,
  });
  // (a) Attack: the delegate hands moderateBlocks to a role (his own).
  const ADD_ROLES = [HELFER, mb(KASSE)];
  const addGrant = await asDelegate(ADD_ROLES, [], NOW - DAY);
  ok(!(await verifyRoleMatrixGrant(addGrant, { ...kd, customRoles: ADD_ROLES, now: NOW })),
    "delegate grant with moderateBlocks and no known base → refused");
  {
    const res = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: [HELFER, KASSE], localGrant: founderPlain,
      incomingCustomRoles: ADD_ROLES, incomingGrant: addGrant, now: NOW,
    });
    ok(res.via === "local", "delegate adds moderateBlocks to a role → refused on receive");
  }
  {
    // Also when the founder already gave it to ANOTHER role.
    const res = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: FOUNDER_ROLES, localGrant: founderGrant,
      incomingCustomRoles: [mb(HELFER), mb(KASSE)], incomingGrant: await asDelegate([mb(HELFER), mb(KASSE)], ["moderateBlocks"], NOW - DAY),
      now: NOW,
    });
    ok(res.via === "local", "delegate copies moderateBlocks onto a second role → refused");
  }
  {
    const WISH = [mw(HELFER), KASSE];
    const res = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: [HELFER, KASSE], localGrant: founderPlain,
      incomingCustomRoles: WISH, incomingGrant: await asDelegate(WISH, [], NOW - DAY), now: NOW,
    });
    ok(res.via === "local", "delegate adds moderateWishes → refused");
  }
  {
    // (b) Attack: the delegate switches the admin right on.
    const g = await asDelegate([HELFER, KASSE], ["moderateBlocks"], NOW - DAY);
    const res = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: [HELFER, KASSE], localGrant: founderPlain,
      incomingCustomRoles: [HELFER, KASSE], incomingGrant: g, now: NOW,
    });
    ok(res.via === "local", "delegate switches the admin moderateBlocks on → refused");
    ok(!roleMatrixAdminAllows({ founderId: founder.deviceId, roleMatrix: res.roleMatrix }, "moderateBlocks"),
      "and the admin right stays off");
    // A former founder's switch does not count as known either.
    const res2 = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: [HELFER, KASSE], localGrant: { ...founderGrant, founder_id: attacker.deviceId },
      incomingCustomRoles: [HELFER, KASSE], incomingGrant: g, now: NOW,
    });
    ok(res2.via === "local", "admin switch of a former founder's grant is no base");
  }
  // (c) Legit: the delegate edits an unrelated role and carries the founder's rights forward.
  const EDIT_ROLES = [mb(HELFER), role("role-7", "Kasse", ["removeMembers", "postNews"])];
  const editGrant = await asDelegate(EDIT_ROLES, ["moderateBlocks"], NOW - DAY);
  {
    const res = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: FOUNDER_ROLES, localGrant: founderGrant,
      incomingCustomRoles: EDIT_ROLES, incomingGrant: editGrant, now: NOW,
    });
    ok(res.via === "incoming", "delegate edit carrying the founder's rights forward → accepted");
    ok(roleMatrixAdminAllows({ founderId: founder.deviceId, roleMatrix: res.roleMatrix }, "moderateBlocks"),
      "the founder's admin switch survives the delegate's edit");
    ok(!roleMatrixIsCurrent({ founderId: founder.deviceId, customRoles: EDIT_ROLES, roleMatrix: editGrant }),
      "delegate grant with founder-only rights → founder device re-signs it");
    // Stored: the grandfathered check keeps it.
    const kept = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: EDIT_ROLES, localGrant: editGrant,
      incomingCustomRoles: undefined, incomingGrant: undefined, now: NOW,
    });
    ok(kept.via === "local" && kept.roleMatrix === editGrant, "stored delegate grant stays on the house");
    // Dropping a founder-only right is fine for the delegate.
    const DROP = [HELFER, KASSE];
    const res2 = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: FOUNDER_ROLES, localGrant: founderGrant,
      incomingCustomRoles: DROP, incomingGrant: await asDelegate(DROP, [], NOW - DAY), now: NOW,
    });
    ok(res2.via === "incoming", "delegate removes a founder-only right → accepted");
  }
  {
    // A delegate grant without founder-only rights is untouched (old forms in circulation).
    const PLAIN = [HELFER, role("role-7", "Kasse", ["removeMembers", "createEvents"])];
    const g = await asDelegate(PLAIN, undefined, NOW - DAY);
    ok(await verifyRoleMatrixGrant(g, { ...kd, customRoles: PLAIN, now: NOW }), "delegate grant without founder-only rights → verifies as before");
    ok(roleMatrixIsCurrent({ founderId: founder.deviceId, customRoles: PLAIN, roleMatrix: g }), "and stays current");
  }
  // (d) The founder's own grant is never limited — also on a fresh device (no base).
  ok(await verifyRoleMatrixGrant(founderGrant, { ...kd, customRoles: FOUNDER_ROLES, now: NOW }),
    "founder grant with founder-only rights → verifies without a base");
  {
    const res = await resolveIncomingRoleMatrix({
      ...kd, localCustomRoles: undefined, localGrant: undefined,
      incomingCustomRoles: FOUNDER_ROLES, incomingGrant: founderGrant, now: NOW,
    });
    ok(res.via === "incoming", "fresh device takes the founder's matrix");
    ok(roleMatrixIsCurrent({ founderId: founder.deviceId, customRoles: FOUNDER_ROLES, roleMatrix: founderGrant }),
      "founder grant with founder-only rights is current");
  }
  // (e) Founder re-signs the delegate's edit (maintainRoleMatrix) → current again.
  await signAs(founder);
  const resigned = await signSpaceRoleMatrix(
    { id: SPACE, founderId: founder.deviceId, customRoles: EDIT_ROLES, roleDelegations: [del2], roleMatrix: editGrant }, { now: NOW },
  );
  ok(!!resigned && !resigned.issuer_id && roleMatrixIsCurrent({ founderId: founder.deviceId, customRoles: EDIT_ROLES, roleMatrix: resigned })
    && roleMatrixAdminAllows({ founderId: founder.deviceId, roleMatrix: resigned }, "moderateBlocks"),
    "founder re-sign → own grant, current, admin switch kept");
}

// ── 3005d: assigning a role with a founder-only right is founder-only ────────
console.log("\n── 3005d: role assignment into a founder-only role ──");
{
  const NOW = T0 + 30 * DAY;
  await signAs(founder);
  const del3 = await createRoleDelegation({
    spaceId: SPACE, delegateDeviceId: delegate.deviceId, capabilities: [CAP_ASSIGN_ROLES], now: NOW - 2 * DAY,
  });
  const MOD = { ...role("role-m", "Ordner", ["postNews"]), permissions: { ...role("role-m", "Ordner").permissions, moderateBlocks: true } };
  const WISH = { ...role("role-w", "Wunschpflege"), permissions: { ...role("role-w", "Wunschpflege").permissions, moderateWishes: true } };
  const PLAIN = role("role-p", "Helfer", ["postNews"]);
  const ROLES = [MOD, WISH, PLAIN];
  const matrix = await createRoleMatrixGrant({
    spaceId: SPACE, customRoles: ROLES, founderId: founder.deviceId, updatedAt: NOW - 3 * DAY, admin: ["moderateBlocks"],
  });
  const house = { founderId: founder.deviceId, customRoles: ROLES, roleMatrix: matrix };
  const fo = founderOnlyRoleNames(house);
  ok(fo.includes("Ordner") && fo.includes("Wunschpflege") && fo.includes("admin") && !fo.includes("Helfer"),
    "founderOnlyRoleNames: moderateBlocks/moderateWishes roles + admin (switch on), not the plain role [core]");
  ok(!founderOnlyRoleNames({ founderId: founder.deviceId, customRoles: [PLAIN, { ...MOD, name: "guest" }] }).length,
    "no switch, built-in name → no founder-only role");

  const vr = (g, extra = {}) => verifyRoleGrant(g, {
    spaceId: SPACE, founderId: founder.deviceId, targetDeviceId: g?.target_device_id,
    knownDelegations: [del3], now: NOW, founderOnlyRoles: fo, ...extra,
  });
  const local = [
    { deviceId: founder.deviceId, role: "founder", roles: ["founder"] },
    { deviceId: delegate.deviceId, role: "Helfer", roles: ["Helfer"] },
  ];
  const localById = new Map(local.map((m) => [m.deviceId, m]));

  // (a) Attack: the delegate assigns HIMSELF the moderateBlocks role.
  await signAs(delegate);
  const selfMod = await createRoleGrant({
    spaceId: SPACE, targetDeviceId: delegate.deviceId, roles: ["Ordner"], now: NOW - DAY, delegation: del3,
  });
  ok(!!selfMod?.issuer_id, "delegate signs a grant for himself (issuer_id set)");
  ok(!(await vr(selfMod)), "delegate assigns himself a moderateBlocks role → refused [core]");
  {
    const best = await computeBestGrants(SPACE, founder.deviceId, local,
      [{ deviceId: delegate.deviceId, roleGrant: selfMod }], [del3], NOW, fo);
    ok(!best.has(delegate.deviceId), "computeBestGrants drops it [core]");
    const authed = applyRosterRoles(
      [local[0], { deviceId: delegate.deviceId, role: "Ordner", roles: ["Ordner"], roleGrant: selfMod }],
      { founderId: founder.deviceId, bestGrants: best, localById },
    );
    const me = authed.find((m) => m.deviceId === delegate.deviceId);
    ok(me.role === "Helfer" && !me.roleGrant, "receiver keeps the delegate's previous role [core]");
    ok(!computeModerateAcl(authed, ROLES, true).reader_ids.includes(delegate.deviceId),
      "delegate not on the __moderate__ list [core]");
  }
  // Also when he hides it among other roles, for moderateWishes and for admin.
  const mixed = await createRoleGrant({
    spaceId: SPACE, targetDeviceId: delegate.deviceId, roles: ["Helfer", "Wunschpflege"], now: NOW - DAY, delegation: del3,
  });
  ok(!(await vr(mixed)), "delegate assigns a moderateWishes role (next to a plain one) → refused [core]");
  const asAdmin = await createRoleGrant({
    spaceId: SPACE, targetDeviceId: delegate.deviceId, roles: ["admin"], now: NOW - DAY, delegation: del3,
  });
  ok(!(await vr(asAdmin)), "delegate assigns admin while the founder's admin switch is on → refused");
  ok(await vr(asAdmin, { founderOnlyRoles: founderOnlyRoleNames({ founderId: founder.deviceId, customRoles: ROLES }) }),
    "admin switch off → delegate may assign admin as before");

  // (b) Legit: the delegate assigns a plain role — still accepted.
  const plain = await createRoleGrant({
    spaceId: SPACE, targetDeviceId: attacker.deviceId, roles: ["Helfer"], now: NOW - DAY, delegation: del3,
  });
  ok(await vr(plain), "delegate assigns a plain role → still accepted [core]");
  // Stored (grandfathered) delegate grants keep verifying (no member loses his role).
  ok(await vr(selfMod, { grandfathered: true }), "a stored delegate grant keeps verifying (Bestand)");
  // Old callers without the list behave as before.
  ok(await vr(selfMod, { founderOnlyRoles: undefined }), "without founderOnlyRoles the check is off (old callers)");

  // (c) The founder assigns the moderateBlocks role → accepted, on the list.
  await signAs(founder);
  const byFounder = await createRoleGrant({
    spaceId: SPACE, targetDeviceId: delegate.deviceId, roles: ["Ordner"], now: NOW - DAY,
  });
  ok(!byFounder.issuer_id && await vr(byFounder), "founder assigns the moderateBlocks role → accepted [core]");
  {
    const best = await computeBestGrants(SPACE, founder.deviceId, local,
      [{ deviceId: delegate.deviceId, roleGrant: byFounder }], [del3], NOW, fo);
    const authed = applyRosterRoles(
      [local[0], { deviceId: delegate.deviceId, role: "Ordner", roles: ["Ordner"], roleGrant: byFounder }],
      { founderId: founder.deviceId, bestGrants: best, localById },
    );
    ok(authed.find((m) => m.deviceId === delegate.deviceId)?.role === "Ordner"
      && computeModerateAcl(authed, ROLES, true).reader_ids.includes(delegate.deviceId),
      "founder-assigned moderator lands on the __moderate__ list [core]");
  }
  // (d) Defence in depth: a role from a STORED delegate grant does not count.
  const stored = [
    local[0],
    { deviceId: delegate.deviceId, role: "Ordner", roles: ["Ordner"], roleGrant: selfMod },
    { deviceId: attacker.deviceId, role: "admin", roles: ["admin"], roleGrant: asAdmin },
  ];
  const acl = computeModerateAcl(stored, ROLES, true).reader_ids;
  ok(!acl.includes(delegate.deviceId) && !acl.includes(attacker.deviceId),
    "stored delegate-signed moderator role (custom or admin) not counted for __moderate__ [core]");
  ok(memberCanModerateBlocks({ role: "Ordner", roles: ["Ordner"] }, ROLES, false),
    "a grant-less (founder's own / legacy) moderator role still counts");
  // The admin path stays when the FOUNDER assigned admin.
  const founderAdmin = await (async () => { await signAs(founder); return createRoleGrant({
    spaceId: SPACE, targetDeviceId: attacker.deviceId, roles: ["admin"], now: NOW - DAY,
  }); })();
  ok(memberCanModerateBlocks({ role: "admin", roles: ["admin"], roleGrant: founderAdmin }, ROLES, true),
    "founder-assigned admin with the admin switch on still moderates [core]");
  // Wünsche: a stored delegate grant of a moderateWishes role does not count.
  const wishGrant = { ...selfMod, roles: ["Wunschpflege"] };
  const wishSpace = (m) => ({ id: SPACE, founderId: founder.deviceId, customRoles: ROLES, members: [local[0], m] });
  ok(!mayModerateWishes(wishSpace({ deviceId: delegate.deviceId, role: "Wunschpflege", roles: ["Wunschpflege"], roleGrant: wishGrant }), delegate.deviceId),
    "stored delegate-signed moderateWishes role → no wishes moderation [core]");
  ok(mayModerateWishes(wishSpace({ deviceId: delegate.deviceId, role: "Wunschpflege", roles: ["Wunschpflege"], roleGrant: { ...byFounder, roles: ["Wunschpflege"] } }), delegate.deviceId),
    "founder-assigned moderateWishes role → wishes moderation [core]");
  // Non-founder-only rights of a delegate-assigned role stay (e.g. moderateCalls).
  const CALLS = role("role-c", "Callwart", ["moderateCalls"]);
  ok(memberCanModerateCalls({ role: "Callwart", roles: ["Callwart"], roleGrant: { ...plain, roles: ["Callwart"] } }, [...ROLES, CALLS]),
    "delegate-assigned role keeps its non-founder-only right (moderateCalls) [core]");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
