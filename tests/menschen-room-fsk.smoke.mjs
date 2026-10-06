// 2943 (Aras 2943s item 3) — houses in the people list follow the FSK rule.
//
// Content marked for a higher level must not even be read on a device with a
// lower level. `loadFloatingRoomEntries()` (src/app/lib/menschen-rooms.ts) puts a
// house's name and its latest chat line into the people list; it must apply the
// same gate as the house list BEFORE it reads anything. 2943ae: that gate is
// now the ONE rule of the Spaces screen, `storedSpaceFailsOwnFsk` (2945,
// space-fsk-rule.ts): a house I am in stays whatever its level (Aras 2943af),
// a PUBLIC house I am not in must hold my level, a private one is not judged
// (unclear membership, not a found house), and without a known level nothing
// is dropped.
//
// Runs as:  npx tsx tests/menschen-room-fsk.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { loadFloatingRoomEntries } = await import("../src/app/lib/menschen-rooms.ts");
const { loadMenschenEntries } = await import("../src/app/lib/menschen.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const ME = "a".repeat(64);
const OTHER = "b".repeat(64);

function seed({ level, spaces }) {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich", firstName: "Ich", lastName: "", publicKeyJwk: {}, createdAt: "2026-01-01T00:00:00.000Z" }));
  if (level !== null) localStorage.setItem("aregoland_fsk", JSON.stringify({ level, verified: true, verifiedAt: null, method: "self" }));
  localStorage.setItem("aregoland_spaces", JSON.stringify(spaces));
  const floating = {};
  for (const s of spaces) if (s?.id) floating[s.id] = { showInMenschen: true, notifications: "all", hideCallButtons: false, modeChosen: true };
  localStorage.setItem("aregoland_room_floating", JSON.stringify(floating));
  const chats = {};
  for (const s of spaces) if (s?.id) chats[`${s.id}-ch`] = [{ id: `${s.id}-m`, channelId: `${s.id}-ch`, authorName: "X", text: `geheim ${s.id}`, timestamp: "2026-10-05T10:00:00.000Z", type: "text" }];
  localStorage.setItem("aregoland_space_chats", JSON.stringify(chats));
}

const house = (id, extra) => ({ id, name: `Haus ${id}`, visibility: "public", channels: [{ id: `${id}-ch` }], members: [{ deviceId: OTHER }], ...extra });
const ids = (list) => list.map((e) => e.id).sort().join(",");

console.log("\n── level 12, houses at 18 / 12 / set without 12 ──");
seed({ level: 12, spaces: [
  house("h18", { fsk: 18 }),
  house("h12", { fsk: 12 }),
  house("hset", { fskLevels: [16, 18] }),
  house("hold"),                                   // no level at all → 18 (fail-closed)
] });
{
  const list = loadFloatingRoomEntries();
  ok(ids(list) === "h12", `only the 12 house shows (got ${ids(list)})`);
  ok(!list.some((e) => (e.lastActivity?.preview ?? "").includes("h18")), "no preview line of the 18 house");
  ok(!loadMenschenEntries().some((e) => e.id === "h18" || e.id === "hset" || e.id === "hold"), "people list carries none of the higher houses");
}

console.log("\n── membership beats the content level (441j) ──");
seed({ level: 6, spaces: [
  house("fam", { fsk: 18, members: [{ deviceId: OTHER }, { deviceId: ME }] }),
  house("sib", { fsk: 18, members: [{ deviceId: OTHER, memberDevices: { devices: [{ deviceId: ME }] } }] }),
  house("pub", { fsk: 18 }),
] });
{
  const list = loadFloatingRoomEntries();
  ok(ids(list) === "fam,sib", `member houses stay, the foreign 18 house goes (got ${ids(list)})`);
}

console.log("\n── a private house is not judged (2945at) ──");
seed({ level: 6, spaces: [house("priv", { fsk: 18, visibility: "private" }), house("pub", { fsk: 18 })] });
ok(ids(loadFloatingRoomEntries()) === "priv", "the private 18 house stays, the public one goes");

console.log("\n── no level stored → nothing dropped (2945t) ──");
seed({ level: null, spaces: [house("h0", { fsk: 0 }), house("h18", { fsk: 18 })] });
ok(ids(loadFloatingRoomEntries()) === "h0,h18", "an unreadable own level does not empty the list");

console.log("\n── level 18 sees all its houses ──");
seed({ level: 18, spaces: [house("h18", { fsk: 18 }), house("h12", { fsk: 12 }), house("kids", { fskLevels: [0, 6] })] });
ok(ids(loadFloatingRoomEntries()) === "h12,h18", "18 sees 12 and 18, not a children-only set");

console.log("\n── broken records do not throw ──");
seed({ level: 12, spaces: [null, { name: "no id" }, house("h12", { fsk: 12 })] });
ok(ids(loadFloatingRoomEntries()) === "h12", "null / id-less records are skipped");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
