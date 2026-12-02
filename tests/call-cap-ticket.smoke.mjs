// 5714a — the app's call cap ticket (src/app/lib/call-cap-ticket.ts, card 6.25/6.73).
//
// Checked, with `fetch` replaced and the main identity as the house's:
//   1. no session: nothing asked, null;
//   2. asked with the identity's session token, kept on the device under the
//      identity's device id; a second ask within its first half asks nobody;
//   3. past half its life it is asked for anew, and the new one is kept;
//   4. a refusal (503 no key) or a down line keeps the held ticket — it runs
//      out by itself; an expired held ticket is not handed out;
//   5. a ticket for another device or a malformed one is not taken;
//   6. two asks at once make one request.
//
// Runs as:  npx tsx tests/call-cap-ticket.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");
const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const ME = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Kim", publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk, createdAt: "2026-12-01T00:00:00Z", keyType: "jwk", keyMaterial: "software" }));
const T = await import("../src/app/lib/call-cap-ticket.ts");

let fail = 0;
const ok = (cond, name) => { if (cond) console.log(`✓ ${name}`); else { fail++; console.error(`✗ ${name}`); } };

const SPACE = "space-5714";
const H = 3600_000;
const calls = [];
let answer = () => ({ status: 503, body: { error: "admission_key_missing" } });
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  const a = answer();
  if (a.throws) throw new Error("down");
  await new Promise((r) => setTimeout(r, 5));
  return new Response(JSON.stringify(a.body), { status: a.status });
};
const ticket = (over = {}) => ({ v: 1, device_id: ME, cap: 3, exp: Date.now() + 6 * H, signature: "c2ln", ...over });
const held = () => T.heldCallCapTicket(ME);

ok((await T.renewCallCapTicket(SPACE)) === null && calls.length === 0, "1 no session: null, nothing asked");

setSessionToken("tok-1");
let t1 = ticket();
answer = () => ({ status: 200, body: { ticket: t1 } });
const got = await T.renewCallCapTicket(SPACE);
ok(got?.cap === 3 && calls.length === 1, "2 asked once and got the ticket");
ok(calls[0].url.endsWith("/call-cap-ticket") && calls[0].init.method === "POST" && calls[0].init.headers["x-session-token"] === "tok-1", "2 POST /call-cap-ticket with the session token");
ok(JSON.stringify(held()) === JSON.stringify(t1) && localStorage.getItem(`aregoland.callCapTicket.v1.${ME}`) !== null, "2 kept on the device under the identity");
await T.renewCallCapTicket(SPACE);
ok(calls.length === 1, "2 within its first half: nobody asked");

T.forgetCallCapTickets();
localStorage.setItem(`aregoland.callCapTicket.v1.${ME}`, JSON.stringify(ticket({ exp: Date.now() + 2 * H })));
ok(T.callCapTicketDue(held()), "3 past half its life it is due");
const t2 = ticket({ cap: 2 });
answer = () => ({ status: 200, body: { ticket: t2 } });
ok((await T.renewCallCapTicket(SPACE))?.cap === 2 && calls.length === 2 && held()?.cap === 2, "3 asked anew and the new one is kept");

T.forgetCallCapTickets();
const old = ticket({ exp: Date.now() + 2 * H });
localStorage.setItem(`aregoland.callCapTicket.v1.${ME}`, JSON.stringify(old));
answer = () => ({ status: 503, body: { error: "admission_key_missing" } });
ok(JSON.stringify(await T.renewCallCapTicket(SPACE)) === JSON.stringify(old) && JSON.stringify(held()) === JSON.stringify(old), "4 a refusal keeps the held ticket");
answer = () => ({ throws: true });
ok(JSON.stringify(await T.renewCallCapTicket(SPACE)) === JSON.stringify(old), "4 a down line keeps the held ticket");
localStorage.setItem(`aregoland.callCapTicket.v1.${ME}`, JSON.stringify(ticket({ exp: Date.now() - 1 })));
ok(held() === null, "4 an expired ticket is not handed out");

T.forgetCallCapTickets([ME]);
answer = () => ({ status: 200, body: { ticket: ticket({ device_id: "AC-0000-0000-0000-0000-0000-00B2" }) } });
ok((await T.renewCallCapTicket(SPACE)) === null && held() === null, "5 a ticket for another device is not taken");
for (const bad of [{ cap: 1 }, { cap: "3" }, { v: 2 }, { signature: "" }, { exp: "soon" }]) {
  answer = () => ({ status: 200, body: { ticket: ticket(bad) } });
  ok((await T.renewCallCapTicket(SPACE)) === null && held() === null, `5 a malformed ticket is not taken: ${JSON.stringify(bad)}`);
}
ok(T.readCallCapTicket(ticket({ cap: null }))?.cap === null, "5 cap null (no cap) is a ticket");

T.forgetCallCapTickets([ME]);
calls.length = 0;
answer = () => ({ status: 200, body: { ticket: ticket() } });
const [a, b] = await Promise.all([T.renewCallCapTicket(SPACE), T.renewCallCapTicket(SPACE)]);
ok(a && b && calls.length === 1, "6 two asks at once: one request");

T.forgetCallCapTickets([ME]);
if (fail) { console.error(`\n${fail} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
