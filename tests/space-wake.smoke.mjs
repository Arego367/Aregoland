// Weck-Rufe aus einem Haus — wer wird bei GESCHLOSSENER App geweckt (Deckblatt 880).
//
// Der Haus-Modus („Alle / Nur Erwähnungen / Stumm“) konnte bis 880 nur die
// Meldungen der LAUFENDEN App gaten. Am gesperrten Handy zeigt die Meldung die
// native Hülle, ohne dass die Web-Schicht läuft, und der Weck-Ruf ist
// inhaltsfrei (kein `spaceId` — der Server darf das Haus nie erfahren): dort ist
// nichts mehr zu filtern. Also entscheidet seither der ABSENDER anhand des
// mit-synchronisierten Weck-Wunsches der Empfänger.
//
// Das ist eine Regel, die an DREI Stellen zusammenpassen muss — Auswahl beim
// Absender, Roster-Merge und Wire-Format. Läuft eine davon aus dem Tritt,
// bekommt entweder ein stumm gestelltes Haus wieder Weckrufe oder „Alle“ hört
// still auf zu wirken; beides merkt niemand, bis sich jemand beschwert.
//
// Abgesichert:
//   • „Alle“ weckt auch bei normalem Chat, der Standard nicht, „Stumm“ gar nicht
//     — auch nicht bei einer @Erwähnung.
//   • Unbekannter Wunsch zählt als Standard (Wichtiges ja, Chat nein) — eine
//     Kenntnislücke stellt niemanden ungefragt lauter.
//   • Wichtiges hat Vorfahrt vor Chat, wenn der Deckel nicht für alle reicht.
//   • Der Deckel trifft nicht immer dieselben (wandernder Startpunkt).
//   • Der Wunsch überlebt den Roster-Merge (LWW nach `wakeAt`, unabhängig vom
//     `updatedAt`-LWW) und wird von einem Alt-Client ohne das Feld nicht gelöscht.
//   • Ein Ewigkeits-Stempel wird gekappt — sonst schnitte eine Fälschung ein
//     Mitglied dauerhaft von allen Haus-Weckrufen ab.
//   • Der Wunsch reist im Sync-Payload mit (sonst wäre er nach dem nächsten Sync
//     beim Empfänger wieder weg).
//   • Ein Haus-Fan-Out verbraucht höchstens 2 der 5 Weckrufe/Minute, damit die
//     1:1-Nachricht desselben Nutzers nie im 429 verschwindet.
//
// Läuft als:  npx tsx tests/space-wake.smoke.mjs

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

const { selectSpaceWakeTargets, SPACE_WAKEUP_CAP } = await import("../src/app/lib/space-wake.ts");
const { mergeSpaceRoster, buildSyncPayload, mayWake, memberWakePref, DEFAULT_SPACE_WAKE_PREF } =
  await import("../src/app/lib/spaces-domain.ts");
const { sendWakeup, resetSpaceWakeBudgetForTests, clearMessageWakeupThrottle } =
  await import("../src/app/lib/signal/push-wakeup.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const ME = "me000000";
const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.now();

/** Mitglied mit veröffentlichtem Weck-Wunsch. */
const mem = (deviceId, wake) => ({
  deviceId,
  displayName: deviceId,
  role: "guest",
  roles: ["guest"],
  ...(wake ? { wake, wakeAt: iso(NOW - 1000) } : {}),
});

// ── 1. Die Regel selbst ──────────────────────────────────────────────────────
{
  ok(mayWake("all", "chat") === true, "„Alle“ lässt normalen Chat wecken");
  ok(mayWake("all", "important") === true, "„Alle“ lässt Wichtiges wecken");
  ok(mayWake("mentions", "chat") === false, "Standard weckt NICHT bei normalem Chat");
  ok(mayWake("mentions", "important") === true, "Standard weckt bei Wichtigem");
  ok(mayWake("muted", "important") === false, "„Stumm“ weckt auch bei Wichtigem nicht");
  ok(mayWake("muted", "chat") === false, "„Stumm“ weckt bei Chat nicht");
  ok(memberWakePref(undefined) === DEFAULT_SPACE_WAKE_PREF, "ohne Mitglied gilt der Standard");
  ok(memberWakePref({}) === DEFAULT_SPACE_WAKE_PREF, "ohne Angabe gilt der Standard");
  ok(memberWakePref({ wake: "quatsch" }) === DEFAULT_SPACE_WAKE_PREF, "Unfug fällt auf den Standard, nicht auf „Alle“");
}

// ── 2. Auswahl beim Absender ─────────────────────────────────────────────────
{
  const space = {
    id: "sp1",
    members: [mem(ME), mem("a1", "all"), mem("b2"), mem("c3", "muted"), mem("d4", "all")],
  };
  const everyone = space.members.map((m) => m.deviceId);

  const chatOnly = selectSpaceWakeTargets(space, ME, { chat: everyone }, 0);
  ok(chatOnly.length === 2 && chatOnly.includes("a1") && chatOnly.includes("d4"),
    "normaler Chat weckt genau die „Alle“-Mitglieder");
  ok(!chatOnly.includes("b2"), "Standard-Mitglied wird von Chat nicht geweckt");
  ok(!chatOnly.includes("c3"), "„Stumm“-Mitglied wird von Chat nicht geweckt");
  ok(!chatOnly.includes(ME), "sich selbst weckt niemand");

  const mention = selectSpaceWakeTargets(space, ME, { important: ["b2", "c3"] }, 0);
  ok(mention.includes("b2"), "@Erwähnung weckt ein Standard-Mitglied");
  ok(!mention.includes("c3"), "@Erwähnung weckt ein „Stumm“-Mitglied NICHT (das war der Bruch vor 880)");

  const unknown = selectSpaceWakeTargets({ id: "sp1" }, ME, { important: ["x9"], chat: ["x9"] }, 0);
  ok(unknown.length === 1 && unknown[0] === "x9", "unbekanntes Mitglied: Wichtiges ja, Chat nein");

  // Vorfahrt: 3 wichtige + 2 Chat-Ziele, Deckel 3 → nur die wichtigen.
  const many = {
    id: "sp2",
    members: ["i1", "i2", "i3", "k1", "k2"].map((d) => mem(d, "all")),
  };
  const mixed = selectSpaceWakeTargets(many, ME, { important: ["i1", "i2", "i3"], chat: ["k1", "k2"] }, 0);
  ok(mixed.length === SPACE_WAKEUP_CAP, "der Deckel hält");
  ok(mixed.every((d) => d.startsWith("i")), "Wichtiges hat Vorfahrt vor Chat");

  // Ein Empfänger in beiden Listen wird nur einmal geweckt.
  const both = selectSpaceWakeTargets(many, ME, { important: ["i1"], chat: ["i1", "k1"] }, 0);
  ok(both.filter((d) => d === "i1").length === 1, "Doppel-Nennung weckt nur einmal");
}

// ── 3. Der Deckel wandert ────────────────────────────────────────────────────
{
  const ids = ["m1", "m2", "m3", "m4", "m5", "m6"];
  const space = { id: "sp3", members: ids.map((d) => mem(d, "all")) };
  const seen = new Set();
  let cursor = 0;
  for (let round = 0; round < 2; round++) {
    const picked = selectSpaceWakeTargets(space, ME, { chat: ids }, cursor);
    picked.forEach((d) => seen.add(d));
    cursor += picked.length;
  }
  ok(seen.size === 6, `nach zwei Runden sind alle sechs drangewesen (waren: ${seen.size})`);

  const first = selectSpaceWakeTargets(space, ME, { chat: ids }, 0);
  const second = selectSpaceWakeTargets(space, ME, { chat: ids }, 3);
  ok(first.every((d) => !second.includes(d)), "die zweite Runde trifft andere als die erste");
  // Die Reihenfolge des Rosters darf den Zeiger nicht verwürfeln.
  const shuffled = { id: "sp3", members: [...space.members].reverse() };
  const sameAgain = selectSpaceWakeTargets(shuffled, ME, { chat: [...ids].reverse() }, 0);
  ok(JSON.stringify(sameAgain) === JSON.stringify(first),
    "gleiche Runde, andere Roster-Reihenfolge → gleiche Auswahl (stabile Ordnung)");
}

// ── 4. Der Wunsch überlebt den Roster-Merge ──────────────────────────────────
{
  const base = (over) => ({ deviceId: "p1", displayName: "P", role: "guest", roles: ["guest"], ...over });

  // Ein Alt-Client ohne das Feld darf die Wahl nicht löschen — auch nicht mit
  // frischerem `updatedAt` (der Roster-LWW ist davon entkoppelt).
  const kept = mergeSpaceRoster(
    { members: [base({ wake: "muted", wakeAt: iso(NOW - 5000), updatedAt: iso(NOW - 5000) })], removedMembers: [] },
    { members: [base({ updatedAt: iso(NOW) })], removedMembers: [] },
  );
  ok(kept.members[0].wake === "muted", "Alt-Client ohne das Feld löscht das „Stumm“ nicht");

  // Der jüngere `wakeAt` gewinnt — auch wenn der Eintrag sonst älter ist.
  const newer = mergeSpaceRoster(
    { members: [base({ wake: "muted", wakeAt: iso(NOW - 5000), updatedAt: iso(NOW) })], removedMembers: [] },
    { members: [base({ wake: "all", wakeAt: iso(NOW - 1000), updatedAt: iso(NOW - 9000) })], removedMembers: [] },
  );
  ok(newer.members[0].wake === "all", "der jüngere Weck-Stempel gewinnt, unabhängig vom Roster-LWW");

  // Der ältere verliert, auch mit frischerem `updatedAt`.
  const older = mergeSpaceRoster(
    { members: [base({ wake: "all", wakeAt: iso(NOW - 1000), updatedAt: iso(NOW - 9000) })], removedMembers: [] },
    { members: [base({ wake: "muted", wakeAt: iso(NOW - 5000), updatedAt: iso(NOW) })], removedMembers: [] },
  );
  ok(older.members[0].wake === "all", "ein älterer Weck-Stempel dreht die Wahl nicht zurück");

  // Ewigkeits-Stempel: gekappt, damit die nächste echte Änderung ihn schlägt.
  const forged = mergeSpaceRoster(
    { members: [base({ wake: "all", wakeAt: iso(NOW - 1000) })], removedMembers: [] },
    { members: [base({ wake: "muted", wakeAt: "9999-01-01T00:00:00.000Z" })], removedMembers: [] },
  );
  const stamp = Date.parse(forged.members[0].wakeAt);
  ok(stamp < NOW + 10 * 60 * 1000,
    `Ewigkeits-Stempel wird gekappt (steht auf ${forged.members[0].wakeAt})`);
}

// ── 5. Der Wunsch reist im Sync-Payload mit ──────────────────────────────────
{
  const space = {
    id: "sp4", name: "Haus", template: "family", founderId: ME,
    members: [
      { deviceId: ME, displayName: "Ich", role: "founder", roles: ["founder"] },
      { deviceId: "r1", displayName: "R", role: "guest", roles: ["guest"], wake: "all", wakeAt: iso(NOW - 1000) },
      { deviceId: "r2", displayName: "S", role: "guest", roles: ["guest"] },
    ],
    channels: [], posts: [], reports: [],
  };
  const payload = buildSyncPayload(space, "r1");
  const wired = payload.members.find((m) => m.deviceId === "r1");
  const plain = payload.members.find((m) => m.deviceId === "r2");
  ok(wired?.wake === "all" && !!wired?.wakeAt, "veröffentlichter Wunsch steht im Sync-Payload");
  ok(plain && !("wake" in plain), "ohne Wahl reist kein leeres Feld mit");
}

// ── 6. Haus-Kontingent: die 1:1-Nachricht behält Vorfahrt ────────────────────
{
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init?.body ?? "{}") });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  // Echter Schlüssel statt Attrappe: `sendWakeup` signiert VOR dem Senden, und
  // ein Signier-Fehler landet im selben catch wie ein Netzfehler — mit einer
  // Attrappe liefe der Test grün, ohne je etwas geprüft zu haben.
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
  );
  const jwk = await globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
  const key = { privateKeyJwk: await globalThis.crypto.subtle.exportKey("jwk", pair.privateKey) };

  resetSpaceWakeBudgetForTests();
  // Fünf Haus-Weckrufe an FÜNF verschiedene Ziele (die 20-s-Drossel greift je Ziel).
  for (const target of ["t1", "t2", "t3", "t4", "t5"]) {
    clearMessageWakeupThrottle(target);
    await sendWakeup(ME, key, target, jwk, "space");
  }
  const spaceCalls = sent.filter((c) => c.body.kind === "space").length;
  ok(spaceCalls === 2, `Haus-Weckrufe sind auf 2 pro Minute gedeckelt (waren: ${spaceCalls})`);

  // Und die Direktzustellung kommt trotzdem durch.
  sent.length = 0;
  for (const target of ["t6", "t7", "t8"]) {
    clearMessageWakeupThrottle(target);
    await sendWakeup(ME, key, target, jwk, "message");
  }
  ok(sent.length === 3, `1:1-Weckrufe laufen trotz vollem Haus-Kontingent (waren: ${sent.length})`);
  ok(sent.length > 0 && sent.every((c) => c.body.kind === "message" && !c.body.space_id && !c.body.room),
    "der Weckruf bleibt inhaltsfrei — kein Haus, kein Raum");
}

console.log(failed === 0 ? "\nAlle Prüfungen gruen." : `\n${failed} Pruefung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
