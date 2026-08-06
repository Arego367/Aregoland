// Rolle zuweisen im Mitglieder-Tab (Deckblatt 1004).
//
// Im Mitglieder-Tab eines Hauses steht pro Person das Auswahl-Feld „Rolle
// zuweisen". Es ist eine EINFACH-Auswahl, also heißt es Ersetzen: was dort
// gewählt wurde, IST danach die Rolle des Mitglieds (Festlegung 1004c).
//
// Abgesichert:
//   • Zuweisen setzt die ROLLEN-LISTE (`roles`), nicht nur die abgeleitete
//     `role`. `roles` ist die Wahrheit: `normalizeMemberRoles` rechnet `role`
//     bei JEDEM `loadSpaces` daraus neu aus — wer nur `role` setzt, dessen
//     Zuweisung ist beim nächsten Laden wieder weg (genau der Fehler, gegen
//     den dieser Test steht; Gegenprobe 3 spielt ihn vor).
//   • Damit trägt auch der signierte Rollen-Nachweis (863) die NEUE Rolle: er
//     wird aus `memberRoleList` gebaut. Trüge er die alte, propagierte die
//     Änderung auf kein anderes Gerät.
//   • Die Liste bleibt nie leer — ohne Rolle heißt `guest`.
//   • Dieselbe Regel gilt für die Gründer-Übergabe (`applyFounderHandover`):
//     neuer Gründer `['founder']`, alter `['admin']` — Rolle UND Liste, sonst
//     steht nach dem nächsten Laden wieder der alte Gründer da.
//   • Gefragt wird vorher (`assignNeedsConfirm`), sobald das Mitglied MEHR ALS
//     EINE Rolle trägt — dann nimmt Ersetzen ihm etwas, das der Rollen-Manager
//     bewusst vergeben hat. Der Normalfall (genau eine Rolle) läuft ohne
//     Rückfrage durch: ein einfacher Wechsel Admin → Gast soll nicht nachfragen.
//   • `rolesDroppedBySet` ist der Text dieser Rückfrage — was genau wegfällt.
//     Gemessen an der ganzen Liste, nicht an der angezeigten Primär-Rolle: sonst
//     fiele eine Zweit-Rolle genau dann lautlos weg, wenn die Anzeige gleich
//     bleibt.
//
// Läuft als:  npx tsx tests/space-role-assign.smoke.mjs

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

const { setMemberRole, rolesDroppedBySet, assignNeedsConfirm, applyFounderHandover, memberRoleList, normalizeMemberRoles, saveSpaces, loadSpaces } =
  await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ZWEI = "zwei@a";   // trägt zwei Rollen: admin + Lehrer
const EINE = "eine@a";   // trägt nur admin
const ALT = "alt@a";     // Alt-Datensatz ohne `roles` (vor 187i / von Alt-Client)
const ALT_G = "alt-gruender@a";  // Gründer vor der Übergabe
const NEU_G = "neu-gruender@a";  // Gründer nach der Übergabe

function members() {
  return [
    { deviceId: ZWEI, displayName: "Zwei", role: "admin", roles: ["admin", "Lehrer"], joinedAt: iso(NOW) },
    { deviceId: EINE, displayName: "Eine", role: "admin", roles: ["admin"], joinedAt: iso(NOW) },
    { deviceId: ALT, displayName: "Alt", role: "admin", joinedAt: iso(NOW) },
  ];
}

/** Speichern + Neuladen — genau das, was die Zuweisung überleben muss. */
function reload(list, deviceId) {
  store.clear();
  saveSpaces([{ id: "s", name: "Haus", members: list, createdAt: iso(NOW), channels: [], rooms: [], posts: [], reports: [] }]);
  return loadSpaces()[0].members.find((m) => m.deviceId === deviceId);
}

// ── 1. Zuweisen ersetzt die ROLLEN-LISTE ────────────────────────────────────

{
  const m = setMemberRole(members().find((x) => x.deviceId === ZWEI), "guest");
  ok(JSON.stringify(m.roles) === '["guest"]', "Zuweisen setzt die Rollen-Liste auf genau die gewählte Rolle");
  ok(m.role === "guest", "Die abgeleitete Primär-Rolle passt dazu");
  ok(memberRoleList(m).join(",") === "guest", "Der signierte Rollen-Nachweis bekäme die NEUE Rolle");
  ok(normalizeMemberRoles(m).role === "guest", "Die Zuweisung überlebt die Rollen-Normalisierung");
}

// ── 2. Die entscheidende Probe: überlebt sie ein Neuladen? ──────────────────

{
  const list = members().map((m) => (m.deviceId === ZWEI ? { ...setMemberRole(m, "guest"), updatedAt: iso(NOW) } : m));
  const wieder = reload(list, ZWEI);
  ok(wieder.role === "guest" && JSON.stringify(wieder.roles) === '["guest"]', "Zuweisung überlebt Speichern + Neuladen");
  ok(memberRoleList(wieder).join(",") === "guest", "Auch nach dem Neuladen trüge der Nachweis die neue Rolle");
}

// ── 3. Gegenprobe: der alte Weg (nur `role`) fällt zurück ───────────────────

{
  // Das ist der Fehler aus 1004 — hier festgenagelt, damit niemand versehentlich
  // dorthin zurückbaut: `role` allein zu setzen sieht sofort richtig aus und ist
  // beim nächsten Laden wieder weg.
  const list = members().map((m) => (m.deviceId === ZWEI ? { ...m, role: "guest", updatedAt: iso(NOW) } : m));
  const wieder = reload(list, ZWEI);
  ok(wieder.role === "admin", "Nur `role` zu setzen fällt beim Neuladen zurück (der Fehler, gegen den dieser Test steht)");
  ok(memberRoleList(wieder).join(",") === "admin,Lehrer", "…und der Rollen-Nachweis trüge weiter die alten Rollen");
}

// ── 4. Eigene Rollen und Hochstufen laufen genauso ──────────────────────────

{
  const zurLehrerin = setMemberRole(members().find((x) => x.deviceId === ZWEI), "Lehrer");
  ok(JSON.stringify(zurLehrerin.roles) === '["Lehrer"]' && zurLehrerin.role === "Lehrer", "Eigene Rolle zuweisen ersetzt ebenso");
  ok(reload([zurLehrerin], ZWEI).role === "Lehrer", "Eigene Rolle überlebt das Neuladen");

  const hoch = setMemberRole({ deviceId: EINE, displayName: "Eine", role: "guest", roles: ["guest"], joinedAt: iso(NOW) }, "admin");
  ok(JSON.stringify(hoch.roles) === '["admin"]' && reload([hoch], EINE).role === "admin", "Hochstufen läuft denselben Weg");

  const alt = setMemberRole(members().find((x) => x.deviceId === ALT), "guest");
  ok(JSON.stringify(alt.roles) === '["guest"]', "Ein Alt-Datensatz ohne `roles` bekommt die Liste sauber gesetzt");
}

// ── 5. Die Liste bleibt nie leer ────────────────────────────────────────────

{
  const leer = setMemberRole(members().find((x) => x.deviceId === EINE), "");
  ok(JSON.stringify(leer.roles) === '["guest"]' && leer.role === "guest", "Ohne Rolle heißt guest — die Liste wird nie leer");
}

// ── 6. Gefragt wird nur, wenn mehr als eine Rolle da ist ────────────────────

{
  const zwei = members().find((x) => x.deviceId === ZWEI);
  const eine = members().find((x) => x.deviceId === EINE);
  const alt = members().find((x) => x.deviceId === ALT);

  ok(assignNeedsConfirm(zwei, "guest") === true, "Zwei Rollen: es wird gefragt, bevor eine wegfällt");
  ok(assignNeedsConfirm(eine, "guest") === false, "Eine Rolle: der einfache Wechsel Admin → Gast fragt nicht");
  ok(assignNeedsConfirm(eine, "admin") === false, "Wer die Rolle schon genau so trägt, wird erst recht nicht gefragt");
  ok(assignNeedsConfirm(alt, "guest") === false, "Alt-Datensatz mit einer Rolle: keine Rückfrage");

  // Der Fall, den ein Vergleich auf die angezeigte Primär-Rolle verschluckt:
  // die Anzeige bleibt „Admin", die Zweit-Rolle fiele trotzdem weg.
  ok(assignNeedsConfirm(zwei, "admin") === true, "Gleiche Primär-Rolle, andere Liste: es wird trotzdem gefragt");

  // Und die Rückfrage nennt, was genau wegfällt.
  ok(rolesDroppedBySet(zwei, "guest").join(",") === "admin,Lehrer", "Die Rückfrage nennt beide Rollen, die wegfallen");
  ok(rolesDroppedBySet(zwei, "admin").join(",") === "Lehrer", "…und bei gleicher Primär-Rolle genau die Zweit-Rolle");
  ok(rolesDroppedBySet(alt, "guest").join(",") === "admin", "Auch ohne `roles`-Feld wird der Verlust benannt");
}

// ── 7. Gründer-Übergabe schreibt die Liste mit ──────────────────────────────

{
  // Dieselbe Bruchart auf dem Übergabe-Weg: die vier Schreibstellen (Auto-
  // Übernahme, manuelle Übergabe, Erbe nimmt an, Übernahme-Broadcast) setzten
  // nur `role`. Ergebnis nach dem Neuladen: der ALTE Gründer stand wieder als
  // Gründer da und der neue als Admin — während `founderId` schon gewechselt
  // war. Der Empfangspfad (`applyRosterRoles`) setzt beides längst so.
  const roster = [
    { deviceId: ALT_G, displayName: "Alt", role: "founder", roles: ["founder"], joinedAt: iso(NOW) },
    { deviceId: NEU_G, displayName: "Neu", role: "admin", roles: ["admin", "Lehrer"], joinedAt: iso(NOW) },
    // Zwei Rollen, damit man SIEHT, ob dieses Mitglied fälschlich angefasst wird.
    { deviceId: EINE, displayName: "Eine", role: "admin", roles: ["admin", "Hausmeister"], joinedAt: iso(NOW) },
  ];
  const nach = applyFounderHandover(roster, { newFounderId: NEU_G, oldFounderId: ALT_G, stamp: iso(NOW) });
  const neu = nach.find((m) => m.deviceId === NEU_G);
  const alt = nach.find((m) => m.deviceId === ALT_G);

  ok(JSON.stringify(neu.roles) === '["founder"]' && neu.role === "founder", "Der neue Gründer trägt Rolle UND Liste founder");
  ok(JSON.stringify(alt.roles) === '["admin"]' && alt.role === "admin", "Der alte Gründer wird auf admin herabgestuft — auch in der Liste");
  ok(neu.updatedAt === iso(NOW) && alt.updatedAt === iso(NOW), "Beide Wechsel stempeln den LWW-Anker frisch");
  ok(nach.find((m) => m.deviceId === EINE).roles.join(",") === "admin,Hausmeister", "Alle anderen bleiben unangetastet");

  // Die entscheidende Probe, wieder: das Neuladen.
  const wieder = reload(nach, NEU_G);
  const wiederAlt = loadSpaces()[0].members.find((m) => m.deviceId === ALT_G);
  ok(wieder.role === "founder", "Der neue Gründer ist auch nach dem Neuladen der Gründer");
  ok(wiederAlt.role === "admin", "Und der alte ist es nicht mehr");

  // Ohne Stempel bleibt `updatedAt` unberührt — der Broadcast-Pfad wendet einen
  // fremden Stand an und darf den LWW-Anker nicht verschieben.
  const ohne = applyFounderHandover(roster, { newFounderId: NEU_G, oldFounderId: ALT_G });
  ok(ohne.every((m) => m.updatedAt === undefined), "Ohne Stempel wird der LWW-Anker nicht angefasst");

  // Wer die Gründer-Rolle gar nicht trägt, wird nicht herabgestuft — sonst
  // machte ein falscher `oldFounderId` aus einem beliebigen Mitglied einen Admin.
  const falsch = applyFounderHandover(roster, { newFounderId: NEU_G, oldFounderId: EINE, stamp: iso(NOW) });
  ok(falsch.find((m) => m.deviceId === EINE).roles.join(",") === "admin,Hausmeister", "Ein Nicht-Gründer wird durch die Übergabe nicht angefasst");
  ok(falsch.find((m) => m.deviceId === ALT_G).roles.join(",") === "founder", "…und ein nicht genannter Gründer bleibt, was er ist");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
