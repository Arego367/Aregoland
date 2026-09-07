// Inaktive Haus-Mitglieder aufräumen (Deckblatt 903).
//
// Der Gründer sieht am Lebenszeichen, wer seit Monaten nicht mehr da war, und
// räumt in EINEM Zug auf: pro Person auf Gast herabstufen oder ganz entfernen.
//
// Abgesichert:
//   • Zeitraum ist ein reiner ANSICHTS-Filter: er entscheidet, wer im Blatt
//     steht — nie, was passiert. Ohne Entscheidung ändert sich nichts.
//   • „Kein Lebenszeichen bekannt" landet in einem EIGENEN Topf und NIE im
//     Zeitraum-Filter. Sonst stünde am Tag der Einführung das ganze Haus als
//     „seit Ewigkeiten inaktiv" da und ein Klick räumte es leer.
//   • Gründer und eigenes Gerät sind unantastbar — in BEIDEN Richtungen: sie
//     werden gar nicht erst angeboten UND eine (veraltete/manipulierte)
//     Entscheidungs-Liste trifft sie trotzdem nicht. Ein Haus ohne Gründer
//     hätte niemanden mehr, der es verwalten kann.
//   • 1617: Hier stand die Erbfolge (`heirOrder`) als dritter Schutz. Sie ist
//     ersatzlos ausgebaut — ein ehemaliger Erbe ist seitdem ein Verwalter wie
//     jeder andere und steht ganz normal zur Wahl. Der Test misst das als
//     eigene Zeile, damit ein Wiedereinbau auffällt.
//   • Herabstufen setzt die ROLLEN-LISTE auf genau ['guest'], nicht nur die
//     abgeleitete Primär-Rolle: `normalizeMemberRoles` leitet `role` aus
//     `roles` ab, wer nur `role` setzt, dessen Herabstufung ist beim nächsten
//     Laden wieder weg — und der signierte Rollen-Nachweis (`memberRoleList`)
//     trüge die alte Rolle.
//   • Entfernen hinterlässt einen Tombstone, sonst holt der Union-Merge des
//     Haus-Syncs die Person zurück.
//   • `updatedAt` wird bei der Herabstufung frisch gestempelt (LWW-Anker).
//
// Läuft als:  npx tsx tests/space-member-cleanup.smoke.mjs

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

const { collectCleanupCandidates, applyMemberCleanup } = await import("../src/app/lib/space-member-cleanup.ts");
const { normalizeMemberRoles, memberRoleList, saveSpaces, loadSpaces } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();

const FOUNDER = "founder@a";
const EXHEIR = "exheir@a";   // vor 1617 in der Erbfolge, heute ein Verwalter wie jeder andere
const SELF = "self@a";
const STILL = "still@a";        // 300 Tage nichts gehört
const LAUWARM = "lauwarm@a";    // 100 Tage
const FRISCH = "frisch@a";      // gestern
const OHNE = "ohne@a";          // kein Lebenszeichen

function members() {
  return [
    { deviceId: FOUNDER, displayName: "Gründerin", role: "founder", roles: ["founder"], joinedAt: iso(NOW - 500 * DAY), lastSeen: iso(NOW - 400 * DAY) },
    { deviceId: EXHEIR, displayName: "Ehemalige Erbin", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 500 * DAY), lastSeen: iso(NOW - 400 * DAY) },
    { deviceId: SELF, displayName: "Ich", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 500 * DAY), lastSeen: iso(NOW - 400 * DAY) },
    { deviceId: STILL, displayName: "Still", role: "admin", roles: ["admin", "Lehrer"], joinedAt: iso(NOW - 500 * DAY), lastSeen: iso(NOW - 300 * DAY) },
    { deviceId: LAUWARM, displayName: "Lauwarm", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 500 * DAY), lastSeen: iso(NOW - 100 * DAY) },
    { deviceId: FRISCH, displayName: "Frisch", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 500 * DAY), lastSeen: iso(NOW - 1 * DAY) },
    { deviceId: OHNE, displayName: "Ohne", role: "admin", roles: ["admin"], joinedAt: iso(NOW - 500 * DAY) },
  ];
}

const guards = { founderId: FOUNDER, selfDeviceId: SELF };

// ── 1. Auswahl: Zeitraum filtert die Ansicht ────────────────────────────────

{
  // EXHEIR ist seit 400 Tagen still und seit 1617 nicht mehr geschützt — er
  // steht in den Zeitraum-Töpfen ganz normal mit drin, vor dem 300 Tage stillen.
  const r = collectCleanupCandidates({ members: members(), thresholdDays: 180, nowMs: NOW, ...guards });
  const ids = r.inactive.map(m => m.deviceId);
  ok(ids.join(",") === `${EXHEIR},${STILL}`, "6 Monate: nur wer wirklich so lange still war");
  ok(!ids.includes(LAUWARM) && !ids.includes(FRISCH), "6 Monate: 100 Tage und gestern fallen raus");

  const r90 = collectCleanupCandidates({ members: members(), thresholdDays: 90, nowMs: NOW, ...guards });
  ok(r90.inactive.map(m => m.deviceId).join(",") === `${EXHEIR},${STILL},${LAUWARM}`, "3 Monate: mehr Treffer, längste Stille zuerst");
}

// ── 2. „Kein Lebenszeichen" ist ein eigener Topf ────────────────────────────

{
  const r = collectCleanupCandidates({ members: members(), thresholdDays: 365, nowMs: NOW, ...guards });
  ok(r.inactive.map(m => m.deviceId).join(",") === EXHEIR, "1 Jahr: nur der 400 Tage stille (der andere ist erst 300 Tage weg)");
  ok(r.unknown.map(m => m.deviceId).join(",") === OHNE, "Ohne Stempel steht im EIGENEN Topf, nicht bei den Inaktiven");

  // Und der Topf hängt NICHT am Zeitraum — sonst würde ein kurzer Zeitraum ihn
  // verstecken bzw. ein langer ihn zu „ganz lange inaktiv" umdeuten.
  const r90 = collectCleanupCandidates({ members: members(), thresholdDays: 90, nowMs: NOW, ...guards });
  ok(r90.unknown.map(m => m.deviceId).join(",") === OHNE, "Der Topf „ohne Lebenszeichen\" ist vom Zeitraum unabhängig");
}

// ── 3. Gründer und eigenes Gerät stehen nicht zur Wahl ─────────────────────

{
  const r = collectCleanupCandidates({ members: members(), thresholdDays: 180, nowMs: NOW, ...guards });
  const listed = [...r.inactive, ...r.unknown].map(m => m.deviceId);
  ok(!listed.includes(FOUNDER), "Gründer wird nicht angeboten");
  ok(!listed.includes(SELF), "Man räumt sich nicht selbst weg");
  // 1617: Die Gegenrichtung zur ausgebauten Erbfolge. Wer früher auf der Liste
  // stand, war unantastbar; heute ist er ein Verwalter wie jeder andere. Diese
  // Zeile wird rot, wenn jemand den Erbfolge-Schutz wieder einbaut.
  ok(listed.includes(EXHEIR), "Ein ehemaliger Erbe steht ganz normal zur Wahl");
  ok(r.protectedCount === 2, "Übersprungene werden gezählt (nur die, die sonst gelistet wären)");

  // Aktive Mitglieder zählen NICHT als übersprungen — sonst meldete ein Haus
  // mit lauter aktiven Verwaltern dauernd „übersprungen".
  const aktivGuards = { founderId: FOUNDER, selfDeviceId: FRISCH };
  const r2 = collectCleanupCandidates({ members: members(), thresholdDays: 180, nowMs: NOW, ...aktivGuards });
  ok(r2.protectedCount === 1, "Ein aktives geschütztes Gerät zählt nicht als übersprungen");
}

// ── 4. Anwenden: Herabstufen setzt die ROLLEN-LISTE ─────────────────────────

{
  const res = applyMemberCleanup({
    members: members(), removedMembers: [], nowMs: NOW, ...guards,
    decisions: { [STILL]: "guest" },
  });
  const m = res.members.find(x => x.deviceId === STILL);
  ok(m?.role === "guest", "Herabstufung setzt die Primär-Rolle");
  ok(JSON.stringify(m?.roles) === '["guest"]', "Herabstufung setzt die ROLLEN-LISTE auf genau guest (Zweit-Rolle fällt weg)");
  ok(memberRoleList(m).join(",") === "guest", "Der signierte Rollen-Nachweis bekäme damit auch nur noch guest");
  ok(!!m?.updatedAt && Math.abs(Date.parse(m.updatedAt) - NOW) < 5000, "Herabstufung stempelt den LWW-Anker frisch");
  ok(res.guestIds.join(",") === STILL && res.removedIds.length === 0, "Ergebnis nennt die Herabgestuften");

  // Die entscheidende Probe: überlebt die Herabstufung ein Neuladen?
  // `normalizeMemberRoles`/`loadSpaces` leiten `role` aus `roles` ab — wer nur
  // `role` setzt, dessen Herabstufung ist beim nächsten Laden wieder weg.
  ok(normalizeMemberRoles(m).role === "guest", "Herabstufung überlebt die Rollen-Normalisierung");
  store.clear();
  saveSpaces([{ id: "s", name: "H", members: res.members, createdAt: iso(NOW), channels: [], rooms: [], posts: [], reports: [] }]);
  const wieder = loadSpaces()[0].members.find(x => x.deviceId === STILL);
  ok(wieder.role === "guest" && JSON.stringify(wieder.roles) === '["guest"]', "Herabstufung überlebt Speichern + Neuladen");
}

// ── 5. Anwenden: Entfernen hinterlässt einen Tombstone ──────────────────────

{
  const res = applyMemberCleanup({
    members: members(), removedMembers: [], nowMs: NOW, ...guards,
    decisions: { [STILL]: "remove" },
  });
  ok(!res.members.some(m => m.deviceId === STILL), "Entfernte sind aus dem Roster raus");
  const tomb = res.removedMembers.find(t => t.deviceId === STILL);
  ok(!!tomb, "Entfernung hinterlässt einen Tombstone (sonst holt der Union-Merge sie zurück)");
  ok(Math.abs(Date.parse(tomb.removedAt) - NOW) < 5000, "Tombstone trägt den Zeitpunkt");
  ok(res.removedIds.join(",") === STILL, "Ergebnis nennt die Entfernten");
}

// ── 6. Gemischt + Nichtstun ────────────────────────────────────────────────

{
  const res = applyMemberCleanup({
    members: members(), removedMembers: [], nowMs: NOW, ...guards,
    decisions: { [STILL]: "remove", [LAUWARM]: "guest", [FRISCH]: "keep" },
  });
  ok(res.removedIds.join(",") === STILL && res.guestIds.join(",") === LAUWARM, "Gemischter Zug: beides in einem Durchgang");
  const frisch = res.members.find(m => m.deviceId === FRISCH);
  ok(frisch?.role === "admin" && !frisch?.updatedAt, "„Behalten\" fasst niemanden an — auch keinen Stempel");

  const leer = applyMemberCleanup({ members: members(), removedMembers: [], nowMs: NOW, ...guards, decisions: {} });
  ok(leer.guestIds.length === 0 && leer.removedIds.length === 0 && leer.removedMembers.length === 0, "Ohne Entscheidung passiert gar nichts");
  ok(leer.members.length === members().length, "Ohne Entscheidung bleibt der Roster vollzählig");
}

// ── 7. Die Guards greifen AUCH beim Anwenden ───────────────────────────────

{
  // Eine veraltete oder manipulierte Entscheidungs-Liste darf Gründer und
  // eigenes Gerät nicht treffen — sonst räumt ein Haus seine Verwaltung weg.
  const res = applyMemberCleanup({
    members: members(), removedMembers: [], nowMs: NOW, ...guards,
    decisions: { [FOUNDER]: "remove", [SELF]: "guest" },
  });
  ok(res.members.some(m => m.deviceId === FOUNDER), "Gründer überlebt eine Entscheidung gegen ihn");
  ok(res.members.find(m => m.deviceId === SELF)?.role === "admin", "Das eigene Gerät wird nicht herabgestuft");
  ok(res.removedIds.length === 0 && res.guestIds.length === 0 && res.removedMembers.length === 0, "Gegen Geschützte entsteht auch kein Tombstone");

  // 1617, andere Richtung: gegen den ehemaligen Erben greift die Entscheidung.
  const resEx = applyMemberCleanup({
    members: members(), removedMembers: [], nowMs: NOW, ...guards,
    decisions: { [EXHEIR]: "remove" },
  });
  ok(!resEx.members.some(m => m.deviceId === EXHEIR), "Ein ehemaliger Erbe wird entfernt wie jeder andere");

  // Zweiter Anker: wer die founder-ROLLE trägt, ist auch dann geschützt, wenn
  // `founderId` (ein einzelnes, vom Sync gesetztes Feld) auf jemand anderen zeigt.
  const res2 = applyMemberCleanup({
    members: members(), removedMembers: [], nowMs: NOW,
    founderId: "irgendwer@a", selfDeviceId: SELF,
    decisions: { [FOUNDER]: "remove" },
  });
  ok(res2.members.some(m => m.deviceId === FOUNDER), "Die founder-ROLLE schützt auch bei umgebogenem founderId");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
