// Smoke-Test für die Familien-Gruppen (src/app/lib/family-group.ts, 11.15).
//
// Abgesichert:
//   • createFamilyGroup: Ersteller ist immer Verwalter-Mitglied, Dedup.
//   • familyAudienceMemberIds: VEREINIGUNG über alle Gruppen eines Mitglieds,
//     ohne es selbst — der Kern-Fix gegen den 756-Überschreib-Eck-Fall.
//   • DER ECK-FALL: Kind C bei zwei Verwaltern A/B (je eigenes Kind S1/S2) →
//     C's Publikum ist {A,S1,B,S2}, NICHT nur eines von beiden (kein LWW-
//     Überschreiben mehr, weil nach Gruppen-ID abgelegt).
//   • guardianIdsForChild: nur Verwalter-Rolle.
//   • ensureFamilyGroupsBootstrap: Default aus verknüpften Kindern; nur
//     Hauptgerät; konto-weit (keine Doppel-Gruppe); Prune + Nachfalten.
//   • applyIncomingFamilyGroup: LWW über updatedAt; Formprüfung.
//
// Läuft als:  npx tsx tests/family-group.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const {
  createFamilyGroup,
  addFamilyGroupMember,
  removeFamilyGroupMember,
  removeFamilyGroupsFromCreator,
  familyAudienceMemberIds,
  guardianIdsForChild,
  groupsForMember,
  familyGroupsOwnedBy,
  ensureFamilyGroupsBootstrap,
  childrenAwaitingPlacement,
  applyIncomingFamilyGroup,
  listFamilyGroups,
  loadFamilyGroups,
  addFamilyGroupPending,
  removeFamilyGroupPending,
  getFamilyGroupPendingRooms,
} = await import("../src/app/lib/family-group.ts");
const { markTombstone } = await import("../src/app/lib/device-sync-tombstones.ts");

let failed = 0;
function ok(cond, label) {
  if (cond) { console.log(`  ✓ ${label}`); }
  else { console.error(`  ✗ ${label}`); failed++; }
}
function eqSet(a, b) {
  const A = new Set(a), B = new Set(b);
  return A.size === B.size && [...A].every((x) => B.has(x));
}
function reset() { store.clear(); }
function seedLinked(ids) {
  store.set("aregoland_linked_children", JSON.stringify(ids.map((id) => ({ childId: id, displayName: id }))));
}

// ── 1) createFamilyGroup: Ersteller = Verwalter, Dedup ───────────────────────
reset();
{
  const g = createFamilyGroup({ creatorId: "A", members: [{ deviceId: "C", role: "child" }, { deviceId: "C", role: "child" }] });
  ok(g.creatorId === "A", "createFamilyGroup: creatorId gesetzt");
  ok(g.members.some((m) => m.deviceId === "A" && m.role === "guardian"), "createFamilyGroup: Ersteller ist Verwalter-Mitglied");
  ok(g.members.filter((m) => m.deviceId === "C").length === 1, "createFamilyGroup: Kind dedupliziert");
  ok(g.id.startsWith("fg-"), "createFamilyGroup: stabile fg-Kennung");
}

// ── 2) DER ECK-FALL (756): Kind C bei zwei Verwaltern, je eigenes Kind ───────
reset();
{
  // A's Gruppe: A + C + S1 ; B's Gruppe: B + C + S2 (getrennte Ersteller!)
  createFamilyGroup({ creatorId: "A", members: [{ deviceId: "C", role: "child" }, { deviceId: "S1", role: "child" }] });
  createFamilyGroup({ creatorId: "B", members: [{ deviceId: "C", role: "child" }, { deviceId: "S2", role: "child" }] });

  ok(eqSet(familyAudienceMemberIds("C"), ["A", "S1", "B", "S2"]),
    "Eck-Fall: C-Publikum = VEREINIGUNG {A,S1,B,S2} (kein Überschreiben)");
  ok(eqSet(familyAudienceMemberIds("S1"), ["A", "C"]),
    "Eck-Fall: S1 sieht nur seine Gruppe {A,C} — getrennte Gruppen sehen sich nichts");
  ok(eqSet(familyAudienceMemberIds("S2"), ["B", "C"]),
    "Eck-Fall: S2 sieht nur seine Gruppe {B,C}");
  ok(!familyAudienceMemberIds("C").includes("C"), "familyAudienceMemberIds: ohne einen selbst");
  ok(eqSet(guardianIdsForChild("C"), ["A", "B"]), "guardianIdsForChild: beide Verwalter, keine Geschwister");
  ok(groupsForMember("C").length === 2, "groupsForMember: C ist in zwei Gruppen");
}

// ── 3) applyIncomingFamilyGroup: LWW + Formprüfung ───────────────────────────
reset();
{
  const base = { id: "fg-x", creatorId: "A", members: [{ deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }], updatedAt: "2026-01-01T00:00:00.000Z" };
  ok(applyIncomingFamilyGroup(base) === true, "applyIncoming: neuer Stand angenommen");
  ok(applyIncomingFamilyGroup({ ...base, members: [{ deviceId: "A", role: "guardian" }], updatedAt: "2025-01-01T00:00:00.000Z" }) === false,
    "applyIncoming: älterer Stand verworfen (LWW)");
  const newer = { ...base, members: [...base.members, { deviceId: "S1", role: "child" }], updatedAt: "2026-06-01T00:00:00.000Z" };
  ok(applyIncomingFamilyGroup(newer) === true, "applyIncoming: neuerer Stand übernommen");
  ok(loadFamilyGroups()["fg-x"].members.length === 3, "applyIncoming: neuerer Stand gespeichert");
  ok(applyIncomingFamilyGroup({ id: "fg-bad", creatorId: "", members: [], updatedAt: "x" }) === false, "applyIncoming: leerer creatorId verworfen");
  ok(applyIncomingFamilyGroup({ id: "fg-bad2", creatorId: "A", members: [{ deviceId: "X", role: "boss" }], updatedAt: "x" }) === false, "applyIncoming: unbekannte Rolle verworfen");
}

// ── 4) Bootstrap: Default nur auf Hauptgerät, konto-weit, Prune + Nachfalten ──
reset();
{
  seedLinked(["C", "S1"]);
  // Zweitgerät (isMain:false) legt NICHTS an.
  ok(ensureFamilyGroupsBootstrap("D2", { myDeviceIds: ["D1", "D2"], isMain: false }) === false, "Bootstrap: Zweitgerät legt nichts an");
  ok(listFamilyGroups().length === 0, "Bootstrap: keine Gruppe vom Zweitgerät");
  // Hauptgerät D1 legt die Default-Gruppe an.
  ok(ensureFamilyGroupsBootstrap("D1", { myDeviceIds: ["D1", "D2"], isMain: true }) === true, "Bootstrap: Hauptgerät legt Default-Gruppe an");
  const g = familyGroupsOwnedBy(["D1", "D2"]);
  ok(g.length === 1, "Bootstrap: genau eine Konto-Gruppe");
  ok(eqSet(g[0].members.map((m) => m.deviceId), ["D1", "C", "S1"]), "Bootstrap: Default = ich + alle verknüpften Kinder");
  // Erneuter Lauf vom (neu gewählten) Hauptgerät D2 → KEINE Doppel-Gruppe (konto-weit erkannt).
  ok(ensureFamilyGroupsBootstrap("D2", { myDeviceIds: ["D1", "D2"], isMain: true }) === false, "Bootstrap: konto-weit — kein Duplikat nach Hauptgerät-Wechsel");
  ok(familyGroupsOwnedBy(["D1", "D2"]).length === 1, "Bootstrap: weiterhin nur eine Gruppe");
  // 757l (Aras 757ao): neues Kind wird jetzt AUTOMATISCH in die EINZIGE
  // Familien-Gruppe gefaltet (das frühere „kein Nachfalten" entfällt).
  seedLinked(["C", "S1", "S3"]);
  ok(ensureFamilyGroupsBootstrap("D1", { myDeviceIds: ["D1", "D2"], isMain: true }) === true, "Bootstrap 757l: neues Kind automatisch nachgefaltet");
  ok(childrenAwaitingPlacement(["C", "S1", "S3"], ["D1", "D2"]).length === 0, "757l: kein Wartender mehr (auto-gefaltet)");
  ok(familyAudienceMemberIds("S3").includes("C"), "757l: neu verknüpftes Kind ist sofort Familien-Mitglied");
  ok(ensureFamilyGroupsBootstrap("D1", { myDeviceIds: ["D1", "D2"], isMain: true }) === false, "Bootstrap: idempotent nach Nachfalten");
  // Kind gelöst → aus der Gruppe geprunt.
  seedLinked(["C", "S3"]);
  ensureFamilyGroupsBootstrap("D1", { myDeviceIds: ["D1", "D2"], isMain: true });
  ok(!familyGroupsOwnedBy(["D1"])[0].members.some((m) => m.deviceId === "S1"), "Bootstrap: gelöstes Kind (S1) entfernt");
}

// ── 4c) 757l: bei MEHREREN eigenen Gruppen KEIN Auto-Nachfalten (manuell) ─────
reset();
{
  seedLinked(["C"]);
  ensureFamilyGroupsBootstrap("D1", { myDeviceIds: ["D1"], isMain: true }); // Default mit C
  createFamilyGroup({ creatorId: "D1", members: [] });                       // zweite eigene Gruppe
  ok(familyGroupsOwnedBy(["D1"]).length === 2, "Setup: zwei eigene Gruppen");
  seedLinked(["C", "S9"]);
  ensureFamilyGroupsBootstrap("D1", { myDeviceIds: ["D1"], isMain: true });
  ok(childrenAwaitingPlacement(["C", "S9"], ["D1"]).includes("S9"), "757l: mehrere Gruppen → S9 bleibt manuelle Zuordnung (kein Auto-Falten in falschen Haushalt)");
}

// ── 4b) Lösch-Notiz-Schutz: gelöschte Gruppe nicht per P2P wiederbeleben ──────
reset();
{
  // Lösch-Notiz zu einem festen Zeitpunkt; ein älterer Fern-Stand darf die Gruppe
  // NICHT zurückholen (der ehemalige Verwalter kann sich nicht neu einschleusen).
  markTombstone("family_group", "fg-tomb", Date.parse("2026-06-01T00:00:00.000Z"));
  const older = { id: "fg-tomb", creatorId: "A", members: [{ deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }], updatedAt: "2026-01-01T00:00:00.000Z" };
  ok(applyIncomingFamilyGroup(older) === false, "Lösch-Schutz: älterer Stand als Lösch-Notiz verworfen (keine Wiederbelebung)");
  ok(loadFamilyGroups()["fg-tomb"] === undefined, "Lösch-Schutz: Gruppe bleibt gelöscht");
  const newer = { ...older, updatedAt: "2027-01-01T00:00:00.000Z" };
  ok(applyIncomingFamilyGroup(newer) === true, "Lösch-Schutz: echt neuerer Stand (nach Lösch-Notiz) übernommen");
}

// ── 5) add/removeFamilyGroupMember: idempotent ───────────────────────────────
reset();
{
  const g = createFamilyGroup({ creatorId: "A", members: [{ deviceId: "C", role: "child" }] });
  addFamilyGroupMember(g.id, { deviceId: "B", role: "guardian" });
  ok(guardianIdsForChild("C").includes("B"), "addMember: zweiter Verwalter aufgenommen");
  addFamilyGroupMember(g.id, { deviceId: "B", role: "guardian" });
  ok(loadFamilyGroups()[g.id].members.filter((m) => m.deviceId === "B").length === 1, "addMember: idempotent");
  removeFamilyGroupMember(g.id, "B");
  ok(!guardianIdsForChild("C").includes("B"), "removeMember: Verwalter entfernt");
}

// ── 6) Verwalter-Loslösung konto-weit: Gruppe eines ZWEITGERÄTS auch entfernen ─
reset();
{
  // Familie vom Zweitgerät des Verwalters angelegt (creatorId = D2), Kind C drin.
  createFamilyGroup({ creatorId: "D2", members: [{ deviceId: "C", role: "child" }] });
  // Loslösung meldet nur EIN Verwalter-Gerät (D-main) — die alte Geräte-genaue
  // Aufräumung würde die D2-Gruppe verfehlen:
  ok(removeFamilyGroupsFromCreator(["D-main"]) === false, "Loslösung: Gruppe eines anderen Ex-Verwalter-Geräts NICHT betroffen");
  ok(listFamilyGroups().length === 1, "Loslösung: geräte-genau bliebe die Gruppe übrig");
  // Konto-weit (alle Geräte des Ex-Verwalters) → Gruppe fällt weg.
  ok(removeFamilyGroupsFromCreator(["D-main", "D2"]) === true, "Loslösung: konto-weit entfernt die Zweitgerät-Gruppe");
  ok(listFamilyGroups().length === 0, "Loslösung: Gruppe verworfen");
  ok(!familyAudienceMemberIds("C").length, "Loslösung: Ex-Verwalter nicht mehr im Publikum");
}

// ── 7) 757be: Pending-Rooms-Discovery fürs zentrale Wieder-Verbinden ──────────
// getFamilyGroupPendingRooms MUSS Rooms mit wartender Familien-Gruppe finden —
// sonst reicht der zentrale Flush (flushAllPending) ein frisch verknüpftes Kind
// nie nach (der Guardian↔Kind-Room verbindet ohne Chat-Aktivität nie von selbst).
reset();
{
  const g = createFamilyGroup({ creatorId: "A", members: [{ deviceId: "C", role: "child" }] });
  ok(getFamilyGroupPendingRooms().length === 0, "Pending-Rooms: leer ohne Wartendes");
  addFamilyGroupPending("room-A-C", g);
  ok(getFamilyGroupPendingRooms().includes("room-A-C"), "Pending-Rooms: findet Room mit wartender Familie");
  removeFamilyGroupPending("room-A-C", g);
  ok(!getFamilyGroupPendingRooms().includes("room-A-C"), "Pending-Rooms: Room fällt nach Zustellung weg");
}

console.log(failed === 0 ? "\nfamily-group smoke: ALLE BESTANDEN" : `\nfamily-group smoke: ${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
