/**
 * Aregoland Signaling — the test devices' roles and the playground sweep
 * (cover sheet 3461d, card 0.130). DEV ONLY: every route here answers 404
 * unless the instance is dev, so live never has a role and never sweeps.
 *
 * Aras (3461a point 3): each test device holds a fixed role (Kind, Elternteil,
 * Freund …), and its account STAYS — the nightly playground reset must not
 * take it. Until 3461d that reset deleted dev's whole data folder
 * (CC cc-action `reset-playground`). Now it asks this server to sweep: every
 * account that holds no role goes through the real deletion path
 * (`deleteAccount` = deleteAccountForUser), then every house whose founder is
 * gone. What the role accounts have stays, including their houses and the
 * links between them. The role table itself is never swept.
 *
 *   GET  /testgeraete/rollen          the roles: free, or taken with the device's label; each one's last result (`lastAt`, 4069) and its build (`lastVersion`, 4073)
 *   POST /testgeraete/rolle           {role, deviceLabel} — the caller's proven account takes it
 *   POST /admin/testgeraete/freigeben {role}   (dev admin token) frees a role, its account then sweeps
 *   POST /admin/testgeraete/sweep     (dev admin token) the nightly sweep; answers the counts
 *   POST /testgeraete/ergebnis        one scenario result from a role account (3461f)
 *   POST /testgeraete/reihe           the device's queue from now, as it orders it (3815) — only the newest per role stays
 *   GET  /admin/testgeraete/ergebnisse?nach=<id>   (dev admin token) the results after id and every role's queue, for CC
 *   GET  /admin/testgeraete/grabsteine?n=<1..200>  (dev admin token) the newest tombstones: when, why, which role's device — no ids (4848)
 *   GET  /admin/testgeraete/widerruf?stunden=<1..168>  (dev admin token) the device revocations of the last hours: device ids, their test roles, never the signature (6176ad); `recorded`: the sweep-proof lines of revocations against a test role's device (6253)
 *   GET  /admin/testgeraete/diagnosen?tage=<1..2>  (dev admin token) the diagnostics reports the dev stub took, as Forgejo issues `{number, created_at, title, body}` (6387)
 *   GET  /admin/testgeraete/kennungen  (dev admin token) each taken role's AL-ID — test accounts only, for the tester to tell a phone's contacts apart (6283)
 *   GET  /testgeraete/partner         the other roles' accounts (device id) — only for a role account (3461g)
 *   GET  /testgeraete/auftrag         the caller's role's order: a scenario the tester started (3964)
 *   POST /admin/testgeraete/auftrag   {role, scenario, action: start|ende} (dev admin token) starts or ends one
 *   GET  /testgeraete/profile          the test profiles the caller saved in its role (3461ck, 3497)
 *   GET  /testgeraete/profil?name=     one of them (its own-data copy)
 *   POST /testgeraete/profil           {name, copy} saves (a name that exists is replaced)
 *   POST /testgeraete/profil-loeschen  {name} deletes one
 *
 * A profile is a copy of a real person's own data (own-copy.ts) and lies
 * readable here (3497, privacy round 3490): it reaches only the account that
 * saved it. Every read is bound to `saved_by`, and a role that is freed — or
 * taken by another account — loses the profiles saved in it at once, before
 * the nightly sweep takes the saver's account.
 *
 * The results (3461f, Aras 3461a point 5): the test mode sends each result the
 * moment it exists; only an account that holds a role may send, and the table
 * is not touched by the sweep (it names roles, not people); a row goes after
 * 14 days (3976c, `RESULTS_KEPT_MS`). CC fetches them
 * through `cc-action dev-testlauf` and keeps its own copy.
 */

// The roles of the designer's sheet (Testumgebung-3461.html, 3461ac). The
// label is a fallback only — the app names a role by its id in its own texts.
export const TEST_ROLES = Object.freeze([
  { role: 'kind', label: 'Kind' },
  { role: 'elternteil', label: 'Elternteil' },
  { role: 'freund', label: 'Freund' },
  { role: 'grosseltern', label: 'Großelternteil' },
  { role: 'kind2', label: 'Zweites Kind' },
  // 3202cq (CEO, P104 card 4.36): an adult on an Android phone — a keystore
  // account at level 18, the Galaxy's test app. Until then the only Android
  // account was kind (a child, 12): no request from a keystore adult could be
  // checked. Tied to its device (`ROLE_DEVICE`).
  { role: 'android-erwachsen', label: 'Android-Erwachsen' },
  // 3489ka/kb (Aras 24.10.): no Android emulators on the laptop any more — their
  // roles elternteil2 and freund2 (3653ar) went with them.
  // 3544e (Aras, cover sheet 3544): four browser members, each its own account —
  // never the login of the app on the same device. Named engine + device; since
  // 3489kb Edge, Chrome and Firefox all run on the Windows laptop
  // (devices/browser-roles.ps1), Safari on the Mac.
  { role: 'safari-mac', label: 'Safari (Mac)' },
  { role: 'firefox-laptop', label: 'Firefox (Laptop)' },
  { role: 'edge-laptop', label: 'Edge (Laptop)' },
  { role: 'chrome-laptop', label: 'Chrome (Laptop)' },
]);
/**
 * 6816b (Aras Q1903): roles asleep. Their device is off on purpose, the account
 * and the role stay. Nobody gets one as a partner (`partnersOf`), so no scenario
 * waits for it; woken for a check, it is still answered (7198). CC keeps the same list, name for name (`SCHLAFENDE_ROLLEN`,
 * server/testgeraete.ts): no silence, figure or red of such a role counts there.
 *   kind2  had the Linux app, retired with 7415: asleep until the native one.
 *   chrome-laptop, firefox-laptop, safari-mac  (6816a) six roles run all the
 *          time; Edge stands for Chromium. Safari on the Mac is `kind` and,
 *          since 7415, `grosseltern` (the Apple apps are retired), Safari on the
 *          iPhone is `elternteil`.
 *          Firefox gets a thorough check before the broad public.
 */
export const ASLEEP_ROLES = Object.freeze(['kind2', 'chrome-laptop', 'firefox-laptop', 'safari-mac']);

// The partner list keeps this order (3544e): the browser roles sort before the
// app roles by name, and `partnerContact` talks to the FIRST partner — the app
// roles stay first, so the browsers do not take every scenario's traffic.
// 3489ic: and not the same first one for everybody — a ring (`partnersOf`).
const ROLE_ORDER_SQL = `CASE role ${TEST_ROLES.map((r, i) => `WHEN '${r.role}' THEN ${i}`).join(' ')} ELSE ${TEST_ROLES.length} END`;

// 5365l (CEO 5365l, tester 5365k): the roles that share one computer — and so
// one webcam. A Windows webcam is held by one process at a time: chrome-laptop
// and edge-laptop started media.moment-camera 91 ms apart and the second got
// NotReadableError. A camera scenario on a role of a shared computer first takes
// that computer's camera lease (`takeCameraLease`); a role on a computer of its
// own (iPhone, Galaxy) always gets it. kind2 was the Ubuntu VM on the laptop.
export const CAMERA_MACHINE = Object.freeze({
  freund: 'laptop',
  'edge-laptop': 'laptop',
  'chrome-laptop': 'laptop',
  'firefox-laptop': 'laptop',
  kind2: 'laptop',
  grosseltern: 'mac',
  // 6816a, 7415: two profiles of Safari on the Mac.
  kind: 'mac',
  'safari-mac': 'mac',
});
/** The longest a lease is held without being given back — a page that died does not keep the camera. */
export const CAMERA_LEASE_MAX_MS = 10 * 60_000;

/**
 * Takes the camera of `role`'s computer for `ttlMs` (at most CAMERA_LEASE_MAX_MS).
 * Granted when nobody holds it, the lease ran out, or `role` holds it already
 * (then it is renewed). Refused with the holder and until when.
 */
export function takeCameraLease(leases, { role, ttlMs, now }) {
  const machine = CAMERA_MACHINE[role];
  const until = now + Math.max(1_000, Math.min(CAMERA_LEASE_MAX_MS, Number(ttlMs) || CAMERA_LEASE_MAX_MS));
  if (!machine) return { granted: true, until, machine: null };
  const held = leases.get(machine);
  if (held && held.until > now && held.role !== role) return { granted: false, holder: held.role, until: held.until, machine };
  leases.set(machine, { role, until });
  return { granted: true, until, machine };
}

/** Gives the lease back — only the role that holds it can. */
export function giveCameraLease(leases, { role }) {
  const machine = CAMERA_MACHINE[role];
  if (!machine) return false;
  const held = leases.get(machine);
  if (!held || held.role !== role) return false;
  leases.delete(machine);
  return true;
}

// 6932: a test device that steps off the server for a scenario (away.ts of the
// app) says so here, so a partner's scenario that asked it meanwhile is put off
// and not red. In memory only: the device says it again every minute.
/** The longest absence one word covers. */
export const AWAY_MAX_MS = 15 * 60_000;
/** An absence that ended stays readable this long — a partner's run may have begun in it. */
export const AWAY_KEEP_MS = 30 * 60_000;

/** `role` is off for `ms` more (0 = back now), since `sinceMs` ago, for the scenario of device `peer`. */
export function noteAway(aways, { role, ms, sinceMs, peer, now }) {
  const left = Math.max(0, Math.min(AWAY_MAX_MS, Number(ms) || 0));
  const since = Math.max(0, Math.min(AWAY_KEEP_MS, Number(sinceMs) || 0));
  aways.set(role, { from: now - since, until: now + left, peer: typeof peer === 'string' && peer.length <= 64 ? peer : null });
}

/** What a partner reads of `role`'s absence, as ages; null when there was none lately. */
export function awayOf(aways, role, now) {
  const a = aways.get(role);
  if (!a) return null;
  if (now - a.until > AWAY_KEEP_MS) { aways.delete(role); return null; }
  return { sinceMs: now - a.from, leftMs: a.until - now, peer: a.peer };
}

// 2955iz (CEO 2955iw/2955iz): the hidden roles of the scenario accounts — a
// guardian, its linked child and a house founder that no device runs as an
// app; one device keeps their keys (src/app/lib/testmode/virtual-accounts.ts)
// and runs the server half of cards 4.57, 4.26 and 6.22 as them. Held like any
// role, so the sweep keeps them and the founder's house; never in the role
// picker (`listRoles`) and never a partner of the scenarios between devices
// (`partnersOf`) — none of them answers a chat or a call.
export const TEST_SCENARIO_ROLES = Object.freeze(['szenario-verwalter', 'szenario-kind', 'szenario-haus']);
const SCENARIO_ROLES_SQL = TEST_SCENARIO_ROLES.map((r) => `'${r}'`).join(', ');

// 3522bs (CEO): the roles a script drives from the CC server — a browser
// under Playwright, run by the tester for one device check, not a device that
// is always on. Hidden like the scenario roles (never in the role pick), and
// the partner of ONE role only (`partnerOf`), ranked last in that role's list:
// the scenarios that talk to the first partner never pick it, and the other
// devices never see it. It is a partner only while it is taken.
//   skript-sender  P98/P99 (card 4): sends the picture to the Galaxy and reads
//                  what arrived (scripts/devices/server-sender.mjs). Partner of
//                  android-erwachsen since 6582bx: kind moved to Safari (6816a).
//   skript-kind    P152 (card 2, 3964h): the child below 12 linked to the
//                  iPhone (elternteil) as its guardian (scripts/devices/server-child.mjs).
//   skript-empfehler  P104 (card 4.36, 3202cq): R, the adult contact of the
//                  Galaxy (android-erwachsen) and of a fresh browser B, who
//                  recommends B to A (scripts/devices/server-recommender.mjs).
export const TEST_SCRIPT_ROLES = Object.freeze([
  { role: 'skript-sender', partnerOf: 'android-erwachsen' },
  { role: 'skript-kind', partnerOf: 'elternteil' },
  { role: 'skript-empfehler', partnerOf: 'android-erwachsen' },
]);

/**
 * 3202cq (rule 148: a role stays with its device): the device kind a role may
 * be taken from — the label the app sends (`deviceLabel`). A role not named
 * here goes with whatever device takes it, as before.
 */
export const ROLE_DEVICE = Object.freeze({ 'android-erwachsen': 'Android-Handy' });
const scriptRole = (role) => TEST_SCRIPT_ROLES.find((r) => r.role === role) ?? null;
/** A role the server accepts to be taken and freed: the picker's, the scenario accounts', the scripts'. */
export function isKnownRole(role) {
  return TEST_ROLES.some((r) => r.role === role) || TEST_SCENARIO_ROLES.includes(role) || !!scriptRole(role);
}

const LABEL_MAX = 60;
/** At most this many results are kept here; CC keeps its own copy. 3653F: the
 *  figures rows (one a minute per device) share the table, so it holds more. */
export const RESULTS_KEPT = 200_000;
/** 3976 (privacy round 3974, card 0.130): a row — a scenario's result or a
 *  figures row — is tied to a role account and a device; it stays 14 days by
 *  its receipt time (3976c, CEO: results as the figures), as long as CC keeps
 *  its copy (`ERGEBNISSE_HALTEN_MS`/`MESSWERTE_HALTEN_MS`), then goes; the
 *  count cap above stays the second limit. Statement §4 and the deletion page
 *  name the period. Looked at once an hour (the table has no index on it). */
export const RESULTS_KEPT_MS = 14 * 86_400_000;
const RESULTS_SWEEP_EVERY_MS = 3_600_000;
const resultsSweptAt = new WeakMap();
/** One role may send this many results an hour — a loop gone wild must not fill the table. */
export const RESULTS_PER_HOUR = 600;
const FETCH_MAX = 500;

export function ensureTestgeraeteTables(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_rollen (
      role          TEXT PRIMARY KEY,
      al_id         TEXT NOT NULL,
      device_id     TEXT NOT NULL,
      device_label  TEXT NOT NULL,
      taken_at      INTEGER NOT NULL
    )
  `);
}

export function ensureTestgeraeteResultTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_ergebnisse (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      role         TEXT NOT NULL,
      device_label TEXT NOT NULL,
      scenario     TEXT NOT NULL,
      category     TEXT NOT NULL,
      ok           INTEGER NOT NULL,
      failed_step  TEXT,
      error        TEXT,
      duration_ms  INTEGER NOT NULL,
      at           INTEGER NOT NULL,
      platform     TEXT NOT NULL,
      version      TEXT NOT NULL,
      received_at  INTEGER NOT NULL
    )
  `);
  // 3461aa: the card sections the scenario runs (JSON list) — a table laid before has no column yet.
  try { db.run(`ALTER TABLE testgeraete_ergebnisse ADD COLUMN sections TEXT NOT NULL DEFAULT '[]'`); } catch {}
  // 3653F: a figures row's numbers (JSON object, `readMetrics`), NULL on a scenario's result.
  try { db.run(`ALTER TABLE testgeraete_ergebnisse ADD COLUMN metrics TEXT`); } catch {}
  // 4355o: which steps ran and why the others did not (JSON list, `readSteps`), NULL when the device did not say.
  try { db.run(`ALTER TABLE testgeraete_ergebnisse ADD COLUMN steps TEXT`); } catch {}
  // 5731: 1 when the tester's order ran it (`auftragOf` names this scenario for the role) — CC lays no fault task for it.
  try { db.run(`ALTER TABLE testgeraete_ergebnisse ADD COLUMN ordered INTEGER NOT NULL DEFAULT 0`); } catch {}
}

/** 4355o: at most this many steps per result, each reason at most this long. */
export const STEPS_MAX = 30;
export const STEP_WHY_MAX = 120;

/**
 * 4355o: a result's `steps` — `[{step, ran, why?}]`, every step of the
 * scenario's list, `why` only for one that did not run. A step id is the
 * scenario's own, as `core/src/testmode/table.rs` names it (camelCase too:
 * `parentIn`, `budgetForm`), so `STEP_ID` takes letters of both cases, digits,
 * `.`, `_` and `-`; the reason is a short sentence from the test device (data,
 * cut). Missing → `undefined` (older apps). A list it cannot read is DROPPED
 * (`dropped: true`), never the result: the steps only say what a row covers,
 * the result itself must still reach the KZ (4355s).
 */
export const STEP_ID = /^[A-Za-z0-9._-]{1,40}$/;
export function readSteps(v) {
  if (v === undefined || v === null) return { value: undefined };
  if (!Array.isArray(v) || v.length > STEPS_MAX) return { value: undefined, dropped: true };
  const out = [];
  for (const x of v) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return { value: undefined, dropped: true };
    if (typeof x.step !== 'string' || !STEP_ID.test(x.step) || typeof x.ran !== 'boolean') return { value: undefined, dropped: true };
    if (x.ran) out.push({ step: x.step, ran: true });
    else out.push({ step: x.step, ran: false, why: cut(x.why, STEP_WHY_MAX) ?? 'not given' });
  }
  return { value: out };
}

/** 3653F: the figures a row may carry — at most this big as JSON. */
export const METRICS_MAX_BYTES = 4096;

/**
 * 3653F: a figures row's `metrics` — an object of numbers, booleans and short
 * words, one level of nesting at most (the shell's own part), plus two lists
 * of the security view (3653ac): `hosts` ({h, n, o, i}, and `v` the caller's kind, 4621) and `secrets` ({k,
 * kind} — a storage key's name and the kind of finding, never a value).
 * Anything else is refused, so the door never stores a person's text by accident.
 */
/** 4621: the kinds of script a host row may name as its first caller (watch.ts `Caller`). */
const HOST_CALLERS = ['app', 'extension', 'foreign', 'none'];

export function readMetrics(m) {
  if (m === undefined || m === null) return { value: null };
  if (typeof m !== 'object' || Array.isArray(m)) return { error: 'bad_metrics' };
  // 3653bf: what does not fit is left out and counted (`dropped`), never the whole
  // row refused — one odd host or key silenced a device's figures for good (the
  // Windows test app sent its scenarios but no figures row).
  let dropped = 0;
  const flat = (o, depth) => {
    const out = {};
    for (const [k, v] of Object.entries(o).slice(0, 40)) {
      if (!/^[a-zA-Z][a-zA-Z0-9]{0,23}$/.test(k)) { dropped += 1; continue; }
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
      else if (typeof v === 'boolean' || v === null) out[k] = v;
      else if (typeof v === 'string' && v.length <= 40) out[k] = v;
      else if (depth === 0 && v && typeof v === 'object' && !Array.isArray(v)) out[k] = flat(v, 1);
      else dropped += 1;
    }
    return out;
  };
  // 3653ac: the security view's two lists, each entry exactly its fields.
  const { hosts, secrets, ...rest } = m;
  const list = (xs, max, fits, pick) => {
    if (xs === undefined) return undefined;
    if (!Array.isArray(xs)) { dropped += 1; return undefined; }
    const ok = xs.slice(0, max).filter((x) => x && typeof x === 'object' && fits(x));
    dropped += xs.length - ok.length;
    return ok.map(pick);
  };
  const lists = {};
  // 4621: `v` — the first caller's kind (app, extension, foreign, none), a word, never a path.
  const h = list(hosts, 30, (x) => Object.keys(x).length === ('v' in x ? 5 : 4) && typeof x.h === 'string' && /^[a-z0-9.-]{1,100}(:\d{1,5})?$/.test(x.h)
    && ['n', 'o', 'i'].every((k) => Number.isInteger(x[k]) && x[k] >= 0) && (!('v' in x) || HOST_CALLERS.includes(x.v)),
  (x) => ({ h: x.h, n: x.n, o: x.o, i: x.i, ...('v' in x ? { v: x.v } : {}) }));
  if (h) lists.hosts = h;
  const sec = list(secrets, 20, (x) => Object.keys(x).length === 2 && typeof x.k === 'string' && /^[\w.:/-]{1,80}$/.test(x.k)
    && ['jwk-private', 'pem-private', 'seed-words'].includes(x.kind), (x) => ({ k: x.k, kind: x.kind }));
  if (sec) lists.secrets = sec;
  let value = { ...flat(rest, 0), ...lists };
  if (JSON.stringify(value).length > METRICS_MAX_BYTES) { value = flat(rest, 0); dropped += 1; }
  if (JSON.stringify(value).length > METRICS_MAX_BYTES) return { error: 'bad_metrics' };
  if (dropped) value.dropped = dropped;
  return { value };
}

/** 3461ck: a saved profile is at most this big, a role holds at most this many. */
export const PROFILE_MAX_BYTES = 2 * 1024 * 1024;
export const PROFILES_PER_ROLE = 20;

export function ensureTestgeraeteProfileTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_profile (
      role       TEXT NOT NULL,
      name       TEXT NOT NULL,
      data       TEXT NOT NULL,
      saved_by   TEXT NOT NULL,
      saved_at   INTEGER NOT NULL,
      PRIMARY KEY (role, name)
    )
  `);
}

/**
 * 3550 — the order of the test devices' round (card 0.130): when a landed
 * change reached dev, CC writes the card sections its cover sheet touches
 * here (`testgeraete-reset.mjs vorrang`, through cc-action). A device runs the
 * scenarios of a section touched since it last ran them first; the rest
 * rotate, the longest unrun first (src/app/lib/testmode/scenarios.ts).
 * A section keeps only its newest time; one untouched for 30 days is dropped.
 */
export const VORRANG_KEPT_MS = 30 * 86_400_000;
const SECTION_RE = /^[0-9]+(?:\.[0-9]+)*[a-z]?(?:\.\*)?$/;
const VORRANG_MAX = 50;

export function ensureTestgeraeteVorrangTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_vorrang (
      section     TEXT PRIMARY KEY,
      touched_at  INTEGER NOT NULL
    )
  `);
}

/** Sets `at` for each section (never back in time); drops the old ones. */
export function setVorrang(db, sections, at) {
  if (!Array.isArray(sections) || !sections.length || sections.length > VORRANG_MAX) return { ok: false, error: 'bad_sections' };
  if (!sections.every((s) => typeof s === 'string' && SECTION_RE.test(s))) return { ok: false, error: 'bad_sections' };
  if (!Number.isInteger(at) || at <= 0) return { ok: false, error: 'bad_at' };
  for (const s of new Set(sections)) {
    db.run(
      `INSERT INTO testgeraete_vorrang (section, touched_at) VALUES (?, ?)
       ON CONFLICT(section) DO UPDATE SET touched_at = MAX(touched_at, excluded.touched_at)`,
      [s, at],
    );
  }
  db.run(`DELETE FROM testgeraete_vorrang WHERE touched_at < ?`, [at - VORRANG_KEPT_MS]);
  return { ok: true };
}

/** Section → when a change touching it reached dev. */
export function listVorrang(db) {
  const out = {};
  for (const [section, at] of rows(db, `SELECT section, touched_at FROM testgeraete_vorrang ORDER BY section`)) out[section] = Number(at);
  return out;
}

/**
 * 3964 — a scenario on the tester's order (card 0.130): a few scenarios do not
 * run in the round. They set up a state a person checks by hand (P152's house
 * call with a question standing) and hold it until the tester ends it. The
 * tester starts one for a role here (`testgeraete-reset.mjs auftrag`, through
 * cc-action `dev-testauftrag`) and ends it the same way; the role's device
 * reads its order before every scenario and while it holds
 * (src/app/lib/testmode/order.ts). One order per role — a new one replaces it.
 *
 * 5794i — an order may carry a short ARGUMENT and get one ANSWER back (the
 * test node's pairing: Code S goes in, Code A comes out). The argument rides
 * in the scenario slot after a second dot, `<category>.<name>.<arg>` (the one
 * form cc-action `dev-testauftrag` lets through, lowercase); it is kept beside
 * the order and handed to the device. The device posts its answer once
 * (`POST /testgeraete/auftrag/antwort`); ending the order returns it and
 * forgets both. Neither ever goes into the log.
 */
const SCENARIO_ID_RE = /^[a-z]+\.[a-z0-9-]{1,60}$/;
const ORDER_RE = /^([a-z]+\.[a-z0-9-]{1,60})(?:\.([a-z0-9-]{1,40}))?$/;
/** The device's answer to an order: short, letters, digits, space and dash. */
const ORDER_ANSWER_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{0,78}[A-Za-z0-9]$/;

/** `<category>.<name>[.<arg>]` split, or null. */
export function splitOrder(scenario) {
  const m = typeof scenario === 'string' ? ORDER_RE.exec(scenario) : null;
  return m ? { scenario: m[1], arg: m[2] ?? null } : null;
}

export function ensureTestgeraeteAuftragTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_auftrag (
      role      TEXT PRIMARY KEY,
      scenario  TEXT NOT NULL,
      at        INTEGER NOT NULL,
      ended_at  INTEGER
    )
  `);
  try { db.run(`ALTER TABLE testgeraete_auftrag ADD COLUMN arg TEXT`); } catch {}
  try { db.run(`ALTER TABLE testgeraete_auftrag ADD COLUMN antwort TEXT`); } catch {}
}

/** `start` gives `role` a new order for `scenario`; `ende` ends its open order for it. */
export function setAuftrag(db, { role, scenario, action, now }) {
  if (!isKnownRole(role)) return { ok: false, error: 'unknown_role' };
  const order = splitOrder(scenario);
  if (!order || !SCENARIO_ID_RE.test(order.scenario)) return { ok: false, error: 'bad_scenario' };
  if (action === 'start') {
    // 6421: a device takes an order only for a scenario on order (`onOrder`,
    // order.ts) — one that runs in the round it ignores, and the seat waited
    // on a run that never came. A scenario some device reports in its round
    // queue is refused here, naming its card section.
    const inRound = roundEntryOf(db, order.scenario);
    if (inRound) return { ok: false, error: 'runs_in_round', ...(inRound.s ? { section: inRound.s } : {}) };
    db.run(`INSERT OR REPLACE INTO testgeraete_auftrag (role, scenario, at, ended_at, arg, antwort) VALUES (?, ?, ?, NULL, ?, NULL)`, [role, order.scenario, now, order.arg]);
    return { ok: true, at: now };
  }
  if (action === 'ende') {
    const open = auftragOf(db, role);
    if (!open || open.scenario !== order.scenario || open.endedAt !== null) return { ok: true, ended: false };
    const [a] = rows(db, `SELECT antwort FROM testgeraete_auftrag WHERE role = ?`, [role]);
    db.run(`UPDATE testgeraete_auftrag SET ended_at = ?, arg = NULL, antwort = NULL WHERE role = ?`, [now, role]);
    return a?.[0] ? { ok: true, ended: true, answer: String(a[0]) } : { ok: true, ended: true };
  }
  return { ok: false, error: 'bad_action' };
}

/** 6421: the scenario's entry in any device's newest round queue, or null (then it is not a round scenario). */
export function roundEntryOf(db, scenario) {
  for (const { queue } of listQueues(db)) {
    const e = queue.find((x) => x && x.id === scenario);
    if (e) return e;
  }
  return null;
}

/** The role's order, or null: `{ scenario, at, endedAt[, arg] }` (`endedAt` null while open; `arg` only when it carries one). */
export function auftragOf(db, role) {
  const [r] = rows(db, `SELECT scenario, at, ended_at, arg FROM testgeraete_auftrag WHERE role = ?`, [role]);
  if (!r) return null;
  const out = { scenario: r[0], at: Number(r[1]), endedAt: r[2] === null ? null : Number(r[2]) };
  return r[3] ? { ...out, arg: String(r[3]) } : out;
}

/** 5794i: the device's one answer to its open order (`at` names which). */
export function answerAuftrag(db, { role, at, text }) {
  if (typeof text !== 'string' || !ORDER_ANSWER_RE.test(text)) return { ok: false, error: 'bad_answer' };
  const open = auftragOf(db, role);
  if (!open || open.endedAt !== null || open.at !== at) return { ok: false, error: 'no_open_order' };
  const [a] = rows(db, `SELECT antwort FROM testgeraete_auftrag WHERE role = ?`, [role]);
  if (a?.[0]) return { ok: false, error: 'answered' };
  db.run(`UPDATE testgeraete_auftrag SET antwort = ? WHERE role = ?`, [text, role]);
  return { ok: true };
}

/**
 * 3815 (Aras: „die Liste von Szenarien, die genau in der Reihenfolge gemacht
 * werden") — each device's queue from now, as it ordered it before its
 * scenario (`roundQueue`, src/app/lib/testmode/scenarios.ts): only the device
 * knows its capabilities, its pauses and which code it ran. One row per role,
 * the newest replaces the last; CC reads them with the results.
 */
// 6915: well above the catalog. It passed the old 300 on 22.12. and every
// device's queue was refused from then on — the KZ showed the last one kept.
export const QUEUE_MAX = 1000;
export const QUEUE_BODY_MAX = 131_072;
const QUEUE_STATES = new Set(['vorn', 'reihe', 'pause', 'nicht']);

export function ensureTestgeraeteQueueTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_reihen (
      role         TEXT PRIMARY KEY,
      at           INTEGER NOT NULL,
      queue        TEXT NOT NULL,
      received_at  INTEGER NOT NULL
    )
  `);
}

/** Reads a queue body; `{error}` names what does not fit. Each entry keeps exactly its fields. */
export function readQueue(body) {
  if (!body || typeof body !== 'object') return { error: 'bad_body' };
  const at = Number(body.at);
  if (!Number.isInteger(at) || at <= 0) return { error: 'bad_at' };
  if (!Array.isArray(body.queue) || body.queue.length > QUEUE_MAX) return { error: 'bad_queue' };
  const time = (v) => v === undefined || (Number.isInteger(v) && v > 0);
  const queue = [];
  for (const x of body.queue) {
    if (!x || typeof x !== 'object') return { error: 'bad_queue' };
    if (typeof x.id !== 'string' || !/^[a-z]+\.[a-z0-9-]{1,60}$/.test(x.id) || !QUEUE_STATES.has(x.st)) return { error: 'bad_queue' };
    if (x.s !== undefined && (typeof x.s !== 'string' || !SECTION_RE.test(x.s))) return { error: 'bad_queue' };
    if (!time(x.t) || !time(x.due)) return { error: 'bad_queue' };
    if (x.needs !== undefined && (!Array.isArray(x.needs) || x.needs.length > 10 || !x.needs.every((n) => typeof n === 'string' && /^[a-z]{1,20}$/.test(n)))) return { error: 'bad_queue' };
    const e = { id: x.id, st: x.st };
    if (x.s !== undefined) e.s = x.s;
    if (x.t !== undefined) e.t = x.t;
    if (x.due !== undefined) e.due = x.due;
    if (x.needs !== undefined) e.needs = [...x.needs];
    queue.push(e);
  }
  return { value: { at, queue } };
}

export function storeQueue(db, role, v, receivedAt) {
  db.run(
    `INSERT INTO testgeraete_reihen (role, at, queue, received_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(role) DO UPDATE SET at = excluded.at, queue = excluded.queue, received_at = excluded.received_at
     WHERE excluded.at >= testgeraete_reihen.at`,
    [role, v.at, JSON.stringify(v.queue), receivedAt],
  );
}

/** Every role's newest queue (a role freed loses its row). */
export function listQueues(db) {
  return rows(db, `SELECT role, at, queue FROM testgeraete_reihen ORDER BY role`).map(([role, at, q]) => {
    let queue = [];
    try { const a = JSON.parse(q); if (Array.isArray(a)) queue = a; } catch {}
    return { role, at: Number(at), queue };
  });
}

function rows(db, sql, params = []) {
  const r = db.exec(sql, params);
  return r.length ? r[0].values : [];
}

export function listRoles(db) {
  const taken = new Map(rows(db, `SELECT role, device_label FROM testgeraete_rollen`).map(([r, l]) => [r, l]));
  const last = lastResultAt(db);
  return TEST_ROLES.map(({ role, label }) => ({
    role,
    label,
    taken: taken.has(role),
    device: taken.get(role) ?? null,
    asleep: ASLEEP_ROLES.includes(role),
    lastAt: last.get(role)?.at ?? null,
    lastVersion: last.get(role)?.version ?? null,
  }));
}

/**
 * 6283: each taken role's AL-ID. A phone lists its contacts by AL-ID only
 * (AL-T-…), and the tester driving a check by hand must know which contact is
 * which role. Only role accounts (test accounts on dev) stand in this table;
 * behind the admin token, read through `cc-action dev-testrolle liste`.
 */
export function roleAlIds(db) {
  return rows(db, `SELECT role, al_id FROM testgeraete_rollen ORDER BY role`).map(([role, alId]) => ({ role, alId }));
}

/**
 * 4069: when each role last sent a result (server clock, `received_at`) — the
 * Mac keeper (devices/mac-app-keeper.sh) renews the test app when its role has
 * been silent too long: 29.10 grosseltern's start hung at 15:13Z after a code
 * reload, a reload did not cure it, and nobody tapped for 40 minutes while
 * every partner scenario of two roles went red. Names roles, never a person.
 * 4073: with the build that result ran on (`version`) — a scenario waiting for
 * a partner's receipt waits longer while the partner still runs another build
 * than its own: the partner reloads for the new code right then (29.10 freund
 * at 15:16Z, elternteil's picture waited 15:12–15:14Z and went red).
 */
function lastResultAt(db) {
  try {
    // SQLite: the bare `version` comes from the row that holds the MAX
    return new Map(rows(db, `SELECT role, MAX(received_at), version FROM testgeraete_ergebnisse GROUP BY role`)
      .map(([role, at, version]) => [role, { at, version }]));
  } catch {
    return new Map(); // a database without the results table yet
  }
}

/** The caller (a proven account) takes a free role. One role per account. */
export function takeRole(db, { role, deviceId, alId, deviceLabel, now }) {
  if (!isKnownRole(role)) return { ok: false, status: 400, error: 'unknown_role' };
  if (!alId) return { ok: false, status: 409, error: 'no_al_id' };
  const label = String(deviceLabel ?? '').trim().slice(0, LABEL_MAX);
  if (!label) return { ok: false, status: 400, error: 'device_label_missing' };
  if (ROLE_DEVICE[role] && label !== ROLE_DEVICE[role]) return { ok: false, status: 409, error: 'wrong_device' };
  const own = rows(db, `SELECT role FROM testgeraete_rollen WHERE al_id = ?`, [alId]);
  if (own.length) {
    return own[0][0] === role ? { ok: true, role } : { ok: false, status: 409, error: 'already_holds', holds: own[0][0] };
  }
  if (rows(db, `SELECT 1 FROM testgeraete_rollen WHERE role = ?`, [role]).length) {
    return { ok: false, status: 409, error: 'role_taken' };
  }
  db.run(
    `INSERT INTO testgeraete_rollen (role, al_id, device_id, device_label, taken_at) VALUES (?, ?, ?, ?, ?)`,
    [role, alId, deviceId, label, now],
  );
  // 3497: what an earlier holder saved in this role is never the new holder's.
  dropProfiles(db, `role = ? AND saved_by != ?`, [role, alId]);
  return { ok: true, role };
}

/**
 * 3653bt: every way a role row comes and goes, in dev's log — an emulator's role
 * vanished across an app restart with nothing to say whether the server dropped
 * it or the app came back as another account. Only the first characters of an
 * id: enough to tell two apart. Dev only (the routes answer 404 on live).
 */
export function roleLog(line) {
  console.log(`[testgeraete] ${line}`);
}
export function short(id) {
  return id ? `${String(id).slice(0, 6)}…` : '-';
}

/**
 * 4114af: a role whose device was at work this recently is not freed by the
 * admin path without `force`. 19.11 the role kind was freed twice from CC while
 * its device worked (10:16Z, 14:52Z) — a seat that wanted the role for the
 * Galaxy took it from the emulator another seat had just set up for a check,
 * and the emulator's page found it gone ("Dieses Gerät hält sie nicht mehr").
 */
export const ROLE_IN_USE_MS = 20 * 60_000;

/**
 * Is the held role at work: a result since it was taken, or (`seenAt`, the
 * routes' memory of the holder's calls) a call within ROLE_IN_USE_MS? Null
 * when free or idle; else the device's name and the last sign.
 */
export function roleInUse(db, role, at, seenAt = null) {
  const held = rows(db, `SELECT device_label, taken_at FROM testgeraete_rollen WHERE role = ?`, [role]);
  if (!held.length) return null;
  const [device, takenAt] = held[0];
  let last = seenAt ?? 0;
  try {
    const r = rows(db, `SELECT MAX(received_at) FROM testgeraete_ergebnisse WHERE role = ? AND received_at >= ?`, [role, takenAt]);
    if (r.length && r[0][0] !== null) last = Math.max(last, Number(r[0][0]));
  } catch {} // a database without the results table yet
  return last && at - last < ROLE_IN_USE_MS ? { device, lastAt: last } : null;
}

/** Frees a role; the profiles saved in it go with it (3497). */
export function freeRole(db, role) {
  const had = rows(db, `SELECT 1 FROM testgeraete_rollen WHERE role = ?`, [role]).length > 0;
  db.run(`DELETE FROM testgeraete_rollen WHERE role = ?`, [role]);
  dropProfiles(db, `role = ?`, [role]);
  try { db.run(`DELETE FROM testgeraete_reihen WHERE role = ?`, [role]); } catch {}
  return had;
}

/** The profile table is laid by the server at start; a db without it (a bare unit) has nothing to drop. */
function dropProfiles(db, where, params) {
  try { db.run(`DELETE FROM testgeraete_profile WHERE ${where}`, params); } catch {}
}

function cut(v, max) {
  if (v === null || v === undefined) return null;
  const t = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return t ? t.slice(0, max) : null;
}

/** 5742: the card sections a result names — the fitting ones, at most 20; never a refusal. */
export function readResultSections(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x) => typeof x === 'string' && x.length <= 24 && SECTION_RE.test(x)).slice(0, 20);
}

/** 7025: how much of a red's text is kept — the devices cut at the same length (`ERROR_MAX`, testmode/runner.ts). */
const RESULT_ERROR_MAX = 2000;
/** 7025: a red's text (up to three bytes a character) beside the metrics and the steps — at 4096 a long red was refused whole. */
const RESULT_BODY_MAX = 16_384;

/** Reads one result body; `{error}` names the first field that does not fit. */
export function readResult(body) {
  if (!body || typeof body !== 'object') return { error: 'bad_body' };
  const scenario = String(body.scenario ?? '');
  if (!/^[a-z]+\.[a-z0-9-]{1,60}$/.test(scenario)) return { error: 'bad_scenario' };
  const category = String(body.category ?? '');
  if (!/^[a-z]{1,20}$/.test(category)) return { error: 'bad_category' };
  if (typeof body.ok !== 'boolean') return { error: 'bad_ok' };
  const durationMs = Number(body.durationMs);
  if (!Number.isInteger(durationMs) || durationMs < 0 || durationMs > 3_600_000) return { error: 'bad_duration' };
  const at = Number(body.at);
  if (!Number.isFinite(at) || at <= 0) return { error: 'bad_at' };
  // 5742: a card section may end in a letter (2.5.3a, 10.15a) — the same
  // pattern as the queue and the priority door. A name that still does not
  // fit never refuses the result: the device drops a refused row without a
  // trace, and family.child-setup and six more scenarios reported nothing for
  // weeks while they ran. Only the unfit name goes, as with the steps (4355s).
  const sections = readResultSections(body.sections);
  const metrics = readMetrics(body.metrics);
  if (metrics.error) return { error: metrics.error };
  const steps = readSteps(body.steps); // never refuses the result (4355s)
  return {
    value: {
      scenario,
      category,
      ok: body.ok,
      failedStep: body.ok ? null : cut(body.failedStep, 120),
      error: body.ok ? null : cut(body.error, RESULT_ERROR_MAX),
      durationMs,
      at: Math.round(at),
      platform: cut(body.platform, 20) ?? '',
      version: cut(body.version, 80) ?? '',
      sections,
      metrics: metrics.value,
      steps: steps.value,
    },
  };
}

export function roleOf(db, alId) {
  if (!alId) return null;
  const r = rows(db, `SELECT role, device_label FROM testgeraete_rollen WHERE al_id = ?`, [alId]);
  return r.length ? { role: r[0][0], device: r[0][1] } : null;
}

export function storeResult(db, holder, v, receivedAt) {
  db.run(
    `INSERT INTO testgeraete_ergebnisse (role, device_label, scenario, category, ok, failed_step, error, duration_ms, at, platform, version, received_at, sections, metrics, steps, ordered)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [holder.role, holder.device, v.scenario, v.category, v.ok ? 1 : 0, v.failedStep, v.error, v.durationMs, v.at, v.platform, v.version, receivedAt, JSON.stringify(v.sections ?? []), v.metrics ? JSON.stringify(v.metrics) : null, v.steps ? JSON.stringify(v.steps) : null, ranOnOrder(db, holder.role, v.scenario) ? 1 : 0],
  );
  db.run(`DELETE FROM testgeraete_ergebnisse WHERE id <= (SELECT MAX(id) FROM testgeraete_ergebnisse) - ?`, [RESULTS_KEPT]);
  dropOldResults(db, receivedAt);
}

/**
 * 5731: did the tester's order run this result? An on-order scenario
 * (order.ts) never runs in the round, so a role's result for the scenario its
 * order names — open or ended, the row comes at the run's end — is the
 * answer to that order. Read when the row is stored: a later order for
 * another scenario replaces the role's one. Its red is the tester's to read
 * (P152: „a red step names what is missing — set that up and start again"),
 * so CC lays no fault task for it. No order table yet: false.
 */
function ranOnOrder(db, role, scenario) {
  try {
    return auftragOf(db, role)?.scenario === scenario;
  } catch {
    return false;
  }
}

/** The rows older than RESULTS_KEPT_MS go (3976) — at most once an hour per database. */
export function dropOldResults(db, at) {
  if (at - (resultsSweptAt.get(db) ?? 0) < RESULTS_SWEEP_EVERY_MS) return;
  resultsSweptAt.set(db, at);
  db.run(`DELETE FROM testgeraete_ergebnisse WHERE received_at < ?`, [at - RESULTS_KEPT_MS]);
}

/** The results after `nach`, oldest first, at most FETCH_MAX. */
export function resultsAfter(db, nach) {
  const cols = ['id', 'role', 'device', 'scenario', 'category', 'ok', 'failedStep', 'error', 'durationMs', 'at', 'platform', 'version', 'receivedAt', 'sections', 'metrics', 'steps', 'ordered'];
  const value = (col, v) => {
    if (col === 'ok') return v === 1;
    if (col === 'ordered') return v === 1 ? true : undefined;
    if (col === 'sections') { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } }
    if (col === 'metrics' || col === 'steps') { if (v === null || v === undefined) return undefined; try { return JSON.parse(v); } catch { return undefined; } }
    return v;
  };
  return rows(
    db,
    `SELECT id, role, device_label, scenario, category, ok, failed_step, error, duration_ms, at, platform, version, received_at, sections, metrics, steps, ordered
     FROM testgeraete_ergebnisse WHERE id > ? ORDER BY id LIMIT ?`,
    [nach, FETCH_MAX],
  ).map((r) => Object.fromEntries(r.map((v, i) => [cols[i], value(cols[i], v)]).filter(([, v]) => v !== undefined)));
}

/** The first TEST_ROLES are the app roles; the browser roles follow (3544e). */
const APP_ROLE_COUNT = 6;

/**
 * 3489ic: where `role` stands in `own`'s partner list. A ring, not one fixed
 * order: with the same first partner for everybody, every one-partner scenario
 * of eight devices (calls, video calls, pictures) went to one phone — kind's,
 * and the iPhone's whenever kind was away — and its camera ran hot. Each app
 * role now starts at the app role after its own, each browser role at „its“
 * app role, so one device is the first partner of at most two others.
 */
export function partnerRank(own, role) {
  const i = TEST_ROLES.findIndex((r) => r.role === own);
  const j = TEST_ROLES.findIndex((r) => r.role === role);
  if (j < 0) return TEST_ROLES.length;
  const browsers = TEST_ROLES.length - APP_ROLE_COUNT;
  const mod = (n, m) => ((n % m) + m) % m;
  if (j < APP_ROLE_COUNT) return i < 0 ? j : mod(j - (i < APP_ROLE_COUNT ? i + 1 : i - APP_ROLE_COUNT), APP_ROLE_COUNT);
  return APP_ROLE_COUNT + (i < APP_ROLE_COUNT ? j - APP_ROLE_COUNT : mod(j - i - 1, browsers));
}

/**
 * The other roles' accounts, for the scenarios between devices (3461g), in `partnerRank`'s ring.
 * 3489kb: only roles that still exist — a row a dropped role left (an emulator's
 * elternteil2) is no partner; a device that no longer runs would turn every
 * scenario aimed at it red. 6816b: a role asleep is none either — `asleep`
 * lists exactly those instead (7198).
 */
export function partnersOf(db, alId, asleep = false) {
  const own = roleOf(db, alId)?.role ?? null;
  const ownScript = scriptRole(own);
  return rows(db, `SELECT role, device_id FROM testgeraete_rollen WHERE al_id != ? AND role NOT IN (${SCENARIO_ROLES_SQL}) ORDER BY ${ROLE_ORDER_SQL}, role`, [alId])
    // 3522bs: a script role sees only the role it serves, and only that role sees it.
    .filter(([role]) => ASLEEP_ROLES.includes(role) === asleep)
    .filter(([role]) => ownScript ? role === ownScript.partnerOf
      : TEST_ROLES.some((r) => r.role === role) || scriptRole(role)?.partnerOf === own)
    .map(([role, deviceId]) => ({ role, deviceId }))
    .sort((a, b) => partnerRank(own, a.role) - partnerRank(own, b.role));
}

/**
 * 3479: do both devices hold a role? Two role accounts are no strangers to
 * each other — the adult roles' default (no requests from strangers from 12,
 * 2943bv) would drop every request between them, and the scenario's resends
 * would fill the target's hourly pot until the request itself answered 429.
 */
export function isTestRolePair(db, a, b) {
  if (!a || !b || a === b) return false;
  return rows(db, `SELECT COUNT(DISTINCT device_id) FROM testgeraete_rollen WHERE device_id IN (?, ?)`, [a, b])[0]?.[0] === 2;
}

function profileName(v) {
  const n = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return n && n.length <= 60 ? n : null;
}

/** The profiles `alId` saved in `role`, newest first — never another account's (3497). */
export function listProfiles(db, role, alId) {
  return rows(db, `SELECT name, saved_at FROM testgeraete_profile WHERE role = ? AND saved_by = ? ORDER BY saved_at DESC`, [role, alId])
    .map(([name, savedAt]) => ({ name, savedAt }));
}

export function getProfile(db, role, alId, name) {
  const r = rows(db, `SELECT data, saved_at FROM testgeraete_profile WHERE role = ? AND saved_by = ? AND name = ?`, [role, alId, name]);
  if (!r.length) return null;
  try { return { copy: JSON.parse(r[0][0]), savedAt: r[0][1] }; } catch { return null; }
}

/** Saves (or replaces) a profile of `role`; the copy's form is the app's (own-copy.ts, kind „aregoland-testkopie"). */
export function saveProfile(db, { role, alId, name, copy, now }) {
  const n = profileName(name);
  if (!n) return { ok: false, status: 400, error: 'bad_name' };
  if (!copy || typeof copy !== 'object' || copy.kind !== 'aregoland-testkopie' || typeof copy.pots !== 'object') return { ok: false, status: 400, error: 'bad_copy' };
  const data = JSON.stringify(copy);
  if (data.length > PROFILE_MAX_BYTES) return { ok: false, status: 413, error: 'too_large' };
  // 3497: a row another account left in this role is dropped, never replaced in place.
  dropProfiles(db, `role = ? AND saved_by != ?`, [role, alId]);
  const exists = rows(db, `SELECT 1 FROM testgeraete_profile WHERE role = ? AND name = ?`, [role, n]).length > 0;
  if (!exists && listProfiles(db, role, alId).length >= PROFILES_PER_ROLE) return { ok: false, status: 409, error: 'too_many' };
  db.run(
    `INSERT INTO testgeraete_profile (role, name, data, saved_by, saved_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(role, name) DO UPDATE SET data = excluded.data, saved_by = excluded.saved_by, saved_at = excluded.saved_at`,
    [role, n, data, alId, now],
  );
  return { ok: true, replaced: exists };
}

export function deleteProfile(db, role, alId, name) {
  const had = rows(db, `SELECT 1 FROM testgeraete_profile WHERE role = ? AND saved_by = ? AND name = ?`, [role, alId, name]).length > 0;
  db.run(`DELETE FROM testgeraete_profile WHERE role = ? AND saved_by = ? AND name = ?`, [role, alId, name]);
  return had;
}

export function keptAlIds(db) {
  return new Set(rows(db, `SELECT al_id FROM testgeraete_rollen`).map(([a]) => a));
}

/**
 * The sweep. `deps` are the server's own paths, so nothing here deletes by
 * itself what the real deletion path would leave or take differently:
 *   accountDeviceIds()  every device id that has an account (user_auth)
 *   alIdOf(deviceId)    the account's person AL-ID, or null
 *   clusterOf(deviceId) the device ids the deletion path takes together
 *   deleteAccount(id)   deleteAccountForUser
 *   spaceFounders()     [spaceId, founderDeviceId] of every listed house
 *   deleteSpace(id)     deleteSpaceCompletely
 */
export async function sweepPlayground(db, deps) {
  const kept = keptAlIds(db);
  const keepDevices = new Set();
  const all = deps.accountDeviceIds();
  for (const id of all) {
    const a = deps.alIdOf(id);
    if (a && kept.has(a)) for (const c of deps.clusterOf(id)) keepDevices.add(c);
  }
  let accounts = 0;
  const gone = new Set();
  for (const id of all) {
    if (keepDevices.has(id) || gone.has(id)) continue;
    for (const c of deps.clusterOf(id)) gone.add(c);
    await deps.deleteAccount(id);
    accounts++;
  }
  let spaces = 0;
  for (const [spaceId, founder] of deps.spaceFounders()) {
    if (founder && keepDevices.has(founder)) continue;
    deps.deleteSpace(spaceId);
    spaces++;
  }
  return { kept: keepDevices.size, roles: kept.size, accounts, spaces };
}

/**
 * 4848: the newest tombstones on dev, for CC (`cc-action dev-grabsteine`) —
 * when, why (`deletion_reason`), and the test role whose device it was, if
 * any. Never an id: a role names a test device, not a person. 12.11 the kind
 * role's Galaxy showed „Dein Konto gibt es nicht mehr" while its role row still
 * stood, and nothing without root could say which deletion path took it.
 */
export function listTombstones(db, limit = 30) {
  const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 30, 1), 200);
  const roleOfDevice = new Map(rows(db, `SELECT device_id, role FROM testgeraete_rollen`).map(([d, r]) => [String(d), String(r)]));
  let list = [];
  try {
    list = rows(db, `SELECT device_id, deleted_at, deletion_reason FROM deleted_device_ids ORDER BY deleted_at DESC LIMIT ?`, [n]);
  } catch { return []; }
  return list.map(([d, at, reason]) => ({ deletedAt: at ?? null, reason: reason ?? null, role: roleOfDevice.get(String(d)) ?? null }));
}

/**
 * 6176ad: the device revocations filed on dev in the last `hours` (default 24,
 * at most 168), for CC (`cc-action dev-widerruf`). 10.12 the freund test app
 * locked itself on „Dieses Gerät wurde entfernt" and nothing without root could
 * say which device of its account had filed the flag. Device ids and the test
 * role of each, if any; never the signature, nothing of a person. Read only.
 */
export function listRevocations(db, hours = 24, nowMs = Date.now()) {
  const h = Math.min(Math.max(Number.isFinite(hours) ? Math.floor(hours) : 24, 1), 168);
  const since = new Date(nowMs - h * 3_600_000).toISOString();
  const roleOfDevice = new Map(rows(db, `SELECT device_id, role FROM testgeraete_rollen`).map(([d, r]) => [String(d), String(r)]));
  let list = [];
  try {
    list = rows(db, `SELECT target_device_id, issuer_device_id, action, issued_at, created_at FROM device_revocation WHERE created_at >= ? ORDER BY created_at DESC`, [since]);
  } catch { return []; }
  return list.map(([target, issuer, action, issuedAt, createdAt]) => ({
    createdAt: createdAt ?? null,
    issuedAt: issuedAt ?? null,
    action: action ?? null,
    target: String(target),
    targetRole: roleOfDevice.get(String(target)) ?? null,
    issuer: String(issuer),
    issuerRole: roleOfDevice.get(String(issuer)) ?? null,
  }));
}

/**
 * 6253 (CEO 6176ah): the sweep-proof record of a revocation against a test
 * device. 10.12 the freund app locked on „Dieses Gerät wurde entfernt" and the
 * 02:00Z sweep deleted freund's old account — and with it the
 * `device_revocation` rows (deleteAccountForUser) — before anybody read who
 * filed it. So on dev, /identity/revoke writes one line here when its target
 * holds a test role: when, the target, the issuer and the issuer's role if
 * any. Device ids of test accounts only, never the signature, nothing of a
 * person. The sweep never touches this table; a line goes after 30 days.
 * CC's silence task for that role quotes the lines (`cc-action dev-widerruf`).
 */
export const REVOCATION_RECORD_KEPT_MS = 30 * 86_400_000;

export function ensureTestgeraeteRevocationTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_widerruf (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      at                INTEGER NOT NULL,
      target_device_id  TEXT NOT NULL,
      target_role       TEXT NOT NULL,
      issuer_device_id  TEXT NOT NULL,
      issuer_role       TEXT,
      issued_at         TEXT
    )
  `);
}

/**
 * The role a device holds: its own role row, else the role of its account
 * (`alIdOf`, a second device of a role account). null when none.
 */
function roleOfDeviceOrAccount(db, deviceId, alIdOf) {
  const own = rows(db, `SELECT role FROM testgeraete_rollen WHERE device_id = ? LIMIT 1`, [String(deviceId)]);
  if (own.length) return String(own[0][0]);
  let alId = null;
  try { alId = alIdOf ? alIdOf(String(deviceId)) : null; } catch { alId = null; }
  if (!alId) return null;
  const byAccount = rows(db, `SELECT role FROM testgeraete_rollen WHERE al_id = ? LIMIT 1`, [String(alId)]);
  return byAccount.length ? String(byAccount[0][0]) : null;
}

/** Writes the line when the target holds a test role; answers the target's role or null. Call on dev only. */
export function noteTestRevocation(db, { targetDeviceId, issuerDeviceId, issuedAt, alIdOf, now = Date.now() }) {
  ensureTestgeraeteRevocationTable(db);
  const targetRole = roleOfDeviceOrAccount(db, targetDeviceId, alIdOf);
  if (!targetRole) return null;
  const issuerRole = roleOfDeviceOrAccount(db, issuerDeviceId, alIdOf);
  db.run(
    `INSERT INTO testgeraete_widerruf (at, target_device_id, target_role, issuer_device_id, issuer_role, issued_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [now, String(targetDeviceId), targetRole, String(issuerDeviceId), issuerRole, issuedAt == null ? null : String(issuedAt).slice(0, 40)],
  );
  db.run(`DELETE FROM testgeraete_widerruf WHERE at < ?`, [now - REVOCATION_RECORD_KEPT_MS]);
  return targetRole;
}

/** The record's lines of the last `hours` (1..168), newest first. */
export function listRecordedRevocations(db, hours = 24, nowMs = Date.now()) {
  const h = Math.min(Math.max(Number.isFinite(hours) ? Math.floor(hours) : 24, 1), 168);
  ensureTestgeraeteRevocationTable(db);
  return rows(db, `SELECT at, target_device_id, target_role, issuer_device_id, issuer_role, issued_at FROM testgeraete_widerruf WHERE at >= ? ORDER BY at DESC`, [nowMs - h * 3_600_000])
    .map(([at, target, targetRole, issuer, issuerRole, issuedAt]) => ({
      createdAt: new Date(Number(at)).toISOString(),
      issuedAt: issuedAt ?? null,
      action: 'revoke',
      target: String(target),
      targetRole: String(targetRole),
      issuer: String(issuer),
      issuerRole: issuerRole ?? null,
    }));
}

/**
 * 6387 — THE DIAGNOSTICS REPORTS OF DEV. dev has no support token on purpose
 * (support-intake-stub.js): a report a test device sent through Hilfe →
 * Diagnose was taken by the stub and went nowhere, so the readout CC gives
 * every seat (`GET /api/support-diagnosen`) never held a test device. Now the
 * stub hands every report it takes (its title is one of SUPPORT_DIAG_TITLES)
 * to this table, and CC reads it through `cc-action dev-diagnosen` beside the
 * live reports. Only dev: test accounts' recordings (technical steps, IDs
 * shortened, card 2.3.6), never a request's text. Kept DEV_DIAG_KEPT_MS and at
 * most DEV_DIAG_MAX_MANUAL sent / DEV_DIAG_MAX_AUTO hourly ones — the hourly
 * sends never push a sent one out. The nightly reset empties it with the rest.
 */
export const DEV_DIAG_KEPT_MS = 2 * 86_400_000;
export const DEV_DIAG_MAX_MANUAL = 40;
export const DEV_DIAG_MAX_AUTO = 20;
const DEV_DIAG_AUTO = 'Diagnose (automatisch)';

export function ensureTestgeraeteDiagnoseTable(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_diagnosen (
      id     INTEGER PRIMARY KEY AUTOINCREMENT,
      at     INTEGER NOT NULL,
      title  TEXT NOT NULL,
      body   TEXT NOT NULL
    )
  `);
}

/** Keeps one report the stub took; answers its number. Call on dev only. */
export function storeDevDiagnose(db, { title, body, now = Date.now() }) {
  ensureTestgeraeteDiagnoseTable(db);
  db.run(`INSERT INTO testgeraete_diagnosen (at, title, body) VALUES (?, ?, ?)`, [now, String(title), String(body)]);
  const id = Number(rows(db, `SELECT last_insert_rowid()`)[0]?.[0] ?? 0);
  db.run(`DELETE FROM testgeraete_diagnosen WHERE at < ?`, [now - DEV_DIAG_KEPT_MS]);
  for (const [auto, max] of [[true, DEV_DIAG_MAX_AUTO], [false, DEV_DIAG_MAX_MANUAL]]) {
    db.run(
      `DELETE FROM testgeraete_diagnosen WHERE (title = ?) = ? AND id NOT IN (SELECT id FROM testgeraete_diagnosen WHERE (title = ?) = ? ORDER BY id DESC LIMIT ?)`,
      [DEV_DIAG_AUTO, auto ? 1 : 0, DEV_DIAG_AUTO, auto ? 1 : 0, max],
    );
  }
  return id;
}

/** The kept reports of the last `days` (1..2), in the shape of a Forgejo issue, newest first. */
export function listDevDiagnosen(db, days = 1, nowMs = Date.now()) {
  const d = Math.min(Math.max(Number.isFinite(days) ? Math.floor(days) : 1, 1), 2);
  ensureTestgeraeteDiagnoseTable(db);
  return rows(db, `SELECT id, at, title, body FROM testgeraete_diagnosen WHERE at >= ? ORDER BY id DESC`, [nowMs - d * 86_400_000])
    .map(([id, at, title, body]) => ({ number: Number(id), created_at: new Date(Number(at)).toISOString(), title: String(title), body: String(body) }));
}

/** The routes; `handle` answers true when the request was one of them. */
export function createTestgeraeteRoutes({ db, isDev, readBody, provenCaller, alIdOf, checkAdminAuth, sweepDeps, takeRateSlot, now = Date.now }) {
  const perRole = new Map();
  const queuePerRole = new Map();
  // 4114af: when each role's holder last called (results, partner, order) — for roleInUse.
  const seen = new Map();
  ensureTestgeraeteVorrangTable(db);
  ensureTestgeraeteQueueTable(db);
  ensureTestgeraeteAuftragTable(db);
  // 5365l: computer → { role, until } — in memory; a restart frees every camera.
  const cameraLeases = new Map();
  // 6932: role → its absence, in memory (see noteAway).
  const aways = new Map();
  function reply(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  async function readJson(req, max = 4096) {
    try { return JSON.parse(await readBody(req, max)); } catch { return null; }
  }
  return {
    /**
     * 5741: a path that throws (the account lookup, the database) answers 503
     * — never a 403 `no_role` the device would read as „role freed" and forget
     * its role for good, and never a sweep that reads a failed lookup as an
     * account without a role and deletes it.
     */
    async handle(req, res) {
      try {
        return await route(req, res);
      } catch (e) {
        roleLog(`${(req.url || '').split('?')[0].slice(0, 60)} failed: ${String(e?.message || e).slice(0, 120)}`);
        if (!res.headersSent) reply(res, 503, { error: 'unavailable' });
        return true;
      }
    },
  };
  async function route(req, res) {
      const path = (req.url || '').split('?')[0];
      const mine = path.startsWith('/testgeraete/') || path.startsWith('/admin/testgeraete/');
      if (!mine) return false;
      if (!isDev()) { reply(res, 404, { error: 'not_found' }); return true; }

      if (path === '/testgeraete/rollen' && req.method === 'GET') {
        reply(res, 200, { roles: listRoles(db) });
        return true;
      }
      if (path === '/testgeraete/vorrang' && req.method === 'GET') {
        reply(res, 200, { sections: listVorrang(db) });
        return true;
      }
      if (path === '/testgeraete/rolle' && req.method === 'POST') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const body = await readJson(req);
        if (!body) { reply(res, 400, { error: 'bad_body' }); return true; }
        const r = takeRole(db, { role: String(body.role ?? ''), deviceId, alId: alIdOf(deviceId), deviceLabel: body.deviceLabel, now: now() });
        roleLog(`take ${String(body.role ?? '').slice(0, 30)} by ${short(alIdOf(deviceId))} (${short(deviceId)}): ${r.ok ? 'ok' : r.error}`);
        reply(res, r.ok ? 200 : r.status, r.ok ? { role: r.role } : { error: r.error, holds: r.holds });
        return true;
      }
      if (path === '/testgeraete/partner' && req.method === 'GET') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const alId = alIdOf(deviceId);
        const holder = roleOf(db, alId);
        if (!holder) {
          roleLog(`no role for ${short(alId)} (${short(deviceId)})`);
          reply(res, 403, { error: 'no_role' });
          return true;
        }
        seen.set(holder.role, now());
        const partners = partnersOf(db, alId).map((p) => {
          const a = awayOf(aways, p.role, now());
          return a ? { ...p, away: { sinceMs: a.sinceMs, leftMs: a.leftMs, forMe: a.peer !== null && (a.peer === deviceId || alIdOf(a.peer) === alId) } } : p;
        });
        // 7198: a check wakes an asleep role for a while; its scenarios still get
        // partners, and those must know whom they answer. Beside the list, never
        // in it: nobody picks an asleep role.
        reply(res, 200, { role: holder.role, partners, asleep: partnersOf(db, alId, true) });
        return true;
      }
      if (path === '/testgeraete/weg' && req.method === 'POST') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const holder = roleOf(db, alIdOf(deviceId));
        if (!holder) { reply(res, 403, { error: 'no_role' }); return true; }
        const body = await readJson(req);
        if (!body) { reply(res, 400, { error: 'bad_body' }); return true; }
        noteAway(aways, { role: holder.role, ms: body.ms, sinceMs: body.sinceMs, peer: body.peer, now: now() });
        reply(res, 200, { ok: true });
        return true;
      }
      if (path === '/testgeraete/auftrag' && req.method === 'GET') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const holder = roleOf(db, alIdOf(deviceId));
        if (!holder) { reply(res, 403, { error: 'no_role' }); return true; }
        seen.set(holder.role, now());
        reply(res, 200, { auftrag: auftragOf(db, holder.role) });
        return true;
      }
      if (path === '/testgeraete/auftrag/antwort' && req.method === 'POST') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const holder = roleOf(db, alIdOf(deviceId));
        if (!holder) { reply(res, 403, { error: 'no_role' }); return true; }
        const body = await readJson(req);
        const r = answerAuftrag(db, { role: holder.role, at: Number(body?.at), text: body?.text });
        roleLog(`order answer from ${holder.role}: ${r.ok ? 'ok' : r.error}`);
        reply(res, r.ok ? 200 : 409, r.ok ? { ok: true } : { error: r.error });
        return true;
      }
      if (path === '/testgeraete/profile' || path === '/testgeraete/profil' || path === '/testgeraete/profil-loeschen') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const alId = alIdOf(deviceId);
        const holder = roleOf(db, alId);
        if (!holder) { reply(res, 403, { error: 'no_role' }); return true; }
        if (path === '/testgeraete/profile' && req.method === 'GET') {
          reply(res, 200, { role: holder.role, profiles: listProfiles(db, holder.role, alId) });
          return true;
        }
        if (path === '/testgeraete/profil' && req.method === 'GET') {
          const name = new URL(req.url, 'http://x').searchParams.get('name') ?? '';
          const p = getProfile(db, holder.role, alId, name);
          if (!p) { reply(res, 404, { error: 'not_found' }); return true; }
          reply(res, 200, p);
          return true;
        }
        if (path === '/testgeraete/profil' && req.method === 'POST') {
          let body = null;
          try { body = JSON.parse(await readBody(req, PROFILE_MAX_BYTES + 4096)); } catch { body = null; }
          if (!body) { reply(res, 400, { error: 'bad_body' }); return true; }
          const r = saveProfile(db, { role: holder.role, alId, name: body.name, copy: body.copy, now: now() });
          reply(res, r.ok ? 200 : r.status, r.ok ? { replaced: r.replaced } : { error: r.error });
          return true;
        }
        if (path === '/testgeraete/profil-loeschen' && req.method === 'POST') {
          const body = await readJson(req);
          reply(res, 200, { deleted: deleteProfile(db, holder.role, alId, String(body?.name ?? '')) });
          return true;
        }
      }
      // 5365l: the camera lease of a shared computer — `take` before a camera
      // scenario (or a served video call), `give` after it.
      if (path === '/testgeraete/kamera' && req.method === 'POST') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const holder = roleOf(db, alIdOf(deviceId));
        if (!holder) { reply(res, 403, { error: 'no_role' }); return true; }
        const body = await readJson(req);
        if (body?.action === 'give') {
          reply(res, 200, { given: giveCameraLease(cameraLeases, { role: holder.role }) });
          return true;
        }
        if (body?.action !== 'take') { reply(res, 400, { error: 'bad_body' }); return true; }
        const r = takeCameraLease(cameraLeases, { role: holder.role, ttlMs: body.ttlMs, now: now() });
        if (!r.granted) roleLog(`camera of ${r.machine} for ${holder.role}: held by ${r.holder}`);
        reply(res, r.granted ? 200 : 409, r);
        return true;
      }
      if (path === '/testgeraete/ergebnis' && req.method === 'POST') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const holder = roleOf(db, alIdOf(deviceId));
        if (!holder) { reply(res, 403, { error: 'no_role' }); return true; }
        if (!takeRateSlot(perRole, holder.role, RESULTS_PER_HOUR, 3_600_000)) { reply(res, 429, { error: 'rate_limit' }); return true; }
        const r = readResult(await readJson(req, RESULT_BODY_MAX));
        if (r.error) { reply(res, 400, { error: r.error }); return true; }
        storeResult(db, holder, r.value, now());
        reply(res, 200, { ok: true });
        return true;
      }
      if (path === '/testgeraete/reihe' && req.method === 'POST') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const holder = roleOf(db, alIdOf(deviceId));
        if (!holder) { reply(res, 403, { error: 'no_role' }); return true; }
        if (!takeRateSlot(queuePerRole, holder.role, RESULTS_PER_HOUR, 3_600_000)) { reply(res, 429, { error: 'rate_limit' }); return true; }
        let body = null;
        try { body = JSON.parse(await readBody(req, QUEUE_BODY_MAX)); } catch { body = null; }
        const r = readQueue(body);
        if (r.error) { reply(res, 400, { error: r.error }); return true; }
        storeQueue(db, holder.role, r.value, now());
        reply(res, 200, { ok: true });
        return true;
      }
      if (path === '/admin/testgeraete/grabsteine' && req.method === 'GET') {
        const auth = checkAdminAuth(req);
        if (!auth.ok) { reply(res, auth.status, { error: auth.error }); return true; }
        const n = Number(new URL(req.url, 'http://x').searchParams.get('n') ?? 30);
        reply(res, 200, { tombstones: listTombstones(db, n) });
        return true;
      }
      if (path === '/admin/testgeraete/kennungen' && req.method === 'GET') {
        const auth = checkAdminAuth(req);
        if (!auth.ok) { reply(res, auth.status, { error: auth.error }); return true; }
        reply(res, 200, { roles: roleAlIds(db) });
        return true;
      }
      if (path === '/admin/testgeraete/widerruf' && req.method === 'GET') {
        const auth = checkAdminAuth(req);
        if (!auth.ok) { reply(res, auth.status, { error: auth.error }); return true; }
        const hours = Number(new URL(req.url, 'http://x').searchParams.get('stunden') ?? 24);
        reply(res, 200, { revocations: listRevocations(db, hours, now()), recorded: listRecordedRevocations(db, hours, now()) });
        return true;
      }
      if (path === '/admin/testgeraete/diagnosen' && req.method === 'GET') {
        const auth = checkAdminAuth(req);
        if (!auth.ok) { reply(res, auth.status, { error: auth.error }); return true; }
        const days = Number(new URL(req.url, 'http://x').searchParams.get('tage') ?? 1);
        reply(res, 200, { issues: listDevDiagnosen(db, days, now()) });
        return true;
      }
      if (path === '/admin/testgeraete/ergebnisse' && req.method === 'GET') {
        const auth = checkAdminAuth(req);
        if (!auth.ok) { reply(res, auth.status, { error: auth.error }); return true; }
        const nach = Number(new URL(req.url, 'http://x').searchParams.get('nach') ?? 0);
        const list = resultsAfter(db, Number.isInteger(nach) && nach >= 0 ? nach : 0);
        reply(res, 200, { results: list, last: list.length ? list[list.length - 1].id : nach, reihen: listQueues(db) });
        return true;
      }
      if (path.startsWith('/admin/testgeraete/') && req.method === 'POST') {
        const auth = checkAdminAuth(req);
        if (!auth.ok) { reply(res, auth.status, { error: auth.error }); return true; }
        if (path === '/admin/testgeraete/freigeben') {
          const body = await readJson(req);
          const role = String(body?.role ?? '');
          if (!isKnownRole(role)) { reply(res, 400, { error: 'unknown_role' }); return true; }
          const busy = body?.force === true ? null : roleInUse(db, role, now(), seen.get(role) ?? null);
          if (busy) {
            roleLog(`free ${role} refused: in use by ${busy.device}, last sign ${Math.round((now() - busy.lastAt) / 60_000)} min ago`);
            reply(res, 409, { error: 'role_in_use', device: busy.device, lastAt: busy.lastAt });
            return true;
          }
          const freed = freeRole(db, role);
          seen.delete(role);
          roleLog(`freed ${role} by the admin${body?.force === true ? ' (forced)' : ''}: ${freed ? 'it was held' : 'it was free'}`);
          reply(res, 200, { freed });
          return true;
        }
        if (path === '/admin/testgeraete/vorrang') {
          const body = await readJson(req);
          const r = setVorrang(db, body?.sections, body?.at);
          reply(res, r.ok ? 200 : 400, r.ok ? { ok: true } : { error: r.error });
          return true;
        }
        if (path === '/admin/testgeraete/auftrag') {
          const body = await readJson(req);
          const r = setAuftrag(db, { role: String(body?.role ?? ''), scenario: body?.scenario, action: body?.action, now: now() });
          // 5794i: the argument (a pairing code) never goes into the log.
          roleLog(`order ${String(body?.action ?? '').slice(0, 10)} ${splitOrder(body?.scenario)?.scenario ?? String(body?.scenario ?? '').slice(0, 70)}${splitOrder(body?.scenario)?.arg ? ' (with argument)' : ''} for ${String(body?.role ?? '').slice(0, 30)}: ${r.ok ? 'ok' : r.error}`);
          reply(res, r.ok ? 200 : r.error === 'runs_in_round' ? 409 : 400, r.ok ? r : { error: r.error, ...(r.section ? { section: r.section } : {}) });
          return true;
        }
        if (path === '/admin/testgeraete/sweep') {
          reply(res, 200, await sweepPlayground(db, sweepDeps));
          return true;
        }
      }
      reply(res, 404, { error: 'not_found' });
      return true;
  }
}
