// Smoke-Test für Kosten teilen (src/app/lib/cost-split.ts, 11.22).
//
// Abgesichert (lokale Kern-Logik):
//   • splitByWeight/splitExpense: deterministische Cent-Verteilung (Rest an den
//     größten Bruchteil, Gleichstand nach Geräte-Id), gleichmäßig + nach Anteilen.
//   • computeDebts: Netto-Salden → vereinfachte Paar-Schulden; bestätigter
//     Ausgleich verrechnet, `claimed` (unbestätigt) verrechnet NICHT.
//   • createExpense/removeExpense; claimSettlement/confirmSettlement.
//   • applyReceivedCostItem: kaputt → false; Ausgabe + Ausgleich union/LWW.
//   • Pending-Outbox; Fanout-Event-Vertrag (recipientDeviceIds, Regr. 757ad).
//
// Läuft als:  npx tsx tests/cost-split.smoke.mjs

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

const {
  createExpense,
  loadExpenses,
  costCount,
  removeExpense,
  claimSettlement,
  confirmSettlement,
  loadSettlements,
  claimedSettlements,
  splitByWeight,
  splitExpense,
  computeDebts,
  costStoredName,
  applyReceivedCostItem,
  announceCostItem,
  loadCostPending,
  addCostPending,
  removeCostPending,
} = await import("../src/app/lib/cost-split.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");

// Die Bereichs-Toepfe am Daten-Verteiler anmelden (1655): seit dort spiegelt
// jede Aenderung an einem Kreis-Bereich auch auf die EIGENEN Geraete. Ohne
// Anmeldung ist der Spiegel ein No-op, und der Verteiler schreibt das laut auf
// stderr — ein gruener Lauf saehe im Gate-Protokoll aus wie ein kaputter.
// Gemessen wird der Spiegel selbst in `group-area-sync.smoke.mjs`.
initGroupAreaContentSync();


let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const G = "g1";

// 1. Deterministische Verteilung
const s3 = splitByWeight(100, [{ deviceId: "a", weight: 1 }, { deviceId: "b", weight: 1 }, { deviceId: "c", weight: 1 }]);
ok(s3.get("a") === 34 && s3.get("b") === 33 && s3.get("c") === 33, "100 auf 3 gleich → 34/33/33 (Rest an kleinste Id)");
ok(s3.get("a") + s3.get("b") + s3.get("c") === 100, "Verteilung summiert exakt auf");
const s10 = splitByWeight(10, [{ deviceId: "a", weight: 1 }, { deviceId: "b", weight: 1 }, { deviceId: "c", weight: 1 }]);
ok(s10.get("a") === 4 && s10.get("b") === 3 && s10.get("c") === 3, "10 auf 3 gleich → 4/3/3");
const sh = splitByWeight(100, [{ deviceId: "a", weight: 3 }, { deviceId: "b", weight: 1 }]);
ok(sh.get("a") === 75 && sh.get("b") === 25, "100 nach Anteilen 3:1 → 75/25");

// 2. splitExpense (gleichmäßig + Anteile)
const eq = { id: "e", groupId: G, amountCents: 100, splitMode: "equal", participants: [{ deviceId: "a" }, { deviceId: "b" }, { deviceId: "c" }] };
const eqm = splitExpense(eq);
ok(eqm.get("a") === 34 && eqm.get("b") === 33, "splitExpense gleichmäßig");
const shExp = { id: "e2", groupId: G, amountCents: 100, splitMode: "shares", participants: [{ deviceId: "a", shares: 3 }, { deviceId: "b", shares: 1 }] };
ok(splitExpense(shExp).get("a") === 75, "splitExpense nach Anteilen");

// 3. createExpense + computeDebts (A zahlt 30 für a,b,c gleich)
const exp = createExpense(G, {
  note: "Pizza", amountCents: 30, payerDeviceId: "a", payerName: "A",
  participants: [{ deviceId: "a", name: "A" }, { deviceId: "b", name: "B" }, { deviceId: "c", name: "C" }],
  splitMode: "equal",
}, { deviceId: "a" });
ok(costCount(G) === 1 && loadExpenses(G)[0].note === "Pizza", "createExpense");
let debts = computeDebts(G);
const oweA = debts.filter((d) => d.toDeviceId === "a");
ok(oweA.length === 2 && oweA.every((d) => d.amountCents === 10), "computeDebts: b und c schulden a je 10");
ok(debts.every((d) => d.fromDeviceId !== d.toDeviceId), "keine Selbst-Schuld");

// 3b. Mitgebrachter Name (2828): Teilnehmer, die kein Kontakt sind, bleiben
//     unterscheidbar — die Übersicht fällt auf ihn zurück, nicht auf „Unbekannt".
ok(costStoredName(G, "b") === "B" && costStoredName(G, "c") === "C", "costStoredName: Teilnehmer-Name aus der Ausgabe");
ok(costStoredName(G, "a") === "A", "costStoredName: Zahler-Name");
ok(costStoredName(G, "x") === null, "costStoredName: unbekanntes Gerät → null");

// 4. Ausgleich zweiseitig: claimed verrechnet NICHT, confirmed schon
const st = claimSettlement(G, { deviceId: "b", name: "B" }, { deviceId: "a", name: "A" }, 10, { deviceId: "b" });
ok(claimedSettlements(G).length === 1 && st.status === "claimed", "claimSettlement → claimed");
debts = computeDebts(G);
ok(debts.filter((d) => d.fromDeviceId === "b").length === 1, "claimed verrechnet NICHT (b schuldet weiter)");
confirmSettlement(st.id);
ok(loadSettlements(G).find((s) => s.id === st.id).status === "confirmed", "confirmSettlement → confirmed");
debts = computeDebts(G);
ok(debts.filter((d) => d.fromDeviceId === "b").length === 0, "confirmed verrechnet (b ist raus)");
ok(debts.length === 1 && debts[0].fromDeviceId === "c" && debts[0].amountCents === 10, "nur c → a: 10 bleibt");

// 5. removeExpense
removeExpense(exp.id);
ok(costCount(G) === 0, "removeExpense → keine Ausgabe mehr");

// 6. Empfang: kaputt + Ausgabe + Ausgleich
ok(applyReceivedCostItem("expense", null) === false, "receive null → false");
ok(applyReceivedCostItem("expense", { id: 1 }) === false, "receive kaputt → false");
const remoteExp = { id: "rx", groupId: "gz", note: "Bus", amountCents: 200, payerDeviceId: "a", payerName: "A", participants: [{ deviceId: "a", name: "A" }, { deviceId: "b", name: "B" }], splitMode: "equal", createdBy: "a", createdAt: "t1", updatedAt: "t1" };
ok(applyReceivedCostItem("expense", remoteExp) === true, "receive Ausgabe übernommen");
ok(loadExpenses("gz").length === 1, "empfangene Ausgabe liegt in ihrer Gruppe");
// LWW: ältere Fassung verworfen
ok(applyReceivedCostItem("expense", { ...remoteExp, note: "Alt", updatedAt: "t0" }) === false, "ältere Fassung verworfen (LWW)");
ok(applyReceivedCostItem("expense", { ...remoteExp, note: "Neu", updatedAt: "t2" }) === true, "neuere Fassung übernommen (LWW)");
ok(loadExpenses("gz")[0].note === "Neu", "neuere Notiz aktiv");

// 6b. Robustheit gegen fehlerhafte Empfangs-Items (Reviewer-Befund):
//     die Schuld-Übersicht bleibt strukturell ausgeglichen.
applyReceivedCostItem("expense", { id: "bad1", groupId: "grob", note: "x", amountCents: 1000, payerDeviceId: "a", payerName: "A", participants: [], splitMode: "equal", createdBy: "a", createdAt: "t", updatedAt: "t" });
ok(computeDebts("grob").length === 0, "leere Teilnehmer → keine Phantom-Schuld (Zahler bekommt 0 gutgeschrieben)");
applyReceivedCostItem("expense", { id: "bad2", groupId: "grob", note: "y", amountCents: 10, payerDeviceId: "a", payerName: "A", participants: [{ deviceId: "a", name: "A" }, { deviceId: "a", name: "A" }, { deviceId: "b", name: "B" }], splitMode: "equal", createdBy: "a", createdAt: "t", updatedAt: "t" });
const dd = computeDebts("grob");
ok(dd.length === 1 && dd[0].fromDeviceId === "b" && dd[0].toDeviceId === "a" && dd[0].amountCents === 5, "doppelte Geräte-Id dedupliziert → b schuldet a 5 (Summe geht auf)");
applyReceivedCostItem("expense", { id: "bad3", groupId: "grob2", note: "z", amountCents: 10.7, payerDeviceId: "a", payerName: "A", participants: [{ deviceId: "a", name: "A" }, { deviceId: "b", name: "B" }], splitMode: "equal", createdBy: "a", createdAt: "t", updatedAt: "t" });
ok(loadExpenses("grob2")[0].amountCents === 11, "nicht-ganzzahliger Betrag beim Empfang gerundet (10,7 → 11)");

// 7. Pending
const room = "me:peer";
addCostPending(room, "expense", remoteExp);
addCostPending(room, "expense", { ...remoteExp, updatedAt: "t9" });
ok(loadCostPending(room).length === 1, "Pending: pro Item-Id eine Fassung");
removeCostPending(room, remoteExp.id);
ok(loadCostPending(room).length === 0, "Pending: entfernt");

// 8. Fanout-Event-Vertrag
let fired = null;
addEventListener("aregoland-send-cost-item", (e) => { fired = e.detail; });
announceCostItem("expense", remoteExp, ["dev2"]);
ok(fired && Array.isArray(fired.recipientDeviceIds) && fired.recipientDeviceIds[0] === "dev2", "announce feuert mit recipientDeviceIds");
ok(fired && fired.kind === "expense" && fired.item.id === "rx", "announce trägt kind + item");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
