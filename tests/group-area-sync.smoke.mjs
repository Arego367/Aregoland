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
const { createPoll, announcePoll, loadPolls, castVote, pollVoterCount } = await import("../src/app/lib/poll.ts");
const { createBringList, announceBringList, loadBringLists } = await import("../src/app/lib/bring-list.ts");
const { createTimetablePlan, announceTimetablePlan, loadTimetablePlans } = await import("../src/app/lib/group-timetable.ts");
const { createExpense, announceCostItem, loadExpenses, loadSettlements, claimSettlement } = await import("../src/app/lib/cost-split.ts");
const { setBudgetConfig, addBudgetExpense, announceBudgetItem, listBudgetConfigs, loadBudgetLedger, budgetConfigKey } = await import("../src/app/lib/group-budget.ts");
const { purgeGroupContentLocal } = await import("../src/app/lib/group-teardown.ts");
const { applyReceivedPinboardEntry } = await import("../src/app/lib/pinboard.ts");
const { applyReceivedPoll } = await import("../src/app/lib/poll.ts");
const { applyReceivedBringList } = await import("../src/app/lib/bring-list.ts");
const { applyReceivedTimetablePlan } = await import("../src/app/lib/group-timetable.ts");
const { applyReceivedCostItem } = await import("../src/app/lib/cost-split.ts");
const { applyReceivedBudgetItem } = await import("../src/app/lib/group-budget.ts");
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

// ── 1b) Der NACHTRAG des Altbestands ────────────────────────────────────────
//
// **Das ist der Weg, der Aras' eigene Lage repariert, und er muss VOR der
// Anmeldung aufgebaut werden — deshalb steht dieser Abschnitt hier oben.**
//
// Der Verteiler baut seine Deltas aus der Aenderungs-Historie, und die beginnt
// mit dem ersten `syncUpsert`. Wer schon abgleicht, haelt einen Zeiger und
// bekommt nur noch Deltas: was dalag, ALS ein Topf neu angemeldet wurde, hat
// keine Historie-Zeile und bliebe fuer immer unsichtbar. Genau Aras' Lage —
// seine zwei Geraete kennen sich laengst. Ein FRISCH verknuepftes Geraet holt
// dagegen den Voll-Stand aus `readState()` und merkt von dem Loch nichts; darum
// faellt es nirgends von selbst auf.
//
// Befund des Pruefers (1655j): dieser Weg war gebaut, trug — und kein Lauf
// mass ihn. Zwei Mutanten blieben ueber die ganze Batterie gruen, einer davon
// nahm SIEBEN von acht Bereichen den Weg zum Zweitgeraet (ein gemeinsamer
// Merker statt einer je Topf). Der Grund war dieser Aufbau selbst: er meldete
// die Toepfe auf einem LEEREN Speicher an, wo der Nachtrag nichts zu tun hat.
//
// Darum wird hier Bestand DIREKT in den Speicher gelegt — an der Anmeldung
// vorbei, so wie er dalag, bevor es die Toepfe gab.
const ALT = "group-altbestand0022";
const damals = "2026-08-01T09:00:00.000Z";
const legeHin = (key, wert) => localStorage.setItem(key, JSON.stringify(wert));
legeHin("aregoland_pinboard", [{ id: "pin-alt", groupId: ALT, authorDeviceId: ME, authorName: "Ich", text: "lag schon da", order: 1, createdAt: damals, updatedAt: damals }]);
legeHin("aregoland_polls", [{ id: "poll-alt", groupId: ALT, question: "Schon lange offen?", options: [], votes: [], createdBy: ME, createdAt: damals, updatedAt: damals }]);
legeHin("aregoland_bring_lists", [{ id: "bring-alt", groupId: ALT, title: "Alt", titleUpdatedAt: damals, items: [], createdBy: ME, createdAt: damals }]);
legeHin("aregoland_group_timetable", [{ id: "tt-alt", groupId: ALT, name: "Alt", nameUpdatedAt: damals, source: "own", alternating: false, settingsUpdatedAt: damals, slots: [], lessons: [], createdBy: ME, createdAt: damals }]);
legeHin("aregoland_cost_expenses", [{ id: "exp-alt", groupId: ALT, note: "Alt", amountCents: 100, payerDeviceId: ME, payerName: "Ich", participants: [], splitMode: "equal", createdBy: ME, createdAt: damals, updatedAt: damals }]);
legeHin("aregoland_cost_settlements", [{ id: "set-alt", groupId: ALT, fromDeviceId: "DU", fromName: "Du", toDeviceId: ME, toName: "Ich", amountCents: 50, status: "claimed", createdBy: ME, createdAt: damals, updatedAt: damals }]);
legeHin("aregoland_budget_config", { [`${ALT}:${ME}`]: { groupId: ALT, memberDeviceId: ME, amountCents: 500, rhythm: "monthly", dayOfMonth: 1, startDate: damals.slice(0, 10), active: true, updatedAt: damals } });
// Die Gutschrift daneben ist ABSICHT und kein Beiwerk: sie darf NICHT
// nachgereicht werden (jedes Geraet rechnet sie selbst aus der Einstellung),
// und der Halt unten prueft das mit.
legeHin("aregoland_budget_ledger", [
  { id: "gbe-alt", groupId: ALT, memberDeviceId: ME, kind: "expense", amountCents: 200, date: damals.slice(0, 10), createdAt: damals, updatedAt: damals },
  { id: `gb-${ALT}-${ME}-${damals.slice(0, 10)}`, groupId: ALT, memberDeviceId: ME, kind: "credit", amountCents: 500, date: damals.slice(0, 10), createdAt: damals },
]);

const vorInit = exportChangesSince(null).maxSeq;
const vorInitRaus = gesendet.length;
initGroupAreaContentSync();
const nachtrag = exportChangesSince(vorInit).changes;
const nachtragRaus = gesendet.slice(vorInitRaus);

const NACHTRAG_ERWARTET = [
  ["pinboard_entry", "pin-alt", "Pinnwand"],
  ["poll", "poll-alt", "Abstimmung"],
  ["bring_list", "bring-alt", "Wer-bringt-was"],
  ["timetable_plan", "tt-alt", "Stundenplan"],
  ["cost_expense", "exp-alt", "Kosten (Ausgabe)"],
  ["cost_settlement", "set-alt", "Kosten (Begleichung)"],
  ["budget_config", `${ALT}:${ME}`, "Budget (Einstellung)"],
  ["budget_entry", "gbe-alt", "Budget (Ausgabe)"],
];
// Je Topf ein eigener Halt, nicht ein Sammel-Halt ueber alle acht: ein Mutant,
// der nur den ERSTEN Topf nachreichen laesst, muss die uebrigen sieben rot
// machen und nicht bloss einen.
for (const [pot, id, name] of NACHTRAG_ERWARTET) {
  ok(nachtrag.some((c) => c.pot === pot && c.op === "upsert" && c.id === id),
    `Nachtrag: ${name} — was schon dalag, wird beim Anmelden nachgereicht (Topf ${pot})`);
}
// Und die Gegenrichtung: die Gutschrift bleibt draussen. Ohne diesen Halt waere
// „acht von acht" auch dann erfuellt, wenn der Nachtrag stur ALLES verschickt.
//
// Gemessen am AUSGANG und ausdruecklich NICHT am Delta. Die erste Fassung fragte
// das Delta und blieb an ihrem Mutanten gruen: eine Gutschrift kann dort gar
// nicht auftauchen, weil `readState` sie schon herausfiltert — der Halt mass
// diesen Filter und nicht den des Nachtrags, und er waere gruen gewesen, was
// immer der Nachtrag tut. Auf der LEITUNG ist der Unterschied sichtbar:
// `syncUpsert` sendet, bevor irgendein `readState` gefragt wird.
ok(!nachtragRaus.some((ev) => ev?.pot === "budget_entry" && String(ev?.id ?? "").startsWith("gb-")),
  "Nachtrag: die GUTSCHRIFT geht nicht hinaus (jedes Geraet rechnet sie selbst)");
// Der Anker dazu: die AUSGABE geht sehr wohl hinaus. Ohne ihn waere die Zeile
// darueber auch dann erfuellt, wenn ueberhaupt nichts gesendet wird.
ok(nachtragRaus.some((ev) => ev?.pot === "budget_entry" && ev?.id === "gbe-alt"),
  "Nachtrag: die AUSGABE geht hinaus (Anker — sonst misst die Zeile darueber nichts)");

// Den Altbestand wieder wegraeumen — die Halte weiter unten messen je Topf auf
// LEER, und was hier liegen bliebe, machte sie grundlos rot.
purgeGroupContentLocal(ALT);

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

// ── 3b) ZWEI Geraete, ZWEI Stimmen — und keine faellt weg ───────────────────
//
// **Die eine Sorge, mit der dieses Deckblatt beauftragt wurde** (Schritt B):
// „beim Zusammenfuehren zweier Staende gilt anderswo neuester Stempel gewinnt.
// Ob das fuer eine ABSTIMMUNG traegt, ist eine echte Frage: zwei Geraete, zwei
// Stimmen, und LWW wirft eine weg."
//
// Sie traegt nicht, und darum ist es auch kein LWW: `mergeIncomingPoll`
// vereinigt nach `voterDeviceId`. Der Halt hier haelt das ueber den GANZEN Weg
// fest — ueber den Topf, nicht nur ueber die Merge-Funktion.
//
// Befund des Pruefers (1655n): die Vereinigung war richtig gebaut und von
// KEINEM Lauf gedeckt. Nimmt man die lokale Seite weg, bleibt die ganze
// Batterie gruen, waehrend eine Stimme verschwindet. `poll.smoke.mjs` hat seit
// 1655n einen Halt derselben Sorte — der laeuft aber NICHT im Deploy-Gate.
// Dieser hier tut es.
//
// Der Kern ist der Waehler, den das eingehende Paket NICHT kennt: solange es
// den lokalen selbst mitfuehrt (nur aelter), kommt er eben von dort, und der
// Verlust ist unsichtbar.
const abstimmung = createPoll(G, { question: "Wer kommt mit?", options: ["Ja", "Nein"], multi: false }, { deviceId: ME });
const [jaId] = abstimmung.options.map((o) => o.id);
castVote(abstimmung.id, [jaId], { deviceId: ME, name: "Ich" });
const meineStimme = loadPolls(G).find((p) => p.id === abstimmung.id);
ok(meineStimme?.votes.some((v) => v.voterDeviceId === ME),
  "zwei Stimmen: meine Stimme liegt hier (Aufbau, keine Zusicherung)");

// Der Stand vom Zweitgeraet kennt MEINE Stimme nicht und traegt obendrein einen
// AELTEREN Meta-Stempel: reines „neuester Stempel gewinnt" haette ihn im Ganzen
// verworfen — oder, andersherum angewandt, meine Stimme mit ihm ueberschrieben.
await receive("poll", {
  ...abstimmung,
  updatedAt: "2000-01-01T00:00:00.000Z",
  votes: [{ voterDeviceId: "PC-NUTZER", voterName: "Bea", optionIds: [jaId], updatedAt: "2600-01-01T00:00:00.000Z" }],
});
const zusammen = loadPolls(G).find((p) => p.id === abstimmung.id);
ok(zusammen?.votes.some((v) => v.voterDeviceId === ME),
  "zwei Stimmen: MEINE Stimme ueberlebt den Stand vom Zweitgeraet");
ok(zusammen?.votes.some((v) => v.voterDeviceId === "PC-NUTZER"),
  "zwei Stimmen: die Stimme vom Zweitgeraet kommt dazu");
ok(pollVoterCount(zusammen) === 2,
  `zwei Stimmen: beide stehen da, keine faellt weg (gezaehlt: ${pollVoterCount(zusammen)})`);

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

// ── 4b) Was ein KONTAKT schickt, geht an meine eigenen Geraete weiter ───────
//
// Der dritte Weg, und er ist keiner von beiden oben: Ben schickt etwas an mein
// HANDY. Sein Fanout erreicht meinen PC nur, soweit meine Geraete-Liste bei ihm
// angekommen ist — und ein gerade offline gewesenes eigenes Geraet erreicht er
// gar nicht. Darum reicht jeder `applyReceived…` den zusammengefuehrten Stand
// an den Verteiler weiter (Muster `applyReceivedMoment`).
//
// Befund des Pruefers (1655j): auch dieser Weg war gebaut, trug — und kein Lauf
// mass ihn. Sein Mutant (den `mirrorPoll`-Aufruf aus `applyReceivedPoll`
// genommen) blieb ueber die ganze Batterie gruen. Die Halte oben gehen nur ueber
// `announce…` (ich lege selbst an) und ueber den Empfang vom eigenen Geraet.
//
// Gemessen wird am AUSGANG (`onBroadcast`), nicht an der Historie: der Empfang
// schreibt ohnehin eine Historie-Zeile, und die Engine ueberschreibt darin die
// Spur eines Spiegels mit dem Absender-Namen (derselbe Grund wie beim
// Echo-Halt darueber).
const BEN = "BEN-GERAET";
// Die Pinnwand prueft die Absender-Bindung SELBST (Autor konto-gebunden zum
// Transport-Peer + Mitgliedschaft) — ohne diese zwei Zeilen faellt ihr Eintrag
// fail-closed durch, und der Halt waere aus dem falschen Grund rot.
localStorage.setItem("aregoland_group_members", JSON.stringify({
  [G]: [{ deviceId: ME, displayName: "Ich", role: "owner" }, { deviceId: BEN, displayName: "Ben" }],
}));

const vonBen = gesendet.length;
const nunmehr = new Date().toISOString();
applyReceivedPinboardEntry({ id: "pin-vonBen", groupId: G, authorDeviceId: BEN, authorName: "Ben", text: "von Ben", order: 20, createdAt: nunmehr, updatedAt: nunmehr }, BEN);
applyReceivedPoll({ id: "poll-vonBen", groupId: G, question: "Von Ben?", options: [{ id: "a", label: "Ja" }], multi: false, votes: [], createdBy: BEN, createdAt: nunmehr, updatedAt: nunmehr });
applyReceivedBringList({ id: "bring-vonBen", groupId: G, title: "Von Ben", titleUpdatedAt: nunmehr, items: [], createdBy: BEN, createdAt: nunmehr });
applyReceivedTimetablePlan({ id: "tt-vonBen", groupId: G, name: "Von Ben", nameUpdatedAt: nunmehr, source: "own", alternating: false, settingsUpdatedAt: nunmehr, slots: [], lessons: [], createdBy: BEN, createdAt: nunmehr });
applyReceivedCostItem("expense", { id: "exp-vonBen", groupId: G, note: "Von Ben", amountCents: 700, payerDeviceId: BEN, payerName: "Ben", participants: [], splitMode: "equal", createdBy: BEN, createdAt: nunmehr, updatedAt: nunmehr }, BEN);
applyReceivedCostItem("settlement", { id: "set-vonBen", groupId: G, fromDeviceId: BEN, fromName: "Ben", toDeviceId: ME, toName: "Ich", amountCents: 300, status: "claimed", createdBy: BEN, createdAt: nunmehr, updatedAt: nunmehr }, BEN);
applyReceivedBudgetItem("config", { groupId: G, memberDeviceId: BEN, amountCents: 800, rhythm: "monthly", dayOfMonth: 1, startDate: nunmehr.slice(0, 10), active: true, updatedAt: nunmehr }, BEN);
applyReceivedBudgetItem("entry", { id: "gbe-vonBen", groupId: G, memberDeviceId: BEN, kind: "expense", amountCents: 400, date: nunmehr.slice(0, 10), createdAt: nunmehr, updatedAt: nunmehr }, BEN);

const raus = gesendet.slice(vonBen);
const KONTAKT_ERWARTET = [
  ["pinboard_entry", "pin-vonBen", "Pinnwand"],
  ["poll", "poll-vonBen", "Abstimmung"],
  ["bring_list", "bring-vonBen", "Wer-bringt-was"],
  ["timetable_plan", "tt-vonBen", "Stundenplan"],
  ["cost_expense", "exp-vonBen", "Kosten (Ausgabe)"],
  ["cost_settlement", "set-vonBen", "Kosten (Begleichung)"],
  ["budget_config", `${G}:${BEN}`, "Budget (Einstellung)"],
  ["budget_entry", "gbe-vonBen", "Budget (Ausgabe)"],
];
for (const [pot, id, name] of KONTAKT_ERWARTET) {
  // Anker VOR der Zusicherung: liegt der Eintrag hier gar nicht, hat die
  // Uebernahme nicht stattgefunden — dann sagt ein rotes „geht nicht raus"
  // etwas ueber meinen Aufbau und nichts ueber den Spiegel.
  ok(stateOf(pot).some((x) => (x?.id ?? `${x?.groupId}:${x?.memberDeviceId}`) === id),
    `Vom Kontakt: ${name} liegt nach der Uebernahme lokal (Aufbau, keine Zusicherung)`);
  ok(raus.some((ev) => ev?.pot === pot && ev?.id === id),
    `Vom Kontakt: ${name} geht an meine eigenen Geraete weiter (Topf ${pot})`);
}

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
