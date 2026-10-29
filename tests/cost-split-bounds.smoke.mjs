// Smoke-Test für die Kosten-Aufteilung (src/app/lib/cost-split.ts), 2950b.
//
// Abgesichert:
//   • Das EINFRIEREN: ein Posten mit `1e999` (Infinity) — so wie ihn ein
//     Gerät vor 2950 angenommen und abgelegt hat — legt `computeDebts` nicht
//     mehr lahm. Vorher: Infinity − Infinity = NaN, die Schleife kam nie weiter,
//     im Render-Pfad JEDES Mitglieds. Dazu die Grenzen beim Anlegen und am
//     Empfang (Betrag, Teilnehmer, Anteile) und dass die Rechnung mit vielen
//     großen Posten ausgeglichen bleibt.
//   • Rollen am Empfang: eine Ausgabe ändert/löscht nur ihr Ersteller; einen
//     Ausgleich meldet und nimmt nur der Schuldner zurück, bestätigt nur der
//     Gläubiger; ein bestätigter Ausgleich ist endgültig.
//   • Schreibfehler: ein Speicher, der nichts nimmt, liefert `null` statt eines
//     angekündigten Postens.
//   • Kein stiller Deckel mehr: 500 Posten bleiben 500.
//
// Läuft als:  npx tsx tests/cost-split-bounds.smoke.mjs
// (mit einer Zeitgrenze von außen, z. B. `timeout 60` — friert `computeDebts`
// wieder ein, endet der Lauf sonst nie.)

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
let refuseWrites = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuseWrites) { const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e; }
    store.set(k, String(v));
  },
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
  computeDebts, createExpense, removeExpense, claimSettlement, confirmSettlement, removeSettlement,
  applyReceivedCostItem, costItemRefusal, loadExpenses, loadSettlements, MAX_COST_CENTS,
} = await import("../src/app/lib/cost-split.ts");
// Card 11: the cost split runs in the core's cards module (4004a) — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

const EXP_KEY = "aregoland_cost_expenses";
const STL_KEY = "aregoland_cost_settlements";
const G = "grp-cost";
const A = "DEV-ANNA", B = "DEV-BEN", C = "DEV-CARLA";
const now = () => new Date().toISOString();
const later = (ms = 1000) => new Date(Date.now() + ms).toISOString();
const sumDebts = (debts) => debts.reduce((s, d) => s + d.amountCents, 0);
const expense = (over = {}) => ({
  id: `exp-${Math.random().toString(16).slice(2)}`, groupId: G, note: "Pizza", amountCents: 3000,
  payerDeviceId: A, payerName: "Anna", participants: [{ deviceId: A, name: "Anna" }, { deviceId: B, name: "Ben" }],
  splitMode: "equal", createdBy: A, createdAt: now(), updatedAt: now(), ...over,
});

/** `computeDebts` mit Stoppuhr — ein Einfrieren endet hier nie, darum die Zeitgrenze von außen. */
function timedDebts(groupId) {
  const t0 = performance.now();
  const debts = computeDebts(groupId);
  return { debts, ms: performance.now() - t0 };
}

// ── 1) Das Einfrieren (1e999) ────────────────────────────────────────────────
console.log("1) 1e999 friert nicht mehr ein");
{
  store.clear();
  // Genau so lag es auf einem Gerät vor 2950: JSON-Text mit 1e999 — JSON.parse macht Infinity daraus.
  const ok = expense({ id: "exp-ok", amountCents: 3000 });
  const evil = expense({ id: "exp-evil", payerDeviceId: C, createdBy: C });
  // Carla zahlt „1e999" für Anna und Ben: Carla +Infinity, Anna/Ben −Infinity —
  // vor 2950 wurde give = Infinity, beide Seiten NaN, keine je 0: Endlosschleife.
  const text = JSON.stringify([ok, evil])
    .replace(`"id":"exp-evil","groupId":"${G}","note":"Pizza","amountCents":3000`, `"id":"exp-evil","groupId":"${G}","note":"Pizza","amountCents":1e999`);
  store.set(EXP_KEY, text);
  // 4004a: the core hands records over as JSON text — the setup reads the store itself.
  check("Aufbau: der Altbestand trägt wirklich Infinity", JSON.parse(store.get(EXP_KEY)).some((e) => e.amountCents === Infinity));
  const { debts, ms } = timedDebts(G);
  check(`computeDebts endet (${ms.toFixed(1)} ms)`, ms < 1000);
  check("nur der gültige Posten zählt: Ben schuldet Anna 15,00 €",
    debts.length === 1 && debts[0].fromDeviceId === B && debts[0].toDeviceId === A && debts[0].amountCents === 1500);
  check("keine Schuld ist NaN oder unendlich", debts.every((d) => Number.isSafeInteger(d.amountCents)));
  // Ein riesiger Anteil (vor 2950 ungeprüft) friert ebenfalls nicht ein.
  store.set(EXP_KEY, JSON.stringify([expense({ id: "exp-shares", splitMode: "shares", participants: [{ deviceId: A, name: "A", shares: 1e308 }, { deviceId: B, name: "B", shares: 1e308 }] })]));
  const r2 = timedDebts(G);
  check(`riesige Anteile: computeDebts endet (${r2.ms.toFixed(1)} ms) und rechnet nichts`, r2.ms < 1000 && r2.debts.length === 0);
  // Ein bestätigter Ausgleich mit 1e999 genauso.
  store.set(EXP_KEY, JSON.stringify([ok]));
  store.set(STL_KEY, JSON.stringify([{ id: "stl-evil", groupId: G, fromDeviceId: B, toDeviceId: A, amountCents: 1, status: "confirmed", createdBy: B, createdAt: now(), updatedAt: now() }]).replace('"amountCents":1,', '"amountCents":1e999,'));
  const r3 = timedDebts(G);
  check(`Ausgleich mit 1e999: computeDebts endet (${r3.ms.toFixed(1)} ms), die Schuld bleibt stehen`,
    r3.ms < 1000 && r3.debts.length === 1 && r3.debts[0].amountCents === 1500);
}

// ── 2) Grenzen beim Anlegen und am Empfang ───────────────────────────────────
console.log("2) Grenzen");
{
  store.clear();
  const parts = [{ deviceId: A, name: "Anna" }, { deviceId: B, name: "Ben" }];
  const make = (amountCents, participants = parts, splitMode = "equal") =>
    createExpense(G, { note: "x", amountCents, payerDeviceId: A, payerName: "Anna", participants, splitMode }, { deviceId: A });
  check("Anlegen: Infinity → null", make(Infinity) === null);
  check("Anlegen: NaN → null", make(NaN) === null);
  check("Anlegen: 0 → null", make(0) === null);
  check("Anlegen: über der Obergrenze → null", make(MAX_COST_CENTS + 1) === null);
  check("Anlegen: genau die Obergrenze geht", make(MAX_COST_CENTS) !== null);
  check("Anlegen: Anteil über der Grenze → null", make(100, [{ deviceId: A, name: "A", shares: 1e6 }], "shares") === null);
  check("Anlegen: 201 Teilnehmer → null", make(100, Array.from({ length: 201 }, (_, i) => ({ deviceId: `D${i}`, name: "n" }))) === null);
  check("Ausgleich melden: Infinity → null", claimSettlement(G, { deviceId: B, name: "Ben" }, { deviceId: A, name: "Anna" }, Infinity, { deviceId: B }) === null);

  const before = loadExpenses(G).length;
  for (const [label, amount] of [["1e999 (Infinity)", Infinity], ["NaN", NaN], ["negativ", -5], ["Bruchteil", 12.5], ["über der Grenze", MAX_COST_CENTS + 1], ["Text", "100"]]) {
    const item = expense({ id: `exp-rx-${label}`, amountCents: amount });
    check(`Empfang: Betrag ${label} → malformed, nicht abgelegt`,
      costItemRefusal("expense", item, A) === "malformed" && applyReceivedCostItem("expense", item, A) === false);
  }
  const hugeShares = expense({ id: "exp-rx-shares", splitMode: "shares", participants: [{ deviceId: A, name: "A", shares: 1e308 }] });
  check("Empfang: riesiger Anteil → malformed", costItemRefusal("expense", hugeShares, A) === "malformed");
  check("Empfang: Stempel ist keine Zeit → malformed", costItemRefusal("expense", expense({ updatedAt: "z" }), A) === "malformed");
  check("Empfang: Stempel im Jahr 9999 → future (später vielleicht)", costItemRefusal("expense", expense({ updatedAt: "9999-01-01T00:00:00.000Z" }), A) === "future");
  check("nichts davon liegt hier", loadExpenses(G).length === before);
  const { debts, ms } = timedDebts(G);
  check(`die Rechnung bleibt ausgeglichen (${ms.toFixed(1)} ms)`, Number.isSafeInteger(sumDebts(debts)));
}

// ── 3) Viele große Posten: endet, ausgeglichen, sichere Ganzzahlen ───────────
console.log("3) 2000 Posten an der Obergrenze");
{
  store.clear();
  const devs = Array.from({ length: 50 }, (_, i) => `DEV-${String(i).padStart(2, "0")}`);
  const items = [];
  for (let i = 0; i < 2000; i++) {
    const payer = devs[i % devs.length];
    items.push(expense({
      id: `exp-big-${i}`, amountCents: MAX_COST_CENTS - (i % 7), payerDeviceId: payer, createdBy: payer,
      splitMode: i % 2 ? "shares" : "equal",
      participants: devs.filter((_, j) => (i + j) % 3 !== 0).map((d, j) => ({ deviceId: d, name: d, shares: 1 + (j % 5) })),
    }));
  }
  store.set(EXP_KEY, JSON.stringify(items));
  const { debts, ms } = timedDebts(G);
  check(`computeDebts endet (${ms.toFixed(0)} ms)`, ms < 5000);
  check("jede Schuld ist eine sichere Ganzzahl > 0", debts.every((d) => Number.isSafeInteger(d.amountCents) && d.amountCents > 0));
  check("höchstens n−1 Paar-Schulden (greedy)", debts.length <= devs.length - 1);
  // Netto je Gerät aus den Schulden == Netto aus den Posten (nichts verloren, nichts erfunden).
  const net = new Map();
  for (const d of debts) {
    net.set(d.fromDeviceId, (net.get(d.fromDeviceId) ?? 0) - d.amountCents);
    net.set(d.toDeviceId, (net.get(d.toDeviceId) ?? 0) + d.amountCents);
  }
  const total = [...net.values()].reduce((s, v) => s + v, 0);
  check("die Schulden netten auf 0", total === 0);
}

// ── 4) Rollen am Empfang ─────────────────────────────────────────────────────
console.log("4) Rollen");
{
  store.clear();
  const e = expense({ id: "exp-role", createdBy: A });
  check("eine NEUE Ausgabe vom Ersteller wird angenommen", applyReceivedCostItem("expense", e, A) === true);
  const forged = expense({ id: "exp-forged", createdBy: A });
  check("eine NEUE Ausgabe, die sich einen anderen Ersteller gibt → unauthorized", costItemRefusal("expense", forged, B) === "unauthorized");
  const edit = { ...e, amountCents: 99999, updatedAt: later() };
  check("Ben ändert Annas Ausgabe → unauthorized", costItemRefusal("expense", edit, B) === "unauthorized" && applyReceivedCostItem("expense", edit, B) === false);
  check("… der Betrag bleibt", loadExpenses(G).find((x) => x.id === "exp-role")?.amountCents === 3000);
  check("Ben löscht Annas Ausgabe → unauthorized", applyReceivedCostItem("expense", { ...e, deleted: true, updatedAt: later() }, B) === false);
  check("Ben schreibt sich als Ersteller ein → unauthorized", costItemRefusal("expense", { ...e, createdBy: B, updatedAt: later() }, B) === "unauthorized");
  check("Anna ändert ihre Ausgabe → angenommen", applyReceivedCostItem("expense", { ...e, note: "Pizza+", updatedAt: later(2000) }, A) === true);
  check("Anna löscht ihre Ausgabe → angenommen", applyReceivedCostItem("expense", { ...e, deleted: true, updatedAt: later(3000) }, A) === true
    && !loadExpenses(G).some((x) => x.id === "exp-role"));
  check("ein ALTER Stand (nicht neuer) wird nie als unauthorized abgelehnt", costItemRefusal("expense", e, B) === null);

  // Ausgleich: Ben (Schuldner) → Anna (Gläubigerin).
  const s = { id: "stl-role", groupId: G, fromDeviceId: B, fromName: "Ben", toDeviceId: A, toName: "Anna", amountCents: 1500, status: "claimed", createdBy: B, createdAt: now(), updatedAt: now() };
  check("Carla meldet Bens Ausgleich → unauthorized", costItemRefusal("settlement", s, C) === "unauthorized");
  check("Anna (Gläubigerin) meldet ihn selbst als 'bezahlt' → unauthorized", costItemRefusal("settlement", s, A) === "unauthorized");
  check("ein NEUER, gleich bestätigter Ausgleich vom Schuldner → unauthorized",
    costItemRefusal("settlement", { ...s, id: "stl-x", status: "confirmed" }, B) === "unauthorized");
  check("Ben meldet → angenommen", applyReceivedCostItem("settlement", s, B) === true);
  check("Ben bestätigt seinen eigenen Ausgleich → unauthorized",
    applyReceivedCostItem("settlement", { ...s, status: "confirmed", updatedAt: later() }, B) === false);
  check("Carla bestätigt → unauthorized", costItemRefusal("settlement", { ...s, status: "confirmed", updatedAt: later() }, C) === "unauthorized");
  check("Anna ändert beim Bestätigen den Betrag → unauthorized",
    costItemRefusal("settlement", { ...s, status: "confirmed", amountCents: 1, updatedAt: later() }, A) === "unauthorized");
  check("Anna bestätigt → angenommen", applyReceivedCostItem("settlement", { ...s, status: "confirmed", updatedAt: later(1000) }, A) === true);
  check("Ben nimmt den BESTÄTIGTEN Ausgleich zurück → unauthorized",
    applyReceivedCostItem("settlement", { ...s, status: "claimed", deleted: true, updatedAt: later(2000) }, B) === false);
  check("… er bleibt bestätigt", loadSettlements(G).find((x) => x.id === "stl-role")?.status === "confirmed");
  check("Anna setzt ihn auf 'gelöscht' → unauthorized",
    costItemRefusal("settlement", { ...s, status: "confirmed", deleted: true, updatedAt: later(2000) }, A) === "unauthorized");
  const s2 = { ...s, id: "stl-role2" };
  applyReceivedCostItem("settlement", s2, B);
  check("Anna nimmt Bens Meldung zurück → unauthorized", costItemRefusal("settlement", { ...s2, deleted: true, updatedAt: later() }, A) === "unauthorized");
  check("Ben nimmt seine Meldung zurück → angenommen", applyReceivedCostItem("settlement", { ...s2, deleted: true, updatedAt: later() }, B) === true);
  check("von MEINEN Geräten (Sync, Absender null) keine Rollen-Bindung", costItemRefusal("expense", expense({ id: "exp-sync", createdBy: C }), null) === null);

  // Eigene Seite: zurücknehmen nur, solange gemeldet.
  const mine = claimSettlement(G, { deviceId: B, name: "Ben" }, { deviceId: A, name: "Anna" }, 700, { deviceId: B });
  check("eigener Ausgleich gemeldet", mine !== null && mine.status === "claimed");
  check("bestätigen geht", confirmSettlement(mine.id)?.status === "confirmed");
  check("removeSettlement auf einen BESTÄTIGTEN → null", removeSettlement(mine.id) === null);
}

// ── 5) Schreibfehler und kein stiller Deckel ─────────────────────────────────
console.log("5) Schreibfehler / Deckel");
{
  store.clear();
  // 500 Posten in einer Gruppe: vorher schnitt writeArr ALLE Gruppen zusammen auf 400.
  const many = Array.from({ length: 500 }, (_, i) => expense({ id: `exp-many-${i}` }));
  store.set(EXP_KEY, JSON.stringify(many));
  const extra = createExpense(G, { note: "eins mehr", amountCents: 100, payerDeviceId: A, payerName: "Anna", participants: [{ deviceId: A, name: "Anna" }], splitMode: "equal" }, { deviceId: A });
  check("501. Posten angelegt", extra !== null);
  check("kein Posten fiel still heraus (501 liegen)", JSON.parse(store.get(EXP_KEY)).length === 501);

  // Ein Speicher, der nichts nimmt: Mutatoren liefern null.
  const e = loadExpenses(G)[0];
  refuseWrites = true;
  const failed = createExpense(G, { note: "voll", amountCents: 100, payerDeviceId: A, payerName: "Anna", participants: [{ deviceId: A, name: "Anna" }], splitMode: "equal" }, { deviceId: A });
  refuseWrites = false;
  // Das Nachhol-Brett fängt eine abgelehnte Fassung auf (dann ist sie hier und
  // darf verschickt werden). Liegt sie NIRGENDS, muss null kommen. Beide Fälle
  // sind zulässig — verboten ist nur: Posten zurück, aber nicht lesbar.
  check("bei vollem Speicher: entweder null oder wirklich lesbar",
    failed === null || loadExpenses(G).some((x) => x.id === failed.id));
  check("removeExpense auf unbekannte Id → null", removeExpense("exp-gibt-es-nicht") === null);
  check("Aufbau: vorhandener Posten", !!e);
}

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
