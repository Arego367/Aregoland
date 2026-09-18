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
// the tile and the banner read it, so they cannot disagree (**A22**). The rest
// of k, and l and m, are wiring: an effect and a render, neither reachable from
// node. Those are held down by reading the ONE file each lives in — and every
// check is written so that disabling the branch turns it red, not just renaming
// it (a check that only looks for a word stays green when somebody writes
// `false &&` in front of it).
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

// ── k2. The name, and the English word that is gone ─────────────────────────
{
  const inbox = read("../src/app/hooks/use-inbox-listener.ts");
  ok(!/\|\|\s*'Space'/.test(inbox) && !/\|\|\s*"Space"/.test(inbox),
     "the hard-coded English fallback „Space“ is gone");
  // The chain has to be sealed name → own mark → translated placeholder, in
  // that order and all three.
  ok(/rSpaceName \|\| ownMarkForName\?\.space_name \|\| i18n\.t\('spaces\.unnamedHouse'\)/.test(inbox),
     "the name comes from the sealed answer, then from this device's own mark, then from a translated placeholder");
  ok(/const ownMarkForName = loadPendingRequests\(\)\.find\(r => r\.space_id === msg\.space_id\)/.test(inbox),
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
  const tile = read("../src/app/components/SpaceTileState.tsx");
  ok(/awaitingFounder: \{ form: "chip"/.test(tile),
     "the tile state exists and is a CHIP — it is broken now and needs somebody");
  ok(/awaitingFounder: \{[^}]*text: t => t\("spaces\.awaitingFounderListLabel"\)/.test(tile),
     "and it carries its text as a literal key, so the missing-text guard reads it");
  ok(/\| "awaitingFounder"/.test(tile), "the kind is in the union, so the table cannot be incomplete");

  const screen = read("../src/app/components/SpacesScreen.tsx");
  ok(/if \(spaceAwaitsFounder\(space, identity\?\.deviceId\)\) return "awaitingFounder";/.test(screen),
     "the tile asks the one rule");
  ok(/\{spaceAwaitsFounder\(selectedSpace, identity\?\.deviceId\) && \(/.test(screen),
     "and so does the banner inside the house — one rule, two places (**A22**)");
  ok(screen.includes("t('spaces.awaitingFounderBanner')"), "the banner shows the German text");
  // Precedence: a closed house and a house being deleted say their own thing.
  const tileBlock = screen.slice(screen.indexOf("const spaceTileStateOf"), screen.indexOf('return "awaitingFounder"'));
  ok(tileBlock.includes('return "dead"') && tileBlock.includes('return "founderGone"'),
     "„closed“ and „being deleted“ still win over „not complete yet“");
}

// ── l. The founder's request list keeps reading while the tab stands open ───
{
  const screen = read("../src/app/components/SpacesScreen.tsx");
  ok(/const JOIN_REQUEST_POLL_MS = [\d_]+;/.test(screen), "there is a named tick for it");
  const ms = Number(screen.match(/const JOIN_REQUEST_POLL_MS = ([\d_]+);/)[1].replace(/_/g, ""));
  ok(ms > 0 && ms <= 30_000,
     `the tick is at most 30 s (measured stale state was almost three minutes) — it is ${ms} ms`);
  ok(/const takt = window\.setInterval\(\(\) => \{/.test(screen) && /\}, JOIN_REQUEST_POLL_MS\);/.test(screen),
     "the members tab reads again on that tick, not once at opening");
  ok(/if \(document\.visibilityState === "hidden"\) return;/.test(screen),
     "an invisible tab does not ask — nobody is reading it anyway");
  ok(/document\.addEventListener\("visibilitychange", beiSichtbar\);/.test(screen)
     && /document\.removeEventListener\("visibilitychange", beiSichtbar\);/.test(screen),
     "coming back reads at once, and the listener is taken down again");
  ok(/clearInterval\(takt\);/.test(screen), "and the tick stops when the tab is left (no background traffic)");
  ok(/cancelled = true;/.test(screen),
     "a reply that arrives after leaving does not write into a tab that is gone");
}

// ── m. A house this device no longer has does not stay on the screen ────────
{
  const screen = read("../src/app/components/SpacesScreen.tsx");
  const eff = screen.slice(screen.indexOf("1291m: EIN HAUS, DAS DIESES GER"));
  ok(eff.length > 0, "the bolt exists");
  const body = eff.slice(0, eff.indexOf("// eslint-disable-line"));
  ok(/if \(view !== "detail" \|\| !selectedSpace\) return;/.test(body),
     "it only acts on an open house");
  ok(/if \(spaces\.some\(s => s\.id === selectedSpace\.id\)\) return;/.test(body),
     "and only once the house is really gone from this device's list");
  ok(/setSelectedSpace\(null\);/.test(body) && /setView\("list"\);/.test(body),
     "then the screen goes back to the list — the tiles were still buttons");
  // Since 1671 (meta) and 1684 (channel) both lines REBUILD themselves, and
  // closing their socket by hand would start that rebuild instead of ending it.
  // So what has to stand here is the two grips, not the two `close()` calls —
  // and this check had to move with them, or it would go on measuring a
  // spelling that no longer means „the line falls" (**S12**).
  ok(/closeChannelLine\(\)/.test(body) && /closeSpaceMeta\(\)/.test(body),
     "and the open lines fall with it (chat and meta), not just the picture");
  ok(/spaceCallManagerRef\.current\?\.leave\(\);/.test(body) && /setOpenChannel\(null\);/.test(body),
     "a running call is left and an open channel closed");
  // It has to hang on `spaces`, or it would never fire again after the purge.
  ok(/\}, \[view, spaces, selectedSpace\?\.id\]\);/.test(eff),
     "it watches the house list itself, so EVERY way a house disappears carries it (**S12**)");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
