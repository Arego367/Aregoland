// Customer cards and tickets in the vault (597ay) — the store.
//
// Guards:
//   • a card: „Strichcode" resolves to the format that fits (EAN-13 with a
//     right check digit, else Code 128), spaces leave the number; a value no
//     barcode can carry (umlaut) is refused; QR takes any text.
//   • a ticket: a real day, times HH:MM, at least one code, place/seat
//     optional and trimmed; a wrong field refuses the whole ticket.
//   • edit keeps id, tone and createdAt; a card id cannot be edited as ticket.
//   • a full store gives `undefined`/`false` and leaves the list as it was.
//   • the list: coming tickets by date and time, the day itself still
//     coming, past ones apart (latest first), cards by name; search over
//     name and place; counts leave past tickets out.
//   • what is read back or arrives from another device is shape-checked —
//     a password entry is not a card, a ticket with no seat is refused.
//   • it travels in its own pot `vault_card`, not in `password_entry`.
//
// Runs as:  npx tsx tests/vault-cards.smoke.mjs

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

const C = await import("../src/app/lib/passwords/cards.ts");
C.initVaultCardsSync();
// 3828b: the records run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { resetLocalWriteState } = await import("../src/app/lib/local-store.ts");

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ✓ ${msg}`);
  else { fail++; console.log(`  ✗ ${msg}`); }
}
const realSet = localStorage.setItem;
const full = () => { localStorage.setItem = () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }; };
const unfull = () => { localStorage.setItem = realSet; };
const fresh = () => { store.clear(); resetLocalWriteState(); };
const qr = (value) => ({ value, format: "qr" });

let events = 0;
addEventListener(C.VAULT_CARDS_CHANGED_EVENT, () => events++);

// ── codes ────────────────────────────────────────────────────────────────────
ok(JSON.stringify(C.normalizeCode("4006 3813 3393 1", "barcode")) === JSON.stringify({ value: "4006381333931", format: "ean13" }), "„Strichcode\" with a valid EAN-13 becomes EAN-13, spaces out");
ok(C.normalizeCode("3083 0114 4912 7745", "barcode")?.format === "code128", "a 16-digit card number becomes Code 128");
ok(C.normalizeCode("Bücherei-17", "barcode") === null, "an umlaut cannot be a barcode — refused");
ok(C.normalizeCode("  https://tickets.example/x?id=1  ", "qr")?.value === "https://tickets.example/x?id=1", "QR keeps any text, trimmed");
ok(C.normalizeCode("4006381333932", "ean13") === null, "an explicit EAN-13 with a wrong check digit is refused");
ok(C.normalizeCode("   ", "barcode") === null && C.normalizeCode("", "qr") === null, "an empty code is refused");
// 3384k: the QR limit counts UTF-8 bytes, as the encoder does — not characters.
ok(C.normalizeCode("ü".repeat(1200), "qr") === null, "1200 umlauts (2400 bytes) do not fit a QR — refused, not a crash later");
ok(C.normalizeCode("a".repeat(2000), "qr")?.format === "qr", "2000 plain characters still fit");
ok(!C.isShowableCode({ value: "€".repeat(900), format: "qr" }), "a stored QR text over the byte limit is not showable");
ok(C.groupedNumber("3083011449127745") === "3083 0114 4912 7745" && C.groupedNumber("12345") === "1234 5", "the number in groups of four");

// ── cards ────────────────────────────────────────────────────────────────────
fresh();
events = 0;
const pb = C.addVaultCard({ name: "  Payback ", code: C.normalizeCode("3083011449127745", "barcode") });
ok(!!pb && pb.kind === "card" && pb.name === "Payback" && pb.code.format === "code128", "a card is created, name trimmed");
ok(events === 1, "creating fires the change event once");
ok(C.addVaultCard({ name: "  ", code: qr("x") }) === undefined, "a card without a name is refused");
ok(C.addVaultCard({ name: "X", code: { value: "Müller", format: "code128" } }) === undefined, "a code the format cannot carry is refused");
const edited = C.updateVaultCard(pb.id, { name: "Payback Karte", code: qr("PB-1") });
ok(!!edited && edited.id === pb.id && edited.tone === pb.tone && edited.createdAt === pb.createdAt && edited.name === "Payback Karte" && edited.code.format === "qr", "edit keeps id, tone and createdAt");
ok(C.updateVaultTicket(pb.id, { name: "T", date: "2026-11-14", seats: [{ code: qr("a") }] }) === undefined, "a card cannot be edited as a ticket");

// ── tickets ──────────────────────────────────────────────────────────────────
const cp = C.addVaultTicket({ name: "Coldplay", date: "2026-11-14", time: "20:00", doors: "18:00", place: " Olympiastadion Berlin ", seats: [{ code: qr("CP-1"), seat: " Block C · Reihe 12 · Platz 7 " }, { code: qr("CP-2"), seat: "" }] });
ok(!!cp && cp.seats.length === 2 && cp.place === "Olympiastadion Berlin" && cp.seats[0].seat === "Block C · Reihe 12 · Platz 7" && !("seat" in cp.seats[1]), "a ticket with two seats; place/seat trimmed, an empty seat left out");
ok(C.addVaultTicket({ name: "X", date: "2026-02-30", seats: [{ code: qr("a") }] }) === undefined, "a day that does not exist is refused");
ok(C.addVaultTicket({ name: "X", date: "14.11.2026", seats: [{ code: qr("a") }] }) === undefined, "a date not in YYYY-MM-DD is refused");
ok(C.addVaultTicket({ name: "X", date: "2026-11-14", time: "24:00", seats: [{ code: qr("a") }] }) === undefined, "24:00 is no clock time");
ok(C.addVaultTicket({ name: "X", date: "2026-11-14", seats: [] }) === undefined, "a ticket without a code is refused");
ok(C.addVaultTicket({ name: "X", date: "2026-11-14", seats: [{ code: qr("a") }, { code: { value: "Müller", format: "code128" } }] }) === undefined, "one bad code refuses the whole ticket");
const hb = C.addVaultTicket({ name: "Hertha BSC – FC Augsburg", date: "2026-11-22", time: "13:30", place: "Olympiastadion Berlin", seats: [{ code: qr("HB") }] });
const kino = C.addVaultTicket({ name: "Kino: Dune", date: "2026-10-02", time: "19:45", place: "Kino am Markt", seats: [{ code: qr("K") }] });
const morning = C.addVaultTicket({ name: "Frühkonzert", date: "2026-11-14", time: "10:00", seats: [{ code: qr("F") }] });
const bu = C.addVaultCard({ name: "Stadtbücherei", code: C.normalizeCode("0004417220", "barcode") });

// ── the list ─────────────────────────────────────────────────────────────────
const all = C.loadVaultCards();
const s = C.vaultCardSections(all, "", "de", "2026-11-14");
ok(s.tickets.map((t) => t.name).join("|") === "Frühkonzert|Coldplay|Hertha BSC – FC Augsburg", "coming tickets by date and time; today still coming");
ok(s.past.map((t) => t.name).join("|") === "Kino: Dune", "a past ticket stands apart");
ok(s.cards.map((c) => c.name).join("|") === "Payback Karte|Stadtbücherei", "cards by name");
const later = C.vaultCardSections(all, "", "de", "2026-11-15");
ok(later.past.map((t) => t.name).join("|") === "Coldplay|Frühkonzert|Kino: Dune", "the day after, it is past — latest first; nothing is deleted");
ok(C.loadVaultCards().length === 6, "past tickets stay in the store");
const q = C.vaultCardSections(all, "olympia", "de", "2026-11-14");
ok(q.tickets.length === 2 && q.cards.length === 0, "search matches the place");
ok(C.vaultCardSections(all, "BÜCHEREI", "de", "2026-11-14").cards.length === 1, "search ignores case");
const n = C.countVaultCards(all, "2026-11-14");
ok(n.cards === 2 && n.tickets === 3, "counts: cards, and coming tickets only");
ok(C.isPastTicket(kino, "2026-10-03") && !C.isPastTicket(kino, "2026-10-02"), "past from the day after");

// ── a full store ─────────────────────────────────────────────────────────────
const snapshot = store.get("aregoland_vault_cards");
full();
ok(C.addVaultCard({ name: "dm", code: qr("dm") }) === undefined, "full store: a new card gives undefined");
ok(C.updateVaultTicket(hb.id, { name: "Hertha", date: "2026-11-22", seats: [{ code: qr("HB") }] }) === undefined, "full store: an edit gives undefined");
ok(C.removeVaultCard(bu.id) === false, "full store: removing gives false");
unfull();
ok(store.get("aregoland_vault_cards") === snapshot, "full store: the list stays as it was");
resetLocalWriteState();
ok(C.removeVaultCard(morning.id) && C.loadVaultCards().length === 5, "removing works again");
ok(C.removeVaultCard("no-such-id") === false, "removing an unknown id gives false");

// ── shapes ───────────────────────────────────────────────────────────────────
ok(!C.isVaultCardItem({ id: "p", name: "GitHub", tone: "blue", createdAt: "x", updatedAt: "x" }), "a password entry is not a card");
ok(!C.isVaultCardItem({ ...cp, seats: [] }), "a ticket without seats is refused");
ok(!C.isVaultCardItem({ ...cp, date: "2026-13-01" }), "a ticket with a wrong month is refused");
ok(!C.isVaultCardItem({ ...pb, code: { value: "x", format: "pdf417" } }), "an unknown code format is refused");
ok(C.isVaultCardItem(cp) && C.isVaultCardItem(edited), "what the store wrote passes");
store.set("aregoland_vault_cards", JSON.stringify([cp, { kind: "ticket", id: "bad" }, "x"]));
ok(C.loadVaultCards().length === 1, "reading back drops what does not fit");

// ── its own pot ──────────────────────────────────────────────────────────────
ok(C.POT_VAULT_CARD === "vault_card", "the pot is vault_card");
ok(String(C.VAULT_CARDS_KEY) === "aregoland_vault_cards", "the key is aregoland_vault_cards, beside aregoland_passwords");

if (fail) {
  console.log(`\nvault-cards: ${fail} check(s) red`);
  process.exit(1);
}
console.log("\nvault-cards: all checks green");
