// Smoke-Test fürs Taschengeld (src/app/lib/pocket-money.ts).
//
// Abgesichert:
//   • computeDueCreditDates: deterministische Termine (weekly/monthly),
//     inaktiv = leer, 370-Tage-Boden, 120er-Deckel.
//   • ensurePocketMoneyCredits: materialisiert mit festen Ids, zweiter Lauf
//     ist ein No-Op (keine Doppel-Buchung), zwei „Geräte" errechnen dieselben
//     Ids; der Stand stimmt.
//   • setPocketMoneyConfig: Zäsur (startDate = heute); applyIncoming…Config
//     ist LWW; applyIncoming…Entry ist Insert-only und validiert.
//   • Pending-Outbox: je Kind nur die neueste Einstellung.
//
// Läuft als:  npx tsx tests/pocket-money.smoke.mjs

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
  computeDueCreditDates, creditIdFor, ensurePocketMoneyCredits,
  pocketMoneyBalanceCents, setPocketMoneyConfig, applyIncomingPocketMoneyConfig,
  applyIncomingPocketMoneyEntry, loadPocketMoneyLedger, getPocketMoneyConfig,
  addPocketMoneyPending, loadPocketMoneyPending, formatCents,
  addPocketMoneyExpense, addPocketMoneyRequest, resolvePocketMoneyRequest,
  markPocketMoneyPaid, confirmPocketMoneyReceived, loadPocketMoneyRequests,
  applyPocketMoneyEntryFromPeer, applyPocketMoneyRequestFromPeer,
} = await import("../src/app/lib/pocket-money.ts");

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

const CHILD = "AC-KIND";

// 1) Termin-Rechnung
const weeklyCfg = { childId: CHILD, amountCents: 250, rhythm: "weekly", weekday: 6, startDate: "2026-06-01", active: true, configuredBy: "AC-V", updatedAt: "2026-06-01T00:00:00Z" };
// 2026-06-01 ist ein Montag; Samstage bis zum 15.: 06., 13.
const weeklyDates = computeDueCreditDates(weeklyCfg, "2026-06-15");
check("weekly: genau die Samstage im Fenster", JSON.stringify(weeklyDates) === JSON.stringify(["2026-06-06", "2026-06-13"]));
const monthlyCfg = { ...weeklyCfg, rhythm: "monthly", weekday: undefined, dayOfMonth: 1, startDate: "2026-05-15" };
check("monthly: je Monatserster im Fenster", JSON.stringify(computeDueCreditDates(monthlyCfg, "2026-07-02")) === JSON.stringify(["2026-06-01", "2026-07-01"]));
check("inaktiv: keine Termine", computeDueCreditDates({ ...weeklyCfg, active: false }, "2026-06-15").length === 0);
const oldCfg = { ...weeklyCfg, startDate: "2020-01-01" };
const capped = computeDueCreditDates(oldCfg, "2026-06-15");
check("Uhr-Boden: nichts älter als 370 Tage", capped.every((d) => d >= "2025-06-01"));
check("Deckel: höchstens 120 Termine je Lauf", capped.length <= 120);
check("Gutschrift-Id ist deterministisch", creditIdFor(CHILD, "2026-06-06") === `pm-${CHILD}-2026-06-06`);

// 2) Materialisieren + Doppel-Buchungs-Schutz + Zwei-Geräte-Gleichheit
localStorage.setItem("aregoland_pocket_money_config", JSON.stringify({ [CHILD]: weeklyCfg }));
check("ensure legt fällige Gutschriften an", ensurePocketMoneyCredits(CHILD, "2026-06-15") === true);
const ledger1 = loadPocketMoneyLedger(CHILD);
check("zwei Buchungen mit festen Ids", ledger1.length === 2 && ledger1.every((e) => e.id.startsWith(`pm-${CHILD}-`)));
check("zweiter Lauf ist ein No-Op", ensurePocketMoneyCredits(CHILD, "2026-06-15") === false && loadPocketMoneyLedger(CHILD).length === 2);
check("Stand = 2 × 2,50 €", pocketMoneyBalanceCents(CHILD) === 500);
// „Gerät B": leeres Kassenbuch, gleiche Einstellung → identische Ids
const idsA = ledger1.map((e) => e.id).sort();
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
ensurePocketMoneyCredits(CHILD, "2026-06-15");
const idsB = loadPocketMoneyLedger(CHILD).map((e) => e.id).sort();
check("zwei Geräte errechnen dieselben Ids", JSON.stringify(idsA) === JSON.stringify(idsB));

// 3) Einstellung: Zäsur + LWW
const saved = setPocketMoneyConfig({ childId: CHILD, amountCents: 300, rhythm: "weekly", weekday: 2, active: true, configuredBy: "AC-V" });
check("Speichern erzwingt die Zäsur (startDate = heute)", saved !== null && saved.startDate === new Date().toISOString().slice(0, 10));
check("ältere Fern-Einstellung wird verworfen (LWW)", applyIncomingPocketMoneyConfig(weeklyCfg) === false);
const newer = { ...weeklyCfg, amountCents: 400, updatedAt: new Date(Date.now() + 60_000).toISOString() };
check("neuere Fern-Einstellung gewinnt (LWW)", applyIncomingPocketMoneyConfig(newer) === true && getPocketMoneyConfig(CHILD).amountCents === 400);
check("kaputte Einstellung wird verworfen", applyIncomingPocketMoneyConfig({ ...newer, amountCents: -5 }) === false);

// 4) Buchungs-Empfang: Insert-only + Validierung
const entry = { id: "pm-x-1", childId: CHILD, kind: "credit", amountCents: 100, date: "2026-06-01", createdBy: "AC-V", createdAt: "2026-06-01T00:00:00Z" };
check("neue Buchung wird übernommen", applyIncomingPocketMoneyEntry(entry) === true);
check("Duplikat wird verworfen (keine Doppel-Buchung)", applyIncomingPocketMoneyEntry({ ...entry, amountCents: 999 }) === false);
check("kaputte Buchung wird verworfen", applyIncomingPocketMoneyEntry({ ...entry, id: "pm-x-2", kind: "steal" }) === false);

// 5) Pending: je Kind nur die neueste Einstellung
addPocketMoneyPending("room-1", { kind: "config", config: weeklyCfg });
addPocketMoneyPending("room-1", { kind: "config", config: newer });
const pend = loadPocketMoneyPending("room-1");
check("Outbox hält je Kind nur die neueste Einstellung", pend.length === 1 && pend[0].config.amountCents === 400);

// 6) Anzeige
check("formatCents: 12,50 €", formatCents(1250).includes("12,50"));

// ── Teil 2: Ausgaben, Wünsche, Bargeld-Quittung ─────────────────────────────
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
localStorage.setItem("aregoland_pocket_money_requests", "[]");
applyIncomingPocketMoneyEntry({ id: "pm-c1", childId: CHILD, kind: "credit", amountCents: 1000, date: "2026-06-01", createdBy: "AC-V", createdAt: "2026-06-01T00:00:00Z" });

// 7) Ausgabe: sofort stand-wirksam
const exp = addPocketMoneyExpense({ childId: CHILD, amountCents: 300, note: "Comic", createdBy: "AC-V" });
check("Ausgabe entsteht und senkt den Stand sofort", exp !== null && pocketMoneyBalanceCents(CHILD) === 700);

// 8) Bargeld-Kette: anfordern → ausgezahlt (schwebend) → erhalten (wirksam)
const cashReq = addPocketMoneyRequest({ childId: CHILD, kind: "cash", amountCents: 200, createdBy: CHILD });
check("Bargeld-Anfrage entsteht (open)", cashReq !== null && cashReq.status === "open");
check("Wunsch ohne Text wird abgelehnt", addPocketMoneyRequest({ childId: CHILD, kind: "wish", createdBy: CHILD }) === null);
const payout = markPocketMoneyPaid(cashReq, "AC-V");
check("Ausgezahlt: payout schwebt, Stand NOCH unverändert", payout !== null && payout.payoutStatus === "pending_child" && pocketMoneyBalanceCents(CHILD) === 700);
check("Anfrage ist damit erledigt", loadPocketMoneyRequests(CHILD).find((r) => r.id === cashReq.id)?.status === "done");
check("Doppel-Ausgezahlt ist unmöglich", markPocketMoneyPaid(cashReq, "AC-V") === null);
const confirmed = confirmPocketMoneyReceived(payout.id);
check("Erhalten: erst jetzt sinkt der Stand", confirmed !== null && pocketMoneyBalanceCents(CHILD) === 500);
check("Rückwärts-Quittung wird verworfen", applyIncomingPocketMoneyEntry({ ...payout, payoutStatus: "pending_child", updatedAt: new Date(Date.now() + 99_000).toISOString() }) === false);

// 9) Rollen-Matrix von der Gegenseite
check("credit über P2P wird IMMER verworfen", applyPocketMoneyEntryFromPeer({ id: "pm-evil", childId: CHILD, kind: "credit", amountCents: 9999, date: "2026-06-01", createdBy: CHILD, createdAt: "2026-06-01T00:00:00Z" }, true) === false);
check("expense vom Kind wird verworfen", applyPocketMoneyEntryFromPeer({ id: "pm-e2", childId: CHILD, kind: "expense", amountCents: 100, date: "2026-06-01", createdBy: CHILD, createdAt: "2026-06-01T00:00:00Z" }, true) === false);
check("payout-Anlage vom Kind wird verworfen", applyPocketMoneyEntryFromPeer({ id: "pm-p2", childId: CHILD, kind: "payout", amountCents: 100, date: "2026-06-01", createdBy: CHILD, createdAt: "2026-06-01T00:00:00Z", payoutStatus: "pending_child", updatedAt: "2026-06-01T00:00:00Z" }, true) === false);
check("Anfrage-Anlage vom Verwalter wird verworfen", applyPocketMoneyRequestFromPeer({ id: "pmr-x", childId: CHILD, kind: "wish", text: "Fake", status: "open", createdBy: "AC-V", createdAt: "2026-06-01T00:00:00Z", updatedAt: "2026-06-01T00:00:00Z" }, false) === false);
check("Anfrage-Auflösung vom Kind wird verworfen", applyPocketMoneyRequestFromPeer({ ...cashReq, status: "declined", updatedAt: new Date(Date.now() + 120_000).toISOString() }, true) === false);

// 10) Wunsch-Auflösung
const wish = addPocketMoneyRequest({ childId: CHILD, kind: "wish", text: "Springseil", createdBy: CHILD });
const declined = resolvePocketMoneyRequest(wish.id, "declined", "AC-V");
check("Wunsch ablehnen (LWW-gestempelt)", declined !== null && declined.status === "declined");
check("Wieder-Öffnen von außen wird verworfen", applyPocketMoneyRequestFromPeer({ ...declined, status: "open", updatedAt: new Date(Date.now() + 300_000).toISOString() }, true) === false);

// 11) Outbox-Slots je Art
addPocketMoneyPending("room-2", { kind: "entry", entry: payout });
addPocketMoneyPending("room-2", { kind: "entry", entry: confirmed });
addPocketMoneyPending("room-2", { kind: "request", request: wish });
const pend2 = loadPocketMoneyPending("room-2");
check("Outbox: je Buchung nur die neueste Fassung + Anfrage daneben", pend2.length === 2 && pend2.some((x) => x.kind === "entry" && x.entry.payoutStatus === "confirmed") && pend2.some((x) => x.kind === "request"));

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
