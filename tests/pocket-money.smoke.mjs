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
  computeDueCreditDates, creditIdFor, liftPocketMoneyCarried,
  pocketMoneyBalanceCents, setPocketMoneyConfig, applyIncomingPocketMoneyConfig,
  applyIncomingPocketMoneyEntry, loadPocketMoneyLedger, getPocketMoneyConfig,
  addPocketMoneyPending, loadPocketMoneyPending, removePocketMoneyPending, formatCents,
  addPocketMoneyExpense, addPocketMoneyRequest, resolvePocketMoneyRequest,
  markPocketMoneyPaid, confirmPocketMoneyReceived, loadPocketMoneyRequests,
  applyPocketMoneyEntryFromPeer, applyPocketMoneyRequestFromPeer,
  addPocketMoneyCorrection, loadPocketMoneyRows,
} = await import("../src/app/lib/pocket-money.ts");
// 4456h: the credit rules are card 11's in the core's cards module — loaded at start in the app.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
// 2912x: „heute" ist der LOKALE Kalendertag (wie im Code) — der UTC-Tag wich
// zwischen Mitternacht und 01:00/02:00 ab, und der Test wurde dann rot.
const { todayLocal } = await import("../src/app/lib/calendar-grid.ts");

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

const CHILD = "AC-KIND";
// 4350d: the queue per line lies in the travelling pot, addressed by the target
// device — its lines are pair rooms of THIS device ("ME:<peer>").
const ME_DEVICE = "ME";
globalThis.localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME_DEVICE, displayName: "Ich" }));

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
check("Speichern erzwingt die Zäsur (startDate = heute)", saved !== null && saved.startDate === todayLocal());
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
addPocketMoneyPending("ME:room-1", { kind: "config", config: weeklyCfg });
addPocketMoneyPending("ME:room-1", { kind: "config", config: newer });
const pend = loadPocketMoneyPending("ME:room-1");
check("Outbox hält je Kind nur die neueste Einstellung", pend.length === 1 && pend[0].config.amountCents === 400);

// 6) Anzeige — in der App-Sprache (0.1.84), nicht in der des Geräts (2820)
const { default: i18n } = await import("../src/i18n/i18n.ts");
await i18n.changeLanguage("de");
check("formatCents de: 12,50 €", formatCents(1250).includes("12,50"));
await i18n.changeLanguage("en");
check("formatCents en: €12.50", formatCents(1250).includes("12.50"));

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
addPocketMoneyPending("ME:room-2", { kind: "entry", entry: payout });
addPocketMoneyPending("ME:room-2", { kind: "entry", entry: confirmed });
addPocketMoneyPending("ME:room-2", { kind: "request", request: wish });
const pend2 = loadPocketMoneyPending("ME:room-2");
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
const tag = todayLocal();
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
check("Altbestand beim Kind ohne Hebung: 10,00 € (der gemeldete Fall)",
  aufAnderemGeraet(altFassung, () => pocketMoneyBalanceCents(EMMA, "2026-09-15")) === 1000);
const gehoben = liftPocketMoneyCarried(EMMA);
check("Hebung: nur die Gutschrift von VOR der Einstellung wird mitgetragen",
  gehoben !== null && gehoben.carried.length === 1 && gehoben.carried[0].amountCents === 1681);
check("Hebung stempelt NICHT (1889m): die Fassung trägt ihren alten Stempel", gehoben?.updatedAt === altFassung.updatedAt);
check("Hebung schreibt die Einstellung nicht um", JSON.stringify(getPocketMoneyConfig(EMMA)) === JSON.stringify(altFassung));
check("zweite Hebung ist ein No-Op (nichts zu senden)", liftPocketMoneyCarried(EMMA) === null);
check("Verwalter nach der Hebung: 26,81 €", pocketMoneyBalanceCents(EMMA, "2026-09-15") === 2681);
check("Kind nach der Hebung: 26,81 €", aufAnderemGeraet(altFassung, () => { applyIncomingPocketMoneyConfig(gehoben); return pocketMoneyBalanceCents(EMMA, "2026-09-15"); }) === 2681);
check("… mit denselben Zeilen", aufAnderemGeraet(altFassung, () => { applyIncomingPocketMoneyConfig(gehoben); return zeilenVon(EMMA, "2026-09-15"); }) === zeilenVon(EMMA, "2026-09-15"));

// 22) Ein Kind-Gerät mit einer SELBST gespeicherten, falschen Alt-Gutschrift
//     (errechnet unter einer veralteten Einstellung) rechnet trotzdem denselben
//     Stand — gespeicherte Gutschriften zählen neben einer Einstellung nie direkt.
check("veraltete gespeicherte Gutschrift beim Kind zählt nicht", aufAnderemGeraet(altFassung, () => {
  applyIncomingPocketMoneyConfig(gehoben);
  applyIncomingPocketMoneyEntry({ id: creditIdFor(EMMA, "2026-09-01"), childId: EMMA, kind: "credit", amountCents: 999, date: "2026-09-01", createdBy: EMMA, createdAt: "2026-09-01T07:00:00.000Z" });
  applyIncomingPocketMoneyEntry({ id: creditIdFor(EMMA, "2026-09-09"), childId: EMMA, kind: "credit", amountCents: 999, date: "2026-09-09", createdBy: EMMA, createdAt: "2026-09-10T07:00:00.000Z" });
  return pocketMoneyBalanceCents(EMMA, "2026-09-15");
}) === 2681);

// 23) Richtigstellung einer GERECHNETEN Gutschrift erreicht das Kind.
const korrGerechnet = addPocketMoneyCorrection({ childId: EMMA, refId: creditIdFor(EMMA, "2026-09-15"), amountCents: 0, createdBy: "AC-V" });
check("gerechnete Gutschrift ist richtigstellbar", korrGerechnet !== null && pocketMoneyBalanceCents(EMMA, "2026-09-15") === 2181);
check("… und beim Kind wirkt dieselbe Korrektur", aufAnderemGeraet(gehoben, () => {
  applyIncomingPocketMoneyConfig(gehoben);
  applyPocketMoneyEntryFromPeer(korrGerechnet, false);
  return pocketMoneyBalanceCents(EMMA, "2026-09-15");
}) === 2181);

// 24) Die Vorgeschichte reist nur als Einstellung, geprüft; nie als Buchung.
check("Gutschrift als Buchung vom Verwalter bleibt verworfen",
  applyPocketMoneyEntryFromPeer({ id: creditIdFor(EMMA, "2026-09-03"), childId: EMMA, kind: "credit", amountCents: 500, date: "2026-09-03", createdBy: "AC-V", createdAt: "2026-09-03T00:00:00Z" }, false) === false);
// 2950c: ein Stempel weit in der Zukunft wird nicht mehr angenommen — „später"
// heißt hier: jetzt. So prüfen die drei Checks weiter die FORM, nicht den Stempel.
const spaeterStempel = new Date().toISOString();
check("carried außerhalb des Gutschrift-Bands wird verworfen",
  applyIncomingPocketMoneyConfig({ ...gehoben, carried: [{ id: "pme-x", date: "2026-09-01", amountCents: 100 }], updatedAt: spaeterStempel }) === false);
check("Zeitraum mit Ende vor Anfang wird verworfen",
  applyIncomingPocketMoneyConfig({ ...gehoben, history: [{ from: "2026-09-10", until: "2026-09-01", amountCents: 100, rhythm: "weekly", weekday: 1 }], updatedAt: spaeterStempel }) === false);
check("Zeitraum ohne gültigen Rhythmus wird verworfen",
  applyIncomingPocketMoneyConfig({ ...gehoben, history: [{ from: "2026-09-01", until: "2026-09-10", amountCents: 100, rhythm: "weekly" }], updatedAt: spaeterStempel }) === false);

// ── Teil 6: zwei Geräte desselben Kontos, zwei Sorten (1889d/g/m/p) ───────────
// In EINER Einstellung reisen zwei Sorten mit verschiedenen Regeln: die
// ENTSCHEIDUNG des Verwalters (LWW) und der Altbestand (wächst nur, wird
// vereinigt). 1889d: eine ärmere Fassung ersetzte den Altbestand. 1889m: eine
// Heilung stempelte neu und drehte eine jüngere Entscheidung zurück. Seitdem
// hat der Altbestand eigene Datensätze, und die Heilung stempelt nichts.
{
  const geraete = new Map();
  const auf = (name, fn) => {
    const vorher = new Map(store);
    store.clear();
    for (const [k, v] of geraete.get(name) ?? []) store.set(k, v);
    try { return fn(); } finally { geraete.set(name, new Map(store)); store.clear(); for (const [k, v] of vorher) store.set(k, v); }
  };
  const alt = { childId: EMMA, amountCents: 500, rhythm: "weekly", weekday: 2, startDate: "2026-09-02", active: true, configuredBy: "AC-V", updatedAt: "2026-09-02T08:00:00.000Z" };
  const erste = { id: creditIdFor(EMMA, "2026-08-25"), childId: EMMA, kind: "credit", amountCents: 1681, date: "2026-08-25", createdBy: "AC-V", createdAt: "2026-08-25T07:00:00.000Z" };
  const stand = (at = "2026-09-15") => pocketMoneyBalanceCents(EMMA, at);
  const buch = (name) => JSON.parse(geraete.get(name)?.get("aregoland_pocket_money_ledger") ?? "[]");
  const datensaetze = (name) => buch(name).filter((e) => e.kind === "carried");

  // 1889d: Erstgerät hat die Gutschrift, Zweitgerät (noch) nicht.
  auf("v1", () => { applyIncomingPocketMoneyConfig(alt); applyIncomingPocketMoneyEntry(erste); });
  auf("v2", () => { applyIncomingPocketMoneyConfig(alt); });
  const reich = auf("v1", () => liftPocketMoneyCarried(EMMA));
  const arm = auf("v2", () => liftPocketMoneyCarried(EMMA));
  check("Zweitgerät ohne Buch hebt nichts und sendet nichts", reich?.carried.length === 1 && arm === null);
  // Geräte-Abgleich: der Datensatz reist Insert-only zum Zweitgerät.
  const rec = datensaetze("v1")[0];
  check("Zweitgerät bekommt den Altbestand über das Buch: 26,81 €",
    auf("v2", () => { applyIncomingPocketMoneyEntry(rec); return stand(); }) === 2681);
  check("… und derselbe Datensatz zweimal ändert nichts",
    auf("v2", () => applyIncomingPocketMoneyEntry(rec)) === false && auf("v2", stand) === 2681);

  // 1889m, Spielart 1: Erstgerät ändert 5 € → 10 €; Zweitgerät hat die Änderung
  // noch nicht, aber sein Buch hat die alte Gutschrift — und hebt jetzt.
  auf("m1", () => { applyIncomingPocketMoneyConfig(alt); applyIncomingPocketMoneyEntry(erste); });
  auf("m2", () => { applyIncomingPocketMoneyConfig(alt); applyIncomingPocketMoneyEntry(erste); });
  const aenderung = auf("m1", () => setPocketMoneyConfig({ childId: EMMA, amountCents: 1000, rhythm: "weekly", weekday: 2, active: true, configuredBy: "AC-V" }));
  const veraltet = auf("m2", () => liftPocketMoneyCarried(EMMA));
  check("Spielart 1: das veraltete Zweitgerät hebt MIT seinem alten Stempel",
    veraltet !== null && veraltet.updatedAt === alt.updatedAt && veraltet.updatedAt < aenderung.updatedAt);
  const nachM = auf("m1", () => { applyIncomingPocketMoneyConfig(veraltet); return getPocketMoneyConfig(EMMA); });
  check("Spielart 1: die Änderung des Verwalters bleibt (10,00 €, Vorgeschichte da)",
    nachM.amountCents === 1000 && nachM.history.length === 1);
  const m2NachAenderung = auf("m2", () => { applyIncomingPocketMoneyConfig(aenderung); return getPocketMoneyConfig(EMMA); });
  check("Gegenrichtung: die jüngere Änderung kommt beim Zweitgerät an", m2NachAenderung.amountCents === 1000);
  const kindA = auf("mk1", () => { applyIncomingPocketMoneyConfig(alt); applyIncomingPocketMoneyConfig(aenderung); applyIncomingPocketMoneyConfig(veraltet); return [getPocketMoneyConfig(EMMA).amountCents, stand("2026-09-28")]; });
  const kindB = auf("mk2", () => { applyIncomingPocketMoneyConfig(alt); applyIncomingPocketMoneyConfig(veraltet); applyIncomingPocketMoneyConfig(aenderung); return [getPocketMoneyConfig(EMMA).amountCents, stand("2026-09-28")]; });
  check(`Kind: beide Reihenfolgen gleich, 10,00 € eingestellt (${kindA} / ${kindB})`,
    kindA[0] === 1000 && kindB[0] === 1000 && kindA[1] === kindB[1]);
  check("… und Verwalter wie Kind rechnen denselben Stand", auf("m1", () => stand("2026-09-28")) === kindA[1]);

  // 1889m, Spielart 2: das Zweitgerät hat schon eine Vorgeschichte und gewinnt
  // nur Altbestand dazu.
  const mitVorgeschichte = { ...alt, history: [], carried: [], updatedAt: "2026-09-05T08:00:00.000Z" };
  auf("s1", () => { applyIncomingPocketMoneyConfig(mitVorgeschichte); applyIncomingPocketMoneyEntry(erste); });
  auf("s2", () => { applyIncomingPocketMoneyConfig(mitVorgeschichte); applyIncomingPocketMoneyEntry(erste); });
  const aenderung2 = auf("s1", () => setPocketMoneyConfig({ childId: EMMA, amountCents: 1000, rhythm: "monthly", dayOfMonth: 1, active: false, configuredBy: "AC-V" }));
  const veraltet2 = auf("s2", () => liftPocketMoneyCarried(EMMA));
  check("Spielart 2: hebt ohne neuen Stempel", veraltet2?.updatedAt === mitVorgeschichte.updatedAt);
  const s1Nach = auf("s1", () => { applyIncomingPocketMoneyConfig(veraltet2); return getPocketMoneyConfig(EMMA); });
  check("Spielart 2: Betrag, Rhythmus und „pausiert“ bleiben, wie der Verwalter sie gesetzt hat",
    s1Nach.amountCents === 1000 && s1Nach.rhythm === "monthly" && s1Nach.active === false);

  // Vereinigung: vertauschbar auch bei zwei Einträgen für DENSELBEN Tag.
  const mitA = { ...alt, carried: [{ id: "pm-AC-EMMA-B-2026-08-25", date: "2026-08-25", amountCents: 1500 }] };
  const mitB = { ...alt, carried: [{ id: "pm-AC-EMMA-A-2026-08-25", date: "2026-08-25", amountCents: 1681 }] };
  const ab = auf("k4", () => { applyIncomingPocketMoneyConfig(mitA); applyIncomingPocketMoneyConfig(mitB); return stand(); });
  const ba = auf("k5", () => { applyIncomingPocketMoneyConfig(mitB); applyIncomingPocketMoneyConfig(mitA); return stand(); });
  check(`gleicher Tag, zwei Einträge: Ankunfts-Reihenfolge egal (${ab} / ${ba})`, ab === ba && ab === 2681);

  // Heilung: eine schon ZU ARM gehobene Einstellung (so liegt sie nach der
  // kaputten Hebung auf echten Konten), die Gutschrift liegt noch im Buch.
  const kaputt = { ...alt, history: [], carried: [], updatedAt: "2026-09-10T08:00:00.000Z" };
  auf("kaputt", () => { applyIncomingPocketMoneyConfig(kaputt); applyIncomingPocketMoneyEntry(erste); });
  check("kaputter Stand: 10,00 €, obwohl die Gutschrift im Buch liegt", auf("kaputt", stand) === 1000);
  const geheilt = auf("kaputt", () => liftPocketMoneyCarried(EMMA));
  check("Hebung heilt eine Einstellung MIT Vorgeschichte", geheilt?.carried.length === 1 && auf("kaputt", stand) === 2681);
  check("… und die zweite Heilung sendet nichts", auf("kaputt", () => liftPocketMoneyCarried(EMMA)) === null);
  check("das Kind mit der kaputten Fassung heilt über die geheilte", auf("kind3", () => {
    applyIncomingPocketMoneyConfig(kaputt);
    applyIncomingPocketMoneyConfig(geheilt);
    return stand();
  }) === 2681);
  check("eine Änderung auf einer zu armen Fassung heilt ebenfalls", auf("kaputt2", () => {
    applyIncomingPocketMoneyConfig(kaputt);
    applyIncomingPocketMoneyEntry(erste);
    const neu = setPocketMoneyConfig({ childId: EMMA, amountCents: 500, rhythm: "weekly", weekday: 2, active: true, configuredBy: "AC-V" });
    return neu.carried.some((c) => c.date === "2026-08-25" && c.amountCents === 1681);
  }));

  // Die Kante: Beginn der Vorgeschichte ist der 02.09. Genau darauf und davor
  // wird gehoben, danach nicht — und nichts zählt doppelt.
  auf("kante", () => {
    applyIncomingPocketMoneyConfig({ ...alt, weekday: 3 }); // Mittwoch — der 02.09. ist selbst fällig
    for (const [d, c] of [["2026-09-01", 101], ["2026-09-02", 202], ["2026-09-03", 303]]) {
      applyIncomingPocketMoneyEntry({ ...erste, id: creditIdFor(EMMA, d), date: d, amountCents: c, createdAt: `${d}T07:00:00.000Z` });
    }
  });
  const kante = auf("kante", () => liftPocketMoneyCarried(EMMA));
  check("Kante: davor und genau auf dem Beginn gehoben, danach nicht",
    JSON.stringify(kante?.carried.map((c) => c.date)) === JSON.stringify(["2026-09-01", "2026-09-02"]));
  check("Kante: am Beginn gilt der Altbestand, nicht doppelt mit dem gerechneten Termin",
    auf("kante", () => loadPocketMoneyLedger(EMMA, "2026-09-09").filter((e) => e.kind === "credit").map((e) => `${e.date}=${e.amountCents}`).sort().join(","))
      === "2026-09-01=101,2026-09-02=202,2026-09-09=500");

  // Der Altbestand reist nicht als Buchung von außen, und sein Datensatz ist geprüft.
  check("Altbestands-Datensatz als Buchung von der Gegenseite wird verworfen",
    auf("fremd", () => applyPocketMoneyEntryFromPeer(rec, false)) === false);
  check("Altbestands-Datensatz mit falscher Id wird verworfen",
    auf("fremd", () => applyIncomingPocketMoneyEntry({ ...rec, id: "pmk-erfunden" })) === false);
  check("Altbestands-Datensatz außerhalb des Gutschrift-Bands wird verworfen",
    auf("fremd", () => applyIncomingPocketMoneyEntry({ ...rec, refId: "pme-x", id: "pmk-pme-x-1681" })) === false);
}

// ── Teil 6b: ein abgelehntes Ablegen ist ein Nein (1889n) ────────────────────
{
  const vorher = new Map(store);
  const setItem = globalThis.localStorage.setItem;
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME_DEVICE, displayName: "Ich" })); // 4350d: the lines are pair rooms of this device
  applyIncomingPocketMoneyConfig({ childId: EMMA, amountCents: 500, rhythm: "weekly", weekday: 2, startDate: "2026-09-02", active: true, configuredBy: "AC-V", updatedAt: "2026-09-02T08:00:00.000Z", history: [], carried: [] });
  // Die Einstellungs-Datei ist so groß, dass sie nicht mehr aufs Nachhol-Brett
  // passt (512 KB je Schlüssel) — und der Speicher lehnt ab.
  const map = JSON.parse(store.get("aregoland_pocket_money_config"));
  map["AC-FUELL"] = { fill: "x".repeat(600_000) };
  store.set("aregoland_pocket_money_config", JSON.stringify(map));
  globalThis.localStorage.setItem = (k, v) => {
    if (k === "aregoland_pocket_money_config") { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; }
    return setItem(k, v);
  };
  const ergebnis = setPocketMoneyConfig({ childId: EMMA, amountCents: 2000, rhythm: "weekly", weekday: 2, active: true, configuredBy: "AC-V" });
  globalThis.localStorage.setItem = setItem;
  check("nicht abgelegt ⇒ setPocketMoneyConfig sagt Nein", ergebnis === null);
  check("… und das Gerät liest weiter den alten Betrag", getPocketMoneyConfig(EMMA).amountCents === 500);
  store.clear(); for (const [k, v] of vorher) store.set(k, v);
}

// ── Teil 6c: das Nachhol-Brett hat den Wert ⇒ er ist eingestellt (1889x) ─────
// Der Rückfall aus 1889n: `writeLocal` sagt `false`, sobald der SPEICHER
// ablehnt — auch dann, wenn das Nachhol-Brett aufgefangen hat. Das Gerät des
// Verwalters zeigte den neuen Betrag, die App sagte „nicht gespeichert", und
// verschickt wurde nichts, also bekam das Kind ihn nie. 6b oben misst die
// andere Hälfte: passt es auch nicht aufs Brett, bleibt das Nein richtig.
{
  const vorher = new Map(store);
  const setItem = globalThis.localStorage.setItem;
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME_DEVICE, displayName: "Ich" })); // 4350d: the lines are pair rooms of this device
  applyIncomingPocketMoneyConfig({ childId: EMMA, amountCents: 500, rhythm: "weekly", weekday: 2, startDate: "2026-09-02", active: true, configuredBy: "AC-V", updatedAt: "2026-09-02T08:00:00.000Z", history: [], carried: [] });
  // Nur DIESER Schlüssel wird abgelehnt, und der Wert ist klein — das Brett
  // (512 KB je Schlüssel) nimmt ihn also.
  globalThis.localStorage.setItem = (k, v) => {
    if (k === "aregoland_pocket_money_config") { const e = new Error("quota"); e.name = "QuotaExceededError"; e.code = 22; throw e; }
    return setItem(k, v);
  };
  const ergebnis = setPocketMoneyConfig({ childId: EMMA, amountCents: 2000, rhythm: "weekly", weekday: 2, active: true, configuredBy: "AC-V" });
  check("Brett fängt auf ⇒ die Fassung kommt zum Verschicken zurück", ergebnis !== null && ergebnis.amountCents === 2000);
  check("… und dieses Gerät liest denselben Betrag", getPocketMoneyConfig(EMMA)?.amountCents === 2000);
  check("(Aufbau) im Schlüssel-Speicher selbst steht noch der alte Betrag",
    JSON.parse(store.get("aregoland_pocket_money_config"))[EMMA].amountCents === 500);
  // `?? getPocketMoneyConfig` nur, damit eine rote Zeile oben hier nicht in
  // einen Absturz läuft und die folgenden Messungen verschluckt.
  const zumSenden = ergebnis ?? getPocketMoneyConfig(EMMA);
  check("… und die Fassung lässt sich einreihen",
    addPocketMoneyPending("ME:raum-brett", { kind: "config", config: zumSenden }) === true
    && loadPocketMoneyPending("ME:raum-brett").length === 1);
  globalThis.localStorage.setItem = setItem;
  // Wieder Platz: der Nachzügler wird beim nächsten gelungenen Schreibvorgang
  // wirklich abgelegt (und das Brett ist danach leer — sonst verdeckte es die
  // folgenden Teile).
  addPocketMoneyPending("ME:raum-fluss", { kind: "config", config: zumSenden });
  check("… und beim nächsten freien Platz liegt sie wirklich im Speicher",
    JSON.parse(store.get("aregoland_pocket_money_config"))[EMMA].amountCents === 2000);
  store.clear(); for (const [k, v] of vorher) store.set(k, v);
}

// ── Teil 6d: die Warteschlange räumt nur aus, was sie verschickt hat (1889z) ──
// `carried` hält je Tag einen Eintrag: kommt für einen belegten Tag ein anderer
// Betrag, ändert sich der INHALT, nicht die Länge. Ein Vergleich über die Länge
// räumte darum beim Senden der ärmeren Fassung die reichere mit aus — und die
// wurde nie verschickt.
{
  const vorher = new Map(store);
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME_DEVICE, displayName: "Ich" })); // 4350d
  const basis = { childId: EMMA, amountCents: 500, rhythm: "weekly", weekday: 2, startDate: "2026-09-02", active: true, configuredBy: "AC-V", updatedAt: "2026-09-02T08:00:00.000Z", history: [] };
  const arm = { ...basis, carried: [{ id: "pm-x-2026-08-25", date: "2026-08-25", amountCents: 1000 }] };
  const reich = { ...basis, carried: [{ id: "pm-x-2026-08-25", date: "2026-08-25", amountCents: 1681 }] };
  addPocketMoneyPending("ME:raum-z", { kind: "config", config: arm });
  addPocketMoneyPending("ME:raum-z", { kind: "config", config: reich });
  removePocketMoneyPending("ME:raum-z", { kind: "config", config: arm });
  const rest = loadPocketMoneyPending("ME:raum-z");
  check("gleicher Stempel, gleiche Länge, anderer Inhalt: die reichere bleibt stehen",
    rest.length === 1 && rest[0].config.carried[0].amountCents === 1681);
  removePocketMoneyPending("ME:raum-z", { kind: "config", config: reich });
  check("… und was wirklich verschickt wurde, geht raus", loadPocketMoneyPending("ME:raum-z").length === 0);
  store.clear(); for (const [k, v] of vorher) store.set(k, v);
}

// ── Teil 7: Rechenlast der Vorgeschichte (1889e) ─────────────────────────────
// Die Gutschriften werden bei jedem Lesen gerechnet. Überlappende Zeiträume
// multiplizieren die Arbeit (5000 davon: 24 s je Lesen); aufeinanderfolgende
// sind zusammen nie länger als die Laufzeit.
{
  const basis = { childId: "AC-LAST", amountCents: 500, rhythm: "weekly", weekday: 2, startDate: "2026-09-01", active: true, configuredBy: "AC-V", updatedAt: new Date().toISOString(), carried: [] };
  // Zwei kurze Zeiträume, die sich überlappen — unter jedem Termin-Deckel, also
  // verwirft allein die Reihenfolge-Prüfung.
  const ueberlappend = [
    { from: "2026-06-01", until: "2026-07-31", amountCents: 100, rhythm: "weekly", weekday: 2 },
    { from: "2026-07-01", until: "2026-08-31", amountCents: 100, rhythm: "weekly", weekday: 2 },
  ];
  check("Gegenprobe: dieselben Zeiträume aneinander anschließend werden angenommen",
    applyIncomingPocketMoneyConfig({ ...basis, childId: "AC-LAST0", history: [ueberlappend[0], { ...ueberlappend[1], from: "2026-07-31" }] }) === true);
  check("überlappende Zeiträume werden verworfen", applyIncomingPocketMoneyConfig({ ...basis, history: ueberlappend }) === false);
  check("laufender Zeitraum vor dem Ende der Vorgeschichte wird verworfen",
    applyIncomingPocketMoneyConfig({ ...basis, startDate: "2026-08-01", history: [{ from: "2026-01-01", until: "2026-08-31", amountCents: 100, rhythm: "weekly", weekday: 2 }] }) === false);
  // Der normale Weg: zehn Jahre, JEDE Woche geändert — aneinander anschließend,
  // an den Nahtstellen derselbe Tag (so erzeugt `closeCreditSchedule` sie).
  // 2950f: ab dem Boden (2026-01-01) gezählt, die Zeiträume reichen darum in die
  // Zukunft — für die Rechenzeit zählt nur ihre Zahl.
  const wochen = [];
  let von = "2026-01-06";
  for (let i = 0; i < 520; i++) {
    const bis = plusDays(von, 7);
    wochen.push({ from: von, until: bis, amountCents: 100, rhythm: "weekly", weekday: 2 });
    von = bis;
  }
  check("zehn Jahre wöchentlich geändert werden angenommen", applyIncomingPocketMoneyConfig({ ...basis, startDate: von, history: wochen }) === true);
  const t0 = performance.now();
  const lastStand = pocketMoneyBalanceCents("AC-LAST", "2026-09-15");
  const ms = performance.now() - t0;
  check(`… und in vertretbarer Zeit gerechnet (${Math.round(ms)} ms)`, ms < 1000 && lastStand > 0);
  // Mehr Termine, als die Prüfung zulässt: 5000 aneinander anschließende
  // Zeiträume über die ganze Spanne des Datumsformats (knapp 1 s je Lesen).
  const viele = [];
  const spanne = (Date.parse("2026-09-01T00:00:00Z") - Date.parse("0001-01-01T00:00:00Z")) / 86400000;
  const schritt = Math.floor(spanne / 5000);
  let v = "0001-01-01";
  for (let i = 0; i < 5000; i++) {
    const b = plusDays(v, schritt);
    viele.push({ from: v, until: b, amountCents: 100, rhythm: "weekly", weekday: 2 });
    v = b;
  }
  check("Vorgeschichte mit mehr Terminen als der Deckel wird verworfen",
    applyIncomingPocketMoneyConfig({ ...basis, childId: "AC-LAST2", startDate: v > "2026-09-01" ? v : "2026-09-01", history: viele }) === false);
  // 2950f: der Deckel voll ausgeschöpft hieß ein Beginn um 1930 — bis zu 5000
  // Gutschriften für das Kind. Vor dem Boden (2026-01-01) wird jetzt verworfen.
  const vollerDeckel = [{ from: plusDays("2026-08-31", -7 * 4999), until: "2026-08-31", amountCents: 100, rhythm: "weekly", weekday: 1 }];
  check("Vorgeschichte ab 1930 (genau am Deckel) wird verworfen",
    applyIncomingPocketMoneyConfig({ ...basis, childId: "AC-LAST3", history: vollerDeckel }) === false);
  check("laufender Zeitraum vor dem Boden wird verworfen",
    applyIncomingPocketMoneyConfig({ ...basis, childId: "AC-LAST3", startDate: "1930-01-07" }) === false);
  check("Altbestand vor dem Boden wird verworfen",
    applyIncomingPocketMoneyConfig({ ...basis, childId: "AC-LAST3", history: [], carried: [{ id: "pm-AC-LAST3-1930-01-07", date: "1930-01-07", amountCents: 100 }] }) === false);
  check("ein Stempel weit in der Zukunft wird nicht angenommen (2950c)",
    applyIncomingPocketMoneyConfig({ ...basis, childId: "AC-LAST3", updatedAt: "9999-01-01T00:00:00.000Z" }) === false);
  // Der teuerste Fall, der noch angenommen wird: ab dem Boden bis heute.
  const abBoden = [{ from: "2026-01-01", until: "2026-08-31", amountCents: 100, rhythm: "weekly", weekday: 1 }];
  check("Vorgeschichte ab dem Boden wird angenommen",
    applyIncomingPocketMoneyConfig({ ...basis, childId: "AC-LAST3", history: abBoden }) === true);
  const t1 = performance.now();
  pocketMoneyBalanceCents("AC-LAST3", "2026-09-15");
  const ms2 = performance.now() - t1;
  check(`der teuerste noch angenommene Fall bleibt schnell (${Math.round(ms2)} ms)`, ms2 < 500);
}

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
