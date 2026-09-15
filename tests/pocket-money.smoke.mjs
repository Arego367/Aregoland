// Smoke-Test fürs Taschengeld (src/app/lib/pocket-money.ts).
//
// Abgesichert:
//   • computeDueCreditDates: deterministische Termine (weekly/monthly),
//     inaktiv = leer, kein Boden (alte Gutschriften verschwinden nicht).
//   • Gutschriften werden aus der Einstellung gerechnet: feste Ids,
//     wiederholtes Lesen bucht nichts doppelt, zwei „Geräte" errechnen
//     dieselben Ids; der Stand stimmt.
//   • setPocketMoneyConfig: Zäsur (startDate = heute); applyIncoming…Config
//     ist LWW; applyIncoming…Entry ist Insert-only und validiert.
//   • Pending-Outbox: je Kind nur die neueste Einstellung.
//   • Richtigstellung (1350): eine falsch eingetragene Buchung wird korrigiert,
//     ohne dass sie verschwindet oder überschrieben wird — inklusive des
//     Falls, den Aras gemeldet hat (Vertipper im Betrag; die Zäsur allein
//     heilt ihn NICHT). Dazu die Rollen-Sperre (nur Verwalter), die
//     Reihenfolge-Unabhängigkeit und die Determinismus-Regel bei zwei
//     Korrekturen an derselben Buchung.
//   • Vorgeschichte (1889): Einstellung geändert, das Kind kennt nur die
//     NEUESTE Fassung — beide Seiten zeigen denselben Stand und dieselben
//     Zeilen; Altbestand ohne Vorgeschichte wird gehoben; keine
//     Doppel-Gutschrift; Formprüfung am Empfang.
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
  computeDueCreditDates, creditIdFor, migratePocketMoneyConfig,
  pocketMoneyBalanceCents, setPocketMoneyConfig, applyIncomingPocketMoneyConfig,
  applyIncomingPocketMoneyEntry, loadPocketMoneyLedger, getPocketMoneyConfig,
  addPocketMoneyPending, loadPocketMoneyPending, formatCents,
  addPocketMoneyExpense, addPocketMoneyRequest, resolvePocketMoneyRequest,
  markPocketMoneyPaid, confirmPocketMoneyReceived, loadPocketMoneyRequests,
  applyPocketMoneyEntryFromPeer, applyPocketMoneyRequestFromPeer,
  addPocketMoneyCorrection, loadPocketMoneyRows,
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
const oldCfg = { ...weeklyCfg, startDate: "2024-01-01" };
const lang = computeDueCreditDates(oldCfg, "2026-06-15");
check("kein Boden: die ersten Termine einer alten Einstellung bleiben", lang[0] === "2024-01-06" && lang.at(-1) === "2026-06-13");
check("monthly: Tag 28 im Februar", computeDueCreditDates({ ...monthlyCfg, dayOfMonth: 28, startDate: "2026-02-01" }, "2026-03-01")[0] === "2026-02-28");
check("Gutschrift-Id ist deterministisch", creditIdFor(CHILD, "2026-06-06") === `pm-${CHILD}-2026-06-06`);

// 2) Gerechnete Gutschriften + Doppel-Buchungs-Schutz + Zwei-Geräte-Gleichheit
localStorage.setItem("aregoland_pocket_money_config", JSON.stringify({ [CHILD]: { ...weeklyCfg, history: [], carried: [] } }));
const ledger1 = loadPocketMoneyLedger(CHILD, "2026-06-15");
check("zwei Gutschriften mit festen Ids", ledger1.length === 2 && ledger1.every((e) => e.id.startsWith(`pm-${CHILD}-`)));
check("wiederholtes Lesen bucht nichts doppelt", loadPocketMoneyLedger(CHILD, "2026-06-15").length === 2);
check("Stand = 2 × 2,50 €", pocketMoneyBalanceCents(CHILD, "2026-06-15") === 500);
// Ein gespeicherter Gutschrift-Datensatz (Altbestand) zählt neben der
// Vorgeschichte nicht noch einmal.
applyIncomingPocketMoneyEntry({ id: creditIdFor(CHILD, "2026-06-06"), childId: CHILD, kind: "credit", amountCents: 250, date: "2026-06-06", createdBy: "AC-V", createdAt: "2026-06-06T00:00:00Z" });
check("gespeicherte Gutschrift zählt nicht doppelt", pocketMoneyBalanceCents(CHILD, "2026-06-15") === 500);
// „Gerät B": leeres Kassenbuch, gleiche Einstellung → identische Ids
const idsA = ledger1.map((e) => e.id).sort();
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
const idsB = loadPocketMoneyLedger(CHILD, "2026-06-15").map((e) => e.id).sort();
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
localStorage.setItem("aregoland_pocket_money_config", "{}"); // der Stand hier kommt allein aus dem Buch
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


// ── Teil 3: Richtigstellung falsch eingetragener Buchungen (1350) ────────────
// Aras (1336g): „Ich kann das Taschengeld nicht bearbeiten, wenn es falsch
// eingetragen war." Die Zäsur schützt vergangene Buchungen absichtlich vor
// rückwirkender Änderung — genau darum braucht ein Vertipper einen eigenen,
// SICHTBAREN Weg. Die falsche Buchung bleibt stehen, eine Korrektur tritt
// daneben.
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
localStorage.setItem("aregoland_pocket_money_requests", "[]");
localStorage.setItem("aregoland_pocket_money_config", "{}");

// 12) Der gemeldete Fall: 25,00 € statt 2,50 € eingetragen, Gutschrift ist schon da.
//     Die Zäsur wird hier von Hand gesetzt statt über die Uhr — der Fall hängt
//     nicht am heutigen Datum, und ein Prüfpunkt, der um Mitternacht anders
//     ausgeht, hält irgendwann grundlos den Deploy auf.
const heute = "2026-06-06"; // ein Samstag (weekday 6)
applyIncomingPocketMoneyConfig({ childId: CHILD, amountCents: 2500, rhythm: "weekly", weekday: 6, startDate: heute, active: true, configuredBy: "AC-V", updatedAt: "2026-06-06T00:00:00Z", history: [], carried: [] });
check("Vertipper: Gutschrift steht mit 25,00 € im Buch", pocketMoneyBalanceCents(CHILD, heute) === 2500);
// Die EINSTELLUNG zu ändern heilt die schon fällige Gutschrift nicht: sie liegt
// in der Vorgeschichte, die neue Zäsur danach.
setPocketMoneyConfig({ childId: CHILD, amountCents: 250, rhythm: "weekly", weekday: 6, active: true, configuredBy: "AC-V" });
check("Einstellung ändern heilt die falsche Gutschrift NICHT (Zäsur)", pocketMoneyBalanceCents(CHILD, heute) === 2500);
const falscheGutschrift = creditIdFor(CHILD, heute);
const korr = addPocketMoneyCorrection({ childId: CHILD, refId: falscheGutschrift, amountCents: 250, createdBy: "AC-V" });
check("Richtigstellen: der Stand stimmt jetzt", korr !== null && pocketMoneyBalanceCents(CHILD, heute) === 250);

// 13) Sichtbar statt still: die falsche Buchung bleibt, die Korrektur hängt an ihr.
const roh = loadPocketMoneyLedger(CHILD, heute);
check("Die falsche Buchung steht unverändert im Buch",
  roh.find((e) => e.id === falscheGutschrift)?.amountCents === 2500);
const zeilen = loadPocketMoneyRows(CHILD, heute);
check("Anzeige: EINE Zeile, keine zweite für die Korrektur", zeilen.length === 1);
check("Zeile zeigt den richtigen Betrag und den alten daneben",
  zeilen[0].amountCents === 250 && zeilen[0].entry.amountCents === 2500 && zeilen[0].correction?.id === korr.id);

// 14) Streichen: Betrag 0 — zählt nicht mehr mit, bleibt aber sichtbar.
const falscheAusgabe = addPocketMoneyExpense({ childId: CHILD, amountCents: 5000, note: "Kino", createdBy: "AC-V" });
check("falsche Ausgabe senkt den Stand", pocketMoneyBalanceCents(CHILD, heute) === 250 - 5000);
check("Streichen: Buchung zählt nicht mehr",
  addPocketMoneyCorrection({ childId: CHILD, refId: falscheAusgabe.id, amountCents: 0, createdBy: "AC-V" }) !== null
  && pocketMoneyBalanceCents(CHILD, heute) === 250);
check("Gestrichene Buchung bleibt als Zeile sichtbar",
  loadPocketMoneyRows(CHILD, heute).some((r) => r.entry.id === falscheAusgabe.id && r.amountCents === 0 && r.correction));

// 15) Nur der Verwalter korrigiert — ein Kind schriebe sich sonst Geld dazu.
check("Korrektur vom Kind wird verworfen", applyPocketMoneyEntryFromPeer(
  { id: "pmc-evil", childId: CHILD, kind: "correction", refId: falscheGutschrift, amountCents: 99999, date: heute, createdBy: CHILD, createdAt: new Date().toISOString() },
  true) === false);
check("Stand ist unangetastet", pocketMoneyBalanceCents(CHILD, heute) === 250);
check("Korrektur vom Verwalter wird angenommen", applyPocketMoneyEntryFromPeer(
  { id: "pmc-ok", childId: CHILD, kind: "correction", refId: falscheGutschrift, amountCents: 100, date: heute, createdBy: "AC-V2", createdAt: new Date(Date.now() + 1000).toISOString() },
  false) === true);
check("… und wirkt (jüngste Korrektur gilt)", pocketMoneyBalanceCents(CHILD, heute) === 100);

// 16) Formprüfung am Empfang
check("Korrektur ohne Bezug wird verworfen", applyIncomingPocketMoneyEntry(
  { id: "pmc-noref", childId: CHILD, kind: "correction", amountCents: 100, date: heute, createdBy: "AC-V", createdAt: "2026-06-01T00:00:00Z" }) === false);
check("Korrektur auf sich selbst wird verworfen", applyIncomingPocketMoneyEntry(
  { id: "pmc-self", childId: CHILD, kind: "correction", refId: "pmc-self", amountCents: 100, date: heute, createdBy: "AC-V", createdAt: "2026-06-01T00:00:00Z" }) === false);
check("negativer Korrektur-Betrag wird verworfen", applyIncomingPocketMoneyEntry(
  { id: "pmc-neg", childId: CHILD, kind: "correction", refId: falscheGutschrift, amountCents: -5, date: heute, createdBy: "AC-V", createdAt: "2026-06-01T00:00:00Z" }) === false);
check("Korrektur einer Korrektur wird verweigert",
  addPocketMoneyCorrection({ childId: CHILD, refId: korr.id, amountCents: 1, createdBy: "AC-V" }) === null);
check("Korrektur an fremdem Kind wird verweigert",
  addPocketMoneyCorrection({ childId: "AC-FREMD", refId: falscheGutschrift, amountCents: 1, createdBy: "AC-V" }) === null);

// 17) Reihenfolge egal: die Korrektur darf VOR ihrer Buchung ankommen (eine
//     Gutschrift reist nie — jede Seite errechnet sie selbst, also später).
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
localStorage.setItem("aregoland_pocket_money_config", "{}");
const spaeterId = creditIdFor(CHILD, "2026-06-06");
check("Korrektur ohne (noch) vorhandene Buchung wird angenommen", applyIncomingPocketMoneyEntry(
  { id: "pmc-early", childId: CHILD, kind: "correction", refId: spaeterId, amountCents: 250, date: "2026-06-06", createdBy: "AC-V", createdAt: "2026-06-07T00:00:00Z" }) === true);
check("… zählt für sich aber NICHT mit", pocketMoneyBalanceCents(CHILD) === 0);
applyIncomingPocketMoneyEntry({ id: spaeterId, childId: CHILD, kind: "credit", amountCents: 2500, date: "2026-06-06", createdBy: "AC-V", createdAt: "2026-06-06T00:00:00Z" });
check("… und greift, sobald die Buchung da ist", pocketMoneyBalanceCents(CHILD) === 250);

// 18) Determinismus bei zwei Korrekturen: gleicher Stempel → die Id entscheidet,
//     und zwar unabhängig davon, in welcher Reihenfolge sie ankamen. Sonst
//     rechnen zwei Verwalter-Geräte verschiedene Stände.
const gleich = "2026-06-08T00:00:00Z";
const A = { id: "pmc-aaa", childId: CHILD, kind: "correction", refId: spaeterId, amountCents: 111, date: "2026-06-06", createdBy: "AC-V", createdAt: gleich };
const B = { id: "pmc-bbb", childId: CHILD, kind: "correction", refId: spaeterId, amountCents: 222, date: "2026-06-06", createdBy: "AC-V2", createdAt: gleich };
applyIncomingPocketMoneyEntry(A); applyIncomingPocketMoneyEntry(B);
const standAB = pocketMoneyBalanceCents(CHILD);
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
applyIncomingPocketMoneyEntry({ id: spaeterId, childId: CHILD, kind: "credit", amountCents: 2500, date: "2026-06-06", createdBy: "AC-V", createdAt: "2026-06-06T00:00:00Z" });
applyIncomingPocketMoneyEntry(B); applyIncomingPocketMoneyEntry(A);
check("gleicher Stempel: Ergebnis hängt nicht an der Ankunfts-Reihenfolge", standAB === pocketMoneyBalanceCents(CHILD));
check("… und es gewinnt die höhere Id", standAB === 222);

// ── Teil 4: Richtigstellen über einen Kennungs-Wechsel hinweg (1347a × 1350) ──
// Die Geräte-Kennung eines Kindes WECHSELT (Gerät entfernt, Speicher geleert,
// der Vertreter der Geräte-Gruppe rückt nach) — genau das ließ Aras' Kind samt
// Taschengeld aus der Verwalter-Sicht verschwinden. Die alten Buchungen bleiben
// dabei unter der ALTEN Kennung im Buch stehen, gelesen wird aber über die
// neue. Ein Gleichheits-Vergleich (`target.childId !== args.childId`) verweigert
// dann ausgerechnet die Richtigstellung der alten Buchung — obwohl ihre Zeile
// mitsamt Knopf vor dem Verwalter steht. Es muss der Alias-Topf sein.
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
localStorage.setItem("aregoland_pocket_money_config", "{}");
const ALT = "AC-EMMA-ALT";
const NEU = "AC-EMMA-NEU";
// Verwalter-Sicht: beide Kennungen sind dasselbe Kind (gleiche Gruppe/AL-ID).
localStorage.setItem("aregoland_linked_children", JSON.stringify([
  { childId: ALT, displayName: "Emma", alId: "AL-64", groupId: ALT, fsk_stufe: 0 },
  { childId: NEU, displayName: "", alId: "AL-64", groupId: ALT, fsk_stufe: 0 },
]));
applyIncomingPocketMoneyEntry({ id: "pm-alt-1", childId: ALT, kind: "expense", amountCents: 5000, note: "Kino", createdBy: "AC-V", createdAt: "2026-06-06T00:00:00Z", date: "2026-06-06" });
check("Buchung unter der ALTEN Kennung zählt unter der neuen mit", pocketMoneyBalanceCents(NEU) === -5000);
const ueberWechsel = addPocketMoneyCorrection({ childId: NEU, refId: "pm-alt-1", amountCents: 500, createdBy: "AC-V" });
check("alte Buchung ist über den Kennungs-Wechsel hinweg richtigstellbar", ueberWechsel !== null);
check("… und der Stand stimmt danach", pocketMoneyBalanceCents(NEU) === -500);
check("… die Zeile trägt ihre Korrektur", loadPocketMoneyRows(NEU).some((r) => r.entry.id === "pm-alt-1" && r.amountCents === 500 && r.correction));
// Gegenprobe: der Alias-Topf ist kein Freibrief — ein FREMDES Kind bleibt außen vor.
check("fremdes Kind kann die Buchung nicht richtigstellen",
  addPocketMoneyCorrection({ childId: "AC-ANDERES-KIND", refId: "pm-alt-1", amountCents: 1, createdBy: "AC-V" }) === null);

// ── Teil 5: Einstellung geändert, das Kind kennt nur die neue (1889) ─────────
// Aras: „Emma sieht z.b. nur für die Letzten zwei Wochen also 10€ und bei mir
// sind 26,81€." Über die Leitung reist nur die EINSTELLUNG. Kannte sie nur ihren
// jüngsten Zeitraum, rechnete das Kind erst ab der letzten Änderung, während der
// Verwalter die Gutschrift davor im Buch hatte — zwei Stände, still.
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
localStorage.setItem("aregoland_pocket_money_config", "{}");
localStorage.removeItem("aregoland_linked_children");
const EMMA = "AC-EMMA-1889";
const plusDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const tag = new Date().toISOString().slice(0, 10);
const wd = new Date(tag + "T00:00:00Z").getUTCDay();
/** Ein zweites Gerät: nur die übergebene Einstellung, leeres Buch. Stellt danach wieder her. */
function aufAnderemGeraet(config, fn) {
  const vorher = new Map(store);
  store.clear();
  applyIncomingPocketMoneyConfig(config);
  try { return fn(); } finally { store.clear(); for (const [k, v] of vorher) store.set(k, v); }
}
const zeilenVon = (childId, at) => loadPocketMoneyRows(childId, at).map((r) => `${r.entry.id}=${r.amountCents}`).join(",");

// 19) Verwalter: erst 16,81 € (heute fällig), dann 5,00 € an einem anderen Wochentag.
setPocketMoneyConfig({ childId: EMMA, amountCents: 1681, rhythm: "weekly", weekday: wd, active: true, configuredBy: "AC-V" });
const neueFassung = setPocketMoneyConfig({ childId: EMMA, amountCents: 500, rhythm: "weekly", weekday: (wd + 1) % 7, active: true, configuredBy: "AC-V" });
const inZweiWochen = plusDays(tag, 14);
const standVerwalter = pocketMoneyBalanceCents(EMMA, inZweiWochen);
check("Verwalter: 16,81 € + 2 × 5,00 € = 26,81 €", standVerwalter === 2681);
check("die neueste Fassung trägt ihre Vorgeschichte", neueFassung.history?.length === 1 && neueFassung.history[0].amountCents === 1681 && neueFassung.carried?.length === 0);
const standKind = aufAnderemGeraet(neueFassung, () => pocketMoneyBalanceCents(EMMA, inZweiWochen));
check("Kind mit NUR der neuesten Fassung: derselbe Stand (war 10,00 €)", standKind === standVerwalter);
check("… und dieselben Zeilen", aufAnderemGeraet(neueFassung, () => zeilenVon(EMMA, inZweiWochen)) === zeilenVon(EMMA, inZweiWochen));
check("mehrfaches Öffnen bucht nichts doppelt",
  pocketMoneyBalanceCents(EMMA, inZweiWochen) === 2681 && loadPocketMoneyLedger(EMMA, inZweiWochen).filter((e) => e.kind === "credit").length === 3);
// Gegenprobe: ohne Vorgeschichte stünde beim Kind genau der gemeldete Fall.
check("Gegenprobe: dieselbe Fassung OHNE Vorgeschichte zeigt 10,00 €",
  aufAnderemGeraet({ ...neueFassung, history: undefined, carried: undefined }, () => pocketMoneyBalanceCents(EMMA, inZweiWochen)) === 1000);

// 20) Tag der Änderung: sind alte UND neue Einstellung heute fällig, bleibt die
//     alte — die Gutschrift war schon fällig, bevor geändert wurde.
const ANNA = "AC-ANNA-1889";
setPocketMoneyConfig({ childId: ANNA, amountCents: 700, rhythm: "weekly", weekday: wd, active: true, configuredBy: "AC-V" });
setPocketMoneyConfig({ childId: ANNA, amountCents: 300, rhythm: "weekly", weekday: wd, active: true, configuredBy: "AC-V" });
check("Änderungstag: die schon fällige Gutschrift behält den alten Betrag", pocketMoneyBalanceCents(ANNA, tag) === 700);
check("… und ab der nächsten Woche gilt der neue", pocketMoneyBalanceCents(ANNA, plusDays(tag, 7)) === 1000);

// 21) Altbestand: Einstellung ohne Vorgeschichte, die erste Gutschrift liegt nur
//     beim Verwalter gespeichert. Genau Aras' Stand vor der Reparatur.
localStorage.setItem("aregoland_pocket_money_ledger", "[]");
localStorage.setItem("aregoland_pocket_money_config", "{}");
const altFassung = { childId: EMMA, amountCents: 500, rhythm: "weekly", weekday: 2, startDate: "2026-09-02", active: true, configuredBy: "AC-V", updatedAt: "2026-09-02T08:00:00.000Z" };
applyIncomingPocketMoneyConfig(altFassung);
applyIncomingPocketMoneyEntry({ id: creditIdFor(EMMA, "2026-09-01"), childId: EMMA, kind: "credit", amountCents: 1681, date: "2026-09-01", createdBy: "AC-V", createdAt: "2026-09-01T07:00:00.000Z" });
applyIncomingPocketMoneyEntry({ id: creditIdFor(EMMA, "2026-09-08"), childId: EMMA, kind: "credit", amountCents: 500, date: "2026-09-08", createdBy: "AC-V", createdAt: "2026-09-08T07:00:00.000Z" });
check("Altbestand beim Verwalter: 26,81 €", pocketMoneyBalanceCents(EMMA, "2026-09-15") === 2681);
check("Altbestand beim Kind ohne Hebung: 10,00 € (der gemeldete Fall)",
  aufAnderemGeraet(altFassung, () => pocketMoneyBalanceCents(EMMA, "2026-09-15")) === 1000);
const gehoben = migratePocketMoneyConfig(EMMA);
check("Hebung: nur die Gutschrift von VOR der Einstellung wird mitgetragen",
  gehoben !== null && gehoben.carried.length === 1 && gehoben.carried[0].amountCents === 1681 && gehoben.updatedAt > altFassung.updatedAt);
check("zweite Hebung ist ein No-Op", migratePocketMoneyConfig(EMMA) === null);
check("Verwalter nach der Hebung: unverändert 26,81 €", pocketMoneyBalanceCents(EMMA, "2026-09-15") === 2681);
check("Kind nach der Hebung: 26,81 €", aufAnderemGeraet(gehoben, () => pocketMoneyBalanceCents(EMMA, "2026-09-15")) === 2681);
check("… mit denselben Zeilen", aufAnderemGeraet(gehoben, () => zeilenVon(EMMA, "2026-09-15")) === zeilenVon(EMMA, "2026-09-15"));

// 22) Ein Kind-Gerät mit einer SELBST gespeicherten, falschen Alt-Gutschrift
//     (errechnet unter einer veralteten Einstellung) rechnet nach der Hebung
//     trotzdem denselben Stand — gespeicherte Gutschriften zählen dann nicht mehr.
check("veraltete gespeicherte Gutschrift beim Kind zählt nicht", aufAnderemGeraet(gehoben, () => {
  applyIncomingPocketMoneyEntry({ id: creditIdFor(EMMA, "2026-09-09"), childId: EMMA, kind: "credit", amountCents: 999, date: "2026-09-09", createdBy: EMMA, createdAt: "2026-09-10T07:00:00.000Z" });
  return pocketMoneyBalanceCents(EMMA, "2026-09-15");
}) === 2681);

// 23) Richtigstellung einer GERECHNETEN Gutschrift erreicht das Kind.
const korrGerechnet = addPocketMoneyCorrection({ childId: EMMA, refId: creditIdFor(EMMA, "2026-09-15"), amountCents: 0, createdBy: "AC-V" });
check("gerechnete Gutschrift ist richtigstellbar", korrGerechnet !== null && pocketMoneyBalanceCents(EMMA, "2026-09-15") === 2181);
check("… und beim Kind wirkt dieselbe Korrektur", aufAnderemGeraet(gehoben, () => {
  applyPocketMoneyEntryFromPeer(korrGerechnet, false);
  return pocketMoneyBalanceCents(EMMA, "2026-09-15");
}) === 2181);

// 24) Die Vorgeschichte reist nur als Einstellung, geprüft; nie als Buchung.
check("Gutschrift als Buchung vom Verwalter bleibt verworfen",
  applyPocketMoneyEntryFromPeer({ id: creditIdFor(EMMA, "2026-09-03"), childId: EMMA, kind: "credit", amountCents: 500, date: "2026-09-03", createdBy: "AC-V", createdAt: "2026-09-03T00:00:00Z" }, false) === false);
const spaeterStempel = "2099-01-01T00:00:00.000Z";
check("carried außerhalb des Gutschrift-Bands wird verworfen",
  applyIncomingPocketMoneyConfig({ ...gehoben, carried: [{ id: "pme-x", date: "2026-09-01", amountCents: 100 }], updatedAt: spaeterStempel }) === false);
check("Zeitraum mit Ende vor Anfang wird verworfen",
  applyIncomingPocketMoneyConfig({ ...gehoben, history: [{ from: "2026-09-10", until: "2026-09-01", amountCents: 100, rhythm: "weekly", weekday: 1 }], updatedAt: spaeterStempel }) === false);
check("Zeitraum ohne gültigen Rhythmus wird verworfen",
  applyIncomingPocketMoneyConfig({ ...gehoben, history: [{ from: "2026-09-01", until: "2026-09-10", amountCents: 100, rhythm: "weekly" }], updatedAt: spaeterStempel }) === false);

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
