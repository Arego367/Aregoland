// Lebenszeichen im Haus („zuletzt hier", Deckblatt 903).
//
// Aras' Entscheidung: Nicht „lebt das Konto noch" (das bräuchte den Server und
// verriete ihm, wer in welchem Haus ist), sondern „ist der hier aktiv". Jedes
// Mitglied stempelt beim Öffnen seinen eigenen Roster-Eintrag; der Gründer
// sieht in der Mitglieder-Liste, wer seit Monaten nicht mehr da war.
//
// Abgesichert:
//   • buildSyncPayload trägt `lastSeen` im Roster mit (und nur, wenn gesetzt).
//   • mergeSpaceRoster mergt `lastSeen` MONOTON und unabhängig vom
//     `updatedAt`-LWW — in BEIDEN Richtungen:
//       – eingehender Stand gewinnt den LWW, hat aber kein/älteres Lebenszeichen
//         → der lokale Stempel überlebt (sonst drehte ein Rollenwechsel von
//         einem Alt-Gerät die Anzeige zurück);
//       – lokaler Stand gewinnt den LWW, eingehend ist das Lebenszeichen neuer
//         → der eingehende gewinnt.
//   • Zukunfts-Stempel werden gekappt: ein `lastSeen` im Jahr 9999 wäre bei
//     einem monotonen Merge nie wieder einzuholen und hielte das Mitglied für
//     immer „aktiv".
//   • Alt-Sender-Pfad (Payload OHNE removedMembers): die Voll-Ersetzung darf das
//     lokale Lebenszeichen nicht löschen — ein einziges Alt-Gerät im Haus ließe
//     sonst alle Mitglieder dauerhaft verwaist aussehen.
//   • applyIncomingMemberSeen nimmt NUR das Lebenszeichen der authentifizierten
//     Absender-ID an (kein Fremd-Stempel), setzt monoton, und legt NIE ein
//     Mitglied an (ein Fremder kann sich nicht in den Roster schreiben).
//   • markSpaceVisited stempelt beim Öffnen, hält den 6h-Takt ein und rührt die
//     Space-Version NICHT an (kein Voll-Sync, kein Probe — Fan-Out, Card 6.23).
//   • daysSinceLastSeen: kein Stempel → null („unbekannt"), NICHT 0/„inaktiv".
//
// Läuft als:  npx tsx tests/space-member-seen.smoke.mjs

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

// Netz stilllegen. Der Versandweg selbst ist hier NICHT der Prüfgegenstand —
// das ist der E2E-Envelope, den alle Haus-Nachrichten teilen (und der ohne
// libsignal-Session hier ohnehin fail-closed abbricht, bevor ein fetch fliegt).
// Geprüft wird, WEN `markSpaceVisited` adressiert: genau den Gründer, sonst
// niemanden. Dafür gibt die Funktion ihre Entscheidung zurück.
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });

const { buildSyncPayload, mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");
const {
  markSpaceVisited,
  applyIncomingMemberSeen,
  daysSinceLastSeen,
  MEMBER_SEEN_REFRESH_MS,
} = await import("../src/app/lib/space-member-seen.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const FOUNDER = "founder@aregoland";
const MEMBER = "member@aregoland";
const OTHER = "other@aregoland";
const SPACE_ID = "space-903";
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

function seedStorage(space, identityId) {
  store.clear();
  localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
  if (identityId) {
    localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: identityId, displayName: "Ich" }));
  }
}

function storedMember(deviceId) {
  const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
  return (spaces[0]?.members ?? []).find((m) => m.deviceId === deviceId);
}

// ── 1. buildSyncPayload trägt das Lebenszeichen mit ─────────────────────────

{
  const seen = iso(NOW - 3 * DAY);
  const space = makeSpace();
  space.members[1].lastSeen = seen;
  seedStorage(space, FOUNDER);

  const payload = buildSyncPayload(space, MEMBER);
  const wire = payload.members.find((m) => m.deviceId === MEMBER);
  ok(wire?.lastSeen === seen, "buildSyncPayload: `lastSeen` reist im Roster mit");
  const wireFounder = payload.members.find((m) => m.deviceId === FOUNDER);
  ok(wireFounder && !("lastSeen" in wireFounder), "buildSyncPayload: ohne Stempel kein leeres Feld auf der Leitung");
}

// ── 2. Monotoner Merge, unabhängig vom updatedAt-LWW ────────────────────────

{
  // Eingehend gewinnt den LWW (frisches `updatedAt` durch Rollenwechsel), kennt
  // das Lebenszeichen aber nicht → der lokale Stempel muss überleben.
  const localSeen = iso(NOW - 2 * DAY);
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - 10 * DAY), lastSeen: localSeen }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "guest", roles: ["guest"], joinedAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - 1 * DAY) }],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, OTHER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  ok(m?.lastSeen === localSeen, "Merge: eingehender LWW-Sieger ohne Lebenszeichen löscht den lokalen Stempel nicht");
  ok(m?.role === "guest", "Merge: der `updatedAt`-LWW selbst bleibt unangetastet (Rolle wechselt)");
}

{
  // Lokal gewinnt den LWW, eingehend ist das Lebenszeichen NEUER → es gewinnt.
  const incomingSeen = iso(NOW - 1 * DAY);
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - 1 * DAY), lastSeen: iso(NOW - 40 * DAY) }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - 10 * DAY), lastSeen: incomingSeen }],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, OTHER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  ok(m?.lastSeen === incomingSeen, "Merge: neueres eingehendes Lebenszeichen gewinnt, auch wenn der LWW lokal bleibt");
}

{
  // Älteres eingehendes Lebenszeichen darf die Anzeige nie zurückdrehen.
  const localSeen = iso(NOW - 1 * DAY);
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - 5 * DAY), lastSeen: localSeen }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - 1 * DAY), lastSeen: iso(NOW - 200 * DAY) }],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, OTHER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  ok(m?.lastSeen === localSeen, "Merge: älteres eingehendes Lebenszeichen verliert (monoton)");
}

{
  // Zukunfts-Stempel kappen: sonst nie wieder einzuholen.
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), lastSeen: iso(NOW - 5 * DAY) }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), lastSeen: "9999-01-01T00:00:00.000Z" }],
    removedMembers: [],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, OTHER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  const ts = Date.parse(m?.lastSeen ?? "");
  ok(ts > 0 && ts <= Date.now() + 10 * 60 * 1000, "Merge: Ewigkeits-Stempel wird auf jetzt gekappt");
}

{
  // Alt-Sender-Pfad (kein `removedMembers`-Feld): Voll-Ersetzung, aber das
  // Lebenszeichen bleibt.
  const localSeen = iso(NOW - 7 * DAY);
  const local = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY), lastSeen: localSeen }],
    removedMembers: [],
  };
  const incoming = {
    members: [{ deviceId: MEMBER, displayName: "Mitglied", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 300 * DAY) }],
  };
  const merged = mergeSpaceRoster(local, incoming, FOUNDER, OTHER);
  const m = merged.members.find((x) => x.deviceId === MEMBER);
  ok(m?.lastSeen === localSeen, "Alt-Sender-Pfad: die Voll-Ersetzung löscht das Lebenszeichen nicht");
}

// ── 3. Empfang: nur das eigene Lebenszeichen ────────────────────────────────

{
  seedStorage(makeSpace(), FOUNDER);
  const stamp = iso(NOW - 1 * DAY);

  // Fremd-Stempel: die Gründerin ist ein echtes Mitglied und behauptet, MEMBER
  // sei aktiv. Verworfen — und zwar GANZ: sie darf sich dabei auch nicht selbst
  // gestempelt bekommen, sonst wäre ein untergeschobenes `device_id` ein
  // stiller Weg, Stempel zu erzeugen, die niemand angefordert hat.
  applyIncomingMemberSeen({ kind: "space-member-seen", space_id: SPACE_ID, device_id: MEMBER, last_seen: stamp }, FOUNDER);
  ok(storedMember(MEMBER)?.lastSeen === undefined, "Empfang: fremdes Lebenszeichen wird verworfen (Absender ≠ device_id)");
  ok(storedMember(FOUNDER)?.lastSeen === undefined, "Empfang: der Absender bekommt dabei auch keinen Ersatz-Stempel");

  // Absender ohne Roster-Eintrag: kein Angriffsweg über eine bekannte Haus-ID.
  applyIncomingMemberSeen({ kind: "space-member-seen", space_id: SPACE_ID, device_id: MEMBER, last_seen: stamp }, OTHER);
  ok(storedMember(MEMBER)?.lastSeen === undefined, "Empfang: Nicht-Mitglied kann keinen fremden Stempel setzen");

  // Eigener Stempel des authentifizierten Absenders → übernommen.
  applyIncomingMemberSeen({ kind: "space-member-seen", space_id: SPACE_ID, device_id: MEMBER, last_seen: stamp }, MEMBER);
  ok(storedMember(MEMBER)?.lastSeen === stamp, "Empfang: eigenes Lebenszeichen wird übernommen");

  // Älterer Nachzügler dreht nichts zurück.
  applyIncomingMemberSeen({ kind: "space-member-seen", space_id: SPACE_ID, device_id: MEMBER, last_seen: iso(NOW - 90 * DAY) }, MEMBER);
  ok(storedMember(MEMBER)?.lastSeen === stamp, "Empfang: älterer Nachzügler dreht den Stempel nicht zurück");

  // Nicht-Mitglied kann sich nicht in den Roster schreiben.
  applyIncomingMemberSeen({ kind: "space-member-seen", space_id: SPACE_ID, device_id: OTHER, last_seen: stamp }, OTHER);
  ok(storedMember(OTHER) === undefined, "Empfang: ein Lebenszeichen legt NIE ein Mitglied an");
}

// ── 4. Senden: Stempel beim Öffnen, Takt, keine Version-Änderung ────────────

{
  seedStorage(makeSpace(), MEMBER);
  localStorage.setItem("aregoland_space_versions", JSON.stringify({ [SPACE_ID]: { version: 7, lastChangedBy: FOUNDER, lastChangedRole: "founder", lastChangedAt: iso(NOW - 20 * DAY) } }));
  const versionsBefore = localStorage.getItem("aregoland_space_versions");

  const r1 = markSpaceVisited(SPACE_ID);
  const first = storedMember(MEMBER)?.lastSeen;
  ok(!!first && Date.now() - Date.parse(first) < 60_000, "Öffnen: eigener Roster-Eintrag wird gestempelt");
  ok(r1.stamped === true && r1.announcedTo === FOUNDER, "Öffnen: EIN Empfänger — der Gründer, nicht alle Mitglieder (Fan-Out)");
  ok(localStorage.getItem("aregoland_space_versions") === versionsBefore, "Öffnen: die Space-Version bleibt unangetastet (kein Voll-Sync)");
  ok(storedMember(FOUNDER)?.lastSeen === undefined, "Öffnen: fremde Einträge werden nicht angefasst");

  // Zweites Öffnen innerhalb des Takts: nichts passiert.
  const r2 = markSpaceVisited(SPACE_ID);
  ok(storedMember(MEMBER)?.lastSeen === first, "Takt: zweites Öffnen im 6h-Fenster stempelt nicht neu");
  ok(r2.stamped === false && r2.announcedTo === null, "Takt: zweites Öffnen im 6h-Fenster sendet nicht erneut");

  // Stempel künstlich altern lassen → nächstes Öffnen stempelt wieder.
  const aged = JSON.parse(localStorage.getItem("aregoland_spaces"));
  const agedStamp = iso(Date.now() - MEMBER_SEEN_REFRESH_MS - 60_000);
  aged[0].members.find((m) => m.deviceId === MEMBER).lastSeen = agedStamp;
  localStorage.setItem("aregoland_spaces", JSON.stringify(aged));
  const r3 = markSpaceVisited(SPACE_ID);
  ok(storedMember(MEMBER)?.lastSeen !== agedStamp, "Takt: nach Ablauf des Fensters wird wieder gestempelt");
  ok(r3.stamped === true && r3.announcedTo === FOUNDER, "Takt: nach Ablauf des Fensters wird wieder gesendet");
}

{
  // Der Gründer stempelt sich selbst, sendet aber nichts — sein Stempel reist
  // mit dem Heartbeat-Sync mit, den er ohnehin an alle schickt.
  seedStorage(makeSpace(), FOUNDER);
  const r = markSpaceVisited(SPACE_ID);
  ok(!!storedMember(FOUNDER)?.lastSeen && r.stamped === true, "Gründer: stempelt sich selbst");
  ok(r.announcedTo === null, "Gründer: schickt sich das Lebenszeichen nicht selbst");
}

{
  // Nicht-Mitglied (Haus bekannt, aber kein Roster-Eintrag) stempelt nichts.
  seedStorage(makeSpace(), OTHER);
  const r = markSpaceVisited(SPACE_ID);
  const spaces = JSON.parse(localStorage.getItem("aregoland_spaces"));
  ok(spaces[0].members.length === 2 && !r.stamped && r.announcedTo === null, "Nicht-Mitglied: kein Stempel, kein Versand");
}

{
  // 2945: a send that failed (here: no libsignal session to the founder) must
  // not leave the fresh stamp standing — otherwise the next opening reads
  // „sent" for a whole refresh window although the founder never got it.
  seedStorage(makeSpace(), MEMBER);
  const r = markSpaceVisited(SPACE_ID);
  ok(r.stamped === true && r.sent instanceof Promise, "retry: the send result is handed back");
  const delivered = await r.sent;
  ok(delivered === false, "retry: without a session the send reports failure");
  ok(storedMember(MEMBER)?.lastSeen === undefined, "retry: the failed stamp is rolled back");
  const again = markSpaceVisited(SPACE_ID);
  ok(again.stamped === true && again.announcedTo === FOUNDER, "retry: the next opening sends again");
  // A newer write in between wins over the roll-back.
  const spaces = JSON.parse(localStorage.getItem("aregoland_spaces"));
  const newer = iso(Date.now() + 1000);
  spaces[0].members.find((m) => m.deviceId === MEMBER).lastSeen = newer;
  localStorage.setItem("aregoland_spaces", JSON.stringify(spaces));
  await again.sent;
  ok(storedMember(MEMBER)?.lastSeen === newer, "retry: a newer stamp written meanwhile is not rolled back");
}

// ── 5. „unbekannt" ist nicht „inaktiv" ─────────────────────────────────────

{
  ok(daysSinceLastSeen({}) === null, "daysSinceLastSeen: ohne Stempel `null` (unbekannt), nicht 0");
  ok(daysSinceLastSeen({ lastSeen: "kaputt" }) === null, "daysSinceLastSeen: unparsbarer Stempel zählt als unbekannt");
  ok(daysSinceLastSeen({ lastSeen: iso(NOW - 65 * DAY) }, NOW) === 65, "daysSinceLastSeen: rechnet in ganzen Tagen");
  ok(daysSinceLastSeen({ lastSeen: iso(NOW + 60_000) }, NOW) === 0, "daysSinceLastSeen: minimal voraus­eilende Uhr ergibt 0, nie negativ");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
