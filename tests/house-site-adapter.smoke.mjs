// 4016f — the house's public site runs on the core (card 6 part 9f):
// `space-site-store.ts`, `space-site-publish.ts` and `space-site-node.ts`
// are adapters. This drives the real adapters over the real core and the
// real store, with a real identity.
//
//   1 the founder publishes a block: kept in the pot, the change event fires
//   2 a member's device is refused, nothing is written
//   3 the checks: the Impressum stays on, a foreign invite, a typed code
//   4 the packet: the short name, only switched-on blocks, the founder's
//     devices to report to, the page's language
//   5 what the page tab says about the node
//   6 the web's limit table is the core's
//   7 only public events are kept for the page; none = the key gone
//
// MUTANT (tests/mutants/tests/house-site-adapter.smoke.mjs.patch): publishing
// hands the core no identity → ✗ 1.
//
// Lauf: npx tsx tests/house-site-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.location = { origin: "https://app.aregoland.eu", href: "https://app.aregoland.eu/" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
let nodes = [];
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ nodes }), text: async () => JSON.stringify({ nodes }) });
for (const level of ["error", "warn"]) {
  const real = console[level];
  console[level] = (...a) => { if (!/\[(space-sync|sync-engine)\]/.test(String(a[0] ?? ""))) real(...a); };
}

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const store = await import("../src/app/lib/space-site-store.ts");
const pub = await import("../src/app/lib/space-site-publish.ts");
const node = await import("../src/app/lib/space-site-node.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const keys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const D = await deriveDeviceIdFromJwk(keys.publicKeyJwk);
ls.set("aregoland_identity", JSON.stringify({ deviceId: D, publicKeyJwk: keys.publicKeyJwk, privateKeyJwk: keys.privateKeyJwk, keyType: "jwk", displayName: "Ich", createdAt: "2026-01-01T00:00:00.000Z" }));
const S = "space-smoke-site";
const SM = "space-smoke-site-member";
const M = "m0000000000000000000mmmm";
ls.set("aregoland_spaces", JSON.stringify([
  { id: S, name: "Verein am Bach", description: "Am Bach", template: "verein", color: "#123456", founderId: D, features: {}, tags: ["bach"], members: [{ deviceId: D, role: "founder", memberDevices: { identityPublicKeyJwk: keys.publicKeyJwk } }, { deviceId: M, role: "member", displayName: "Moritz" }] },
  { id: SM, name: "Nachbarn", template: "verein", color: "#654321", founderId: M, features: {}, members: [{ deviceId: M, role: "founder" }, { deviceId: D, role: "member" }] },
]));
const site = () => JSON.parse(ls.get("aregoland_house_site") ?? "[]");

// 1
events.length = 0;
const r1 = await pub.publishSiteBlock(S, "willkommen", true, { heading: "Willkommen", text: "Schön, dass du da bist.", extra: "weg" });
const kept = site().find((e) => e.id === `${S}|willkommen`);
ok(r1.ok === true && kept?.enabled === true && kept.payload.heading === "Willkommen" && !("extra" in kept.payload), "1 the founder's block is kept, cleaned", JSON.stringify({ r1, kept }));
ok(events.some((e) => e.type === store.SITE_STORE_CHANGED), "1 the change event fires", JSON.stringify(events.map((e) => e.type)));
// 2
const before = ls.get("aregoland_house_site");
const r2 = await pub.publishSiteBlock(SM, "willkommen", true, { heading: "H", text: "T" });
ok(r2.ok === false && r2.code === "block_not_founder" && ls.get("aregoland_house_site") === before, "2 a member's device is refused, nothing written", JSON.stringify(r2));
// 3
ok((await pub.publishSiteBlock(S, "impressum", false, { name: "X" })).code === "impressum_locked", "3 the Impressum cannot be switched off");
ok(store.checkSiteBlock("beitreten", true, { heading: "H", text: "T", invite: "https://evil.example/?invite=ABCDEF" }).code === "invite_invalid", "3 a foreign invite is refused");
ok(pub.einladungsLinkNormal("  abcdef ") === "https://app.aregoland.eu/?invite=ABCDEF" && pub.einladungsLinkNormal("https://aregoland.de/?invite=ghjklm") === "https://app.aregoland.eu/?invite=GHJKLM" && pub.einladungsLinkNormal("https://evil.example/?invite=ABCDEF") === null, "3 a typed code becomes our link, a foreign one nothing");
ok(pub.siteLinkUrlGueltig("https://bach.example/") && !pub.siteLinkUrlGueltig("https://u:p@bach.example/") && !store.siteUrlIsHttps("http://bach.example/"), "3 a link is https without a name in it");
// 4
await pub.publishSiteBlock(S, "links", false, { items: [{ title: "Satzung", url: "https://bach.example/satzung" }] });
ok(store.keepSitePage(S, { slug: "Verein-Am-Bach" }), "4 the page's short name is kept");
globalThis.document = { documentElement: { lang: "en-GB" } };
const packet = await node.buildSitePacket(S);
delete globalThis.document;
ok(packet?.kind === "public-site" && packet.page.slug === "verein-am-bach" && packet.page.space.language === "en", "4 the packet with its short name and language", JSON.stringify(packet)?.slice(0, 300));
ok(packet && "willkommen" in packet.page.blocks && !("links" in packet.page.blocks) && "impressum" in packet.page.blocks, "4 only switched-on blocks (and the Impressum)", JSON.stringify(packet?.page.blocks));
ok(packet?.report_to?.length === 1 && packet.report_to[0].device_id === D && !JSON.stringify(packet).includes("Moritz") && !JSON.stringify(packet).includes(M), "4 only the founder's devices, no member", JSON.stringify(packet?.report_to));
ok((await node.buildSitePacket(SM)) === null, "4 no packet from a member's device");
// 5
const n = (id, extra) => ({ id, space_id: S, label: "", status: "active", scoped_rooms: [], public_key: JSON.stringify(keys.publicKeyJwk), added_by: D, added_at: 1, is_online: false, ...extra });
nodes = [];
ok((await node.pageNodeState(S))?.kind === "none", "5 no node");
nodes = [n("node-wide00000001", { label: " Keller " })];
ok(JSON.stringify(await node.pageNodeState(S)) === '{"kind":"no-domain","name":"Keller"}', "5 a node without a domain");
nodes = [n("node-dom000000001", { label: "A", page_url: "https://a.example" }), n("node-dom000000002", { label: "B", page_url: "https://b.example", is_online: true })];
ok(JSON.stringify(await node.pageNodeState(S)) === '{"kind":"domain","name":"B","url":"https://b.example","online":true}', "5 the online one serves");
// 6
const { houseRoles } = await import("../src/app/lib/core/house-core.ts");
const core = houseRoles("siteLimits", {});
ok(JSON.stringify(core.limits) === JSON.stringify(pub.SITE_LIMITS) && JSON.stringify(core.open) === JSON.stringify(pub.SITE_OFFEN_BAUSTEINE), "6 the web's limit table is the core's");
// 7
node.noteSiteEvents(S, [{ post_id: "p-1", title: "Fest", event_date: "2026-11-01", public: true }, { post_id: "p-2", title: "Intern", event_date: "2026-11-02", public: false }]);
const kept7 = JSON.parse(ls.get(`aregoland_site_node_events_${S}`) ?? "[]");
node.noteSiteEvents(S, [{ post_id: "p-2", title: "Intern", event_date: "2026-11-02" }]);
ok(kept7.length === 1 && kept7[0].post_id === "p-1" && !ls.has(`aregoland_site_node_events_${S}`), "7 only public events are kept; none = the key gone", JSON.stringify(kept7));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
