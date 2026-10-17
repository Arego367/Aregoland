// 3359b — three refusals that stood in every start's diagnosis (17.10, 3354b):
//   1. /invite/heartbeat 403 `fsk_zu_niedrig` below `space:create`: the
//      answer counts as settled ('below-level'), only a real failure is retried;
//   2. a refused answer names its reason code in the network line (#15
//      /push/reminders 403 stood there without one); a message text never;
//   3. guardian targets are asked only for a contact that can have them.
//
// Runs as:  npx tsx tests/start-refusals.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
let answer = () => json(200, { ok: true });
globalThis.fetch = async () => answer();

const { subtle } = globalThis.crypto;
const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const auth = { signingKey: { keyType: "jwk", privateKeyJwk: await subtle.exportKey("jwk", kp.privateKey) }, publicKeyJwk: await subtle.exportKey("jwk", kp.publicKey) };

// 1.
const { sendInviteHeartbeat } = await import("../src/app/lib/spaces-api.ts");
ok(await sendInviteHeartbeat("dev-1", auth) === "ok", "1 heartbeat 200 → ok");
answer = () => json(403, { error: "fsk_zu_niedrig", feature: "space:create", required: 16 });
ok(await sendInviteHeartbeat("dev-1", auth) === "below-level", "1 403 fsk_zu_niedrig → below-level (settled, not retried each start)");
answer = () => json(403, { error: "something_else" });
ok(await sendInviteHeartbeat("dev-1", auth) === "failed", "1 another 403 → failed (retried)");
answer = () => json(401, { error: "invalid_signature" });
ok(await sendInviteHeartbeat("dev-1", auth) === "failed", "1 401 → failed");
answer = () => { throw new TypeError("Failed to fetch"); };
ok(await sendInviteHeartbeat("dev-1", auth) === "failed", "1 no network → failed");

// 2.
const { refusalCode } = await import("../src/app/lib/diagnostics.ts");
const refused = json(403, { error: "invalid_signature" });
ok(await refusalCode(refused) === "invalid_signature", "2 the reason code is read");
ok((await refused.json()).error === "invalid_signature", "2 … from a copy: the caller still reads the body");
ok(await refusalCode(json(401, { error: "auth_required", message: "Wer fragt, muss sich ausweisen" })) === "auth_required", "2 a message beside the code is left out");
ok(await refusalCode(json(400, { error: "Anna Muster ist gesperrt" })) === null, "2 a sentence in place of a code is never taken");
ok(await refusalCode(new Response("nope", { status: 404 })) === null, "2 no JSON → no code");

// 2b. Through the real wrapper: the network line carries the code.
const diag = await import("../src/app/lib/diagnostics.ts");
diag.initDiagnosticsProbes();
diag.setProbeEnabled("network", true);
answer = () => json(403, { error: "invalid_signature" });
await fetch("https://app.aregoland.eu/push/reminders", { method: "POST", body: "{}" });
answer = () => json(200, { ok: true });
await fetch("https://app.aregoland.eu/version");
await new Promise((r) => setTimeout(r, 30));
const text = diag.getProbeText("network", "net");
ok(/POST 403[^\n]*path=\/push\/reminders[^\n]*err=invalid_signature/.test(text), "2b the 403 line names err=invalid_signature");
ok(/GET 200[^\n]*path=\/version/.test(text) && !/GET 200[^\n]*err=/.test(text), "2b a 200 line carries no err");

// 3.
const { mayHaveGuardianTargets } = await import("../src/app/lib/signal/guardian-targets.ts");
ok(mayHaveGuardianTargets("guardian-1", ["guardian-1", "child-1"]), "3 a guardian is asked");
ok(mayHaveGuardianTargets("child-1", new Set(["guardian-1", "child-1"])), "3 a linked child is asked");
ok(!mayHaveGuardianTargets("friend-1", ["guardian-1", "child-1"]), "3 a normal contact is not asked (its answer is a 403 by design)");
ok(!mayHaveGuardianTargets("", ["guardian-1"]), "3 no contact → no ask");
const { resolveGuardianTargets } = await import("../src/app/lib/signal/guardian-targets.ts");
answer = () => json(200, { targets: ["guardian-2a", "guardian-2b"] });
await resolveGuardianTargets("me-1", auth.signingKey, "guardian-2a", auth.publicKeyJwk);
ok(mayHaveGuardianTargets("guardian-2b", []), "3 a device of a family group the server named is asked");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
