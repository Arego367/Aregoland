// Smoke: the Nest answers, but the browser keeps its answers from the app (4225).
//
// Aras' Nest (01.11.2026) ran a version from before 2098br: no CORS answer, the
// preflight got 401. The WebView threw every answer away and the Nest card said
// „Nicht erreichbar", although the device answered in a millisecond.
// `fetchNestSettingsState` (`nest-byte-transport.ts`) now asks, after a throw,
// `nestAnswersBelowCors`: a `no-cors` GET /nest/health resolves as soon as the
// device answers at all. Driven: the REAL transport; only `fetch` (the Nest) and
// the browser globals are stand-ins. Checked:
//
//   1. CORS-less Nest (every readable request throws, `no-cors` answers) →
//      `refused`; the check went to /nest/health, `no-cors`, without any
//      Authorization line.
//   2. Nothing answers (every request throws) → `unreachable`.
//   3. A healthy Nest → `ok`, and no `no-cors` check at all.
//   4. A Nest that answers 500 → `unreachable` (an answer, not a refusal), no check.
//   5. (5316) Something else answers at the address: `POST /nest/sealed` → 404
//      → `notNest` ("Diese Adresse antwortet, ist aber kein Nest (mehr)"),
//      remembered for the folder round's diag line, and cleared once the
//      address answers as a Nest again.
//
// Run:  npx tsx tests/nest-refused.smoke.mjs

let failed = 0;
const ok = (cond, label, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
  key: (i) => Object.keys(store)[i] ?? null,
  get length() { return Object.keys(store).length; },
};
globalThis.indexedDB = {
  open() { const r = {}; queueMicrotask(() => { r.error = new Error("no idb in this smoke"); r.onerror?.(); }); return r; },
};
// 5130: crypto — the core draws the envelope nonce through window.crypto.
globalThis.window = { crypto: globalThis.crypto, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "en", onLine: true }, configurable: true });

store.aregoland_eudi_hash = "e".repeat(64);
store.aregoland_account_secret = "secret-4225";

/** origin → "nocors" (answers only below CORS) | "dead" | "ok" | "500" */
const nests = new Map();
/** Every call: { origin, path, mode, auth } */
const calls = [];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// 5130: every Nest request goes sealed — the stand-in sits behind the Nest's door.
const { sealedDoor } = await import("../scripts/native-shared/vectors/nest-sealed-door.ts");
const { deriveNestByteMaterial: daemonMaterial } = await import("../daemon/nest/nest-byte-crypto.js");
const door = sealedDoor(() => daemonMaterial(store.aregoland_account_secret).authToken, async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  const headers = init.headers ?? {};
  calls.push({ origin: url.origin, path: url.pathname, mode: init.mode ?? "cors", auth: headers.Authorization ?? headers.authorization ?? null });
  const kind = nests.get(url.origin);
  if (!kind || kind === "dead") throw new TypeError("Failed to fetch");
  if (kind === "nocors") {
    // The browser: the device answered, but without Access-Control-Allow-Origin
    // a readable request throws; a no-cors one resolves (opaque).
    if (init.mode === "no-cors") return new Response(null, { status: 200 });
    throw new TypeError("Failed to fetch");
  }
  if (url.pathname === "/nest/health") return json(200, { ok: true, sig: 1 });
  if (url.pathname === "/nest/settings") {
    return kind === "500" ? json(500, { error: "internal" }) : json(200, { ok: true, deviceId: "nest-1", deviceName: "Nest", storageLimitRaw: "", usedBytes: 0 });
  }
  return json(404, { ok: false, error: "not_found" });
});
// 5316: a device that is no Nest has no sealed door at all.
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (nests.get(url.origin) === "notnest") {
    calls.push({ origin: url.origin, path: url.pathname, mode: init?.mode ?? "cors", auth: null });
    return json(404, { ok: false, error: "not_found" });
  }
  return door(input, init);
};

const { getNestByteTransport } = await import("../src/app/lib/nest/nest-byte-transport.ts");
const transport = getNestByteTransport();
const noCors = (o) => calls.filter((c) => c.origin === o && c.mode === "no-cors");

{
  const o = "http://192.168.178.52:8765";
  nests.set(o, "nocors");
  const r = await transport.fetchNestSettingsState(o, { force: true });
  ok(r.kind === "refused", "1 answers only below CORS → refused", r.kind);
  const nc = noCors(o);
  ok(nc.length === 1 && nc[0].path === "/nest/health", "1 one no-cors check, on /nest/health", JSON.stringify(nc));
  ok(nc.every((c) => c.auth === null), "1 the check carries no Authorization line");
}
{
  const o = "http://nest-dead.test:8765";
  nests.set(o, "dead");
  const r = await transport.fetchNestSettingsState(o, { force: true });
  ok(r.kind === "unreachable", "2 nothing answers → unreachable", r.kind);
}
{
  const o = "http://nest-ok.test:8765";
  nests.set(o, "ok");
  const r = await transport.fetchNestSettingsState(o, { force: true });
  ok(r.kind === "ok", "3 healthy Nest → ok", r.kind);
  ok(noCors(o).length === 0, "3 no no-cors check when the Nest answered");
}
{
  const o = "http://nest-500.test:8765";
  nests.set(o, "500");
  const r = await transport.fetchNestSettingsState(o, { force: true });
  ok(r.kind === "unreachable", "4 500 → unreachable", r.kind);
  ok(noCors(o).length === 0, "4 no no-cors check on a readable answer");
}

{
  const { nestAnswersNotNest } = await import("../src/app/lib/nest/nest-auth.ts");
  const o = "http://192.168.178.60:8765";
  nests.set(o, "notnest");
  const r = await transport.fetchNestSettingsState(o, { force: true });
  ok(r.kind === "notNest", "5 sealed door answers 404 → notNest", r.kind);
  ok(nestAnswersNotNest(o), "5 the address is remembered as no Nest");
  ok(noCors(o).length === 0, "5 no no-cors check on a readable answer");
  nests.set(o, "ok");
  const back = await transport.fetchNestSettingsState(o, { force: true });
  ok(back.kind === "ok" && !nestAnswersNotNest(o), "5 a Nest at the address again → ok, no longer remembered", back.kind);
}

console.log(failed ? `\nnest-refused.smoke: ${failed} FAILED` : "\nnest-refused.smoke: all green");
process.exit(failed ? 1 : 0);
