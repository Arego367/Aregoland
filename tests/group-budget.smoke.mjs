// Smoke-Test für den Budget-Modus (src/app/lib/group-budget.ts).
//
// Abgesichert:
//   • Termin-Engine je MITGLIED: BudgetConfig erfüllt CreditSchedule strukturell,
//     Gutschriften werden mit festen Ids gerechnet, wiederholtes Lesen bucht
//     nichts doppelt, zwei „Geräte" errechnen dieselben Ids.
//   • Die drei Schutz-Schichten: feste Id, ein Tag zählt einmal (Zäsur,
//     startDate = heute), Gutschriften reisen NIE als Buchung.
//   • Vorgeschichte (1889): ein Mitglied, das nur die NEUESTE Einstellung kennt,
//     rechnet denselben Stand wie der Eigentümer — auch nach einer Änderung.
//   • Trennung je Mitglied UND je Gruppe (kein Übersprechen der Kassenbücher).
//   • Eigentümer-Regel: niemand setzt/bebucht ein fremdes Budget.
//   • applyIncoming…Config ist LWW; Ausgaben sind Insert-only + Grabstein-LWW.
//   • Pending-Outbox: je Slot nur der neueste Stand.
//   • Fanout-Vertrag: announceBudgetItem feuert mit recipientDeviceIds (Regr. 757ad).
//
// Läuft als:  npx tsx tests/group-budget.smoke.mjs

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
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const {
  setBudgetConfig, getBudgetConfig, listBudgetConfigs, budgetConfigKey,
  budgetCreditIdFor, migrateBudgetConfig, budgetBalanceCents, loadBudgetLedger,
  addBudgetExpense, removeBudgetExpense,
  applyIncomingBudgetConfig, applyIncomingBudgetEntry, applyReceivedBudgetItem,
  announceBudgetItem, budgetCount,
  addBudgetPending, loadBudgetPending, removeBudgetPending,
} = await import("../src/app/lib/group-budget.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");

// Die Bereichs-Toepfe am Daten-Verteiler anmelden (1655): seit dort spiegelt
// jede Aenderung an einem Kreis-Bereich auch auf die EIGENEN Geraete. Ohne
// Anmeldung ist der Spiegel ein No-op, und der Verteiler schreibt das laut auf
// stderr — ein gruener Lauf saehe im Gate-Protokoll aus wie ein kaputter.
// Gemessen wird der Spiegel selbst in `group-area-sync.smoke.mjs`.
initGroupAreaContentSync();


let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error("FAIL:", msg); } };
const today = new Date().toISOString().slice(0, 10);
// Fester Stichtag für die Stände: die Gutschriften werden gerechnet, nicht
// gebucht — ohne ihn hinge jede Zahl hier am Datum des Laufs.
const AT = "2026-07-15";

const G = "grp-1";
const ME = "devA";
const PARTNER = "devB";

// 1. Zäsur: startDate ist immer heute
const cfg = setBudgetConfig({ groupId: G, memberDeviceId: ME, amountCents: 200_00, rhythm: "monthly", dayOfMonth: 1 });
ok(cfg && cfg.startDate === today, "Zäsur: startDate = heute");
ok(cfg && cfg.amountCents === 20000 && cfg.active === true, "Einstellung: Betrag + aktiv");
ok(getBudgetConfig(G, ME)?.amountCents === 20000, "Einstellung gelesen");
ok(budgetConfigKey(G, ME) === "grp-1:devA", "Schlüssel je Gruppe+Mitglied");

// 2. Gutschriften: feste Id, idempotent
const past = { ...cfg, startDate: "2026-01-01", updatedAt: "2026-01-01T00:00:00.000Z" };
applyIncomingBudgetConfig(past); // ältere Zäsur reinschreiben? LWW: nein
ok(getBudgetConfig(G, ME)?.startDate === today, "LWW: ältere Einstellung wird nicht übernommen");

// Für die Termin-Prüfung eine Einstellung mit alter Zäsur direkt setzen (neueres updatedAt)
ok(applyIncomingBudgetConfig({ ...cfg, startDate: "2026-04-01", updatedAt: "2099-01-01T00:00:00.000Z" }), "LWW: neuere Einstellung übernommen");
const led1 = loadBudgetLedger(G, ME, AT);
ok(led1.length === 4, `Gutschriften: 4 Monatstermine (Apr–Jul), war ${led1.length}`);
ok(led1.every((e) => e.id === budgetCreditIdFor(G, ME, e.date)), "Gutschriften: feste Id je Termin");
ok(loadBudgetLedger(G, ME, AT).length === 4, "Gutschriften: zweites Lesen bucht nichts doppelt");
ok(budgetBalanceCents(G, ME, AT) === 80000, `Stand: 4 × 200 € = 800 €, war ${budgetBalanceCents(G, ME, AT) / 100}`);

// 3. Ausgabe zieht ab
const exp = addBudgetExpense({ groupId: G, memberDeviceId: ME, amountCents: 12_50, note: "  Kaffee  " });
ok(exp && exp.kind === "expense" && exp.amountCents === 1250, "Ausgabe angelegt");
ok(exp && exp.note === "Kaffee", "Ausgabe: Notiz getrimmt");
ok(budgetBalanceCents(G, ME, AT) === 80000 - 1250, "Stand: Ausgabe abgezogen");
ok(addBudgetExpense({ groupId: G, memberDeviceId: ME, amountCents: 0 }) === null, "Ausgabe 0 wird abgelehnt");

// 4. Grabstein
const gone = removeBudgetExpense(exp.id, ME);
ok(gone && gone.deleted === true, "Ausgabe: Grabstein gesetzt");
ok(removeBudgetExpense("gbe-fremd", ME) === null, "Rücknahme: unbekannte Id → null");
ok(budgetBalanceCents(G, ME, AT) === 80000, "Stand: zurückgenommene Ausgabe zählt nicht");
ok(!loadBudgetLedger(G, ME, AT).some((e) => e.id === exp.id), "Kassenbuch: Grabstein ausgeblendet");

// 5. Schutz 3 — Gutschriften reisen NIE P2P
const foreignCredit = {
  id: budgetCreditIdFor(G, PARTNER, "2026-07-01"), groupId: G, memberDeviceId: PARTNER,
  kind: "credit", amountCents: 999_00, date: "2026-07-01", createdAt: "2026-07-01T00:00:00.000Z",
};
ok(applyIncomingBudgetEntry(foreignCredit) === false, "Schutz 3: Gutschrift wird nicht übernommen");
ok(budgetBalanceCents(G, PARTNER) === 0, "Schutz 3: fremde Gutschrift verändert den Stand nicht");

// 6. Fremde Ausgabe: Insert-only + Validierung
const remoteExp = {
  id: "gbe-remote", groupId: G, memberDeviceId: PARTNER, kind: "expense",
  amountCents: 30_00, date: "2026-07-10", note: "Kino",
  createdAt: "2026-07-10T10:00:00.000Z", updatedAt: "2026-07-10T10:00:00.000Z",
};
ok(applyIncomingBudgetEntry(remoteExp) === true, "Fremde Ausgabe übernommen");
ok(applyIncomingBudgetEntry(remoteExp) === false, "Fremde Ausgabe: gleiche Fassung ist No-Op");
ok(budgetBalanceCents(G, PARTNER) === -3000, "Fremde Ausgabe zählt im Kassenbuch des Partners");
ok(applyIncomingBudgetEntry({ ...remoteExp, amountCents: 9_999_00, updatedAt: "2026-07-11T10:00:00.000Z" }) === true, "Grabstein/LWW: neuere Fassung greift");
ok(budgetBalanceCents(G, PARTNER) === -100000, "Empfang: Betrag auf 1000 € gedeckelt");
ok(applyIncomingBudgetEntry({ id: "x", groupId: G }) === false, "Empfang: kaputte Form abgelehnt");

// 7. Eigentümer-Regel
ok(applyReceivedBudgetItem("entry", { ...remoteExp, id: "gbe-r2" }, PARTNER) === true, "Eigentümer darf sein Budget bebuchen");
ok(applyReceivedBudgetItem("entry", { ...remoteExp, id: "gbe-r3" }, "devFremd") === false, "Fremder darf ein fremdes Budget NICHT bebuchen");
ok(applyReceivedBudgetItem("config", { ...cfg, memberDeviceId: PARTNER, updatedAt: "2099-02-01T00:00:00.000Z" }, "devFremd") === false, "Fremder darf ein fremdes Budget NICHT einstellen");
ok(applyReceivedBudgetItem("config", { groupId: G, memberDeviceId: PARTNER, amountCents: 5000, rhythm: "monthly", dayOfMonth: 1, startDate: today, active: true, updatedAt: "2099-02-01T00:00:00.000Z" }, PARTNER) === true, "Eigentümer darf sein Budget einstellen");

// 8. Trennung je Mitglied + je Gruppe
ok(budgetBalanceCents("grp-2", ME) === 0, "Andere Gruppe: eigenes Kassenbuch");
ok(listBudgetConfigs(G).length === 2 && budgetCount(G) === 2, "Übersicht: beide Mitglieder der Gruppe");
ok(listBudgetConfigs("grp-2").length === 0, "Übersicht: kein Übersprechen zwischen Gruppen");

// 9. Zwei „Geräte" errechnen dieselben Ids
ok(budgetCreditIdFor(G, ME, "2026-05-01") === `gb-${G}-${ME}-2026-05-01`, "Feste Id ist geräte-unabhängig");

// 10. Pending-Outbox
const room = "room-1";
addBudgetPending(room, { kind: "config", item: cfg });
addBudgetPending(room, { kind: "config", item: { ...cfg, amountCents: 30000 } });
ok(loadBudgetPending(room).length === 1, "Pending: je Slot nur die neueste Fassung");
ok(loadBudgetPending(room)[0].item.amountCents === 30000, "Pending: neuester Stand gewinnt");
addBudgetPending(room, { kind: "entry", item: remoteExp });
ok(loadBudgetPending(room).length === 2, "Pending: Einstellung + Ausgabe sind eigene Slots");
removeBudgetPending(room, { kind: "config", item: cfg });
removeBudgetPending(room, { kind: "entry", item: remoteExp });
ok(loadBudgetPending(room).length === 0, "Pending: geleert");
ok(localStorage.getItem("aregoland_budget_pending_" + room) === null, "Pending: leerer Schlüssel entfernt");


// 11. ANGRIFFE — die Id WÄHLT die Zeile, sie ERTEILT keine Autorität.
// Angreifer ist ein ECHTES, konto-gebundenes Mitglied derselben Gruppe: er trägt
// seinen EIGENEN Namen als Eigentümer ein (Eigentümer-Prüfung passiert) und lenkt
// das Paket über die Id auf eine FREMDE Zeile.
const ATT = "devAttacker";
// (a) Fremde GUTSCHRIFT per Id überschreiben — Gutschrift-Ids sind vorausberechenbar
const victimCredit = budgetCreditIdFor(G, ME, "2026-05-01");
const balBefore = budgetBalanceCents(G, ME, AT);
ok(applyReceivedBudgetItem("entry", {
  id: victimCredit, groupId: G, memberDeviceId: ATT, kind: "expense", amountCents: 0,
  date: "2026-05-01", createdAt: "2026-05-01T00:00:00.000Z", updatedAt: "2099-01-01T00:00:00.000Z",
}, ATT) === false, "Angriff: fremde Gutschrift per Id überschreiben wird abgelehnt");
ok(budgetBalanceCents(G, ME, AT) === balBefore, "Angriff: Stand des Opfers unverändert");
// (b) Fremde AUSGABE per Grabstein löschen
const victimExp = addBudgetExpense({ groupId: G, memberDeviceId: ME, amountCents: 4000, note: "Opfer" });
ok(applyReceivedBudgetItem("entry", { ...victimExp, memberDeviceId: ATT, deleted: true, updatedAt: "2099-01-01T00:00:00.000Z" }, ATT) === false,
  "Angriff: fremde Ausgabe löschen wird abgelehnt");
ok(loadBudgetLedger(G, ME, AT).some((e) => e.id === victimExp.id), "Angriff: fremde Ausgabe lebt weiter");
// (c) Gruppen-Grenze: Id aus Gruppe G, aber als Gruppe grp-2 deklariert
ok(applyReceivedBudgetItem("entry", { ...victimExp, groupId: "grp-2", deleted: true, updatedAt: "2099-01-01T00:00:00.000Z" }, ME) === false,
  "Angriff: Zeile aus fremder Gruppe treffen wird abgelehnt");
ok(loadBudgetLedger(G, ME, AT).some((e) => e.id === victimExp.id), "Angriff: Zeile der anderen Gruppe unberührt");
// (d) Id-Band: eine Ausgabe darf NIE eine `gb-`-Gutschrift-Id tragen
ok(applyIncomingBudgetEntry({
  id: budgetCreditIdFor(G, ATT, "2026-06-01"), groupId: G, memberDeviceId: ATT, kind: "expense",
  amountCents: 100, date: "2026-06-01", createdAt: "x", updatedAt: "2099-01-01T00:00:00.000Z",
}) === false, "Id-Band: Ausgabe mit Gutschrift-Id wird abgelehnt");
// (e) Eigene Ausgabe darf der Eigentümer sehr wohl zurücknehmen (Gegenprobe)
ok(applyReceivedBudgetItem("entry", { ...victimExp, deleted: true, updatedAt: "2099-01-01T00:00:00.000Z" }, ME) === true,
  "Gegenprobe: der Eigentümer nimmt seine eigene Ausgabe zurück");
// (f) Kontingent je Mitglied+Gruppe bremst eine Flut
let accepted = 0;
for (let i = 0; i < 200; i++) {
  if (applyIncomingBudgetEntry({
    id: `gbe-flood-${i}`, groupId: "grp-flood", memberDeviceId: ATT, kind: "expense",
    amountCents: 100, date: "2026-07-01", createdAt: "x", updatedAt: "2026-07-01T00:00:00.000Z",
  })) accepted++;
}
ok(accepted === 150, `Kontingent: Flut bei 150 gestoppt, war ${accepted}`);

// 12. Fanout-Vertrag (Regr. 757ad)
let fired = null;
addEventListener("aregoland-send-budget-item", (e) => { fired = e.detail; });
announceBudgetItem("config", cfg, ["devB", "devC"]);
ok(fired && Array.isArray(fired.recipientDeviceIds) && fired.recipientDeviceIds[0] === "devB", "announce feuert mit recipientDeviceIds");
ok(fired && fired.kind === "config" && fired.item.memberDeviceId === ME, "announce trägt kind + item");
fired = null;
announceBudgetItem("entry", null, ["devB"]);
ok(fired === null, "announce ohne Item feuert nicht");

// 12b. Die Heilung stempelt an ihren Vorgänger, nicht an die Uhr (1889y).
//      Beim Taschengeld hat eine auf `Date.now()` stempelnde Heilung eine
//      jüngere Entscheidung zurückgedreht (1889m). Hier war dasselbe Muster nur
//      deshalb harmlos, weil je Einstellung genau ein Gerät schreibt — eine
//      Zusage über die Einmaligkeit der `deviceId`. Gemessen wird jetzt, dass
//      es auch ohne sie hält: eine veraltete, geheilte Fassung trifft nach
//      einer jüngeren Entscheidung ein.
{
  const G = "grp-heal";
  store.delete("aregoland_budget_config"); store.delete("aregoland_budget_ledger");
  const alt = { groupId: G, memberDeviceId: ME, amountCents: 20_00, rhythm: "weekly", weekday: 2, startDate: "2026-09-02", active: true, updatedAt: "2026-09-02T08:00:00.000Z" };
  applyIncomingBudgetConfig(alt);
  const led = JSON.parse(store.get("aregoland_budget_ledger") ?? "[]");
  led.push({ id: budgetCreditIdFor(G, ME, "2026-09-01"), groupId: G, memberDeviceId: ME, kind: "credit", amountCents: 16_81, date: "2026-09-01", createdAt: "2026-09-01T07:00:00.000Z" });
  store.set("aregoland_budget_ledger", JSON.stringify(led));
  const geheilt = migrateBudgetConfig(G, ME);
  ok(geheilt && geheilt.carried.length === 1, "Heilung: der Altbestand wird gehoben");
  ok(geheilt && geheilt.updatedAt > alt.updatedAt, "Heilung: sie ist jünger als die Fassung, die sie heilt (sie verbreitet sich)");
  // Die jüngere Entscheidung des Eigentümers — die geheilte Fassung trifft DANACH ein.
  const neuerBetrag = { ...alt, amountCents: 50_00, history: [], carried: [], updatedAt: "2026-09-14T08:00:00.000Z" };
  ok(geheilt && geheilt.updatedAt < neuerBetrag.updatedAt, "Heilung: und älter als jede spätere Entscheidung");
  store.delete("aregoland_budget_config"); store.delete("aregoland_budget_ledger");
  applyIncomingBudgetConfig(neuerBetrag);
  applyIncomingBudgetConfig(geheilt);
  ok(getBudgetConfig(G, ME).amountCents === 50_00, `Heilung dreht die jüngere Entscheidung NICHT zurück, war ${getBudgetConfig(G, ME).amountCents}`);
  ok((getBudgetConfig(G, ME).carried ?? []).length === 1, "… und der Altbestand kommt trotzdem an");
  store.delete("aregoland_budget_config"); store.delete("aregoland_budget_ledger");
}

// 13. Vorgeschichte (1889): der Eigentümer ändert seinen Frei-Betrag, ein
//     Mitglied kennt nur die NEUESTE Fassung. Vorher rechnete das Mitglied erst
//     ab der letzten Änderung und zeigte weniger als der Eigentümer — still.
{
  const plusDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  const H = "grp-hist";
  const wd = new Date(today + "T00:00:00Z").getUTCDay();
  setBudgetConfig({ groupId: H, memberDeviceId: ME, amountCents: 100_00, rhythm: "weekly", weekday: wd });
  const neu = setBudgetConfig({ groupId: H, memberDeviceId: ME, amountCents: 5_00, rhythm: "weekly", weekday: (wd + 1) % 7 });
  const spaeter = plusDays(today, 14);
  const beimEigentuemer = budgetBalanceCents(H, ME, spaeter);
  ok(beimEigentuemer === 100_00 + 2 * 5_00, `Vorgeschichte: Eigentümer 100 € + 2 × 5 €, war ${beimEigentuemer}`);
  const ownerStore = new Map(store);
  store.delete("aregoland_budget_config");
  store.delete("aregoland_budget_ledger");
  ok(applyReceivedBudgetItem("config", neu, ME) === true, "Vorgeschichte: Mitglied übernimmt die neueste Fassung");
  ok(budgetBalanceCents(H, ME, spaeter) === beimEigentuemer, `Vorgeschichte: Mitglied zeigt denselben Stand, war ${budgetBalanceCents(H, ME, spaeter)}`);
  ok(JSON.stringify(loadBudgetLedger(H, ME, spaeter).map((e) => [e.id, e.amountCents]))
    === JSON.stringify((() => { const m = new Map(store); store.clear(); for (const [k, v] of ownerStore) store.set(k, v);
      const rows = loadBudgetLedger(H, ME, spaeter).map((e) => [e.id, e.amountCents]); store.clear(); for (const [k, v] of m) store.set(k, v); return rows; })()),
    "Vorgeschichte: Mitglied sieht dieselben Zeilen");
  // Altbestand: eine Einstellung ohne Vorgeschichte, deren erste Gutschrift nur
  // beim Eigentümer gespeichert liegt. Nach der Hebung sieht das Mitglied sie.
  store.clear(); for (const [k, v] of ownerStore) store.set(k, v);
  const L = "grp-alt";
  const alt = { groupId: L, memberDeviceId: ME, amountCents: 5_00, rhythm: "weekly", weekday: 2, startDate: "2026-09-02", active: true, updatedAt: "2026-09-02T08:00:00.000Z" };
  ok(applyIncomingBudgetConfig(alt) === true, "Altbestand: Einstellung ohne Vorgeschichte liegt da");
  const ledger = JSON.parse(store.get("aregoland_budget_ledger") ?? "[]");
  ledger.push({ id: budgetCreditIdFor(L, ME, "2026-09-01"), groupId: L, memberDeviceId: ME, kind: "credit", amountCents: 16_81, date: "2026-09-01", createdAt: "2026-09-01T07:00:00.000Z" });
  store.set("aregoland_budget_ledger", JSON.stringify(ledger));
  ok(budgetBalanceCents(L, ME, "2026-09-15") === 16_81 + 2 * 5_00, "Altbestand: Eigentümer 16,81 € + 2 × 5 €");
  const gehoben = migrateBudgetConfig(L, ME);
  ok(gehoben && gehoben.carried.length === 1 && gehoben.updatedAt > alt.updatedAt, "Altbestand: Hebung trägt die gespeicherte Gutschrift");
  ok(migrateBudgetConfig(L, ME) === null, "Altbestand: zweite Hebung ist ein No-Op");
  ok(budgetBalanceCents(L, ME, "2026-09-15") === 16_81 + 2 * 5_00, "Altbestand: Stand beim Eigentümer bleibt (keine Doppel-Gutschrift)");
  store.delete("aregoland_budget_config"); store.delete("aregoland_budget_ledger");
  applyIncomingBudgetConfig(alt);
  ok(budgetBalanceCents(L, ME, "2026-09-15") === 2 * 5_00, "Altbestand: Mitglied ohne Hebung sieht nur 10 € (der gemeldete Fall)");
  ok(applyIncomingBudgetConfig(gehoben) === true && budgetBalanceCents(L, ME, "2026-09-15") === 16_81 + 2 * 5_00, "Altbestand: nach der Hebung derselbe Stand");
  ok(applyIncomingBudgetConfig({ ...gehoben, carried: [{ id: "gbe-x", date: "2026-09-01", amountCents: 1 }], updatedAt: "2099-03-01T00:00:00.000Z" }) === false, "Empfang: carried außerhalb des Gutschrift-Bands abgelehnt");
  // 1889d: eine ÄLTERE, reichere Fassung nach einer späteren, ärmeren — carried
  // wird vereinigt, die ärmere gewinnt nicht.
  store.delete("aregoland_budget_config"); store.delete("aregoland_budget_ledger");
  applyIncomingBudgetConfig({ ...gehoben, carried: [], updatedAt: "2099-04-01T00:00:00.000Z" });
  ok(budgetBalanceCents(L, ME, "2026-09-15") === 2 * 5_00, "Vereinigung: die ärmere, spätere Fassung allein zeigt 10 €");
  ok(applyIncomingBudgetConfig(gehoben) === true && budgetBalanceCents(L, ME, "2026-09-15") === 16_81 + 2 * 5_00, "Vereinigung: die ältere, reichere Fassung heilt den Stand");
  ok(getBudgetConfig(L, ME).updatedAt === "2099-04-01T00:00:00.000Z", "Vereinigung: die Einstellung selbst bleibt die spätere (LWW)");
  store.clear(); for (const [k, v] of ownerStore) store.set(k, v);
}

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
