// Die öffentliche Kennung im Haus — AL-ID statt Geräte-ID (Deckblatt 1101a).
//
// Aras (1088h): „Geräte-ID wurde aus AL-ID geändert, dem sollte keiner sehen."
// In der Mitgliederliste stand bisher `member.deviceId`; sichtbar sein darf nur
// die AL-ID. Die muss dafür erst in den Roster kommen — und zwar P2P: den
// Server zu fragen „welche AL-ID hat diese Geräte-ID?" verriete ihm, wer sich
// für wen interessiert (S2).
//
// Abgesichert:
//   • buildSyncPayload trägt `alId`/`alIdAt` mit — und NUR als Paar (ohne
//     Stempel gäbe es keinen LWW-Anker und ein Alt-Stand gewönne beliebig).
//   • mergeSpaceRoster mergt die Kennung nach EIGENEM Stempel, unabhängig vom
//     `updatedAt`-LWW, in beiden Richtungen:
//       – eingehender Stand gewinnt den LWW, kennt die Kennung aber nicht
//         → die lokale überlebt (sonst räumte ein Rollenwechsel von einem
//         Alt-Gerät die Kennungen des ganzen Hauses ab);
//       – lokaler Stand gewinnt den LWW, eingehend ist die Kennung neuer
//         → die eingehende gewinnt (AL-ID-Wechsel kommt an).
//   • Zukunfts-Stempel werden gekappt — sonst wäre eine gefälschte Kennung bei
//     einem Stempel im Jahr 9999 nie wieder zu überstimmen.
//   • Eine unförmige/überlange „AL-ID" fliegt raus, auch beim ERSTBEITRITT
//     (Mitglied lokal noch unbekannt → wandert unverglichen ein).
//   • Alt-Sender-Pfad (Payload OHNE removedMembers): die Voll-Ersetzung darf die
//     lokale Kennung nicht löschen.
//   • applyIncomingMemberAlId nimmt NUR die Kennung der authentifizierten
//     Absender-ID an (kein Fremd-Eintrag), setzt per LWW, und legt NIE ein
//     Mitglied an (ein Fremder kann sich nicht in den Roster schreiben).
//   • publishSpaceAlId stempelt beim Öffnen, schickt an den Gründer, und tut
//     beim zweiten Mal NICHTS mehr (kein Dauer-Verkehr).
//   • memberNameInfo zeigt die Kennung als lesbaren Namen, wenn sonst nichts
//     bekannt ist — und NIE die Geräte-ID.
//
// Läuft als:  npx tsx tests/space-member-al-id.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Netz stilllegen — geprüft wird, WEN `publishSpaceAlId` adressiert (das gibt
// die Funktion zurück), nicht der E2E-Envelope selbst.
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });

const { buildSyncPayload, mergeSpaceRoster, memberNameInfo } = await import("../src/app/lib/spaces-domain.ts");
const { publishSpaceAlId, applyIncomingMemberAlId } = await import("../src/app/lib/space-member-al-id.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const FOUNDER = "founder@aregoland";
const MEMBER = "member@aregoland";
const OTHER = "other@aregoland";
const SPACE_ID = "space-1101";
const DAY = 24 * 60 * 60 * 1000;

const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.now();

function makeSpace(overrides = {}) {
  return {
    id: SPACE_ID,
    name: "Testhaus",
    description: "",
    template: "family",
    color: "blue",
    founderId: FOUNDER,
    createdAt: iso(NOW - 400 * DAY),
    members: [
      { deviceId: FOUNDER, displayName: "Gründerin", role: "founder", roles: ["founder"], joinedAt: iso(NOW - 400 * DAY) },
      { deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY) },
    ],
    removedMembers: [],
    channels: [],
    rooms: [],
    posts: [],
    reports: [],
    tags: [],
    visibility: "private",
    ...overrides,
  };
}

function seedStorage(space, identityId, alId) {
  store.clear();
  localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
  if (identityId) {
    localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: identityId, displayName: "Ich" }));
  }
  if (alId) localStorage.setItem("aregoland_al_id", alId);
}

function storedMember(deviceId) {
  const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
  return (spaces[0]?.members ?? []).find((m) => m.deviceId === deviceId);
}

// ── 1. buildSyncPayload trägt die Kennung mit — nur als Paar ────────────────

console.log("\n── buildSyncPayload ──");
{
  const stamp = iso(NOW - 3 * DAY);
  const space = makeSpace();
  space.members[1].alId = "AL-10042";
  space.members[1].alIdAt = stamp;
  seedStorage(space, FOUNDER);

  const payload = buildSyncPayload(space, MEMBER);
  const wire = payload.members.find((m) => m.deviceId === MEMBER);
  ok(wire?.alId === "AL-10042" && wire?.alIdAt === stamp, "`alId`/`alIdAt` reisen im Roster mit");
  const wireFounder = payload.members.find((m) => m.deviceId === FOUNDER);
  ok(wireFounder && !("alId" in wireFounder), "ohne Kennung steht das Feld gar nicht im Payload");
}

{
  // Kennung ohne Stempel: kein LWW-Anker → gehört nicht auf die Leitung.
  const space = makeSpace();
  space.members[1].alId = "AL-10042";
  seedStorage(space, FOUNDER);
  const wire = buildSyncPayload(space, MEMBER).members.find((m) => m.deviceId === MEMBER);
  ok(wire && !("alId" in wire), "Kennung ohne Stempel reist NICHT mit (kein LWW-Anker)");
}

// ── 2. Merge: eigener Stempel, unabhängig vom updatedAt-LWW ─────────────────

console.log("\n── mergeSpaceRoster ──");
{
  // Eingehender Stand gewinnt den LWW, kennt die Kennung aber nicht.
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "guest", updatedAt: iso(NOW - 10 * DAY), alId: "AL-10042", alIdAt: iso(NOW - 5 * DAY) }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", updatedAt: iso(NOW - 1 * DAY) }],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, FOUNDER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  ok(m?.role === "admin", "der jüngere Stand gewinnt Rolle/Name wie bisher");
  ok(m?.alId === "AL-10042", "…die lokale Kennung überlebt trotzdem (Alt-Gerät räumt sie nicht ab)");
}

{
  // Lokaler Stand gewinnt den LWW, eingehend ist die Kennung neuer (Wechsel).
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", updatedAt: iso(NOW - 1 * DAY), alId: "AL-10042", alIdAt: iso(NOW - 5 * DAY) }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "guest", updatedAt: iso(NOW - 10 * DAY), alId: "AL-PULA", alIdAt: iso(NOW - 1 * DAY) }],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, FOUNDER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  ok(m?.role === "admin", "der ältere eingehende Stand verliert Rolle/Name wie bisher");
  ok(m?.alId === "AL-PULA", "…die neuere Kennung gewinnt trotzdem (AL-ID-Wechsel kommt an)");
}

{
  // Zukunfts-Stempel: gekappt, sonst nie wieder zu überstimmen.
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", updatedAt: iso(NOW - 1 * DAY), alId: "AL-10042", alIdAt: iso(NOW - 1 * DAY) }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", updatedAt: iso(NOW - 1 * DAY), alId: "AL-FAKE", alIdAt: "9999-01-01T00:00:00.000Z" }],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, FOUNDER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  ok(m?.alIdAt !== "9999-01-01T00:00:00.000Z", "Ewigkeits-Stempel wird auf jetzt gekappt");
  ok(Date.parse(m?.alIdAt ?? 0) <= Date.now() + 5 * 60 * 1000, "…und liegt damit im überstimmbaren Bereich");
}

{
  // Unförmige Kennung beim ERSTBEITRITT (lokal unbekannt → kein LWW-Vergleich).
  const local = { members: [{ deviceId: FOUNDER, displayName: "Gründerin", role: "founder", updatedAt: iso(NOW - 1 * DAY) }], removedMembers: [] };
  const incoming = {
    members: [
      { deviceId: FOUNDER, displayName: "Gründerin", role: "founder", updatedAt: iso(NOW - 1 * DAY) },
      { deviceId: OTHER, displayName: "Neu", role: "guest", updatedAt: iso(NOW), alId: "X".repeat(5000), alIdAt: iso(NOW) },
    ],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, FOUNDER);
  const m = merged.members.find((x) => x.deviceId === OTHER);
  ok(m && !m.alId, "ueberlange Kennung fliegt auch beim Erstbeitritt raus");
}

{
  // Alt-Sender ohne removedMembers → Voll-Ersetzung. Kennung muss überleben.
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", updatedAt: iso(NOW - 5 * DAY), alId: "AL-10042", alIdAt: iso(NOW - 5 * DAY) }],
    removedMembers: [],
  };
  const incoming = { members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", updatedAt: iso(NOW - 1 * DAY) }] };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, FOUNDER);
  ok(merged.members.find((x) => x.deviceId === MEMBER)?.alId === "AL-10042",
    "Alt-Sender-Voll-Ersetzung löscht die Kennung nicht");
}

// ── 3. Empfang: nur die eigene Kennung, nie ein neues Mitglied ──────────────

console.log("\n── applyIncomingMemberAlId ──");
{
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  applyIncomingMemberAlId(
    { kind: "space-member-al-id", space_id: SPACE_ID, device_id: MEMBER, al_id: "AL-10042", al_id_at: iso(NOW) },
    MEMBER,
  );
  ok(storedMember(MEMBER)?.alId === "AL-10042", "die Kennung des authentifizierten Absenders wird übernommen");
}

{
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  // Absender MEMBER behauptet, das sei die Kennung von OTHER.
  applyIncomingMemberAlId(
    { kind: "space-member-al-id", space_id: SPACE_ID, device_id: OTHER, al_id: "AL-FREMD", al_id_at: iso(NOW) },
    MEMBER,
  );
  ok(!storedMember(MEMBER)?.alId, "eine Kennung für einen FREMDEN wird verworfen");
}

{
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  applyIncomingMemberAlId(
    { kind: "space-member-al-id", space_id: SPACE_ID, device_id: OTHER, al_id: "AL-FREMD", al_id_at: iso(NOW) },
    OTHER,
  );
  ok(!storedMember(OTHER), "ein Nicht-Mitglied schreibt sich damit NICHT in den Roster");
}

{
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  applyIncomingMemberAlId(
    { kind: "space-member-al-id", space_id: SPACE_ID, device_id: MEMBER, al_id: "AL-NEU", al_id_at: iso(NOW) },
    MEMBER,
  );
  applyIncomingMemberAlId(
    { kind: "space-member-al-id", space_id: SPACE_ID, device_id: MEMBER, al_id: "AL-ALT", al_id_at: iso(NOW - 10 * DAY) },
    MEMBER,
  );
  ok(storedMember(MEMBER)?.alId === "AL-NEU", "ein ÄLTERER Stempel überschreibt die Kennung nicht");
}

// ── 4. Veröffentlichen beim Öffnen ──────────────────────────────────────────

console.log("\n── publishSpaceAlId ──");
{
  seedStorage(makeSpace(), MEMBER, "AL-10042");
  const res = publishSpaceAlId(SPACE_ID);
  ok(res.stamped === true, "beim Öffnen wird der eigene Eintrag gestempelt");
  ok(res.announcedTo === FOUNDER, "…und genau der Gründer bekommt die Meldung");
  ok(storedMember(MEMBER)?.alId === "AL-10042", "…die eigene Kennung steht im Roster");

  const again = publishSpaceAlId(SPACE_ID);
  ok(again.stamped === false && again.announcedTo === null, "zweites Öffnen erzeugt KEINEN Verkehr mehr");
}

{
  // AL-ID gewechselt → wird gemeldet, ohne Takt-Wartezeit.
  seedStorage(makeSpace(), MEMBER, "AL-10042");
  publishSpaceAlId(SPACE_ID);
  localStorage.setItem("aregoland_al_id", "AL-PULA");
  const res = publishSpaceAlId(SPACE_ID);
  ok(res.stamped === true && storedMember(MEMBER)?.alId === "AL-PULA", "ein AL-ID-Wechsel wird sofort nachgezogen");
}

{
  // Der Gründer stempelt nur lokal — sein Roster fährt ohnehin an alle.
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  const res = publishSpaceAlId(SPACE_ID);
  ok(res.stamped === true && res.announcedTo === null, "der Gründer schickt sich selbst nichts");
}

{
  // Konto war nie online → keine AL-ID. Nichts stempeln, nichts senden.
  seedStorage(makeSpace(), MEMBER, null);
  const res = publishSpaceAlId(SPACE_ID);
  ok(res.stamped === false && !storedMember(MEMBER)?.alId, "ohne vergebene AL-ID passiert nichts");
}

// ── 5. Anzeige: Kennung statt Geräte-ID ─────────────────────────────────────

console.log("\n── memberNameInfo ──");
{
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  const info = memberNameInfo({ deviceId: OTHER, displayName: "", alId: "AL-10042" });
  ok(info.name === "AL-10042", "ohne bekannten Namen tritt die Kennung an seine Stelle");
  ok(info.name !== OTHER, "…und niemals die Geräte-ID");
}

{
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  const info = memberNameInfo({ deviceId: OTHER, displayName: "Echter Name", alId: "AL-10042" });
  ok(info.name === "Echter Name", "ein echter Name schlägt die Kennung");
}

{
  seedStorage(makeSpace(), FOUNDER, "AL-GRUEND");
  const info = memberNameInfo({ deviceId: OTHER, displayName: "" });
  ok(info.known === false && info.name !== OTHER, "ohne Name und ohne Kennung: Platzhalter, nie die Geräte-ID");
}

console.log(failed === 0 ? "\nAlle Prüfungen grün." : `\n${failed} Prüfung(en) FEHLGESCHLAGEN.`);
process.exit(failed === 0 ? 0 : 1);
