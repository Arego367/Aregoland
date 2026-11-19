// Smoke test (4351d): waiting contact jobs and a guardian's held contact
// revokes travel to the own devices (pots `contact_outbox`,
// `contact_revoke_pending`), so a SISTER device sends them — signing anew with
// its own key, as every resend does (src/app/lib/contact-outbox.ts,
// src/app/lib/contact-grants.ts).
//
//   1) only a contact request or recommendation of the page travels — the
//      reverse leg of a code (`sym-pairing`) and a job of a further identity stay
//   2) a sister takes a job in with its first queueing and deadline; the same
//      job again changes nothing; a later deadline (sent again there) restarts
//      the trying here
//   3) a sister's end removes exactly that job
//   4) a held revoke: taken in with its own moment, the same again nothing,
//      a sister's end removes exactly that one
//
// Mutant: tests/mutants/tests/contact-sister.smoke.mjs.patch (a job of a
// further identity travels) — 1 goes red.
//
// Runs as:  npx tsx tests/contact-sister.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const outbox = await import("../src/app/lib/contact-outbox.ts");
const grants = await import("../src/app/lib/contact-grants.ts");

let failed = 0;
const check = (label, cond) => { if (cond) console.log(`  ok  ${label}`); else { failed++; console.error(`  FAIL ${label}`); } };

const T = "a".repeat(24);
const now = Date.now();
// 1)
check("1 a contact request travels", outbox.contactJobTravels({ kind: "contact-request" }));
check("1 a recommendation travels", outbox.contactJobTravels({ kind: "contact-share" }));
check("1 the reverse leg of a code stays", !outbox.contactJobTravels({ kind: "sym-pairing" }));
check("1 a job of a further identity stays", !outbox.contactJobTravels({ kind: "contact-request", fromIdentityId: "id-1" }));
outbox.addContactOutbox({ kind: "sym-pairing", targetDeviceId: T, queuedAt: now });
outbox.addContactOutbox({ kind: "contact-request", targetDeviceId: "b".repeat(24), queuedAt: now, fromIdentityId: "id-1" });
check("1 neither is among the travelling jobs", outbox.travellingContactJobs().length === 0);
outbox.removeContactOutbox("sym-pairing", T);
outbox.removeContactOutbox("contact-request", "b".repeat(24), "id-1");
// 2)
const job = { kind: "contact-request", targetDeviceId: T, targetDisplayName: "Ben", queuedAt: now - 3_600_000, triesUntil: now - 3_600_000 + outbox.contactOutboxTables().maxAgeMs };
check("2 a sister takes the job in", outbox.adoptSiblingContactJob(job) === true);
const here = outbox.getContactOutboxForTarget(T)[0];
check("2 with its first queueing and its deadline", here?.queuedAt === job.queuedAt && here?.triesUntil === job.triesUntil);
check("2 it is now among the travelling jobs, as it travels",
  JSON.stringify(outbox.travellingContactJobs()) === JSON.stringify([{ kind: job.kind, targetDeviceId: T, queuedAt: job.queuedAt, targetDisplayName: "Ben", triesUntil: job.triesUntil }]));
check("2 the same job again changes nothing", outbox.adoptSiblingContactJob(job) === false);
const later = { ...job, triesUntil: job.triesUntil + 86_400_000 };
check("2 a later deadline restarts the trying here", outbox.adoptSiblingContactJob(later) === true
  && outbox.getContactOutboxForTarget(T)[0]?.triesUntil === later.triesUntil);
check("2 a sym-pairing copy is refused", outbox.adoptSiblingContactJob({ ...job, kind: "sym-pairing" }) === false);
// 3)
check("3 the end of another job removes nothing", outbox.forgetSiblingContactJob(`contact-share|${T}`) === false && outbox.getContactOutboxForTarget(T).length === 1);
check("3 the end of this job removes it", outbox.forgetSiblingContactJob(outbox.contactJobPotId(job)) === true && outbox.getContactOutboxForTarget(T).length === 0);
// 4)
const rv = { childId: "c".repeat(24), contactId: "d".repeat(24), createdAt: now - 5000 };
check("4 a sister's held revoke is taken in", grants.adoptSiblingContactRevoke(rv) === true);
check("4 with its own moment", grants.loadHeldContactRevokes([rv.childId])[0]?.createdAt === rv.createdAt);
check("4 the same revoke again changes nothing", grants.adoptSiblingContactRevoke(rv) === false);
check("4 the end of another revoke removes nothing", grants.forgetSiblingContactRevoke(`${rv.childId}|${"e".repeat(24)}`) === false && grants.hasPendingContactRevokes());
check("4 the end of this revoke removes it", grants.forgetSiblingContactRevoke(grants.revokePotId(rv)) === true && !grants.hasPendingContactRevokes());

if (failed) { console.error(`contact-sister: ${failed} failed`); process.exit(1); }
console.log("contact-sister: all ok");
