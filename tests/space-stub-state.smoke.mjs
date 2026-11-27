// 1291 k/l/m — the three things the tester found BEHIND the case that now works.
//
// All three are the same failure in three places: the screen says something
// other than what is true, and nothing marks it as the stale or half one.
//
//   k  A house that arrives while nobody else is online stands there as a stub
//      called „Space" — an English word on a German screen, outside the language
//      files entirely, and nothing says the house is incomplete.
//   l  The founder is told „noch nicht abgeholt" about a member who collected
//      the house minutes ago — under a heading that already says (0). That is
//      the one place the founder looks to answer „did it arrive?", which is the
//      question this whole cover sheet is about (**P16**).
//   m  A removal clears the device but not the screen: whoever has the house
//      OPEN keeps seeing it, fully operable-looking, until they go back.
//
// WHAT IS MEASURED HERE. `spaceAwaitsFounder` is real logic and is measured as
// such — it is the one place that decides whether a house is a stub, and both
// the tile and the banner read it, so they cannot disagree (**A22**). Since
// 2373b the wiring is driven too: the tile decision (`spaceTileStateOf`), the
// members-tab effect of l and the close-the-vanished-house effect of m are cut
// out of SpacesScreen.tsx (tests/harness/source-reader.mjs) and RUN — what they
// call is the measurement, each with a counter-probe that the path really ran.
// Until then l and m were regexes over the file, and `if (spaces) return;` in
// front of the m bolt, or `if (takt) return;` in front of the tick's
// visibility check, left this run green. The k2 name chain and the banner (a
// line deep inside the inbox handler, and JSX) stay source checks, but over
// the code with comments removed (`code()`), not over the raw text.
// Measured mutants (SpacesScreen.tsx), each red:
//   `if (spaces) return;` before `if (view !== "detail" || !selectedSpace) return;` -> m
//   `if (takt) return;` before `if (document.visibilityState === "hidden") return;` -> l (tick)
//   `// clearInterval(takt);`                                                      -> l (cleanup)
//   `if (spaceAwaitsFounder(…)) return "awaitingFounder";` commented out         -> k3
//
// Runs as:  npx tsx tests/space-stub-state.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { readFileSync } = await import("node:fs");
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const { spaceAwaitsFounder } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const F = "AC-FOUNDER";
const M = "AC-MEMBER";
const M2 = "AC-MEMBER-ZWEITGERAET";
const F2 = "AC-FOUNDER-ZWEITGERAET";

// ── k1. The one rule: is this house a stub? ─────────────────────────────────
{
  // The stub the join answer builds: the founder is known but not in the roster.
  ok(spaceAwaitsFounder({ founderId: F, members: [{ deviceId: M }] }, M) === true,
     "founder known but missing from the roster → the house is a stub");

  // The moment the first house state arrives, the founder is in the roster.
  ok(spaceAwaitsFounder({ founderId: F, members: [{ deviceId: F }, { deviceId: M }] }, M) === false,
     "with the founder in the roster it is a whole house again — the state clears itself");

  // My own house never waits for anybody.
  ok(spaceAwaitsFounder({ founderId: F, members: [{ deviceId: F }] }, F) === false,
     "the founder's own house never waits");
  ok(spaceAwaitsFounder({ founderId: F, members: [] }, F) === false,
     "not even with an empty roster (it is still my house)");

  // Seen from my SECOND device: the member entry is my first one.
  ok(spaceAwaitsFounder(
       { founderId: F, members: [{ deviceId: F }, { deviceId: M, memberDevices: { devices: [{ deviceId: M2 }] } }] },
       M2,
     ) === false,
     "a sibling device sees a whole house as whole");
  ok(spaceAwaitsFounder(
       { founderId: F, members: [{ deviceId: M, memberDevices: { devices: [{ deviceId: M2 }] } }] },
       M2,
     ) === true,
     "and a stub as a stub");

  // The founder's own second device: while the founder is in the roster — which
  // is the normal case, its own roster always contains it — nothing waits.
  ok(spaceAwaitsFounder(
       { founderId: F, members: [{ deviceId: F, memberDevices: { devices: [{ deviceId: F2 }] } }] },
       F2,
     ) === false,
     "the founder's second device is not waiting for the founder");
  // And the one case the direct comparison is there for: the founder's OWN
  // device with a roster that has lost the founder entry.
  ok(spaceAwaitsFounder({ founderId: F, members: [{ deviceId: M }] }, F) === false,
     "the founder is never told to wait for themself, whatever the roster says");

  // Nothing known → no claim. A state nobody can resolve is worse than none.
  ok(spaceAwaitsFounder({ members: [{ deviceId: M }] }, M) === false,
     "no founder id at all: nothing is claimed");
  ok(spaceAwaitsFounder(null, M) === false, "no house: nothing is claimed");
  ok(spaceAwaitsFounder({ founderId: F, members: [{ deviceId: M }] }, null) === false,
     "no own device id: nothing is claimed (fail-quiet, not fail-loud)");
}

const { code, cut, drive, parse, findAll, ts, importsFor, settle } = await import("./harness/source-reader.mjs");
const SCREEN = "src/app/components/SpacesScreen.tsx";
const { isFounderDevice } = await import("../src/app/lib/founder-acting.ts");

/**
 * A top-level `const NAME = <number or string literal>` of a file. Local on
 * purpose: the shared `topConst` hands back the transpiler's "use strict"
 * prologue instead of the value (measured 2373b), and the shared reader is not
 * changed from here.
 */
const literalConst = (path, name) => {
  const d = findAll(parse(path), (n) => ts.isVariableDeclaration(n) && ts.isSourceFile(n.parent.parent.parent) && n.name.getText() === name)[0];
  const e = d?.initializer;
  if (e && ts.isNumericLiteral(e)) return Number(e.text.replace(/_/g, ""));
  if (e && ts.isStringLiteral(e)) return e.text;
  return undefined;
};

/** The arrow handed to a `useEffect(…)` in SpacesScreen whose body satisfies `pred`. */
const effectOf = (pred) => cut(SCREEN, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
  && n.parent.expression.getText() === "useEffect" && n.parent.arguments[0] === n && pred(n));
/** Does `node` contain a call to `name`? */
const callsIn = (node, name) => findAll(node, (x) => ts.isCallExpression(x) && x.expression.getText() === name).length > 0;
/** A spy that records its calls under `name` in `log`. */
const rec = (log, name, ret) => (...args) => { log.push([name, ...args]); return typeof ret === "function" ? ret(...args) : ret; };

// ── k2. The name, and the English word that is gone ─────────────────────────
{
  // Read as code: a commented-out line does not count.
  const inbox = code("src/app/hooks/use-inbox-listener.ts");
  const inboxText = code("src/app/hooks/use-inbox-listener.ts", { strings: false });
  ok(!/\|\|\s*'Space'/.test(inbox) && !/\|\|\s*"Space"/.test(inbox),
     "the hard-coded English fallback „Space“ is gone");
  // The chain has to be sealed name → own mark → translated placeholder, in
  // that order and all three.
  ok(/const spaceName = rSpaceName \|\| ownMarkForName\?\.space_name \|\| i18n\.t\('spaces\.unnamedHouse'\)/.test(inbox),
     "the name comes from the sealed answer, then from this device's own mark, then from a translated placeholder");
  ok(/const ownMarkForName = loadPendingRequests\(\)\.find\(r => r\.space_id === msg\.space_id\)/.test(inboxText),
     "the mark is this device's own request, looked up by the house it is about");

  const de = JSON.parse(read("../src/i18n/locales/de.json"));
  for (const key of ["unnamedHouse", "awaitingFounderListLabel", "awaitingFounderBanner"]) {
    const text = de.spaces?.[key];
    ok(typeof text === "string" && text.length > 0, `spaces.${key} exists in the German texts`);
    ok(typeof text === "string" && !/\bSpace\b/.test(text), `spaces.${key} does not say „Space“`);
  }
  ok(/^Dieses Haus ist noch nicht vollständig/.test(de.spaces.awaitingFounderBanner),
     "the banner says WHAT is missing …");
  ok(/Gründer/.test(de.spaces.awaitingFounderBanner) && /nichts tun/.test(de.spaces.awaitingFounderBanner),
     "… who resolves it, and that the person themself does not have to (**P14**)");
}

// ── k3. Tile and banner read the same rule ──────────────────────────────────
{
  const tile = code("src/app/components/SpaceTileState.tsx");
  ok(/awaitingFounder: \{ form: "chip"/.test(tile),
     "the tile state exists and is a CHIP — it is broken now and needs somebody");
  ok(/awaitingFounder: \{[^}]*text: t => t\("spaces\.awaitingFounderListLabel"\)/.test(tile),
     "and it carries its text as a literal key, so the missing-text guard reads it");
  ok(/\| "awaitingFounder"/.test(tile), "the kind is in the union, so the table cannot be incomplete");

  // The tile decision, driven.
  const tileCut = cut(SCREEN, "spaceTileStateOf");
  ok(!!tileCut.node, "stage: spaceTileStateOf is cut out of SpacesScreen");
  const dead = new Set();
  const founderGoneStates = {};
  const tileState = tileCut.node ? drive(tileCut.text, {
    ...(await importsFor(SCREEN, ["spaceAwaitsFounder"])),
    isSpaceDead: (id) => dead.has(id),
    founderGoneStates,
    meIn: () => ({ deviceId: M }), // 3301k: the tile reads its own identity per house
  }, { name: SCREEN }).value : () => null;
  const stub = { id: "h-stub", founderId: F, members: [{ deviceId: M }] };
  const whole = { id: "h-whole", founderId: F, members: [{ deviceId: F }, { deviceId: M }] };
  ok(tileState(stub) === "awaitingFounder", `the tile asks the one rule: a stub shows „not complete yet“ (${tileState(stub)})`);
  ok(tileState(whole) !== "awaitingFounder", "counter-probe: a whole house does not");
  // Precedence: a closed house and a house being deleted say their own thing.
  dead.add("h-stub");
  ok(tileState(stub) === "dead", "„closed“ still wins over „not complete yet“");
  dead.clear();
  founderGoneStates["h-stub"] = { deadline: 1 };
  ok(tileState(stub) === "founderGone", "„being deleted“ still wins over „not complete yet“");

  // The banner is JSX: read as code (comments and string contents aside).
  const screen = code(SCREEN);
  ok(/\{spaceAwaitsFounder\(selectedSpace, identity\?\.deviceId\) && \(/.test(screen),
     "and so does the banner inside the house — one rule, two places (**A22**)");
  ok(screen.includes("t('spaces.awaitingFounderBanner')"), "the banner shows the German text");
}

// ── l. The founder's request list keeps reading while the tab stands open ───
{
  const ms = literalConst(SCREEN, "JOIN_REQUEST_POLL_MS");
  ok(ms > 0 && ms <= 30_000,
     `the tick is at most 30 s (measured stale state was almost three minutes) — it is ${ms} ms`);
  const eff = effectOf((n) => callsIn(n, "setJoinRequests"));
  ok(!!eff.node, "stage: the members-tab effect is cut out of SpacesScreen");

  /** Mount the effect once; returns the handles a test needs to act as the browser. */
  const mount = ({ tab = "members", me = F, founder = F, keyType = undefined } = {}) => {
    const log = [];
    const replies = [];
    const env = { tick: null, tickMs: null, onVisible: null, visibility: "visible" };
    const doc = {
      get visibilityState() { return env.visibility; },
      addEventListener: (type, fn) => { log.push(["add", type, fn]); if (type === "visibilitychange") env.onVisible = fn; },
      removeEventListener: (type, fn) => log.push(["remove", type, fn]),
    };
    const scope = {
      selectedSpace: { id: "h1", founderId: founder },
      identity: { deviceId: me, publicKeyJwk: {}, privateKeyJwk: {}, ...(keyType ? { keyType } : {}) },
      activeTab: tab,
      JOIN_REQUEST_POLL_MS: ms,
      // 3510ab: the list is read on any device of the founder; here the real
      // question, with no siblings (this device is the founder device or not).
      isFounderDevice: (space, id) => isFounderDevice(space, id, []),
      getSigningKey: () => "key",
      // 2945: the effect asks the non-throwing form, and publishes its read
      // for the passkey refresh button.
      trySigningKey: () => "key",
      joinRequestsReloadRef: reloadRef,
      fetchJoinRequests: rec(log, "fetch", () => new Promise((resolve) => replies.push(resolve))),
      // 2952: the founder opens sealed requester names with the opening key.
      getOpeningKey: (id) => id?.privateKeyJwk ?? null,
      setJoinRequests: rec(log, "set"),
      window: { setInterval: (fn, t) => { env.tick = fn; env.tickMs = t; return 77; } },
      clearInterval: rec(log, "clearInterval"),
      document: doc,
    };
    const cleanup = drive(eff.text, scope, { strict: true, name: SCREEN }).value();
    const fetches = () => log.filter((e) => e[0] === "fetch").length;
    return { log, env, cleanup, fetches, replies, reloadRef };
  };
  let reloadRef = { current: null };

  const run = mount();
  ok(run.fetches() === 1, `counter-probe: opening the members tab reads the requests at once (${run.fetches()})`);
  run.replies[0]?.(["r1"]);
  await settle();
  ok(run.log.some((e) => e[0] === "set" && e[1]?.[0] === "r1"), "the reply lands in the list");
  ok(typeof run.env.tick === "function" && run.env.tickMs === ms, "the members tab reads again on that tick, not once at opening");
  run.env.tick?.();
  ok(run.fetches() === 2, `a tick while the tab is visible reads again (${run.fetches()} read(s))`);
  run.env.visibility = "hidden";
  run.env.tick?.();
  ok(run.fetches() === 2, `an invisible tab does not ask — nobody is reading it anyway (${run.fetches()} read(s))`);
  run.env.visibility = "visible";
  run.env.onVisible?.();
  ok(run.fetches() === 3, `coming back reads at once (${run.fetches()} read(s))`);
  const late = run.replies.length;
  run.cleanup?.();
  ok(run.log.some((e) => e[0] === "clearInterval" && e[1] === 77), "and the tick stops when the tab is left (no background traffic)");
  ok(run.log.some((e) => e[0] === "remove" && e[1] === "visibilitychange" && e[2] === run.env.onVisible),
     "the visibility listener is taken down again");
  const setsBefore = run.log.filter((e) => e[0] === "set").length;
  run.replies[late - 1]?.(["late"]);
  await settle();
  ok(late > 0 && run.log.filter((e) => e[0] === "set").length === setsBefore,
     "a reply that arrives after leaving does not write into a tab that is gone");

  // 2945: a failed read (null) keeps the list shown — a false „no requests“
  // is the expensive outcome; and an older read finishing late does not win.
  {
    reloadRef = { current: null };
    const r2 = mount();
    r2.env.tick?.();
    ok(r2.fetches() === 2, "stage: two reads in flight");
    r2.replies[1]?.(["newer"]);
    await settle();
    r2.replies[0]?.(["older"]);
    await settle();
    const sets = r2.log.filter((e) => e[0] === "set").map((e) => e[1]?.[0]);
    ok(sets.length === 1 && sets[0] === "newer", `an older read finishing late does not overwrite the newer one (${sets.join(", ")})`);
    r2.env.tick?.();
    r2.replies[2]?.(null);
    await settle();
    ok(r2.log.filter((e) => e[0] === "set").length === 1, "a failed read (no list) keeps the list shown");
    r2.cleanup?.();
  }
  // 2945: a passkey identity signs every read with a passkey prompt — it reads
  // once on opening and by the refresh button, never on a tick or on return.
  {
    reloadRef = { current: null };
    const pk = mount({ keyType: "webauthn" });
    ok(pk.fetches() === 1, `passkey: opening the tab reads once (${pk.fetches()})`);
    ok(pk.env.tick === null && pk.env.onVisible === null, "passkey: no timed read and no read on return to the tab");
    ok(typeof pk.reloadRef.current === "function", "passkey: the read is handed to the refresh button");
    pk.reloadRef.current?.();
    ok(pk.fetches() === 2, `passkey: the refresh button reads (${pk.fetches()})`);
    pk.cleanup?.();
    ok(pk.reloadRef.current === null, "passkey: leaving the tab takes the refresh read down");
  }

  const other = mount({ tab: "channels" });
  ok(other.fetches() === 0 && other.env.tick === null, "another tab neither reads nor ticks");
  const guest = mount({ me: M });
  ok(guest.fetches() === 0 && guest.env.tick === null, "a member who is not the founder neither reads nor ticks");
}

// ── m. A house this device no longer has does not stay on the screen ────────
{
  // Found by what it watches: the effect that hangs on the house list itself.
  // It has to, or it would never fire again after the purge.
  const eff = effectOf((n) => {
    const deps = n.parent.arguments[1];
    return !!deps && ts.isArrayLiteralExpression(deps) && deps.elements.some((e) => e.getText() === "spaces")
      && callsIn(n, "setSelectedSpace");
  });
  ok(!!eff.node, "stage: the effect that watches the house list itself is cut out (**S12**: EVERY way a house disappears carries it)");

  const run = (view, selected, spaces) => {
    const log = [];
    const scope = {
      view, selectedSpace: selected, spaces,
      closeChannelLine: rec(log, "closeChannelLine"),
      closeSpaceMeta: rec(log, "closeSpaceMeta"),
      spaceCallManagerRef: { current: { leave: rec(log, "leave") } },
      setOpenChannel: rec(log, "setOpenChannel"),
      setSelectedSpace: rec(log, "setSelectedSpace"),
      setView: rec(log, "setView"),
    };
    if (eff.node) drive(eff.text, scope, { strict: true, name: SCREEN }).value();
    return log;
  };
  const open = { id: "h1" };
  const kept = run("detail", open, [{ id: "h1" }, { id: "h2" }]);
  ok(kept.length === 0, `a house still on this device stays open — nothing is touched (${kept.map((e) => e[0]).join(", ") || "—"})`);
  ok(run("list", open, []).length === 0 && run("detail", null, []).length === 0,
     "it only acts on an open house");
  const gone = run("detail", open, [{ id: "h2" }]);
  const did = (name, ...args) => gone.some((e) => e[0] === name && args.every((a, i) => e[i + 1] === a));
  ok(did("setSelectedSpace", null) && did("setView", "list"),
     `once the house is really gone from this device's list, the screen goes back to the list (${gone.map((e) => e[0]).join(", ")})`);
  // Since 1671 (meta) and 1684 (channel) both lines REBUILD themselves, and
  // closing their socket by hand would start that rebuild instead of ending it.
  // So what has to be called here is the two grips, not two `close()` calls.
  ok(did("closeChannelLine") && did("closeSpaceMeta"),
     "and the open lines fall with it (chat and meta), not just the picture");
  ok(did("leave") && did("setOpenChannel", null), "a running call is left and an open channel closed");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
