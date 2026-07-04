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

const { buildSyncPayload, filterMembersForRecipient } = await import("../src/app/lib/spaces-domain.ts");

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

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log("");
if (failed > 0) {
  console.error(`${failed} Prüfung(en) FEHLGESCHLAGEN`);
  process.exit(1);
}
console.log("Alle Prüfungen grün.");
