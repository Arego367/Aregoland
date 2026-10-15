// The app's admission ticket (src/app/lib/space-admission.ts, cover 3299).
//
// Checked, with `fetch` replaced:
//   • a ticket is asked for with the session token and kept in memory: a
//     second call within its time asks nobody;
//   • five minutes before its end it is asked for again (renewal — that is
//     where a ban set since is refused);
//   • a refusal (403), a ticket for another house, no session and no line
//     give `null`, never a throw — the call then stays in the mesh;
//   • two calls at once make one request.
//
// Runs as:  npx tsx tests/space-admission.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const { setSessionToken } = await import("../src/app/auth/session-token.ts");
const { spaceAdmissionTicket, forgetSpaceAdmissionTickets } = await import("../src/app/lib/space-admission.ts");

let fail = 0;
const ok = (cond, name) => { if (cond) console.log(`✓ ${name}`); else { fail++; console.error(`✗ ${name}`); } };

const calls = [];
let answer = () => ({ status: 200, body: {} });
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  const a = answer(JSON.parse(init.body).space_id);
  if (a.throws) throw new Error("down");
  return new Response(JSON.stringify(a.body), { status: a.status });
};
const HOUR = 3600_000;
const ticketFor = (space, exp) => ({ v: 1, space_id: space, device_id: "dev-1", exp, signature: "c2ln" });

const t0 = Date.now();
{
  ok((await spaceAdmissionTicket("sp-1", t0)) === null && calls.length === 0, "no session: null, nothing asked");
}
setSessionToken("tok-1");
answer = (space) => ({ status: 200, body: { ticket: ticketFor(space, t0 + HOUR) } });
const first = await spaceAdmissionTicket("sp-1", t0);
ok(first?.space_id === "sp-1" && calls.length === 1, "asked once and got the ticket");
ok(calls[0].url.endsWith("/space-admission") && calls[0].init.headers["x-session-token"] === "tok-1", "POST /space-admission with the session token");
await spaceAdmissionTicket("sp-1", t0 + 30 * 60_000);
ok(calls.length === 1, "within its time: from memory, nobody asked");
await spaceAdmissionTicket("sp-1", t0 + HOUR - 4 * 60_000);
ok(calls.length === 2, "five minutes before its end: asked again (renewal)");

forgetSpaceAdmissionTickets();
calls.length = 0;
answer = () => ({ status: 403, body: { error: "not_admitted" } });
ok((await spaceAdmissionTicket("sp-2", t0)) === null, "refused (banned or no member): null");
answer = () => ({ status: 200, body: { ticket: ticketFor("sp-other", t0 + HOUR) } });
ok((await spaceAdmissionTicket("sp-3", t0)) === null, "a ticket for another house is not taken");
answer = () => ({ throws: true });
ok((await spaceAdmissionTicket("sp-4", t0)) === null, "no line: null, no throw");

forgetSpaceAdmissionTickets();
calls.length = 0;
answer = (space) => ({ status: 200, body: { ticket: ticketFor(space, t0 + HOUR) } });
const [a, b] = await Promise.all([spaceAdmissionTicket("sp-5", t0), spaceAdmissionTicket("sp-5", t0)]);
ok(a && b && calls.length === 1, "two at once: one request");

console.log(fail === 0 ? "\nAll green." : `\n${fail} failed.`);
process.exit(fail === 0 ? 0 : 1);
