// 3796 — A conversation is not parsed and written anew per message.
//
// safari-mac read one conversation of ~90k characters 580–720 times in its
// start minute and wrote it 96–202 times: every receipt rewrote the whole
// history although the status it set was already set, and every read parsed
// the same text again. Now an unchanged text is parsed once, a write that
// changes nothing does not happen, and a receipt for a message already
// „delivered" writes nothing — while a write by any other hand is still seen.
// 4030: a status change does not load and parse the history again after its
// write (freund: 941 parses of ~104k in a minute of receipts).
//
// Run:  npx tsx tests/chat-history-reread.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

let sets = 0;
const store = {};
globalThis.localStorage = new Proxy({}, {
  get(_t, k) {
    if (k === "getItem") return (key) => (key in store ? store[key] : null);
    if (k === "setItem") return (key, v) => { sets++; store[key] = String(v); };
    if (k === "removeItem") return (key) => { delete store[key]; };
    if (k === "length") return Object.keys(store).length;
    if (k === "key") return (i) => Object.keys(store)[i] ?? null;
    throw new Error(`localStorage stand-in has no ${String(k)}`);
  },
});
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { saveHistory, loadHistory, updateMessagesStatus } = await import("../src/app/lib/chats.ts");

const ROOM = "a:b";
const KEY = "aregoland_msg_" + ROOM;
const msg = (id, status = "delivered") => ({ id, text: "hallo " + id, sender: "me", timestamp: "12:00", status, type: "text" });

let parses = 0;
const parse = JSON.parse;
JSON.parse = function (text, reviver) {
  if (typeof text === "string" && text.includes('"hallo ')) parses++;
  return parse.call(JSON, text, reviver);
};

saveHistory(ROOM, [msg("m1"), msg("m2", "pending")], { mirror: false });
ok("the history is written", sets === 1 && loadHistory(ROOM).length === 2);

// ── one parse for an unchanged text ──
parses = 0;
for (let i = 0; i < 20; i++) loadHistory(ROOM);
ok("twenty reads of the same text parse it once at most", parses <= 1);

// ── the copies are the caller's ──
const a = loadHistory(ROOM);
a[0].status = "read";
a.push(msg("x"));
const b = loadHistory(ROOM);
ok("changing what was read changes nothing stored", b.length === 2 && b[0].status === "delivered");

// ── a write by another hand is seen ──
store[KEY] = JSON.stringify([msg("m1"), msg("m2", "pending"), msg("m3")]);
ok("a text written past saveHistory is read anew", loadHistory(ROOM).map((m) => m.id).join() === "m1,m2,m3");
store[KEY] = JSON.stringify([msg("m1")]);
ok("…and again", loadHistory(ROOM).length === 1);
delete store[KEY];
ok("a removed history reads empty", loadHistory(ROOM).length === 0);

// ── a write that changes nothing does not happen ──
saveHistory(ROOM, [msg("m1"), msg("m2", "pending")], { mirror: false });
sets = 0;
const w = saveHistory(ROOM, loadHistory(ROOM), { mirror: false });
ok("the same history again is not written", sets === 0);
ok("…and still says it holds its messages", w.outcome === "written" && w.holds("m1") && w.holds("m2"));

// ── a receipt for a status already set writes nothing ──
sets = 0;
updateMessagesStatus(ROOM, ["m1"], "delivered");
ok("a receipt for a message already delivered writes nothing", sets === 0);
updateMessagesStatus(ROOM, ["m2"], "delivered");
// 4030
parses = 0;
updateMessagesStatus(ROOM, ["m1", "m2"], "read");
ok("a status change does not parse the history again", parses === 0);
ok("a receipt that changes a status writes it", sets === 2 && loadHistory(ROOM)[1].status === "read");

// ── a real change is written ──
sets = 0;
saveHistory(ROOM, [...loadHistory(ROOM), msg("m4")], { mirror: false });
ok("a new message is written", sets === 1 && loadHistory(ROOM).length === 3);

JSON.parse = parse;
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
