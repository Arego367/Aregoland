// Riegel gegen den Kreis-Bereich OHNE Weg zum eigenen Zweitgeraet (1655).
//
// Der Befund (gemessen 1647e, Aras' Worte in 1641v: „Zwischen meinen eigenen
// Geraeten laeuft es eben nicht"): sechs der zehn Bereiche hatten am
// Daten-Verteiler GAR KEINEN Topf — Pinnwand, Kosten, Budget, Abstimmung,
// Wer-bringt-was, Stundenplan. Was ich dort anlegte, lag auf meinem zweiten
// Geraet nie. Der SCHALTER reiste die ganze Zeit (`group_areas`), nur der
// INHALT nicht; auf dem zweiten Geraet stand der Bereich also da und war leer,
// und ein leerer Bereich sieht aus wie „da war halt noch nichts".
//
// Die harte Haelfte gegen den RUECKFALL ist der Uebersetzer:
// `GROUP_AREA_CONTENT_SYNC` ist ein `Record<GroupAreaKey, …>` und verlangt fuer
// jeden Bereich einen Eintrag (S12). Was der Uebersetzer NICHT sieht, ist, ob
// hinter dem Eintrag wirklich eine Anmeldung steht — das misst dieser Lauf.
//
// Gefahren wird ueber die ECHTE oeffentliche Schnittstelle des Verteilers
// (Muster `group-device-sync.smoke.mjs`): `buildFullState()` ist, was dieses
// Geraet hinausgibt, `applySyncState()` der Empfangs-Weg eines Standes vom
// eigenen Zweitgeraet, `exportChangesSince()` das Delta. Der Verteiler selbst
// wird nicht gestartet (er zoege Netz + Identitaet nach).
//
// Abgesichert:
//   • Die Tabelle deckt GENAU die Bereichs-Schluessel ab — keiner fehlt, keiner
//     zu viel.
//   • Jeder der acht Toepfe ist angemeldet und gibt den Inhalt seines Bereichs
//     in den Voll-Stand (was ein Zweitgeraet beim naechsten Treffen abholt).
//   • Eine EIGENE Aenderung landet im Delta (der Live-Weg: `announce…` spiegelt).
//   • Ein Stand vom Zweitgeraet kommt lokal an — fuer alle sechs Bereiche.
//   • Der Austritt raeumt sie wieder weg UND hinterlaesst Loesch-Notizen; ohne
//     die boete ein Schwestergeraet seinen Bestand beim naechsten Treffen an
//     und die verlassene Gruppe kaeme als unsichtbare Waise zurueck (R6).
//
// Was er NICHT misst (P14, ehrliche Restflaeche):
//   • Die Leitung. Zwei echte Browser gegen einen echten Signaling-Server sind
//     Sache des Pruefers; hier geht es um die Naht, und genau die fehlte.
//   • Die Anhang-BYTES (Pinnwand-Foto, Kosten-Beleg, Stundenplan-Bild). Die
//     liegen in der IndexedDB und reisen ueber die Mitglieder-Leitungen; ueber
//     den Verteiler geht nur die Referenz. Steht so in den Koepfen der
//     `mirror…`-Funktionen und in Card 11.41.
//
// Laeuft als:  npm run test:group-area-sync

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

const { GROUP_AREA_CONTENT_SYNC, initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");
const { GROUP_AREA_KEYS } = await import("../src/app/lib/group-areas.ts");
const { buildFullState, applySyncState, exportChangesSince } = await import("../src/app/lib/sync-engine.ts");
const { addOwnPinboardEntry, announcePinboardEntry, loadPinboardEntries } = await import("../src/app/lib/pinboard.ts");
const { createPoll, announcePoll, loadPolls } = await import("../src/app/lib/poll.ts");
const { createBringList, announceBringList, loadBringLists } = await import("../src/app/lib/bring-list.ts");
const { createTimetablePlan, announceTimetablePlan, loadTimetablePlans } = await import("../src/app/lib/group-timetable.ts");
const { createExpense, announceCostItem, loadExpenses, loadSettlements, claimSettlement } = await import("../src/app/lib/cost-split.ts");
const { setBudgetConfig, addBudgetExpense, announceBudgetItem, listBudgetConfigs, loadBudgetLedger, budgetConfigKey } = await import("../src/app/lib/group-budget.ts");
const { purgeGroupContentLocal } = await import("../src/app/lib/group-teardown.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");

// Was dieses Geraet WIRKLICH an seine anderen Geraete hinausgibt. Ueber den
// eingebauten Beobachter (`onBroadcast`, 486a), nicht ueber einen Nachbau: das
// ist genau die Stelle, an der ein Paket den Transport betritt.
const gesendet = [];
getDeviceSync().onBroadcast((ev) => gesendet.push(ev));

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const G = "group-eigenegeraete0011";
const ME = "MEIN-GERAET";

// ── 1) Die Tabelle deckt genau die Bereiche ab ──────────────────────────────
// Der Uebersetzer haelt die eine Richtung (jeder Schluessel BRAUCHT einen
// Eintrag). Hier die andere: ein Eintrag, den es als Bereich gar nicht gibt.
const tabelle = Object.keys(GROUP_AREA_CONTENT_SYNC).sort();
const bereiche = [...GROUP_AREA_KEYS].sort();
ok(tabelle.join(",") === bereiche.join(","),
  `Tabelle deckt genau die Bereiche ab (Tabelle: ${tabelle.join(",")} | Bereiche: ${bereiche.join(",")})`);
for (const [key, init] of Object.entries(GROUP_AREA_CONTENT_SYNC)) {
  ok(typeof init === "function", `Bereich "${key}" nennt eine Anmeldung`);
}

initGroupAreaContentSync();

/** Was dieses Geraet zu einem Topf hinausgibt (Voll-Stand). */
const stateOf = (pot) => buildFullState((p) => p === pot).pots[pot] ?? [];
/**
 * Ein Stand von einem anderen EIGENEN Geraet. Der Empfang ist ASYNCHRON (ein
 * Topf darf `applyUpsert` als Versprechen zurueckgeben, die Momente tun das) —
 * ohne `await` misst der naechste Halt den Stand VOR dem Anwenden und ist
 * grundlos rot.
 */
const ZWEITGERAET = "Anna-PC";
const receive = (pot, item) =>
  applySyncState({ type: "sync_state", full: false, pots: { [pot]: [item] }, origin: ZWEITGERAET, ts: new Date().toISOString() }, "zweitgeraet");

// Die acht Toepfe, unter denen die sechs Bereiche reisen. Zwei Bereiche fuehren
// je zwei Datenarten (Kosten: Ausgabe + Begleichung; Budget: Einstellung + Zeile).
const TOEPFE = ["pinboard_entry", "poll", "bring_list", "timetable_plan",
  "cost_expense", "cost_settlement", "budget_config", "budget_entry"];

// ── 2) Eigene Aenderung: sie steht im Voll-Stand UND im Delta ───────────────
// Der Voll-Stand ist, was ein Zweitgeraet beim naechsten Treffen abholt; das
// Delta ist der Live-Weg. Beide muessen tragen — genau daran ist es vorher
// gescheitert: die Aenderung lief lokal tadellos und ging nirgendwohin.
const vorher = exportChangesSince(null).maxSeq;
const delta = () => exportChangesSince(vorher).changes;

const pin = addOwnPinboardEntry(G, { text: "Zettel" }, { deviceId: ME, name: "Ich" });
announcePinboardEntry(pin, []);
const poll = createPoll(G, { question: "Wann?", options: ["Mo", "Di"], multi: false }, { deviceId: ME });
announcePoll(poll, []);
const bring = createBringList(G, "Grillen", ["Salat"], { deviceId: ME });
announceBringList(bring, []);
const plan = createTimetablePlan(G, "4b", { deviceId: ME });
announceTimetablePlan(plan, []);
const exp = createExpense(G, {
  note: "Pizza", amountCents: 900, payerDeviceId: ME, payerName: "Ich",
  participants: [{ deviceId: ME, name: "Ich", weight: 1 }], splitMode: "equal",
}, { deviceId: ME });
announceCostItem("expense", exp, []);
const settle = claimSettlement(G, { deviceId: "DU", name: "Du" }, { deviceId: ME, name: "Ich" }, 450, { deviceId: ME });
announceCostItem("settlement", settle, []);
const cfg = setBudgetConfig({ groupId: G, memberDeviceId: ME, amountCents: 1000, rhythm: "monthly", dayOfMonth: 1 });
announceBudgetItem("config", cfg, []);
const spend = addBudgetExpense({ groupId: G, memberDeviceId: ME, amountCents: 200, note: "Eis" });
announceBudgetItem("entry", spend, []);

// Die Kennung, unter der ein Eintrag im Topf steht, kommt aus dem `idOf` des
// Topfes. Sie hier NACHZUBAUEN waere der Fehler, den dieser Lauf selbst schon
// einmal gemacht hat: eine erfundene Kennung passte zu einem ebenso erfundenen
// Vergleich, der Halt war gruen und mass nichts. Fuer die Budget-Einstellung
// (die einzige ohne eigenes `id`-Feld) wird darum die ECHTE Funktion benutzt,
// die auch der Topf benutzt.
const ERWARTET = [
  ["pinboard_entry", pin?.id, "Pinnwand", (x) => x?.id === pin?.id],
  ["poll", poll?.id, "Abstimmung", (x) => x?.id === poll?.id],
  ["bring_list", bring?.id, "Wer-bringt-was", (x) => x?.id === bring?.id],
  ["timetable_plan", plan?.id, "Stundenplan", (x) => x?.id === plan?.id],
  ["cost_expense", exp?.id, "Kosten (Ausgabe)", (x) => x?.id === exp?.id],
  ["cost_settlement", settle?.id, "Kosten (Begleichung)", (x) => x?.id === settle?.id],
  ["budget_config", cfg ? budgetConfigKey(G, ME) : undefined, "Budget (Einstellung)",
    (x) => x?.groupId === G && x?.memberDeviceId === ME],
  ["budget_entry", spend?.id, "Budget (Ausgabe)", (x) => x?.id === spend?.id],
];
for (const pot of TOEPFE) {
  // Ein LEERER Topf steht gar nicht erst im Voll-Stand (`buildFullState` laesst
  // ihn weg) — „angemeldet" ist daran vor dem Anlegen nicht ablesbar. Darum
  // hier, mit Inhalt: eine Liste kommt nur zurueck, wenn der Topf angemeldet
  // ist UND sein `readState` den Bereich wirklich liest.
  ok(Array.isArray(buildFullState((p) => p === pot).pots[pot]),
    `Topf "${pot}" ist am Verteiler angemeldet und gibt seinen Bereich heraus`);
}

for (const [pot, id, name, treffer] of ERWARTET) {
  ok(!!id, `${name}: Anlegen hat einen Eintrag geliefert`);
  ok(stateOf(pot).some(treffer),
    `${name}: der Eintrag steht im Voll-Stand (Topf ${pot})`);
  ok(delta().some((c) => c.pot === pot && c.op === "upsert" && c.id === id),
    `${name}: die Aenderung steht im Delta (Topf ${pot})`);
}

// ── 3) Empfang: ein Stand vom Zweitgeraet kommt lokal an ────────────────────
const jetzt = new Date().toISOString();
await receive("pinboard_entry", { id: "pin-vomPC", groupId: G, authorDeviceId: "PC", authorName: "Ich (PC)", text: "vom PC", order: 9, createdAt: jetzt, updatedAt: jetzt });
ok(loadPinboardEntries(G).some((e) => e.id === "pin-vomPC"), "Pinnwand: Eintrag vom Zweitgeraet liegt lokal");

await receive("poll", { id: "poll-vomPC", groupId: G, question: "Vom PC?", options: [{ id: "a", label: "Ja" }], multi: false, votes: [], createdBy: "PC", createdAt: jetzt, updatedAt: jetzt });
ok(loadPolls(G).some((p) => p.id === "poll-vomPC"), "Abstimmung: Eintrag vom Zweitgeraet liegt lokal");

await receive("bring_list", { id: "bring-vomPC", groupId: G, title: "Vom PC", titleUpdatedAt: jetzt, items: [], createdBy: "PC", createdAt: jetzt });
ok(loadBringLists(G).some((l) => l.id === "bring-vomPC"), "Wer-bringt-was: Eintrag vom Zweitgeraet liegt lokal");

await receive("timetable_plan", { id: "tt-vomPC", groupId: G, name: "Vom PC", nameUpdatedAt: jetzt, source: "own", alternating: false, settingsUpdatedAt: jetzt, slots: [], lessons: [], createdBy: "PC", createdAt: jetzt });
ok(loadTimetablePlans(G).some((p) => p.id === "tt-vomPC"), "Stundenplan: Eintrag vom Zweitgeraet liegt lokal");

await receive("cost_expense", { id: "exp-vomPC", groupId: G, note: "Vom PC", amountCents: 100, payerDeviceId: "PC", payerName: "Ich (PC)", participants: [], splitMode: "equal", createdBy: "PC", createdAt: jetzt, updatedAt: jetzt });
ok(loadExpenses(G).some((e) => e.id === "exp-vomPC"), "Kosten: Ausgabe vom Zweitgeraet liegt lokal");

await receive("cost_settlement", { id: "set-vomPC", groupId: G, fromDeviceId: "DU", fromName: "Du", toDeviceId: ME, toName: "Ich", amountCents: 250, status: "claimed", createdBy: "PC", createdAt: jetzt, updatedAt: jetzt });
ok(loadSettlements(G).some((s) => s.id === "set-vomPC"), "Kosten: Begleichung vom Zweitgeraet liegt lokal");

await receive("budget_config", { groupId: G, memberDeviceId: "PC", amountCents: 500, rhythm: "monthly", dayOfMonth: 1, startDate: jetzt.slice(0, 10), active: true, updatedAt: jetzt });
ok(listBudgetConfigs(G).some((c) => c.memberDeviceId === "PC"), "Budget: Einstellung vom Zweitgeraet liegt lokal");

await receive("budget_entry", { id: "gbe-vomPC", groupId: G, memberDeviceId: ME, kind: "expense", amountCents: 300, date: jetzt.slice(0, 10), createdAt: jetzt, updatedAt: jetzt });
ok(loadBudgetLedger(G, ME).some((e) => e.id === "gbe-vomPC"), "Budget: Ausgabe vom Zweitgeraet liegt lokal");

// ── 4) Kein Echo: der uebernommene Stand geht nicht postwendend zurueck ─────
// Sonst schoeben sich zwei Geraete denselben Bestand im Kreis zu.
//
// Gemessen wird am AUSGANG (`onBroadcast`), nicht an der Historie. Zwei
// Fassungen davor sind an einem eingebauten Echo-Mutanten GRUEN geblieben, und
// beide aus einem eigenen Grund — hier, damit niemand sie wieder einsetzt:
//   • „maxSeq waechst nicht bei WIEDERHOLTEM Empfang": beim zweiten Mal ist der
//     Stand nicht neuer, der Merge lehnt ab, zum Echo kommt es gar nicht erst.
//     Gemessen wurde der LWW-No-op, nicht das Echo.
//   • „der Eintrag behaelt den fremden Anker": die Engine schreibt ihre eigene
//     Historie-Zeile NACH `applyUpsert` — sie ueberschreibt die Spur des Echos
//     mit dem Absender-Namen und deckt es damit zu.
// Der Ausgang deckt nichts zu: ein Paket ist raus oder es ist nicht raus.
const vorEmpfang = gesendet.length;
await receive("pinboard_entry", { id: "pin-vomPC2", groupId: G, authorDeviceId: "PC", authorName: "Ich (PC)", text: "auch vom PC", order: 10, createdAt: jetzt, updatedAt: jetzt });
ok(loadPinboardEntries(G).some((e) => e.id === "pin-vomPC2"), "Kein Echo: der Empfang hat wirklich stattgefunden");
ok(!gesendet.slice(vorEmpfang).some((ev) => ev?.pot === "pinboard_entry" && ev?.id === "pin-vomPC2"),
  "Kein Echo: der uebernommene Stand geht nicht postwendend zurueck");

// ── 5) Austritt raeumt weg UND hinterlaesst Loesch-Notizen ──────────────────
const vorAustritt = exportChangesSince(null).maxSeq;
purgeGroupContentLocal(G);
for (const pot of TOEPFE) {
  ok(stateOf(pot).length === 0, `Austritt: Topf "${pot}" ist leer`);
}
const notizen = exportChangesSince(vorAustritt).changes.filter((c) => c.op === "remove");
for (const pot of TOEPFE) {
  ok(notizen.some((c) => c.pot === pot), `Austritt: Loesch-Notiz fuer "${pot}" ist unterwegs`);
}

console.log(`\ngroup-area-sync: ${pass} ok, ${fail} Fehler`);
process.exit(fail ? 1 : 0);
