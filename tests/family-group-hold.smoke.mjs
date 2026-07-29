// Smoke-Test für den Familien-Gruppen-Empfang mit Wartetopf (882).
//
// Hintergrund: Ein legitimer MIT-VERWALTER (zweiter Elternteil) bekam die
// Familien-Gruppe des Erstellers in realistischen Fällen NICHT. Der Nachweis
// „der Ersteller ist Mit-Verwalter eines meiner Kinder" hängt an der vom KIND
// gesendeten Verwalter-Liste (`family_round.guardianIds`). Die reist auf einer
// EIGENEN Leitung und kann NACH der Familien-Gruppe eintreffen — der Empfang
// verwarf die Gruppe dann endgültig: der Ersteller sendet sie nur beim eigenen
// App-Start / bei Kinder-Änderung erneut, der Empfänger fragt nie nach. Seit der
// Empfangs-Härtung 860b sah so ein Mit-Verwalter damit auch den Familien-Chat
// nicht mehr (leere fg-Autorität → fail-closed).
//
// Abgesichert:
//   • decideIncomingFamilyGroup (reine Entscheidung): Transport-/Ersteller-
//     Bindung, die vier Berechtigungs-Wege (eigenes Konto, mein Verwalter,
//     bewiesener Mit-Verwalter, TOFU), Entfernt-Werden nur bei NEUERER Fassung.
//   • DER 882-KERN: fehlt der Nachweis noch, wird die Gruppe nicht verworfen,
//     sondern gehalten (`hold`) — und angenommen, sobald die Runde eintrifft.
//   • Kein Wartetopf für Unbeweisbares/Fremdes (kein Fluten), Deckel, Verfall,
//     je Gruppe nur der neueste Stand.
//   • Lösch-Notiz sticht auch über den Wartetopf (keine Wiederbelebung).
//
// Läuft als:  npx tsx tests/family-group-hold.smoke.mjs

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

const { decideIncomingFamilyGroup, isAuthenticCreatorStatement } = await import("../src/app/lib/family-group-gate.ts");
const {
  holdFamilyGroup,
  dropHeldFamilyGroupUpTo,
  loadHeldFamilyGroups,
  releaseHeldFamilyGroups,
  getFamilyGroup,
  applyIncomingFamilyGroup,
  deleteFamilyGroup,
  removeFamilyGroupsFromCreator,
} = await import("../src/app/lib/family-group.ts");
const { markTombstone } = await import("../src/app/lib/device-sync-tombstones.ts");

let failed = 0;
function ok(cond, label) {
  if (cond) { console.log(`  ✓ ${label}`); }
  else { console.error(`  ✗ ${label}`); failed++; }
}
function reset() { store.clear(); }

// ── Umgebung eines Empfänger-Geräts (das, was der Handler hereinreicht) ──────
const env = {
  me: "B",
  iAmChild: false,
  guardians: [],          // getVerwalter() — nur bei Kind-Konten belegt
  myChildren: new Set(),  // isMyChild()
  rounds: {},             // getFamilyRound(childId).guardianIds
  accounts: {},           // Geräte-Kennung → Konto (für isSenderAccountBound)
};
function accountOf(id) { return env.accounts[id] ?? id; }
function bound(claimedId, deviceId) {
  if (!claimedId || !deviceId) return false;
  return accountOf(claimedId) === accountOf(deviceId);
}
/** Genau der Aufruf, den `use-p2p-handlers` macht (Erst-Empfang wie Wartetopf). */
function verdict(group, senderDeviceId, transportPeer = senderDeviceId) {
  const local = getFamilyGroup(group.id);
  return decideIncomingFamilyGroup({
    group,
    localGroup: local ? { creatorId: local.creatorId, updatedAt: local.updatedAt } : null,
    myDeviceId: env.me,
    senderDeviceId,
    transportPeer,
    iAmChild: env.iAmChild,
    myGuardianIds: env.guardians,
    isMyChild: (id) => env.myChildren.has(id),
    guardiansOfChild: (id) => env.rounds[id] ?? [],
    bound,
  });
}
function group(over = {}) {
  return {
    id: "fg-1",
    creatorId: "A",
    members: [
      { deviceId: "A", role: "guardian" },
      { deviceId: "B", role: "guardian" },
      { deviceId: "C", role: "child" },
    ],
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...over,
  };
}
/** Der komplette `onFamilyGroup`-Ablauf (use-p2p-handlers) — 1:1 nachgestellt. */
function receive(g, senderDeviceId, transportPeer = senderDeviceId) {
  const v = verdict(g, senderDeviceId, transportPeer);
  const authentic = isAuthenticCreatorStatement({ group: g, senderDeviceId, transportPeer, bound });
  if (v === "apply") applyIncomingFamilyGroup(g);
  else if (v === "remove") deleteFamilyGroup(g.id);
  else if (v === "hold") holdFamilyGroup(g, senderDeviceId);
  if (v !== "hold" && authentic) dropHeldFamilyGroupUpTo(g.id, g.updatedAt);
  return v;
}
/** Eine Familien-Runde ist eingetroffen → Wartetopf neu bewerten (Ereignis-Pfad). */
function roundArrives() {
  return releaseHeldFamilyGroups((held) => {
    const v = verdict(held.group, held.senderDeviceId, held.senderDeviceId);
    return v === "apply" ? "apply" : v === "hold" ? "keep" : "drop";
  });
}
function setEnv(over) {
  Object.assign(env, { me: "B", iAmChild: false, guardians: [], myChildren: new Set(), rounds: {}, accounts: {} }, over);
}

// ── 1) Transport- und Ersteller-Bindung ──────────────────────────────────────
reset();
{
  setEnv({ myChildren: new Set(["C"]), rounds: { C: ["A", "B"] } });
  ok(verdict(group(), "A", "A") === "apply", "Bindung: echter Ersteller über seine eigene Leitung → apply");
  ok(verdict(group(), "A", "Z") === "drop", "Bindung: Absender ≠ verifizierter Peer (Spoofing) → drop");
  ok(verdict(group(), "A", null) === "drop", "Bindung: keine Pair-Room (kein Peer) → drop");
  ok(verdict(group(), "Z", "Z") === "drop", "Bindung: Absender ist NICHT der Ersteller → drop");
  // Zweitgerät des Erstellers spricht legitim für ihn (konto-gebunden).
  setEnv({ myChildren: new Set(["C"]), rounds: { C: ["A", "B"] }, accounts: { A: "acc-A", "A2": "acc-A" } });
  ok(verdict(group(), "A2", "A2") === "apply", "Bindung: Zweitgerät des Erstellers → apply");
}

// ── 2) Berechtigung des Erstellers (die vier Wege) ───────────────────────────
reset();
{
  // (a) Mit-Verwalter, durch die Runde des Kindes BEWIESEN.
  setEnv({ myChildren: new Set(["C"]), rounds: { C: ["A", "B"] } });
  ok(verdict(group(), "A") === "apply", "Berechtigung: bewiesener Mit-Verwalter → apply");

  // (b) Kind-Konto: der Ersteller ist einer meiner AKTUELLEN Verwalter.
  setEnv({ me: "C", iAmChild: true, guardians: ["A"] });
  ok(verdict(group(), "A") === "apply", "Berechtigung: Kind + Ersteller ist mein Verwalter → apply");
  // Ex-Verwalter (nicht mehr in getVerwalter) kommt NICHT durch — er landet
  // höchstens im Wartetopf und wird dort nie freigegeben.
  setEnv({ me: "C", iAmChild: true, guardians: ["X"] });
  ok(verdict(group(), "A") === "hold", "Berechtigung: Kind + Ersteller kein aktueller Verwalter → kein apply");

  // (c) eigenes Konto (Zweitgerät-Spiegel).
  setEnv({ me: "A2", accounts: { A: "acc-A", "A2": "acc-A" } });
  ok(verdict(group(), "A") === "apply", "Berechtigung: eigenes Konto (Zweitgerät) → apply");

  // (d) TOFU: Gruppe schon lokal von DEMSELBEN Ersteller bekannt.
  reset();
  setEnv({ myChildren: new Set(["C"]), rounds: { C: ["A", "B"] } });
  applyIncomingFamilyGroup(group());
  setEnv({}); // Nachweis weg (Kind gelöst / Runde verfallen) — Ersteller darf weiter pflegen
  ok(verdict(group({ updatedAt: "2026-07-01T00:00:00.000Z" }), "A") === "apply", "Berechtigung: TOFU — bekannte Gruppe desselben Erstellers → apply");
}

// ── 3) Entfernt-Werden: nur über eine NEUERE, autorisierte Fassung ───────────
reset();
{
  setEnv({ myChildren: new Set(["C"]), rounds: { C: ["A", "B"] } });
  applyIncomingFamilyGroup(group());
  const withoutMe = [{ deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }];
  ok(verdict(group({ members: withoutMe, updatedAt: "2026-07-01T00:00:00.000Z" }), "A") === "remove",
    "Entfernung: neuere Fassung ohne mich → remove");
  ok(verdict(group({ members: withoutMe, updatedAt: "2026-01-01T00:00:00.000Z" }), "A") === "drop",
    "Entfernung: ÄLTERE Fassung ohne mich entfernt mich NICHT (stale-Paket)");
  reset();
  setEnv({ myChildren: new Set(["C"]), rounds: { C: ["A", "B"] } });
  ok(verdict(group({ members: withoutMe }), "A") === "drop",
    "Entfernung: unbekannte Gruppe ohne mich → drop (nichts zu tun)");
}

// ── 4) DER 882-KERN: Rennen Runde/Gruppe heilt über den Wartetopf ────────────
reset();
{
  // B ist echter Mit-Verwalter von C, die Runde des Kindes ist aber NOCH NICHT da.
  setEnv({ myChildren: new Set(["C"]) });
  ok(receive(group(), "A") === "hold", "882: Gruppe ohne (noch) beweisbaren Mit-Verwalter → hold statt drop");
  ok(loadHeldFamilyGroups().length === 1, "882: Gruppe liegt im Wartetopf");

  // Erste Neubewertung ohne neues Material: bleibt liegen, wird NICHT angenommen.
  ok(roundArrives() === 0 && getFamilyGroup("fg-1") === null, "882: ohne Nachweis wird nichts angenommen");
  ok(loadHeldFamilyGroups().length === 1, "882: Gruppe wartet weiter");

  // Jetzt trifft die Runde des Kindes ein (Kind C nennt A und B als Verwalter).
  env.rounds.C = ["A", "B"];
  ok(roundArrives() === 1, "882: nach Eintreffen der Runde wird die wartende Gruppe angenommen");
  ok(getFamilyGroup("fg-1")?.creatorId === "A", "882: Familien-Gruppe ist jetzt lokal da (Familien-Chat trägt)");
  ok(loadHeldFamilyGroups().length === 0, "882: Wartetopf danach leer");
}

// ── 4b) Entfernung WÄHREND des Wartens sitzt ─────────────────────────────────
reset();
{
  // B wartet noch auf den Nachweis — und wird in der Zwischenzeit aus der Familie
  // genommen. Der Entfernungs-Stand bewirkt bei B nichts (kein Nachweis), muss aber
  // den wartenden Alt-Stand überholen: sonst holt die später eintreffende Runde
  // eine längst zurückgenommene Mitgliedschaft zurück.
  setEnv({ myChildren: new Set(["C"]) });
  receive(group({ updatedAt: "2026-06-01T00:00:00.000Z" }), "A");
  ok(loadHeldFamilyGroups().length === 1, "Entfernung im Wartestand: Gruppe wartet");
  const withoutMe = [{ deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }];
  receive(group({ members: withoutMe, updatedAt: "2026-07-01T00:00:00.000Z" }), "A");
  ok(loadHeldFamilyGroups().length === 0, "Entfernung im Wartestand: der wartende Alt-Stand fällt weg");
  env.rounds.C = ["A", "B"];
  ok(roundArrives() === 0 && getFamilyGroup("fg-1") === null,
    "Entfernung im Wartestand: die spätere Runde belebt die Mitgliedschaft NICHT wieder");
}

// ── 5) Wer NICHT in den Wartetopf kommt (kein Fluten) ────────────────────────
reset();
{
  // Fremder ohne jeden Bezug: kein Kind von mir in der Gruppe, ich kein Kind-Konto.
  setEnv({ myChildren: new Set(["C"]) });
  ok(verdict(group({ id: "fg-f", members: [{ deviceId: "Z", role: "guardian" }, { deviceId: "B", role: "guardian" }, { deviceId: "K", role: "child" }], creatorId: "Z" }), "Z") === "drop",
    "Wartetopf: fremdes Kind (nie beweisbar) → drop, nicht halten");
  // Ich stehe gar nicht drin → nichts anzunehmen, also auch nichts zu halten.
  ok(verdict(group({ members: [{ deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }] }), "A") === "drop",
    "Wartetopf: ich bin kein Mitglied → drop");
  // Kind-Konto: der Ersteller KÖNNTE noch mein Verwalter werden (frisch gekoppelt).
  setEnv({ me: "C", iAmChild: true, guardians: [] });
  ok(verdict(group(), "A") === "hold", "Wartetopf: Kind-Konto ohne (noch) gesetzten Verwalter → hold");
}

// ── 6) Wartetopf-Mechanik: neuester Stand, Deckel, Verfall, gezieltes Werfen ──
reset();
{
  const g1 = group({ updatedAt: "2026-06-01T00:00:00.000Z" });
  holdFamilyGroup(g1, "A");
  holdFamilyGroup(group({ updatedAt: "2026-06-02T00:00:00.000Z" }), "A");
  ok(loadHeldFamilyGroups().length === 1, "Topf: je Gruppe nur EIN Eintrag");
  ok(loadHeldFamilyGroups()[0].group.updatedAt === "2026-06-02T00:00:00.000Z", "Topf: der NEUESTE Stand bleibt");

  dropHeldFamilyGroupUpTo("fg-1", "2026-06-02T00:00:00.000Z");
  ok(loadHeldFamilyGroups().length === 0, "Topf: von einem gleich-neuen Stand überholt → geworfen");
  holdFamilyGroup(group({ updatedAt: "2026-06-05T00:00:00.000Z" }), "A");
  dropHeldFamilyGroupUpTo("fg-1", "2026-06-02T00:00:00.000Z");
  ok(loadHeldFamilyGroups().length === 1, "Topf: ein NEUERER wartender Stand überlebt einen älteren Empfang");
  dropHeldFamilyGroupUpTo("fg-1", "2026-06-05T00:00:00.000Z");
  ok(loadHeldFamilyGroups().length === 0, "Topf: aufgeräumt");
  holdFamilyGroup(group({ updatedAt: "2026-06-05T00:00:00.000Z" }), "A");
  holdFamilyGroup(group({ updatedAt: "2026-06-01T00:00:00.000Z" }), "A");
  ok(loadHeldFamilyGroups()[0].group.updatedAt === "2026-06-05T00:00:00.000Z", "Topf: ein älterer Stand legt sich nicht über den neueren");
  dropHeldFamilyGroupUpTo("fg-1", "2026-06-05T00:00:00.000Z");

  for (let i = 0; i < 9; i++) holdFamilyGroup(group({ id: `fg-${i}` }), "A");
  const held = loadHeldFamilyGroups();
  ok(held.length === 8, "Topf: Deckel bei 8 Einträgen");
  ok(!held.some((h) => h.group.id === "fg-0"), "Topf: ältester Eintrag fällt raus");

  // Verfall: ein 91 Tage alter Eintrag wird ohne Nachfrage verworfen.
  reset();
  holdFamilyGroup(group(), "A");
  const stale = loadHeldFamilyGroups();
  stale[0].receivedAt = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000).toISOString();
  store.set("aregoland_family_group_hold", JSON.stringify(stale));
  const applied = releaseHeldFamilyGroups(() => "keep");
  ok(applied === 0 && loadHeldFamilyGroups().length === 0, "Topf: verfallener Eintrag (>90 Tage) fällt raus");

  // Kaputter Speicher-Inhalt wird beim Lesen aussortiert.
  store.set("aregoland_family_group_hold", JSON.stringify([{ group: { id: "fg-x" }, senderDeviceId: "A", receivedAt: "x" }, "quatsch"]));
  ok(loadHeldFamilyGroups().length === 0, "Topf: unbrauchbare Einträge werden aussortiert");
}

// ── 7) Lösch-Notiz sticht auch über den Wartetopf ────────────────────────────
reset();
{
  // Der Verwalter wurde gelöst → die Gruppe ist mit Lösch-Notiz weg. Ein noch
  // wartender ALTER Stand darf sie nicht zurückholen (kein Umweg um 860b/757).
  setEnv({ myChildren: new Set(["C"]), rounds: { C: ["A", "B"] } });
  markTombstone("family_group", "fg-1", Date.parse("2026-07-01T00:00:00.000Z"));
  holdFamilyGroup(group({ updatedAt: "2026-06-01T00:00:00.000Z" }), "A");
  const applied = releaseHeldFamilyGroups(() => "apply");
  ok(applied === 0, "Lösch-Notiz: wartender Alt-Stand wird NICHT angenommen");
  ok(getFamilyGroup("fg-1") === null, "Lösch-Notiz: Gruppe bleibt gelöscht");
  ok(loadHeldFamilyGroups().length === 0, "Lösch-Notiz: überholter Eintrag verlässt den Topf");
}

// ── 8) Verwalter-Loslösung räumt auch den Wartetopf ──────────────────────────
reset();
{
  holdFamilyGroup(group({ id: "fg-a", creatorId: "A" }), "A");
  holdFamilyGroup(group({ id: "fg-b", creatorId: "B2" }), "B2");
  removeFamilyGroupsFromCreator(["A", "A2"]);
  const rest = loadHeldFamilyGroups();
  ok(rest.length === 1 && rest[0].group.creatorId === "B2", "Loslösung: wartende Gruppen des Ex-Verwalters fallen weg, andere bleiben");
}

console.log(failed === 0 ? "\nfamily-group-hold smoke: ALLE BESTANDEN" : `\nfamily-group-hold smoke: ${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
