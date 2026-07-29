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
// Zwei Fälle bleiben, in denen der Nachweis NIE entsteht: ein dauerhaft
// offlines/abgewandertes Kind, und ein eingeladenes Mitglied ohne eigene
// Verknüpfung zum Kind (Oma, neuer Partner). Für die entscheidet der MENSCH über
// das bestehende Zustimmungs-Gate (share-consent.ts, 864): „X hat dich in die
// Familie aufgenommen. Annehmen?" (882c).
//
// Abgesichert:
//   • decideIncomingFamilyGroup (reine Entscheidung): Transport-/Ersteller-
//     Bindung, die vier Berechtigungs-Wege (eigenes Konto, mein Verwalter,
//     bewiesener Mit-Verwalter, TOFU), Entfernt-Werden nur bei NEUERER Fassung.
//   • DER 882-KERN: fehlt der Nachweis noch, wird die Gruppe nicht verworfen,
//     sondern gehalten — und angenommen, sobald die Runde eintrifft.
//   • Kein Wartetopf für Unbeweisbares/Fremdes (kein Fluten), Deckel, Verfall,
//     je Gruppe nur der neueste Stand.
//   • Lösch-Notiz sticht auch über den Wartetopf (keine Wiederbelebung).
//   • 882c: die Frage steht nur bei fehlendem Nachweis (Prüfung 1/2/4 bleiben
//     harte Vorbedingungen), vor dem Ja ist die Familie nirgends, ein Nein
//     sperrt den Nachweis-Weg NICHT aus, und eine Entfernung bzw. ein später
//     eintreffender Nachweis räumt die offene Frage weg.
//
// `receive()`/`roundArrives()` unten stellen den Ablauf aus `use-p2p-handlers`
// (onFamilyGroup + Wartetopf-Freigabe) 1:1 nach — wird der Handler geändert,
// gehören diese beiden Helfer mitgeändert.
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
  familyGroupShareHandler,
} = await import("../src/app/lib/family-group.ts");
const {
  registerShareHandler,
  gateIncomingShare,
  shareIdOf,
  loadPendingShares,
  getPendingShare,
  acceptPendingShare,
  declinePendingShare,
  removePendingShare,
  reconcilePendingShares,
} = await import("../src/app/lib/share-consent.ts");
// Genau die Registrierung aus `use-p2p-handlers` — dieselbe Definition, kein Nachbau.
registerShareHandler("family_group", familyGroupShareHandler);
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
function decide(group, senderDeviceId, transportPeer = senderDeviceId) {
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
function verdict(group, senderDeviceId, transportPeer = senderDeviceId) {
  return decide(group, senderDeviceId, transportPeer).verdict;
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
  const shareId = shareIdOf("family_group", g.id);
  const d = decide(g, senderDeviceId, transportPeer);
  if (d.verdict === "apply") {
    applyIncomingFamilyGroup(g);
    removePendingShare(shareId);
  } else if (d.verdict === "remove") {
    deleteFamilyGroup(g.id);
  } else if (d.verdict === "ask") {
    if (d.proofPossible) holdFamilyGroup(g, senderDeviceId);
    const res = gateIncomingShare({
      kind: "family_group",
      objectId: g.id,
      fromDeviceId: senderDeviceId,
      peerId: transportPeer,
      title: g.name ?? "",
      payload: { group: g, senderDeviceId },
    });
    if (res === "apply") {
      applyIncomingFamilyGroup(g);
      dropHeldFamilyGroupUpTo(g.id, g.updatedAt);
    }
  }
  if (d.verdict !== "ask" && d.authentic) {
    dropHeldFamilyGroupUpTo(g.id, g.updatedAt);
    if (!d.iAmMember) removePendingShare(shareId);
  }
  return d.verdict;
}
/** Eine Familien-Runde ist eingetroffen → Wartetopf neu bewerten (Ereignis-Pfad). */
function roundArrives() {
  const applied = releaseHeldFamilyGroups((held) => {
    const d = decide(held.group, held.senderDeviceId, held.senderDeviceId);
    if (d.verdict === "apply") return "apply";
    return d.verdict === "ask" && d.proofPossible ? "keep" : "drop";
  });
  if (applied > 0) reconcilePendingShares();
  return applied;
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
  // Ex-Verwalter (nicht mehr in getVerwalter) kommt NICHT von selbst durch — er
  // landet in der Abfrage und wird ohne Ja nie übernommen.
  setEnv({ me: "C", iAmChild: true, guardians: ["X"] });
  ok(verdict(group(), "A") === "ask", "Berechtigung: Kind + Ersteller kein aktueller Verwalter → kein stilles apply");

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
  ok(receive(group(), "A") === "ask", "882: Gruppe ohne (noch) beweisbaren Mit-Verwalter → ask statt drop");
  ok(loadHeldFamilyGroups().length === 1, "882: Gruppe liegt im Wartetopf");
  ok(loadPendingShares().length === 1, "882c: parallel steht die Aufnahme-Frage offen");

  // Erste Neubewertung ohne neues Material: bleibt liegen, wird NICHT angenommen.
  ok(roundArrives() === 0 && getFamilyGroup("fg-1") === null, "882: ohne Nachweis wird nichts angenommen");
  ok(loadHeldFamilyGroups().length === 1, "882: Gruppe wartet weiter");

  // Jetzt trifft die Runde des Kindes ein (Kind C nennt A und B als Verwalter).
  env.rounds.C = ["A", "B"];
  ok(roundArrives() === 1, "882: nach Eintreffen der Runde wird die wartende Gruppe angenommen");
  ok(getFamilyGroup("fg-1")?.creatorId === "A", "882: Familien-Gruppe ist jetzt lokal da (Familien-Chat trägt)");
  ok(loadHeldFamilyGroups().length === 0, "882: Wartetopf danach leer");
  ok(loadPendingShares().length === 0, "882c: die offene Frage verschwindet von selbst (Nachweis kam)");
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
  ok(loadPendingShares().length === 1, "Entfernung im Wartestand: die Frage steht");
  receive(group({ members: withoutMe, updatedAt: "2026-07-01T00:00:00.000Z" }), "A");
  ok(loadHeldFamilyGroups().length === 0, "Entfernung im Wartestand: der wartende Alt-Stand fällt weg");
  ok(loadPendingShares().length === 0, "Entfernung im Wartestand: die offene Frage fällt mit weg");
  env.rounds.C = ["A", "B"];
  ok(roundArrives() === 0 && getFamilyGroup("fg-1") === null,
    "Entfernung im Wartestand: die spätere Runde belebt die Mitgliedschaft NICHT wieder");
}

// ── 5) Wer NICHT in den Wartetopf kommt (kein Fluten) ────────────────────────
reset();
{
  // Eingeladenes Mitglied ohne eigene Verknüpfung zum Kind (Oma, neuer Partner):
  // der Nachweis kann NIE entstehen → gefragt wird trotzdem, gewartet nicht.
  setEnv({ myChildren: new Set(["C"]) });
  const omaGroup = group({ id: "fg-f", creatorId: "Z", members: [{ deviceId: "Z", role: "guardian" }, { deviceId: "B", role: "guardian" }, { deviceId: "K", role: "child" }] });
  const omaDecision = decide(omaGroup, "Z");
  ok(omaDecision.verdict === "ask", "882c: Mitglied ohne eigene Kind-Verknüpfung → Frage statt stillem Verwerfen");
  ok(omaDecision.proofPossible === false, "882c: dort kann der Nachweis nie entstehen");
  receive(omaGroup, "Z");
  ok(loadHeldFamilyGroups().length === 0, "Wartetopf: nie beweisbar → kein Wartetopf-Eintrag (kein Fluten)");
  ok(loadPendingShares().length === 1, "882c: die Frage steht trotzdem");
  reset();
  setEnv({ myChildren: new Set(["C"]) });
  // Ich stehe gar nicht drin → nichts anzunehmen, also gibt es auch nichts zu fragen.
  ok(verdict(group({ members: [{ deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }] }), "A") === "drop",
    "Wartetopf: ich bin kein Mitglied → drop (keine Frage)");
  // Kind-Konto: der Ersteller KÖNNTE noch mein Verwalter werden (frisch gekoppelt).
  setEnv({ me: "C", iAmChild: true, guardians: [] });
  const kind = decide(group(), "A");
  ok(kind.verdict === "ask" && kind.proofPossible, "Wartetopf: Kind-Konto ohne (noch) gesetzten Verwalter → warten + fragen");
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

// ── 9) 882c: Die Aufnahme-Frage von Anfang bis Ende ─────────────────────────
reset();
{
  // Fall „Oma": Z nimmt mich in seine Familie auf, ich habe keinerlei Verknüpfung
  // zu dem Kind — der Nachweis kann nie entstehen, also entscheide ICH.
  setEnv({});
  const g = group({ id: "fg-oma", creatorId: "Z", name: "Familie Mustermann", members: [
    { deviceId: "Z", role: "guardian" }, { deviceId: "B", role: "guardian" }, { deviceId: "K", role: "child" },
  ] });
  receive(g, "Z");
  ok(getFamilyGroup("fg-oma") === null, "Frage: VOR dem Ja ist die Familie nirgends");
  const share = getPendingShare(shareIdOf("family_group", "fg-oma"));
  ok(!!share && share.kind === "family_group", "Frage: liegt als normale Freigabe im Zustimmungs-Gate");
  ok(share?.title === "Familie Mustermann", "Frage: trägt den Familien-Namen");
  acceptPendingShare(share.id);
  ok(getFamilyGroup("fg-oma")?.creatorId === "Z", "Frage: nach dem Ja ist die Familie da");
  ok(loadPendingShares().length === 0, "Frage: danach keine offene Frage mehr");
}

// ── 9b) Nein heißt nein — und sperrt den Nachweis-Weg NICHT aus ──────────────
reset();
{
  // Echter Mit-Verwalter, dessen Nachweis noch fehlt: er tippt versehentlich auf
  // „Ablehnen". Die Familie bleibt draußen (das Nein gilt), aber sobald die
  // Verwalter-Liste des Kindes eintrifft, kommt sie über den Nachweis-Weg rein —
  // die klebrige Ablehn-Notiz darf einen echten Mit-Verwalter nicht aussperren.
  setEnv({ myChildren: new Set(["C"]) });
  receive(group(), "A");
  const id = shareIdOf("family_group", "fg-1");
  ok(!!getPendingShare(id), "Nein: die Frage steht");
  declinePendingShare(id);
  ok(getFamilyGroup("fg-1") === null, "Nein: die Familie bleibt draußen");
  ok(loadHeldFamilyGroups().length === 1, "Nein: der Wartetopf bleibt trotzdem bestehen");
  // Ein Re-Announce desselben Erstellers fragt nicht erneut (Ablehn-Notiz).
  receive(group({ updatedAt: "2026-06-02T00:00:00.000Z" }), "A");
  ok(loadPendingShares().length === 0, "Nein: ein Re-Announce fragt nicht erneut");
  ok(getFamilyGroup("fg-1") === null, "Nein: und übernimmt auch nichts");
  // Jetzt kommt der Nachweis.
  env.rounds.C = ["A", "B"];
  ok(roundArrives() === 1, "Nein: der Nachweis-Weg läuft trotz Ablehn-Notiz");
  ok(getFamilyGroup("fg-1")?.creatorId === "A", "Nein: der echte Mit-Verwalter ist drin");
}

// ── 9c) Zweitgerät: dort angenommen → hier verschwindet die Frage ────────────
reset();
{
  setEnv({});
  const g = group({ id: "fg-sync", creatorId: "Z", members: [
    { deviceId: "Z", role: "guardian" }, { deviceId: "B", role: "guardian" }, { deviceId: "K", role: "child" },
  ] });
  receive(g, "Z");
  ok(loadPendingShares().length === 1, "Geräte-Abgleich: Frage steht");
  applyIncomingFamilyGroup(g); // kam über den Sync-Topf vom eigenen Zweitgerät
  reconcilePendingShares();
  ok(loadPendingShares().length === 0, "Geräte-Abgleich: die gegenstandslose Frage wird abgeräumt");
}

console.log(failed === 0 ? "\nfamily-group-hold smoke: ALLE BESTANDEN" : `\nfamily-group-hold smoke: ${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
