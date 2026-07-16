// Vertraulichkeits-Netz für den Raum-Sync-Roster: Der Mitglieder-Roster
// (inkl. Klarnamen, `displayName`) geht NUR an Empfänger, die selbst in
// `space.members` stehen. Ein Nicht-Mitglied, das die Raum-ID kennt und einen
// Sync-Request schickt, bekommt KEINE Mitgliederliste — kritisch bei
// Kinder-Räumen (Klarnamen von Kindern). Legitimer Gast-Sync (öffentliche
// Inhalte) läuft weiter: nur der Roster fehlt, die Antwort wird nicht
// unterdrückt.
//
// Abgesichert:
//   • filterMembersForRecipient: Mitglied → volle Liste; Nicht-Mitglied → [];
//     ohne recipientId → [] (fail-closed).
//   • buildSyncPayload (gemeinsamer Payload-Bauer, deckt den
//     space-version-sync-request-Responder in SpacesScreen und alle direkten
//     Sync-Sender ab): Nicht-Mitglied → members leer, kein displayName eines
//     Mitglieds irgendwo im Members-Feld; öffentliche Kanäle/Posts kommen
//     weiter an (Gast-Sicht), nicht-öffentliche nicht.
//   • Mitglied (auch Rolle guest) → voller Roster wie bisher.
//
// Roster-Merge (mergeSpaceRoster — Union + LWW + Entfernungs-Tombstones):
//   • Ein lokal bekanntes Mitglied, das im eingehenden Payload nur FEHLT,
//     bleibt erhalten (Union) — der Sender kennt den Beitritt bloß noch nicht.
//   • Eine ENTFERNUNG wirkt weiter: sie reist als expliziter Tombstone
//     (removedMembers) und entfernt das Mitglied auch dann, wenn ein alter
//     Peer-Stand es wieder anliefert. Rausgeworfen heißt keine Klarnamen mehr.
//   • Tombstone-Prüfung gegen joinedAt (Beitritts-Anker), NICHT updatedAt —
//     ein Rollenwechsel (frisches updatedAt) hebt keine Entfernung auf.
//   • Re-Join (jüngeres joinedAt) überstimmt den Tombstone.
//   • Eigene Geräte-ID + Gründer sind vor fremden Tombstones geschützt.
//   • Alt-Payloads ohne removedMembers-Feld: Voll-Ersetzung wie früher (sonst
//     würde jeder Alt-Kick unwirksam), lokale Tombstones wirken trotzdem.
//
// Läuft als:  npx tsx tests/space-sync-roster.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { buildSyncPayload, filterMembersForRecipient, mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const FOUNDER = "founder@aregoland";
const MEMBER = "kind-anna@aregoland";
const GUEST_MEMBER = "gast-mitglied@aregoland";
const STRANGER = "fremder@aregoland";

const members = [
  { deviceId: FOUNDER, displayName: "Frau Schmidt", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: MEMBER, displayName: "Anna Beispielkind", role: "guest", roles: ["schueler"], joinedAt: "2026-01-02T00:00:00.000Z" },
  { deviceId: GUEST_MEMBER, displayName: "Gast Gustav", role: "guest", roles: ["guest"], joinedAt: "2026-01-03T00:00:00.000Z" },
];

const space = {
  id: "space-test-roster",
  name: "Klasse 1A",
  description: "",
  template: "school",
  color: "from-purple-600 to-fuchsia-500",
  founderId: FOUNDER,
  members,
  channels: [
    { id: "ch-pub", spaceId: "space-test-roster", name: "Vorraum", isGlobal: false, readRoles: [], writeRoles: [], public: true, createdAt: "2026-01-01T00:00:00.000Z" },
    { id: "ch-int", spaceId: "space-test-roster", name: "Intern", isGlobal: false, readRoles: ["schueler"], writeRoles: ["schueler"], public: false, createdAt: "2026-01-01T00:00:00.000Z" },
  ],
  posts: [
    { id: "p-pub", title: "Öffentlich", public: true, createdAt: "2026-01-05T00:00:00.000Z" },
    { id: "p-int", title: "Nur intern", public: false, readRoles: ["schueler"], createdAt: "2026-01-05T00:00:00.000Z" },
  ],
  rooms: [],
  customRoles: [],
  tags: [],
  visibility: "public",
};

// ── 1) filterMembersForRecipient ─────────────────────────────────────────────
console.log("\n── filterMembersForRecipient ──");
ok(filterMembersForRecipient(members, MEMBER).length === 3, "Mitglied → volle Liste");
ok(filterMembersForRecipient(members, GUEST_MEMBER).length === 3, "Gast-MITGLIED (in members) → volle Liste");
ok(filterMembersForRecipient(members, STRANGER).length === 0, "Nicht-Mitglied → leere Liste");
ok(filterMembersForRecipient(members, undefined).length === 0, "ohne recipientId → leere Liste (fail-closed)");
ok(filterMembersForRecipient(undefined, MEMBER).length === 0, "ohne members → leere Liste");

// ── 2) buildSyncPayload an ein Mitglied: Roster wie bisher ───────────────────
console.log("\n── buildSyncPayload → Mitglied ──");
{
  const payload = buildSyncPayload(space, MEMBER);
  ok(payload.members.length === 3, "Mitglied bekommt vollen Roster");
  ok(payload.members.some((m) => m.displayName === "Anna Beispielkind"), "Klarnamen im Roster enthalten");
  ok(payload.channels.some((ch) => ch.id === "ch-int"), "Mitglied (Rolle schueler) sieht internen Kanal");
}

// ── 3) buildSyncPayload an ein Nicht-Mitglied: KEIN Roster, Gast-Sicht bleibt ─
console.log("\n── buildSyncPayload → Nicht-Mitglied ──");
{
  const payload = buildSyncPayload(space, STRANGER);
  ok(Array.isArray(payload.members) && payload.members.length === 0, "Nicht-Mitglied bekommt LEEREN Roster");
  ok(JSON.stringify(payload.members).includes("Anna Beispielkind") === false, "kein Kinder-Klarname im Members-Feld");
  // Legitimer Gast-Sync läuft weiter: Antwort nicht unterdrückt, Öffentliches da.
  ok(payload.space_id === space.id && payload.name === "Klasse 1A", "Antwort selbst bleibt erhalten (Gast-Sync funktioniert)");
  ok(payload.channels.some((ch) => ch.id === "ch-pub"), "öffentlicher Kanal kommt weiter an");
  ok(!payload.channels.some((ch) => ch.id === "ch-int"), "interner Kanal bleibt draußen (Gast-Filter)");
  ok((payload.posts ?? []).some((p) => p.id === "p-pub"), "öffentlicher Beitrag kommt weiter an");
  ok(!(payload.posts ?? []).some((p) => p.id === "p-int"), "interner Beitrag bleibt draußen (Gast-Filter)");
}

// ── 4) mergeSpaceRoster: Teilmengen-Sync verliert keine Mitglieder mehr ──────
console.log("\n── mergeSpaceRoster: fehlendes ≠ entferntes Mitglied ──");
const T = (min) => new Date(Date.now() + min * 60_000).toISOString();
const MUTTER = { deviceId: FOUNDER, displayName: "Frau Schmidt", role: "founder", roles: ["founder"], joinedAt: T(-600) };
const ANNA = { deviceId: MEMBER, displayName: "Anna Beispielkind", role: "guest", roles: ["schueler"], joinedAt: T(-500), updatedAt: T(-500), rewardAwards: [{ id: "rt1:2026-07-10", points: 50, day: "2026-07-10" }] };

{
  // Der Fall aus dem Befund: lokal [Mutter, Anna(50 Punkte)], eingehend nur
  // [Mutter] — der Sender kennt Annas Beitritt noch nicht (kein Tombstone).
  const { members, removedMembers } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [MUTTER], removedMembers: [] },
  );
  ok(members.some((m) => m.deviceId === MEMBER), "unbekannter Beitritt überlebt den Teilmengen-Sync (Union)");
  ok(members.find((m) => m.deviceId === MEMBER)?.rewardAwards?.length === 1, "Belohnungs-Ledger überlebt mit");
  ok(removedMembers.length === 0, "kein Phantom-Tombstone entstanden");
}

{
  // Entfernung wirkt: gleicher Payload, aber MIT Tombstone für Anna.
  const { members, removedMembers } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] },
  );
  ok(!members.some((m) => m.deviceId === MEMBER), "Entfernung (Tombstone) wirft das Mitglied raus");
  ok(removedMembers.some((t) => t.deviceId === MEMBER), "Tombstone bleibt gegen alte Peer-Stände erhalten");
}

{
  // Wiederbelebungs-Schutz: ich habe Anna entfernt, ein alter Peer-Stand
  // liefert sie wieder an (ohne von der Entfernung zu wissen).
  const { members, removedMembers } = mergeSpaceRoster(
    { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] },
    { members: [MUTTER, ANNA], removedMembers: [] },
  );
  ok(!members.some((m) => m.deviceId === MEMBER), "alter Peer-Stand belebt den Entfernten NICHT wieder");
  ok(removedMembers.some((t) => t.deviceId === MEMBER), "Tombstone überlebt den Re-Add-Versuch");
}

{
  // Re-Join: Beitritt NACH der Entfernung (jüngerer Stempel) überstimmt.
  const rejoined = { ...ANNA, joinedAt: T(-0.5), updatedAt: T(-0.5) };
  const { members, removedMembers } = mergeSpaceRoster(
    { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] },
    { members: [MUTTER, rejoined], removedMembers: [] },
  );
  ok(members.some((m) => m.deviceId === MEMBER), "Re-Join (jüngerer Stempel) überlebt den Tombstone");
  ok(!removedMembers.some((t) => t.deviceId === MEMBER), "Re-Join räumt den Tombstone ab");
}

{
  // LWW pro Mitglied: der jüngere Rollen-Stand gewinnt, egal in welcher Richtung.
  const localFresh = { ...ANNA, roles: ["admin"], role: "admin", updatedAt: T(-1) };
  const incomingStale = { ...ANNA, roles: ["guest"], role: "guest", updatedAt: T(-10) };
  const a = mergeSpaceRoster({ members: [MUTTER, localFresh], removedMembers: [] }, { members: [MUTTER, incomingStale], removedMembers: [] });
  ok(a.members.find((m) => m.deviceId === MEMBER)?.role === "admin", "LWW: jüngerer lokaler Rollen-Stand bleibt");
  const b = mergeSpaceRoster({ members: [MUTTER, incomingStale], removedMembers: [] }, { members: [MUTTER, localFresh], removedMembers: [] });
  ok(b.members.find((m) => m.deviceId === MEMBER)?.role === "admin", "LWW: jüngerer eingehender Rollen-Stand gewinnt");
}

{
  // Leer-Guard: leerer eingehender Roster = keine Aussage — auch dessen
  // Tombstones werden ignoriert (sonst leerte ein Nicht-Mitglied-Sync den
  // Roster über Tombstones doch noch).
  const { members, removedMembers } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }, { deviceId: FOUNDER, removedAt: T(-1) }] },
  );
  ok(members.length === 2, "leerer Roster lässt den Bestand unangetastet");
  ok(removedMembers.length === 0, "Tombstones eines Leer-Roster-Syncs werden ignoriert");
}

{
  // Gründer-Guard: ein Tombstone auf den aktuellen Gründer wird verworfen.
  const { members } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [MUTTER, ANNA], removedMembers: [{ deviceId: FOUNDER, removedAt: T(-1) }] },
    FOUNDER,
  );
  ok(members.some((m) => m.deviceId === FOUNDER), "Haus verliert seinen Gründer nie durch einen Tombstone");
}

{
  // Zukunfts-Kappung: ein manipulierter Ewigkeits-Tombstone (removedAt 9999)
  // wird auf „jetzt" gekappt — ein späterer legitimer Re-Join überlebt ihn.
  // Ein Re-Join setzt joinedAt frisch (2 min voraus, unter der Skew-Toleranz).
  const rejoined = { ...ANNA, joinedAt: T(2), updatedAt: T(2) };
  const { members } = mergeSpaceRoster(
    { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: "9999-01-01T00:00:00.000Z" }] },
    { members: [MUTTER, rejoined], removedMembers: [] },
  );
  ok(members.some((m) => m.deviceId === MEMBER), "Zukunfts-Tombstone wird gekappt — Re-Join bleibt möglich");
}

// ── 4b) Re-Join-Anker ist joinedAt, NICHT updatedAt ──────────────────────────
// Kernfix: updatedAt bumpt bei jedem Rollenwechsel — würde die Tombstone-Prüfung
// an updatedAt hängen, höbe ein nebenläufiger Rollenwechsel jede Entfernung auf.
console.log("\n── mergeSpaceRoster: Rollenwechsel ≠ Re-Join ──");
{
  // D1 entfernt Anna (removedAt=t1). D2 kennt die Entfernung nicht und ändert
  // NUR Annas Rolle → frisches updatedAt=t2 > t1, aber joinedAt bleibt alt.
  const annaRoleBumped = { ...ANNA, role: "admin", roles: ["admin"], updatedAt: T(1) }; // joinedAt bleibt T(-500)
  const { members, removedMembers } = mergeSpaceRoster(
    { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] },
    { members: [MUTTER, annaRoleBumped], removedMembers: [] },
  );
  ok(!members.some((m) => m.deviceId === MEMBER), "Rollenwechsel (frisches updatedAt) hebt die Entfernung NICHT auf");
  ok(removedMembers.some((t) => t.deviceId === MEMBER), "Tombstone bleibt trotz frischem updatedAt");
}
{
  // joinedAt monoton: ein Re-Join (joinedAt=t3) überlebt, auch wenn ein
  // späterer Rollenwechsel-Sync (höheres updatedAt, aber altes joinedAt=t0)
  // ihn per LWW gewinnt — joinedAt darf nicht auf t0 zurückfallen.
  const rejoinedFresh = { ...ANNA, joinedAt: T(-0.5), updatedAt: T(-0.5) };
  const staleRoleEdit = { ...ANNA, joinedAt: T(-500), role: "admin", roles: ["admin"], updatedAt: T(0) };
  const { members } = mergeSpaceRoster(
    { members: [MUTTER, rejoinedFresh], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] },
    { members: [MUTTER, staleRoleEdit], removedMembers: [] },
  );
  ok(members.some((m) => m.deviceId === MEMBER), "joinedAt bleibt monoton (jüngster Beitritt) — Re-Join überlebt späteren Rollen-Sync");
}

// ── 4c) Self-Guard + Gründer-Guard gegen gespoofte Tombstones ────────────────
console.log("\n── mergeSpaceRoster: Self-/Gründer-Guard ──");
{
  // Ein Mit-Mitglied schickt mir einen Tombstone auf MICH selbst — ich darf
  // mich nicht aus meinem eigenen Roster werfen.
  const me = MEMBER;
  const { members, removedMembers } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [MUTTER, ANNA], removedMembers: [{ deviceId: me, removedAt: T(-1) }] },
    FOUNDER, // founderId
    me,       // selfDeviceId
  );
  ok(members.some((m) => m.deviceId === me), "Self-Tombstone wird verworfen (ich bleibe in meinem Roster)");
  ok(!removedMembers.some((t) => t.deviceId === me), "Self-Tombstone wird nicht gespeichert/propagiert");
}
{
  // Gründer-Guard greift auch, wenn selfDeviceId gesetzt ist.
  const { members } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [MUTTER, ANNA], removedMembers: [{ deviceId: FOUNDER, removedAt: T(-1) }] },
    FOUNDER,
    MEMBER,
  );
  ok(members.some((m) => m.deviceId === FOUNDER), "Gründer-Tombstone verworfen (auch mit gesetztem selfDeviceId)");
}
{
  // Lokaler founder-Rollen-Guard: der echte Gründer (role: founder im lokalen
  // Roster) ist auch dann geschützt, wenn der übergebene founderId-Param NICHT
  // auf ihn zeigt (Angreifer hat das founderId-Feld überschrieben).
  const { members } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [MUTTER, ANNA], removedMembers: [{ deviceId: FOUNDER, removedAt: T(-1) }] },
    "attacker@aregoland", // gespoofter founderId zeigt woanders hin
    MEMBER,
  );
  ok(members.some((m) => m.deviceId === FOUNDER), "lokal als Gründer geführtes Mitglied ist auch bei gespooftem founderId-Param geschützt");
}

// ── 4d) Alt-Payload: Zukunfts-Stempel wird auch ohne Tombstone-Feld gekappt ──
console.log("\n── mergeSpaceRoster: Alt-Payload-Zukunfts-Kappung ──");
{
  // Angreifer schickt (ohne removedMembers-Feld) Anna mit joinedAt weit in der
  // Zukunft — darf sie NICHT dauerhaft unentfernbar machen. Nach dem Merge
  // (Voll-Ersetzung + Kappung) wirft ein legitimer Tombstone sie wieder raus.
  const annaFuture = { ...ANNA, joinedAt: "9999-01-01T00:00:00.000Z", updatedAt: "9999-01-01T00:00:00.000Z" };
  const step1 = mergeSpaceRoster(
    { members: [MUTTER], removedMembers: [] },
    { members: [MUTTER, annaFuture] }, // Alt-Payload: kein removedMembers-Feld
  );
  const annaStored = step1.members.find((m) => m.deviceId === MEMBER);
  ok(annaStored && Date.parse(annaStored.joinedAt) <= Date.now() + 6 * 60_000, "Alt-Payload: Zukunfts-joinedAt wird auf ~jetzt gekappt");
  const step2 = mergeSpaceRoster(
    { members: step1.members, removedMembers: [] },
    { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(1) }] },
  );
  ok(!step2.members.some((m) => m.deviceId === MEMBER), "gekappter Alt-Payload-Eintrag bleibt entfernbar");
}

// ── 4e) Konvergenz: verschiedene Merge-Reihenfolgen, gleiches Ergebnis ───────
console.log("\n── mergeSpaceRoster: Konvergenz (3 Geräte) ──");
{
  // A entfernt Anna (Tombstone t1). B fügt Carl hinzu (joinedAt t2). C kennt beide nicht.
  const CARL = "carl@aregoland";
  const carl = { deviceId: CARL, displayName: "Carl", role: "guest", roles: ["guest"], joinedAt: T(-3), updatedAt: T(-3) };
  const stateA = { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] };
  const stateB = { members: [MUTTER, ANNA, carl], removedMembers: [] };
  const payA = { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] };
  const payB = { members: [MUTTER, ANNA, carl], removedMembers: [] };
  // Reihenfolge 1: C merged A dann B
  const c1 = mergeSpaceRoster(mergeSpaceRoster({ members: [MUTTER], removedMembers: [] }, payA), payB);
  // Reihenfolge 2: C merged B dann A
  const c2 = mergeSpaceRoster(mergeSpaceRoster({ members: [MUTTER], removedMembers: [] }, payB), payA);
  const sig = (r) => JSON.stringify([r.members.map((m) => m.deviceId).sort(), r.removedMembers.map((t) => t.deviceId).sort()]);
  ok(sig(c1) === sig(c2), "Merge konvergiert unabhängig von der Reihenfolge (A→B == B→A)");
  ok(!c1.members.some((m) => m.deviceId === MEMBER) && c1.members.some((m) => m.deviceId === CARL), "konvergiertes Ergebnis: Anna entfernt, Carl (unbekannter Beitritt) überlebt");
  // Idempotenz: nochmal denselben Payload
  const c1again = mergeSpaceRoster(c1, payB);
  ok(sig(c1again) === sig(c1), "Merge ist idempotent (erneuter Sync ändert die Menge nicht)");
}

// ── 5) Alt-Payloads (ohne removedMembers-Feld): Ersetzung wie früher ─────────
console.log("\n── mergeSpaceRoster: Alt-Payload-Kompatibilität ──");
{
  // Alt-Kick: die Entfernung ist nur als Abwesenheit codiert — Ersetzung
  // muss weiter gelten, sonst wird jeder Kick eines Alt-Clients unwirksam.
  const { members } = mergeSpaceRoster(
    { members: [MUTTER, ANNA], removedMembers: [] },
    { members: [MUTTER] },
  );
  ok(!members.some((m) => m.deviceId === MEMBER), "Alt-Payload (ohne Feld) ersetzt voll — Alt-Kick wirkt weiter");
}
{
  // Lokale Tombstones wirken auch gegen Alt-Re-Adds.
  const { members } = mergeSpaceRoster(
    { members: [MUTTER], removedMembers: [{ deviceId: MEMBER, removedAt: T(-1) }] },
    { members: [MUTTER, ANNA] },
  );
  ok(!members.some((m) => m.deviceId === MEMBER), "lokaler Tombstone hält den Entfernten auch gegen Alt-Payloads draußen");
}

// ── 6) buildSyncPayload trägt Stempel + Tombstones ───────────────────────────
console.log("\n── buildSyncPayload: updatedAt + removedMembers ──");
{
  const spaceWithRemoved = { ...space, members: [MUTTER, ANNA], removedMembers: [{ deviceId: "ex-mitglied@aregoland", removedAt: T(-2) }] };
  const toMember = buildSyncPayload(spaceWithRemoved, MEMBER);
  ok(toMember.members.find((m) => m.deviceId === MEMBER)?.updatedAt === ANNA.updatedAt, "updatedAt (LWW-Anker) reist im Payload mit");
  ok(Array.isArray(toMember.removedMembers) && toMember.removedMembers.length === 1, "Tombstones reisen an Mitglieder mit");
  const toStranger = buildSyncPayload(spaceWithRemoved, STRANGER);
  ok(Array.isArray(toStranger.removedMembers) && toStranger.removedMembers.length === 0, "Nicht-Mitglied bekommt keine Entfernungs-Historie (leeres Feld)");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed > 0) {
  console.error(`${failed} Prüfung(en) FEHLGESCHLAGEN`);
  process.exit(1);
}
console.log("Alle Prüfungen grün.");
