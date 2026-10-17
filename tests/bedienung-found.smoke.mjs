// 3372e — `sendFoundFeedback` (bedienung-found.ts, 3295o): what goes on a tap
// of Ja/Nein under „Hast du gefunden, was du suchst?". The screen side is
// bedienung-found.spec.ts (FoundFeedback in the real Help screen); this holds
// the sender's guards, which the screen never reaches:
//
//   B1 no session token → nothing is sent
//   B2 neither chapter nor search word → nothing is sent
//   B3 the word is trimmed and cut to FOUND_QUERY_MAX (the server's limit)
//   B4 the body is exactly chapter, query, found — the token only as a header
//   B5 a refusal or a dead line → false (the screen then says „kam nicht an")
//
// Runs as:  npx tsx tests/bedienung-found.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;

const calls = [];
let answer = () => new Response('{"ok":true}', { status: 200 });
globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return answer(); };

const { sendFoundFeedback, FOUND_QUERY_MAX } = await import("../src/app/lib/bedienung-found.ts");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");

ok((await sendFoundFeedback({ chapter: "2 Mein Konto Bedienung.md", query: null, found: true })) === false && calls.length === 0, "B1 no session token → nothing sent");

setSessionToken("tok-found");
ok((await sendFoundFeedback({ chapter: null, query: "   ", found: true })) === false && calls.length === 0, "B2 no chapter and a blank word → nothing sent");

ok((await sendFoundFeedback({ chapter: null, query: "  Kalender  ", found: false })) === true, "a word alone is sent");
let c = calls.at(-1);
ok(c.url.endsWith("/support/found") && c.init.method === "POST", "B4 it goes to POST /support/found");
ok(c.init.headers["x-session-token"] === "tok-found", "B4 the token goes as a header");
ok(JSON.stringify(JSON.parse(c.init.body)) === JSON.stringify({ chapter: null, query: "Kalender", found: false }), "B3/B4 the body is chapter, the trimmed word and the answer — nothing else");

const long = "x".repeat(FOUND_QUERY_MAX + 25);
await sendFoundFeedback({ chapter: "5 Alltag Bedienung.md", query: long, found: true });
ok(FOUND_QUERY_MAX === 80 && JSON.parse(calls.at(-1).init.body).query.length === 80, "B3 a long word is cut to 80 characters");

answer = () => new Response("{}", { status: 429 });
ok((await sendFoundFeedback({ chapter: "5 Alltag Bedienung.md", query: null, found: true })) === false, "B5 a refusal → false");
answer = () => { throw new TypeError("Failed to fetch"); };
ok((await sendFoundFeedback({ chapter: "5 Alltag Bedienung.md", query: null, found: true })) === false, "B5 a dead line → false");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nbedienung-found: all checks green");
