// Abschied beim Konto-Löschen (Deckblatt 903).
//
// Aras: „nicht nur am Haus, sondern auch allen Kontakten und egal was noch in
// Zukunft kommt, die sollten dann auch benachrichtigt quasi, der ist weg,
// tschüss." Darum ist der Abschied eine LISTE von Kanälen an EINER Stelle, kein
// Aufruf pro Funktion.
//
// Abgesichert — die Anmelde-Stelle:
//   • Kontakte UND Häuser sind ab Werk angemeldet (das ist der Punkt: wer eine
//     neue Sache baut, trägt sie dort ein und muss nirgends sonst dran denken).
//   • Alle Kanäle laufen, auch wenn einer wirft — ein Abschied ist Höflichkeit,
//     kein Vertrag, und darf das Löschen des eigenen Kontos nie verhindern.
//   • Ein hängender Kanal blockiert nicht ewig: nach der Kappung geht es weiter.
//     Ohne sie hielte ein einziger nicht antwortender Netz-Aufruf das Löschen
//     unbegrenzt auf, und der Nutzer sähe eine Oberfläche, die nichts mehr tut.
//   • Doppelt angemeldeter Name ersetzt, verdoppelt nicht.
//
// Abgesichert — die Haus-Seite:
//   • Der Abschied ist der vorhandene ENTFERNUNGS-TOMBSTONE, kein neuer
//     Nachrichtentyp: er reist im Roster-Merge weiter und erreicht so auch die,
//     die im Moment des Abschieds offline waren — ohne Server-Puffer.
//   • Im gesendeten Stand steht der Weggehende NICHT mehr im Roster.
//   • Häuser, in denen ich Gründer bin, werden ausgelassen: ein Tombstone auf
//     den Gründer wird beim Empfänger verworfen (ein Haus verliert seinen
//     Gründer nie per Tombstone), das Senden wäre wirkungslos.
//   • Der Abschied geht an alle übrigen Mitglieder, nie an mich selbst.
//
// Läuft als:  npx tsx tests/account-farewell.smoke.mjs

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
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });

const {
  sayFarewell,
  registerFarewellChannel,
  farewellChannelNames,
  FAREWELL_TIMEOUT_MS,
} = await import("../src/app/lib/account-farewell.ts");
const { planSpaceFarewell } = await import("../src/app/lib/space-farewell.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const ME = "me@aregoland";
const OTHER = "other@aregoland";
const THIRD = "third@aregoland";
const ctx = { myDeviceId: ME, manager: { getRoomIds: () => [], sendProfileShare: async () => true } };

// ── 1. Die Anmelde-Stelle kennt Kontakte UND Häuser ab Werk ────────────────

{
  const names = farewellChannelNames();
  ok(names.includes("contacts"), "Kontakte sind ab Werk angemeldet");
  ok(names.includes("spaces"), "Häuser sind ab Werk angemeldet");
}

// ── 2. Ein kaputter Kanal hält die anderen nicht auf ───────────────────────

{
  let heiler = 0;
  registerFarewellChannel({ name: "test-kaputt", say: async () => { throw new Error("boom"); } });
  registerFarewellChannel({ name: "test-heil", say: async () => { heiler++; } });
  const report = await sayFarewell(ctx);
  ok(heiler === 1, "Der heile Kanal läuft, obwohl ein anderer wirft");
  ok(report.failed.includes("test-kaputt"), "Der kaputte Kanal steht im Bericht");
  ok(report.done.includes("test-heil"), "Der heile Kanal steht im Bericht");
  ok(report.timedOut === false, "Ohne Hänger keine Kappung");
}

// ── 3. Doppelter Name ersetzt, verdoppelt nicht ────────────────────────────

{
  let laeufe = 0;
  registerFarewellChannel({ name: "test-doppelt", say: async () => { laeufe++; } });
  registerFarewellChannel({ name: "test-doppelt", say: async () => { laeufe += 10; } });
  const vorher = farewellChannelNames().filter(n => n === "test-doppelt").length;
  await sayFarewell(ctx);
  ok(vorher === 1, "Ein Name steht nur einmal in der Liste");
  ok(laeufe === 10, "Die zweite Anmeldung ersetzt die erste");
}

// ── 4. Ein Hänger blockiert nicht ewig ─────────────────────────────────────

{
  registerFarewellChannel({ name: "test-haenger", say: () => new Promise(() => { /* antwortet nie */ }) });
  const t0 = Date.now();
  const report = await sayFarewell(ctx);
  const dauer = Date.now() - t0;
  ok(report.timedOut === true, "Der Hänger wird als Zeitüberschreitung gemeldet");
  ok(dauer < FAREWELL_TIMEOUT_MS + 2000, `Der Abschied endet nach der Kappung (${dauer} ms), statt ewig zu warten`);
  ok(!report.done.includes("test-haenger"), "Der Hänger gilt nicht als erledigt");
  // Die anderen sind trotzdem durchgelaufen.
  ok(report.done.includes("test-heil"), "Die übrigen Kanäle laufen trotz Hänger durch");
}

// ── 5. Haus-Seite: Tombstone auf mich, ich raus, Gründer-Häuser ausgelassen ─

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();

function spaces() {
  const base = (id, founderId, memberIds) => ({
    id, name: id, description: "", template: "club", color: "c",
    founderId, createdAt: iso(NOW - 100 * 86400000),
    members: memberIds.map(deviceId => ({
      deviceId, displayName: deviceId, role: deviceId === founderId ? "founder" : "admin",
      roles: [deviceId === founderId ? "founder" : "admin"], joinedAt: iso(NOW - 100 * 86400000),
    })),
    removedMembers: [], channels: [], rooms: [], posts: [], reports: [], tags: [], visibility: "private",
  });
  return [
    base("haus-mitglied", OTHER, [OTHER, ME, THIRD]),   // ich bin Mitglied
    base("haus-gruender", ME, [ME, OTHER]),             // ich bin Gründer
    base("haus-fremd", OTHER, [OTHER, THIRD]),          // ich bin gar nicht drin
    base("haus-allein", OTHER, [ME]),                   // niemand sonst da
  ];
}

{
  const plans = planSpaceFarewell(spaces(), ME, NOW);
  const ids = plans.map(p => p.spaceId);
  ok(ids.join(",") === "haus-mitglied", "Verabschiedet wird nur, wo ich Mitglied und nicht Gründer bin");

  const plan = plans[0];
  ok(!plan.space.members.some(m => m.deviceId === ME), "Im gesendeten Stand stehe ich nicht mehr im Roster");
  const tomb = plan.space.removedMembers.find(t => t.deviceId === ME);
  ok(!!tomb, "Der Abschied ist ein Entfernungs-Tombstone (reist im Roster-Merge zu den Offline-Gebliebenen)");
  ok(!!tomb && Math.abs(Date.parse(tomb.removedAt) - NOW) < 5000, "Der Tombstone trägt den Zeitpunkt des Abschieds");
  ok(plan.recipients.sort().join(",") === [OTHER, THIRD].sort().join(","), "Der Abschied geht an alle übrigen Mitglieder");
  ok(!plan.recipients.includes(ME), "Und nie an mich selbst");
}

{
  // Der Tombstone muss beim Empfänger auch WIRKEN — sonst wäre der ganze
  // Abschied ein Papiertiger. Gegen den echten Roster-Merge geprüft.
  const { mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");
  const plan = planSpaceFarewell(spaces(), ME, NOW)[0];
  const empfaenger = spaces().find(s => s.id === "haus-mitglied");
  const merged = mergeSpaceRoster(
    { members: empfaenger.members, removedMembers: empfaenger.removedMembers },
    { members: plan.space.members, removedMembers: plan.space.removedMembers },
    empfaenger.founderId,
    OTHER,
  );
  ok(!merged.members.some(m => m.deviceId === ME), "Der Empfänger nimmt mich nach dem Abschied aus dem Roster");
  ok(merged.members.some(m => m.deviceId === THIRD), "Und lässt die übrigen Mitglieder in Ruhe");
}

{
  // Ohne Geräte-ID passiert gar nichts (Sicherheitsnetz gegen einen Aufruf vor
  // dem Anlegen der Identität).
  const plans = planSpaceFarewell(spaces(), "", NOW);
  ok(plans.length === 0, "Ohne eigene Geräte-ID wird nichts verschickt");
  const report = await sayFarewell({ ...ctx, myDeviceId: "" });
  ok(report.done.length === 0 && report.failed.length === 0, "sayFarewell ohne Geräte-ID tut nichts");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
