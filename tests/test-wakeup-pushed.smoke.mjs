// The self-test wake-up reads what the push service accepted (cover 3633).
//
// The server answers the immediate self-test with `pushed` — how many tokens
// Google/Apple/Web-Push took. The page read only the status, so a refusal at
// the push service and a wake that never reached the device both read „200"
// and ended alike: the test mode waited 60 s and said „kam nicht zurück".
// Now `pushed: 0` is its own answer, `not_pushed`.
//
// Counter-check (turns this red):
//   push-wakeup.ts `if (notPushed) return { ok: false, reason: 'not_pushed' };` removed
//     -> '1 pushed 0 is the push service refusing, not a sent wake'
//
// Runs as:  npx tsx tests/test-wakeup-pushed.smoke.mjs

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
const notes = [];
globalThis.dispatchEvent = (e) => { if (e?.type === "aregoland-wakeup-sent") notes.push(e.detail.result); return true; };
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { sendTestWakeup } = await import("../src/app/lib/signal/push-wakeup.ts");

let answer = { status: 200, body: {} };
globalThis.fetch = async () => ({ ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body });

const pair = await globalThis.crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
const key = { privateKeyJwk: await globalThis.crypto.subtle.exportKey("jwk", pair.privateKey) };
const ask = (body, status = 200, delay = 0) => { answer = { status, body }; return sendTestWakeup("me000000", key, jwk, "message", delay); };

let failed = 0;
function check(name, cond) { if (cond) console.log(`ok   ${name}`); else { failed++; console.log(`FAIL ${name}`); } }

{
  notes.length = 0;
  const r = await ask({ ok: true, pushed: 0 });
  check("1 pushed 0 is the push service refusing, not a sent wake", r.ok === false && r.reason === "not_pushed");
  check("1b the diagnose line names it", notes[0] === "200 pushed=0");
}
{
  const r = await ask({ ok: true, pushed: 1 });
  check("2 pushed 1 is a sent wake", r.ok === true && !r.reason);
}
{
  const r = await ask({ ok: true, scheduled: true, delayMs: 5000, tokens: 1 }, 200, 5000);
  check("3 a delayed test carries no pushed and stays a sent wake", r.ok === true);
}
{
  const r = await ask({ ok: true, pushed: 0, reason: "no_tokens" });
  check("4 no_tokens keeps its own answer", r.ok === false && r.reason === "no_tokens");
}
{
  const r = await ask({ error: "rate_limit" }, 429);
  check("5 a refusal by the server keeps its error", r.ok === false && r.reason === "rate_limit");
}

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all green");
