// Who sees a house event (cover 3399, variant C).
//
// „Auch für Gäste sichtbar" used to put an event in a public house on the
// open web as well. Now the web is its own flag `webPublic`:
//   • Only an event with BOTH flags leaves the device for the calendar feed
//     (house page, ICS, subscription) — guest-visible alone stays at home.
//   • Existing events (Aras 3399k): guest-visible in a public house → stays on
//     the web; everything else gets an explicit `false`, so a house that turns
//     public later publishes none of its old events by itself.
//   • The migration never touches a flag that is already set.
//   • The three cards map onto the flags without the impossible combination.
//
// Läuft als:  npx tsx tests/event-web-visibility.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });

const { migrateEventWebPublic, isEventOnWeb, loadSpaces } = await import("../src/app/lib/spaces-domain.ts");
const { eventVisibilityOf, eventVisibilityFlags } = await import("../src/app/lib/event-visibility.ts");

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`✓ ${name}`);
  else { failed++; console.log(`✗ ${name}`); }
}

const ev = (id, extra) => ({ id, badge: "event", title: id, text: "", eventDate: "2026-11-01", ...extra });

// 1. Migration in a public house.
{
  const out = migrateEventWebPublic([
    ev("guests", { public: true }),
    ev("members", { public: false }),
    ev("unset", {}),
    { id: "news", badge: "news", public: true },
  ], "public");
  const by = Object.fromEntries(out.map(p => [p.id, p]));
  check("1a guest-visible event in a public house stays on the web", by.guests.webPublic === true);
  check("1b members-only event gets an explicit false", by.members.webPublic === false);
  check("1c event without guest flag gets an explicit false", by.unset.webPublic === false);
  check("1d news is not touched", !("webPublic" in by.news));
}

// 2. Migration in a private house: nothing goes on the web, also later.
{
  const out = migrateEventWebPublic([ev("guests", { public: true })], "private");
  check("2a guest-visible event in a private house gets false", out[0].webPublic === false);
  const later = migrateEventWebPublic(out, "public");
  check("2b house turns public later: the event stays off the web", later[0].webPublic === false && !isEventOnWeb(later[0]));
}

// 3. An already set flag is never touched, and nothing to do returns the same list.
{
  const posts = [ev("set", { public: true, webPublic: false })];
  check("3a set flag stays", migrateEventWebPublic(posts, "public")[0].webPublic === false);
  check("3b nothing to migrate returns the same array", migrateEventWebPublic(posts, "public") === posts);
}

// 4. What goes onto the web.
check("4a guest + web → on the web", isEventOnWeb({ public: true, webPublic: true }));
check("4b guest only → not on the web", !isEventOnWeb({ public: true, webPublic: false }));
// 4009bl: the house window's „Auf der Webseite zeigen" writes the web flag alone — guests still see no house appointment.
check("4c web without guest flag → on the web (4009bl)", isEventOnWeb({ public: false, webPublic: true }) && isEventOnWeb({ webPublic: true }));
check("4d unset → not on the web", !isEventOnWeb({ public: true }));

// 5. The three cards.
check("5a members → no flag", JSON.stringify(eventVisibilityFlags("members")) === JSON.stringify({ public: false, webPublic: false }));
check("5b guests → guest flag only", JSON.stringify(eventVisibilityFlags("guests")) === JSON.stringify({ public: true, webPublic: false }));
check("5c web → both flags", JSON.stringify(eventVisibilityFlags("web")) === JSON.stringify({ public: true, webPublic: true }));
check("5d web flag without guest flag reads as members", eventVisibilityOf({ public: false, webPublic: true }) === "members");
check("5e round trip", ["members", "guests", "web"].every(v => eventVisibilityOf(eventVisibilityFlags(v)) === v));

// 6. loadSpaces runs the migration on stored houses.
{
  localStorage.setItem("aregoland_spaces", JSON.stringify([
    { id: "h1", name: "H", visibility: "public", posts: [ev("a", { public: true })], members: [] },
    { id: "h2", name: "P", visibility: "private", posts: [ev("b", { public: true })], members: [] },
  ]));
  const spaces = loadSpaces();
  check("6a public house: guest event loaded with webPublic true", spaces[0].posts[0].webPublic === true);
  check("6b private house: guest event loaded with webPublic false", spaces[1].posts[0].webPublic === false);
}

console.log(failed ? `\n${failed} rot` : "\nalle grün");
process.exit(failed ? 1 : 0);
