// Aufgabe 898 — Signatur der raum-gebundenen Wolke-Rechte.
//
// Sichert das Deploy-Gate ab: eine Rechte-Änderung zählt nur mit der
// Unterschrift der berechtigten Quelle (Gründer oder ein vom Gründer
// Bevollmächtigter), und ein Entzug hält gegen Replay und alte Schnappschüsse.
// Geprüft wird der ECHTE Modul-Code (`space-room-rights-signature.ts` +
// `space-room-rights-sync.ts`), nicht ein Nachbau:
//   • Selbst zugeschriebenes Recht (ein Mitglied signiert für sich) → verworfen.
//   • Unsignierter Datensatz (Bestands-Form auf dem Draht) → verworfen.
//   • Echte Vergabe durch den GRÜNDER → greift.
//   • Echte Vergabe durch einen BEVOLLMÄCHTIGTEN (CAP_ASSIGN_ROOM_RIGHTS) → greift;
//     ohne diese Befugnis (nur Rollen-Vollmacht) → verworfen.
//   • Abgeschriebener Nachweis + veränderte Häkchen → verworfen (Nachweis deckt sie).
//   • Fremder Raum / fremdes Ziel-Gerät / vorausdatiert → verworfen.
//   • Entzug: signiert wirkt; ein alter Datensatz aus einem Schnappschuss belebt
//     ihn NICHT wieder; eine unsignierte Lösch-Notiz räumt NICHTS ab.
//   • Bestandsschutz: ein lokal vorhandener Datensatz ohne Nachweis bleibt.
//
// Läuft als:  npx tsx tests/space-room-rights-signature.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const {
  createRoleDelegation, CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS,
  delegationCapsAt, delegationAllowsAt, planDelegationChanges,
} = await import("../src/app/lib/space-role-signature.ts");
const {
  createRoomRightsGrant, verifyRoomRightsGrant, roomRightsGrantCanonical,
} = await import("../src/app/lib/space-room-rights-signature.ts");
const {
  applyIncomingRoomRights: applyRoomRightsRaw, getMemberRoomRights, roomRightId,
  setMemberRoomRights, removeMemberRoomRights, mayAssignRoomRights,
  backfillRoomRightsGrants, buildSnapshots,
} = await import("../src/app/lib/space-room-rights-sync.ts");

// 1529: Der Empfang verlangt jetzt den UMSCHLAG (Haus + authentifizierte
// Absender-Id) und nimmt nur noch etwas von einem Mitglied dieses Hauses an.
// Diese Prüfung geht um die UNTERSCHRIFT, nicht um die Haus-Grenze — der
// Absender ist darum durchweg `other`, ein echtes Mitglied aus `seedSpace`.
// Die Grenze selbst misst `tests/space-room-rights-stranger.smoke.mjs`.
//
// Das Netz gegen ein zu weites Gate liegt in dieser Datei mit drin: schlucke die
// Grenze mehr als sie darf, fielen hier die POSITIV-Prüfungen um („echte Vergabe
// greift", „Entzug greift"), nicht nur die Verwurfs-Prüfungen.
const applyIncomingRoomRights = (msg, sender = other.deviceId) =>
  applyRoomRightsRaw(msg, { spaceId: msg.space_id, senderDeviceId: sender });

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten ──────────────────────────────────────────────────────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub); // self-zertifizierend
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

/** Installiert eine Identität als „aktuelles Konto" + frisches Konto-Zertifikat. */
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
const manager = await makeIdentity();   // CAP_MANAGE-Verwalter (Bevollmächtigter)
const roleOnly = await makeIdentity();  // nur Rollen-Vollmacht, keine Raum-Rechte
const member = await makeIdentity();    // normales Mitglied (der Angreifer)
const other = await makeIdentity();     // Zweit-Mitglied
const SPACE = "space-898";
const ROOM = "room-1";
const RID = roomRightId(ROOM, member.deviceId);

/** Haus in die lokale Ablage legen (Gründer + Mitglieder + Vollmachten). */
function seedSpace(delegations = []) {
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Testhaus", founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", roles: ["founder"] },
      { deviceId: manager.deviceId, displayName: "V", role: "admin", roles: ["admin"] },
      { deviceId: roleOnly.deviceId, displayName: "R", role: "admin", roles: ["admin"] },
      { deviceId: member.deviceId, displayName: "M", role: "guest", roles: ["guest"] },
      { deviceId: other.deviceId, displayName: "O", role: "guest", roles: ["guest"] },
    ],
    rooms: [{ id: ROOM, name: "Raum 1" }],
    roleDelegations: delegations,
  }]));
}

function resetRights() {
  store.delete("aregoland_space_room_rights");
  store.delete("aregoland_space_room_rights_revoked");
  store.delete("aregoland_sync_tombstones");
}

const RIGHTS = { canSee: true, canUpload: true, canDelete: false };
const iso = (ms) => new Date(ms).toISOString();
// Zeit-Anker der ganzen Prüfung — BEWUSST relativ zur echten Uhr, NIE ein festes
// Datum. Der Grund ist die Vollmacht:
//
//   * `createRoleDelegation` gibt ihr eine Laufzeit von DELEGATION_TTL_DAYS (30)
//     ab ihrem Ausstell-Zeitpunkt.
//   * Die Bevollmächtigten-Wege hier laufen durch den ECHTEN Modul-Code
//     (`applyIncomingRoomRights`, `mayAssignRoomRights`, `setMemberRoomRights`).
//     Der misst gegen `Date.now()` und nimmt bewusst kein „Jetzt" von außen
//     entgegen: ein NEU eingehender Nachweis muss auch JETZT noch von einer
//     wirksamen Vollmacht gedeckt sein, sonst wären Widerruf und Ablauf per
//     Rückdatierung von `updated_at` wirkungslos (verifyRoomRightsGrant).
//
// Ein festes Kalender-Datum ist damit eine Zeitbombe: 30 Tage danach läuft die
// Vollmacht ab und drei Prüfungen werden rot, ohne dass jemand Code angefasst
// hat. Genau so ist es am 18.08.2026 passiert — T0 stand auf dem 20.07.2026, die
// Vollmacht lief am 18.08. um 10:00 UTC ab, und das Deploy-Gate stand mit einer
// Ursache, die NICHT im auslösenden Commit lag (Fehler #81).
//
// Drei Stunden zurück: der späteste Datensatz hier (T0 + 2 h) liegt sicher in der
// Vergangenheit (FUTURE_TOLERANCE_MS = 5 min), und die bei T0 - 24 h ausgestellte
// Vollmacht hat noch ~29 Tage Laufzeit.
const T0 = Date.now() - 3 * 60 * 60 * 1000;

/** Baut die Sync-Nachricht, mit der ein Datensatz eintrifft. */
const addMsg = (record) => ({ kind: "space-room-rights", op: "add", space_id: SPACE, record, ts: iso(T0) });

/** Datensatz-Hülle um einen Nachweis (so schickt ihn der echte Sender). */
function recordFor(grant, roomId = ROOM, target = member.deviceId, rights = RIGHTS) {
  return {
    spaceId: SPACE, id: roomRightId(roomId, target), updatedAt: grant.updated_at,
    roomId, memberDeviceId: target,
    canSee: rights.canSee, canUpload: rights.canUpload, canDelete: rights.canDelete,
    grant,
  };
}

// ── 1) Vollmacht: zwei Befugnisse in EINER Vollmacht ─────────────────────────
console.log("\n── Vollmacht mit zwei Befugnissen ──");
await signAs(founder);
const delManage = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: manager.deviceId,
  capabilities: [CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS], allowTouch: false, now: T0 - 86_400_000,
});
const delRolesOnly = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: roleOnly.deviceId,
  capabilities: [CAP_ASSIGN_ROLES], allowTouch: false, now: T0 - 86_400_000,
});
ok(!!delManage && !!delRolesOnly, "Gründer stellt beide Vollmachten aus");
ok(delegationAllowsAt([delManage], manager.deviceId, T0, CAP_ASSIGN_ROOM_RIGHTS),
  "Verwalter-Vollmacht erlaubt Raum-Rechte");
// Zeitbomben-Wächter (Fehler #81): die Bevollmächtigten-Wege unten messen gegen
// die ECHTE Uhr, nicht gegen T0. Wer T0 wieder auf ein festes Datum setzt, soll
// HIER mit klarem Namen scheitern — statt weiter unten mit drei rätselhaften
// roten Häkchen und einem Absturz auf `rec.grant`.
ok(delegationAllowsAt([delManage], manager.deviceId, Date.now(), CAP_ASSIGN_ROOM_RIGHTS),
  "Vollmacht ist auch zur LAUFZEIT dieser Prüfung wirksam (T0 muss relativ bleiben)");
ok(!delegationAllowsAt([delRolesOnly], roleOnly.deviceId, T0, CAP_ASSIGN_ROOM_RIGHTS),
  "reine Rollen-Vollmacht erlaubt KEINE Raum-Rechte");
ok(delegationAllowsAt([delRolesOnly], roleOnly.deviceId, T0, CAP_ASSIGN_ROLES),
  "reine Rollen-Vollmacht erlaubt weiter Rollen (863f unberührt)");
ok(delegationCapsAt([delManage], manager.deviceId, T0).length === 2,
  "delegationCapsAt liefert den vollen Satz");

// Planer: Vereinigung statt Verdrängung
{
  const p = planDelegationChanges({
    delegations: [], entitledDeviceIds: [manager.deviceId],
    roomRightsDeviceIds: [manager.deviceId], now: T0,
  });
  ok(p.issue.includes(manager.deviceId)
    && p.capabilities[manager.deviceId].includes(CAP_ASSIGN_ROLES)
    && p.capabilities[manager.deviceId].includes(CAP_ASSIGN_ROOM_RIGHTS),
    "Planer bündelt beide Befugnisse in EINE Vollmacht");
  const p2 = planDelegationChanges({
    delegations: [delManage], entitledDeviceIds: [manager.deviceId],
    roomRightsDeviceIds: [manager.deviceId], now: T0,
  });
  ok(p2.issue.length === 0 && p2.revoke.length === 0, "passender Satz → nichts zu tun (idempotent)");
  const p3 = planDelegationChanges({
    delegations: [delManage], entitledDeviceIds: [manager.deviceId],
    roomRightsDeviceIds: [], now: T0,
  });
  ok(p3.issue.includes(manager.deviceId)
    && p3.capabilities[manager.deviceId].join(",") === CAP_ASSIGN_ROLES,
    "nur ein Kreis entfällt → Neuausstellung mit kleinerem Satz, kein Voll-Widerruf");
  const p4 = planDelegationChanges({
    delegations: [delManage], entitledDeviceIds: [], roomRightsDeviceIds: [], now: T0,
  });
  ok(p4.revoke.includes(manager.deviceId), "beide Kreise entfallen → Widerruf");
}

// ── 2) Selbst zugeschriebenes Recht wird verworfen ───────────────────────────
console.log("\n── Selbst zugeschriebenes Recht ──");
seedSpace([delManage, delRolesOnly]);
resetRights();
await signAs(member);
// Das Mitglied hat keine Vollmacht → der Gründer-Pfad ist der einzige, und er
// greift nur beim Gründer. Es kommt also gar kein Nachweis zustande.
const selfGrantNone = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: RIGHTS, updatedAt: iso(T0), founderId: founder.deviceId, allowTouch: false,
});
ok(selfGrantNone === null, "Mitglied kann ohne Vollmacht gar keinen Nachweis bauen");

// Härtefall: das umgebaute Gerät baut den Nachweis von Hand — mit SEINEN
// Schlüsseln, aber der Gründer-ID im Feld. Die Kette muss daran scheitern.
const forged = {
  v: 1, space_id: SPACE, room_id: ROOM, target_device_id: member.deviceId,
  can_see: true, can_upload: true, can_delete: true, updated_at: iso(T0),
  founder_id: founder.deviceId,
  founder_identity_public_key_jwk: member.idPub,
  founder_account_key_jwk: member.acctPub,
  founder_account_key_cert: store.get("aregoland_account_key_cert"),
  account_signature: "AAAA",
};
ok(!(await verifyRoomRightsGrant(forged, { spaceId: SPACE, founderId: founder.deviceId, now: T0 })),
  "gefälschter Nachweis mit fremdem Schlüssel-Material fällt durch");
await applyIncomingRoomRights(addMsg(recordFor(forged, ROOM, member.deviceId, { canSee: true, canUpload: true, canDelete: true })));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "selbst zugeschriebenes Recht landet NICHT in der Ablage");

// Bestands-Form (gar kein Nachweis) → ebenfalls verworfen.
await applyIncomingRoomRights(addMsg({
  spaceId: SPACE, id: RID, updatedAt: iso(T0), roomId: ROOM, memberDeviceId: member.deviceId,
  canSee: true, canUpload: true, canDelete: true,
}));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "unsignierter Datensatz wird verworfen");

// ── 3) Echte Vergabe durch den Gründer greift ────────────────────────────────
console.log("\n── Echte Vergabe ──");
await signAs(founder);
const gFounder = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: RIGHTS, updatedAt: iso(T0), founderId: founder.deviceId, allowTouch: false,
});
ok(!!gFounder, "Gründer signiert einen Rechte-Nachweis");
await applyIncomingRoomRights(addMsg(recordFor(gFounder)));
{
  const r = getMemberRoomRights(SPACE, ROOM, member.deviceId);
  ok(!!r && r.canSee && r.canUpload && !r.canDelete, "Gründer-Vergabe greift (Häkchen wie signiert)");
}

// Abgeschriebener Nachweis + veränderte Häkchen → verworfen.
resetRights();
await applyIncomingRoomRights(addMsg(recordFor(gFounder, ROOM, member.deviceId, { canSee: true, canUpload: true, canDelete: true })));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "am Nachweis vorbei erhöhte Häkchen werden verworfen");

// Nachweis aus einem anderen Raum umgehängt → verworfen.
await applyIncomingRoomRights(addMsg({
  ...recordFor(gFounder), id: roomRightId("room-2", member.deviceId), roomId: "room-2",
}));
ok(getMemberRoomRights(SPACE, "room-2", member.deviceId) === null,
  "Nachweis lässt sich nicht auf einen anderen Raum umhängen");

// Nachweis auf ein anderes Ziel-Gerät umgehängt → verworfen.
await applyIncomingRoomRights(addMsg({
  ...recordFor(gFounder), id: roomRightId(ROOM, other.deviceId), memberDeviceId: other.deviceId,
}));
ok(getMemberRoomRights(SPACE, ROOM, other.deviceId) === null,
  "Nachweis lässt sich nicht auf ein anderes Mitglied umhängen");

// Vorausdatiert → verworfen (sonst überstimmt er jede spätere echte Änderung).
const gFuture = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: RIGHTS, updatedAt: iso(Date.now() + 60 * 60 * 1000),
  founderId: founder.deviceId, allowTouch: false,
});
await applyIncomingRoomRights(addMsg(recordFor(gFuture)));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "weit vorausdatierter Nachweis wird verworfen");

// ── 4) Bevollmächtigter Verwalter ────────────────────────────────────────────
console.log("\n── Bevollmächtigter ──");
resetRights();
await signAs(manager);
const gManager = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: RIGHTS, updatedAt: iso(T0), founderId: founder.deviceId,
  delegation: delManage, allowTouch: false,
});
ok(!!gManager && gManager.issuer_id === manager.deviceId, "Verwalter signiert über den Vollmacht-Pfad");
await applyIncomingRoomRights(addMsg(recordFor(gManager)));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null, "Vergabe durch den Bevollmächtigten greift");

// Ohne die Raum-Rechte-Befugnis (nur Rollen-Vollmacht) → verworfen.
resetRights();
await signAs(roleOnly);
const gRoleOnly = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: RIGHTS, updatedAt: iso(T0), founderId: founder.deviceId,
  delegation: delRolesOnly, allowTouch: false,
});
await applyIncomingRoomRights(addMsg(recordFor(gRoleOnly)));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "Rollen-Vollmacht allein reicht für Raum-Rechte NICHT");

// VORdatierung: ein Nachweis, der ÄLTER ist als die Vollmacht selbst. Der
// Bevollmächtigte hat heute eine gültige Vollmacht — er datiert den Nachweis
// aber in eine Zeit zurück, in der er sie noch NICHT hatte. Gefangen wird das
// allein von der Punkt-in-der-Zeit-Prüfung (`delegationAllowsAt(pool, …, at)`);
// die JETZT-Prüfung daneben winkt so einen Nachweis durch, weil die Vollmacht
// jetzt ja wirksam ist. Ohne diesen Fall hätte die `at`-Prüfung keine einzige
// rot-machende Gegenprobe — nachgemessen bei Fehler #81: sie ganz zu entfernen
// ließ die Prüfung komplett grün.
resetRights();
await signAs(manager);
const gPredated = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: RIGHTS, updatedAt: iso(T0 - 2 * 86_400_000), founderId: founder.deviceId,
  delegation: delManage, allowTouch: false,
});
await applyIncomingRoomRights(addMsg(recordFor(gPredated)));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "Nachweis aus der Zeit VOR der Vollmacht wird abgelehnt");

// Widerruf der Verwalter-Vollmacht → spätere Vergabe verpufft.
{
  await signAs(founder);
  const REVOKE_AT = T0 + 60_000;
  const revokeDel = await createRoleDelegation({
    spaceId: SPACE, delegateDeviceId: manager.deviceId, capabilities: [],
    allowTouch: false, now: REVOKE_AT,
  });
  seedSpace([delManage, revokeDel]);
  resetRights();
  await signAs(manager);
  const gAfter = await createRoomRightsGrant({
    spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
    rights: RIGHTS, updatedAt: iso(REVOKE_AT + 60_000), founderId: founder.deviceId,
    delegation: delManage, allowTouch: false,
  });
  await applyIncomingRoomRights(addMsg(recordFor(gAfter)));
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
    "Vergabe mit WIDERRUFENER Vollmacht verpufft");
  // Und auch die Rückdatierung ins alte Fenster hilft nicht (der Sender lässt
  // den Widerruf in seinem Payload weg — wir kennen ihn vom Haus).
  const gBackdated = await createRoomRightsGrant({
    spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
    rights: RIGHTS, updatedAt: iso(T0), founderId: founder.deviceId,
    delegation: delManage, allowTouch: false,
  });
  await applyIncomingRoomRights(addMsg(recordFor(gBackdated)));
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
    "Rückdatierung in das alte Vollmacht-Fenster hilft nicht");
}

// ── 5) Entzug hält (Replay + alter Schnappschuss + Fantasie-Notiz) ───────────
console.log("\n── Entzug ──");
seedSpace([delManage, delRolesOnly]);
resetRights();
await signAs(founder);
await applyIncomingRoomRights(addMsg(recordFor(gFounder)));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null, "Ausgangslage: Recht ist vergeben");

const REVOKE_TS = T0 + 3_600_000;
const gRevoke = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: { canSee: false, canUpload: false, canDelete: false },
  revoked: true, updatedAt: iso(REVOKE_TS), founderId: founder.deviceId, allowTouch: false,
});
ok(!!gRevoke, "Gründer signiert den Entzug");
await applyIncomingRoomRights({
  kind: "space-room-rights", op: "remove", space_id: SPACE,
  record_id: RID, revocation: gRevoke, ts: iso(REVOKE_TS),
});
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null, "signierter Entzug greift");

// Replay des alten (echt signierten) Datensatzes → bleibt entzogen.
await applyIncomingRoomRights(addMsg(recordFor(gFounder)));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "replayter alter Datensatz belebt das entzogene Recht NICHT");

// Alter Schnappschuss (Datensatz + eigene, ältere Lösch-Notizen) → bleibt entzogen.
await applyIncomingRoomRights({
  kind: "space-room-rights", op: "snapshot", space_id: SPACE,
  records: [recordFor(gFounder)], tombstones: {}, revocations: [], ts: iso(T0),
});
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "alter Schnappschuss belebt das entzogene Recht NICHT");

// Unsignierter Entzug (Bestands-Form) räumt nichts ab.
resetRights();
await applyIncomingRoomRights(addMsg(recordFor(gFounder)));
await applyIncomingRoomRights({
  kind: "space-room-rights", op: "remove", space_id: SPACE, record_id: RID, ts: iso(T0 + 7_200_000),
});
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
  "unsignierter Entzug räumt NICHTS ab");

// Gefälschter Entzug (Nachweis liegt bei, geht aber nicht auf) räumt nichts ab —
// sonst genügte ein selbst gebasteltes Entzugs-Objekt, um Rechte abzuräumen.
await applyIncomingRoomRights({
  kind: "space-room-rights", op: "remove", space_id: SPACE, record_id: RID,
  revocation: { ...gRevoke, account_signature: "AAAA" }, ts: iso(T0 + 7_200_000),
});
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
  "Entzug mit kaputter Unterschrift räumt NICHTS ab");
// Ein Mitglied, das sich einen Entzug selbst baut, kommt ebenfalls nicht durch.
await signAs(member);
const memberRevoke = {
  ...gRevoke,
  founder_identity_public_key_jwk: member.idPub,
  founder_account_key_jwk: member.acctPub,
  founder_account_key_cert: store.get("aregoland_account_key_cert"),
};
await applyIncomingRoomRights({
  kind: "space-room-rights", op: "remove", space_id: SPACE, record_id: RID,
  revocation: memberRevoke, ts: iso(T0 + 7_200_000),
});
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
  "vom Mitglied gebauter Entzug räumt NICHTS ab");
await signAs(founder);

// Gegenrichtung: nach dem Entzug wieder vergeben — ein replayter ALTER Entzug
// darf die neuere Vergabe nicht abräumen.
{
  resetRights();
  await applyIncomingRoomRights({
    kind: "space-room-rights", op: "remove", space_id: SPACE,
    record_id: RID, revocation: gRevoke, ts: iso(REVOKE_TS),
  });
  const REGRANT_TS = REVOKE_TS + 3_600_000;
  const gRegrant = await createRoomRightsGrant({
    spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
    rights: RIGHTS, updatedAt: iso(REGRANT_TS), founderId: founder.deviceId, allowTouch: false,
  });
  await applyIncomingRoomRights(addMsg({ ...recordFor(gRegrant), updatedAt: iso(REGRANT_TS) }));
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
    "Wieder-Vergabe nach dem Entzug greift");
  await applyIncomingRoomRights({
    kind: "space-room-rights", op: "remove", space_id: SPACE,
    record_id: RID, revocation: gRevoke, ts: iso(REVOKE_TS),
  });
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
    "replayter ALTER Entzug räumt die neuere Vergabe NICHT ab");
  // Auch im Schnappschuss-Weg (Entzug + neuerer Datensatz gemeinsam).
  resetRights();
  await applyIncomingRoomRights({
    kind: "space-room-rights", op: "snapshot", space_id: SPACE,
    records: [{ ...recordFor(gRegrant), updatedAt: iso(REGRANT_TS) }],
    tombstones: {}, revocations: [gRevoke], ts: iso(REGRANT_TS),
  });
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
    "im Schnappschuss überlebt der NEUERE Datensatz den älteren Entzug");
}
resetRights();
await applyIncomingRoomRights(addMsg(recordFor(gFounder)));

// Fantasie-Lösch-Notiz im Schnappschuss räumt nichts ab.
await applyIncomingRoomRights({
  kind: "space-room-rights", op: "snapshot", space_id: SPACE,
  records: [], tombstones: { space_room_rights: { [RID]: T0 + 7_200_000 } },
  revocations: [], ts: iso(T0 + 7_200_000),
});
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
  "unsignierte Lösch-Notiz aus einem Schnappschuss räumt NICHTS ab");

// Schnappschuss mit Entzug + gleichzeitig altem Datensatz: Entzug gewinnt.
await applyIncomingRoomRights({
  kind: "space-room-rights", op: "snapshot", space_id: SPACE,
  records: [recordFor(gFounder)], tombstones: {}, revocations: [gRevoke], ts: iso(REVOKE_TS),
});
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
  "im Schnappschuss gewinnt der Entzug über den mitgeschickten alten Datensatz");

// ── 6) Bestandsschutz + Nachbeglaubigung ─────────────────────────────────────
console.log("\n── Bestandsschutz ──");
resetRights();
// Ein Datensatz aus der Zeit vor 898 (ohne Nachweis) liegt lokal.
store.set("aregoland_space_room_rights", JSON.stringify([{
  spaceId: SPACE, id: RID, updatedAt: iso(T0 - 86_400_000), roomId: ROOM,
  memberDeviceId: member.deviceId, canSee: true, canUpload: false, canDelete: false,
}]));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId)?.canSee === true,
  "Bestands-Recht ohne Unterschrift bleibt lokal erhalten");
// Ein eingehender unsignierter Datensatz darf es trotzdem nicht ÄNDERN.
await applyIncomingRoomRights(addMsg({
  spaceId: SPACE, id: RID, updatedAt: iso(T0), roomId: ROOM, memberDeviceId: member.deviceId,
  canSee: true, canUpload: true, canDelete: true,
}));
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId)?.canDelete === false,
  "ungeprüfte ÄNDERUNG am Bestand fällt weg");
// Der Gründer beglaubigt den Bestand nach — gleicher Zeitstempel, jetzt mit Nachweis.
await signAs(founder);
const backfilled = await backfillRoomRightsGrants(SPACE);
{
  const r = getMemberRoomRights(SPACE, ROOM, member.deviceId);
  ok(backfilled === 1 && !!r?.grant && r.updatedAt === iso(T0 - 86_400_000),
    "Gründer beglaubigt Bestand nach, ohne den Zeitstempel zu verschieben");
  ok(await verifyRoomRightsGrant(r.grant, { spaceId: SPACE, founderId: founder.deviceId, now: T0 }),
    "der nachgereichte Nachweis ist gültig");
}
// Ein Mitglied beglaubigt NICHTS nach (nur der Gründer-Pfad).
resetRights();
store.set("aregoland_space_room_rights", JSON.stringify([{
  spaceId: SPACE, id: RID, updatedAt: iso(T0 - 86_400_000), roomId: ROOM,
  memberDeviceId: member.deviceId, canSee: true, canUpload: false, canDelete: false,
}]));
await signAs(member);
ok((await backfillRoomRightsGrants(SPACE)) === 0, "ein Mitglied beglaubigt keine Bestände nach");

// ── 7) Schreib-Weg: wer darf, schreibt — wer nicht, schreibt nichts ──────────
console.log("\n── Schreib-Weg ──");
seedSpace([delManage, delRolesOnly]);
resetRights();
await signAs(member);
ok((await mayAssignRoomRights(SPACE)) === false, "Mitglied darf keine Rechte vergeben");
ok((await setMemberRoomRights(SPACE, ROOM, other.deviceId, RIGHTS)) === null,
  "Mitglied schreibt auch lokal nichts");
ok(getMemberRoomRights(SPACE, ROOM, other.deviceId) === null, "… und die Ablage bleibt leer");

await signAs(roleOnly);
ok((await mayAssignRoomRights(SPACE)) === false, "reine Rollen-Vollmacht darf keine Raum-Rechte vergeben");

await signAs(manager);
ok((await mayAssignRoomRights(SPACE)) === true, "Verwalter mit Vollmacht darf");
{
  const rec = await setMemberRoomRights(SPACE, ROOM, other.deviceId, RIGHTS);
  ok(!!rec?.grant && rec.grant.issuer_id === manager.deviceId,
    "Verwalter-Schreibweg hängt den Vollmacht-Nachweis an");
  // Erst prüfen, dann zugreifen: bleibt der Schreibweg aus (`rec === null`), ist
  // das EIN rotes Häkchen — kein Absturz, der alle folgenden Prüfungen
  // verschluckt. Genau daran endete das Gate-Log bei Fehler #81 mitten im Lauf.
  // Kein blosses `rec?.grant?.updated_at === rec?.updatedAt`: das wäre bei
  // `rec === null` beidseitig `undefined` und damit grün.
  ok(!!rec?.grant && rec.grant.updated_at === rec.updatedAt,
    "Zeit-Anker des Datensatzes ist signaturgedeckt");
  ok(!!rec?.grant && roomRightsGrantCanonical(rec.grant).startsWith("space-room-rights-d|"),
    "Vollmacht-Pfad hat sein eigenes Signier-Präfix (Cross-Protocol-Schutz)");
}
await signAs(founder);
ok((await mayAssignRoomRights(SPACE)) === true, "Gründer darf");
{
  const rec = await setMemberRoomRights(SPACE, ROOM, other.deviceId, { canSee: true, canUpload: false, canDelete: false });
  ok(!!rec?.grant && !rec.grant.issuer_id, "Gründer-Schreibweg signiert ohne Vollmacht");
  ok((await removeMemberRoomRights(SPACE, ROOM, other.deviceId)) === true, "Gründer entzieht");
  ok(getMemberRoomRights(SPACE, ROOM, other.deviceId) === null, "… und der Datensatz ist weg");
}
await signAs(member);
ok((await removeMemberRoomRights(SPACE, ROOM, member.deviceId)) === false,
  "Mitglied kann keinen Entzug schreiben");

// ── 8) Schnappschuss-Groesse: unter dem 1-MiB-Body-Limit von /space-sync ─────
// Seit 898 traegt jeder Datensatz seinen Nachweis (~1,5 KB statt ~200 B). Ein
// zu grosser Schnappschuss wird vom Server mit 413 abgewiesen — ein STILLER
// Verlust (genau die Klasse, die den Haus-Sync schon einmal wochenlang tot
// gelegt hat). Darum wird geteilt; jede Teil-Nachricht muss fuer sich passen.
console.log("\n── Schnappschuss-Groesse ──");
{
  resetRights();
  await signAs(founder);
  // 400 Datensaetze mit echtem Nachweis — realistisch fuer ein grosses Haus.
  const many = [];
  const base = await createRoomRightsGrant({
    spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
    rights: RIGHTS, updatedAt: iso(T0), founderId: founder.deviceId, allowTouch: false,
  });
  for (let i = 0; i < 400; i++) {
    const dev = `dev${String(i).padStart(20, "0")}`;
    many.push({
      spaceId: SPACE, id: roomRightId(ROOM, dev), updatedAt: iso(T0), roomId: ROOM,
      memberDeviceId: dev, canSee: true, canUpload: true, canDelete: false,
      grant: { ...base, target_device_id: dev },
    });
  }
  store.set("aregoland_space_room_rights", JSON.stringify(many));
  const snaps = buildSnapshots(SPACE);
  const sizes = snaps.map((s) => JSON.stringify(s).length);
  const total = sizes.reduce((a, b) => a + b, 0);
  ok(snaps.length > 1, `grosser Bestand wird geteilt (${snaps.length} Nachrichten)`);
  ok(Math.max(...sizes) < 1024 * 1024,
    `jede Teil-Nachricht bleibt unter 1 MiB (groesste: ${Math.max(...sizes)} B)`);
  ok(total > 1024 * 400, "der Gesamt-Bestand haette die Grenze sonst gerissen");
  const carried = snaps.flatMap((s) => s.records).length;
  ok(carried === many.length, "kein Datensatz geht beim Teilen verloren");
  ok(snaps.filter((s) => Object.keys(s.tombstones ?? {}).length > 0).length <= 1,
    "die Loesch-Notizen haengen an hoechstens einer Teil-Nachricht");
  // Ein kleiner Bestand bleibt EINE Nachricht.
  store.set("aregoland_space_room_rights", JSON.stringify(many.slice(0, 3)));
  ok(buildSnapshots(SPACE).length === 1, "kleiner Bestand bleibt eine Nachricht");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed > 0) { console.error(`${failed} Prüfung(en) FEHLGESCHLAGEN`); process.exit(1); }
console.log("Alle Prüfungen bestanden.");
