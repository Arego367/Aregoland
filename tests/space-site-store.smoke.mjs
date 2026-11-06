// Smoke 3400cw — the founder's page blocks lie on the founder's device.
//
// Until 3400cw our server stored the Webseite blocks and refused what does not
// belong on the open web. Now the device keeps them (`space-site-store.ts`,
// pot `house_site`) and the same refusals stand there, under the same codes.
//
// Checked:
//   1. The Impressum cannot be switched off (§ 5 DDG) — refused, not turned on.
//   2. A link row needs a title and an https address without credentials.
//   3. „Haus beitreten" takes only our invitation form, and goes on only with
//      heading, text and invitation.
//   4. Switching ON an empty block is refused; switching off an empty one goes.
//   5. Cleaning keeps only the block's own fields, cut to their limit, drops
//      empty and invalid list rows, keeps `open` only where the block knows it.
//   6. Kept blocks come back per house, switched-off ones with their text; the
//      page row keeps the short name and the Impressum snapshot (3400cy: the
//      one-time take-over from our server is gone with the server's copy).
//
// CROSS-CHECKED: with every block handed to the core as switched on (4016f: the check runs there),
// 1 goes red (tests/mutants/tests/space-site-store.smoke.mjs.patch).
//
// Run: npx tsx tests/space-site-store.smoke.mjs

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

const {
  checkSiteBlock, cleanSitePayload, initSiteStore, keepSiteBlock, keepSitePage, readSiteBlocks, readSitePage,
} = await import("../src/app/lib/space-site-store.ts");
const { potTravels } = await import("../src/app/lib/sync-engine.ts");
initSiteStore();

let fails = 0;
const ok = (cond, label) => {
  if (cond) console.log(`✓ ${label}`);
  else { fails += 1; console.log(`✗ ${label}`); }
};
const code = (r) => (r.ok ? "ok" : r.code);

// 1
ok(code(checkSiteBlock("impressum", false, { name: "A" })) === "impressum_locked", "1 Impressum aus → impressum_locked");
ok(code(checkSiteBlock("impressum", true, {})) === "ok", "1 Impressum an, auch leer (Schnappschuss trägt)");

// 2
ok(code(checkSiteBlock("links", true, { items: [{ title: "Web", url: "http://x.de" }] })) === "link_invalid", "2 http-Link abgewiesen");
ok(code(checkSiteBlock("links", true, { items: [{ title: "Web", url: "https://a:b@x.de" }] })) === "link_invalid", "2 Link mit Zugangsdaten abgewiesen");
ok(code(checkSiteBlock("links", true, { items: [{ title: "", url: "https://x.de" }] })) === "link_invalid", "2 Link ohne Titel abgewiesen");
ok(code(checkSiteBlock("links", true, { items: [{ title: "Web", url: "https://x.de" }] })) === "ok", "2 https-Link mit Titel geht");

// 3
const invite = "https://app.aregoland.eu/?invite=ABCDE2";
ok(code(checkSiteBlock("beitreten", false, { invite: "https://evil.example/?invite=ABCDE2" })) === "invite_invalid", "3 fremde Einladung abgewiesen");
ok(code(checkSiteBlock("beitreten", true, { heading: "Komm", text: "", invite })) === "beitreten_incomplete", "3 ohne Text nicht an");
ok(code(checkSiteBlock("beitreten", true, { heading: "Komm", text: "rein", invite })) === "ok", "3 vollständig an");

// 4
ok(code(checkSiteBlock("willkommen", true, { heading: " ", text: "" })) === "block_empty", "4 leer einschalten abgewiesen");
ok(code(checkSiteBlock("willkommen", false, {})) === "ok", "4 leer ausschalten geht");
ok(code(checkSiteBlock("termine", true, {})) === "ok", "4 reiner Schalter darf leer an");
ok(code(checkSiteBlock("__proto__", true, {})) === "unknown_block", "4 unbekannter Baustein");

// 5
const w = cleanSitePayload("willkommen", { heading: "x".repeat(500), text: "Hallo", evil: "<script>", open: true });
ok(w.heading.length === 120 && w.text === "Hallo" && !("evil" in w) && w.open === true, "5 Felder gekappt, Fremdfeld weg, open bleibt");
const r = cleanSitePayload("recht:datenschutz", { text: "T", open: true });
ok(r.text === "T" && !("open" in r), "5 open nur bei Bausteinen, die es kennen");
const l = cleanSitePayload("links", { items: [{ title: "", url: "" }, { title: "A", url: "ftp://x" }, { title: "B", url: " https://b.de " }] });
ok(l.items.length === 1 && l.items[0].url === "https://b.de", "5 leere und ungültige Zeilen fallen weg");
ok(cleanSitePayload("beitreten", { invite: "https://x.de" }).invite === "", "5 fremde Einladung wird geleert");

// 6
ok(potTravels("house_site"), "6 der Topf ist angemeldet — die Bausteine reisen zu den eigenen Geräten");
ok(keepSiteBlock("space-a", "willkommen", true, { heading: "H", text: "Eigen" }), "6 Baustein abgelegt");
keepSiteBlock("space-a", "recht:agb", false, { text: "AGB" });
const a = readSiteBlocks("space-a");
ok(a.willkommen.payload.text === "Eigen" && a.willkommen.enabled === true, "6 Baustein kommt so zurück, wie er abgelegt wurde");
ok(a["recht:agb"]?.payload.text === "AGB" && a["recht:agb"].enabled === false, "6 ein ausgeschalteter Baustein behält seinen Text");
ok(keepSitePage("space-a", { slug: "tischlerei-vogt", impressumSnapshot: { name: "Vogt" } }), "6 Seiten-Zeile abgelegt");
const page = readSitePage("space-a");
ok(page.slug === "tischlerei-vogt" && page.impressumSnapshot.name === "Vogt", "6 Kürzel und Impressum-Schnappschuss kommen zurück");
ok(Object.keys(readSiteBlocks("space-b")).length === 0, "6 ein anderes Haus sieht nichts davon");

console.log(fails ? `\n${fails} rot` : "\nAlles grün.");
process.exit(fails ? 1 : 0);
