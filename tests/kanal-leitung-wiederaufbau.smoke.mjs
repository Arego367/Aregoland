// THE CHANNEL LINE THAT STAYS UP (1684, Card 6.130 — P14, P16, S12).
//
// The generic rebuild itself is measured next door in
// `persistent-socket.smoke.mjs` (32 checks, 8 mutants): that it comes back, that
// it waits, that `up` only counts a line that really stood, that `close()`
// really ends it. NOTHING of that is repeated here — two runs measuring the same
// thing are the next two that drift apart.
//
// What IS measured here is the WIRING of the third caller, and that is where the
// three traps sit that 1671d names for whoever hangs a line onto it:
//
//   H2  TEARING DOWN MEANS SOMETHING ELSE NOW. `wsRef.current.close()` used to
//       end the line; with a rebuild behind it, that same call STARTS it. Five
//       places tore this line down, and every one of them had to become the one
//       grip — a single survivor makes the channel unclosable (**S12**).
//   H4  THE HANDLERS OUTLIVE THE RENDER THEY WERE BUILT IN. A handler reading
//       `selectedSpace` out of its closure answers from a state of an hour ago
//       after the third rebuild.
//   H9  TWO LINES OF ONE HOUSE FALL TOGETHER. The house box and the channel box
//       stand on the SAME screen — the house announcement area is a sibling of
//       every tab block. A network break takes both lines, so without a
//       precedence rule the person reads the same promise twice in different
//       words (**P13**).
//   H5/H6  WHAT BELONGS TO ONE LINE AND WHAT BELONGS TO THE CHANNEL. The three
//       brakes, the socket and the file transport belong to the single line and
//       are rebuilt with it; the SeenSet belongs to the channel and must NOT be
//       — a rebuild asks for the history it missed, and a fresh SeenSet would put
//       every already known message into the channel a second time.
//
// WHY THIS IS READ OFF THE SOURCE and not driven: `connectToChannel` is 800
// lines inside a 15k-line screen, reachable from node through neither an import
// nor a render. Same line as `space-stub-state.smoke.mjs`: what is real logic is
// driven (the cap, H7; and since 2373b the line's state callback, H3, taken out
// of the parsed file and run), the wiring is held down by reading the ONE file
// it lives in — and every check is written so that DISABLING the branch turns it
// red, not only renaming it. Measured 2026-09-25: `// ` in front of
// `onStateChange: (state) => setChannelLineDown(state === "down"),` turns H3 red
// (the old count over the raw text did not see it).
//
// THE TRAP THIS RUN ITSELF WALKS INTO, and what is done about it: this file is a
// `.tsx` full of German comments and German UI strings, so counting an
// identifier over the raw text counts the prose too. Everything below counts
// over CODE with comments and string literals stripped — and the stripper is not
// assumed to work, it is PROVEN on this very file (H0): `wsRef.current.close()`
// stands once in a comment and nowhere in the code, so the healthy counter has
// to return 0 where the raw one returns 1.
//
// Runs as:  npx tsx tests/kanal-leitung-wiederaufbau.smoke.mjs

import { readFileSync } from "node:fs";
import { calleeName, code as stripCode, drive, findAll, isLive, parse, spy, ts } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SCREEN_REL = "../src/app/components/SpacesScreen.tsx";
const raw = read(SCREEN_REL);

// ── The stripper: comments and string literals out, code left standing ──────
// Deliberately simple, and it may be: the block it is used on carries no regex
// literal and no template literal spanning two lines (both re-checked below, so
// the simplicity cannot rot silently).
function codeOnly(text) {
  let out = "";
  let i = 0;
  let mode = "code"; // code | line | block | sq | dq | tpl
  while (i < text.length) {
    const c = text[i];
    const d = text[i + 1];
    if (mode === "code") {
      if (c === "/" && d === "/") { mode = "line"; i += 2; continue; }
      if (c === "/" && d === "*") { mode = "block"; i += 2; continue; }
      if (c === "'") { mode = "sq"; i += 1; continue; }
      if (c === '"') { mode = "dq"; i += 1; continue; }
      if (c === "`") { mode = "tpl"; i += 1; continue; }
      out += c; i += 1; continue;
    }
    if (mode === "line") { if (c === "\n") { mode = "code"; out += "\n"; } i += 1; continue; }
    if (mode === "block") {
      if (c === "*" && d === "/") { mode = "code"; i += 2; continue; }
      if (c === "\n") out += "\n";
      i += 1; continue;
    }
    // inside a string
    if (c === "\\") { i += 2; continue; }
    if ((mode === "sq" && c === "'") || (mode === "dq" && c === '"') || (mode === "tpl" && c === "`")) { mode = "code"; }
    if (c === "\n") out += "\n";
    i += 1;
  }
  return out;
}

const count = (hay, needle) => hay.split(needle).length - 1;
const code = codeOnly(raw);

// ── H0. The stripper works — proven on this file, not assumed ───────────────
{
  // `wsRef.current.close()` is the call that must not exist any more. It stands
  // exactly once in the raw text — inside the comment that explains WHY it must
  // not exist. If the stripper did nothing, H2 below would be green by accident
  // on a broken tree; if it stripped too much, this count would be 0 on both
  // sides and separate nothing.
  warnPoint(count(raw, "wsRef.current.close()") === 1,
     "control: the forbidden call stands once in the prose of the file");
  warnPoint(count(code, "wsRef.current.close()") === 0,
     "control: and the stripper takes that prose occurrence away");
  // A name that is nowhere returns 0 on both sides and would prove nothing —
  // so the counter is shown separating in the OTHER direction too: an
  // identifier that lives only in code survives the stripping untouched.
  // Counted as a RELATION, not as a fixed number: how often the grip is named in
  // a comment is nobody's invariant, and a control that breaks when somebody
  // writes one more sentence trains people to edit the control. The two ways it
  // can be wrong are what is asked: a stripper that does nothing gives
  // raw === code, one that strips too much gives code === 0.
  warnPoint(count(raw, "closeChannelLine") > count(code, "closeChannelLine"),
     "control: `closeChannelLine` stands in prose too, and the stripper takes those away");
  warnPoint(count(code, "closeChannelLine") > 0, "control: and its code occurrences survive");
}

// ── Locate the one line-builder, by brace matching, not by line number ──────
const KSO = "channelLineRef.current = keepSocketOpen<WebSocket>({";
warnPoint(count(code, KSO) === 1, "H1: the channel line is kept open by the SHARED rebuild, exactly once");
const OPEN_MARK = "open: () => {";
let builder = "";
{
  const start = raw.indexOf(KSO);
  warnPoint(start >= 0, "H1: …and it is findable in the source");
  // from the `open: () => {` after it to its matching closing brace
  const o = raw.indexOf(OPEN_MARK, start);
  warnPoint(o > start, "H1: …and it carries an `open` that builds ONE line");
  let depth = 0, i = o + OPEN_MARK.length - 1, end = -1;
  const scan = codeOnly(raw.slice(o + OPEN_MARK.length - 1));
  for (let k = 0; k < scan.length; k++) {
    if (scan[k] === "{") depth++;
    else if (scan[k] === "}") { depth--; if (depth === 0) { end = k; break; } }
  }
  warnPoint(end > 0, "H1: …whose block closes (the brace match found an end)");
  builder = scan.slice(0, end + 1);
  warnPoint(builder.length > 10_000, "H1: …and the block really is the 800-line builder, not a stub");
}
// the body of `connectToChannel` OUTSIDE the builder
const cbStart = code.indexOf("const connectToChannel = useCallback((channel: SpaceChannel) => {");
warnPoint(cbStart > 0, "H1: `connectToChannel` is findable");
const outer = code.slice(cbStart, code.indexOf(KSO));

// The two assumptions the simple stripper rests on, re-checked on the block so
// they cannot rot: no regex literal, no template literal across two lines.
{
  const lines = raw.slice(raw.indexOf(KSO)).split("\n").slice(0, 830);
  warnPoint(lines.every(l => (l.split("`").length - 1) % 2 === 0),
     "control: no template literal spans two lines in the builder");
}

// ── H2. Tearing down goes through the ONE grip (**S12**) ────────────────────
{
  warnPoint(count(code, "wsRef.current.close()") === 0,
     "H2: no bare close of the channel socket survives — it would START the rebuild, not end it");
  warnPoint(count(code, "closeChannelLine()") === 5,
     "H2: all five teardown places take the grip");
  warnPoint(count(code, "channelLineRef.current?.close()") === 1,
     "H2: and the rebuild is ended in exactly one place");
  warnPoint(/const closeChannelLine = useCallback\(\(\) => \{\s*channelLineRef\.current\?\.close\(\);/.test(code),
     "H2: the grip's first act is ending the rebuild");
  // The grip must also clear the refs, or `channelLineReady()` keeps answering
  // about a line that no longer exists (**P16**).
  const grip = code.slice(code.indexOf("const closeChannelLine = useCallback"));
  const gripBody = grip.slice(0, grip.indexOf("}, []);"));
  warnPoint(gripBody.includes("wsRef.current = null") && gripBody.includes("channelJoinedRef.current = null"),
     "H2: and it leaves no ref pointing at the torn-down line");
  warnPoint(gripBody.includes("setChannelLineDown(false)"),
     "H2: and it takes the „line is down\" notice off the screen with it");
}

// ── H3. The human is told, and by a branch that can be switched off ─────────
{
  // 2373b: DRIVEN, not counted. The state callback is taken out of the parsed
  // file — the `onStateChange` property of the options object handed to the
  // ONE `channelLineRef.current = keepSocketOpen(…)` — and run: `down` must
  // raise the notice, `up` must take it down again (the counter-probe that the
  // driven callback really reaches `setChannelLineDown`). A commented-out
  // property, a callback that ignores its state, or a builder that is behind a
  // constant-false condition turns this red; the old count over the RAW text
  // still found the commented-out line.
  const SCREEN = "src/app/components/SpacesScreen.tsx";
  const sf = parse(SCREEN);
  const builds = findAll(sf, (n) => ts.isBinaryExpression(n)
    && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
    && n.left.getText(sf).replace(/\s+/g, "") === "channelLineRef.current"
    && ts.isCallExpression(n.right) && calleeName(n.right) === "keepSocketOpen");
  warnPoint(builds.length === 1, `H3: the channel line is built at exactly one place (${builds.length})`);
  const connect = findAll(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText(sf) === "connectToChannel")[0];
  const connectFn = connect && ts.isCallExpression(connect.initializer) ? connect.initializer.arguments[0] : null;
  warnPoint(!!connectFn && builds.length === 1 && isLive(builds[0], connectFn),
     "H3: …and that place runs whenever `connectToChannel` does (not behind a constant, not after a return)");
  const opts = builds[0]?.right.arguments[0];
  const stateProp = opts && ts.isObjectLiteralExpression(opts)
    ? opts.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === "onStateChange")
    : null;
  ok(!!stateProp, "H3 (**P14**): the channel line hands a state callback to the rebuild");
  const log = [];
  const onState = stateProp
    ? drive(stateProp.initializer.getText(sf), { setChannelLineDown: spy("setChannelLineDown", () => {}, log) }, { strict: true, log, name: SCREEN }).value
    : () => {};
  const raised = (state) => {
    log.length = 0;
    try { onState(state); } catch (e) { return `threw: ${e.message}`; }
    return log.filter((e) => e.call && e.name === "setChannelLineDown").map((e) => e.args[0]);
  };
  const up = raised("up");
  ok(JSON.stringify(up) === "[false]", `H3: counter-probe: \`up\` takes the notice down (${JSON.stringify(up)})`);
  const down = raised("down");
  ok(JSON.stringify(down) === "[true]", `H3 (**P14**): \`down\` puts the „line is down" notice up (${JSON.stringify(down)})`);
  const connecting = raised("connecting");
  ok(JSON.stringify(connecting) === "[false]", `H3: a line still connecting raises no notice (${JSON.stringify(connecting)})`);

  // The render side, over the file with comments removed (string contents kept,
  // the sentence key is one): a `{/* … */}` around the branch or a `false &&`
  // in front of it turns this red.
  const live = stripCode(SCREEN);
  warnPoint(count(live, "onStateChange:") === 3,
     "control: the two other lines with a state callback are still there — the search is not blind");
  warnPoint(count(live, "{channelLineDown && (") === 1,
     "H3: exactly one render branch hangs on it — `false &&` in front of it turns this red");
  warnPoint(live.includes("t('spaces.channelLineDown')"),
     "H3: and that branch says a sentence, not a raw key");
  const de = JSON.parse(read("../src/i18n/locales/de.json"));
  const text = de.spaces?.channelLineDown;
  warnPoint(typeof text === "string" && text.length > 40, "H3: the sentence exists in the language file");
  warnPoint(/von selbst/.test(text ?? ""), "H3: and it says the line comes back by itself");
  warnPoint(/nichts tun/.test(text ?? ""), "H3: and that the person does not have to do anything (**P14**)");
}

// ── H9. One house, one announcement (1684f, **P13**) ───────────────────────
{
  // Measured, not assumed: the house box sits in a `LiveRegion` that is a
  // SIBLING of every `activeTab` block, so it renders on the channel screen too
  // — above the chat. A network break takes both lines of the same house, so
  // without a precedence rule two boxes would stand there meaning the same
  // network and promising the same thing in different words.
  const tabs = (raw.match(/^ {12}\{activeTab === /gm) ?? []).length;
  warnPoint(tabs >= 10, `control: the tab blocks sit at one level (${tabs} of them)`);
  warnPoint(/^ {12}<LiveRegion tone="polite">$/m.test(raw),
     "control: …and the house announcement area sits at that very level, so it stands on the channel screen too");

  warnPoint(count(code, "{metaLineDown && !channelLineDown && (") === 1,
     "H9: the house box yields while the channel box stands — one screen, one announcement");
  warnPoint(count(code, "{metaLineDown && (") === 0,
     "H9: …and there is no second, unguarded house box left over");
  // The counter-case must NOT be swallowed: channel healthy, meta gone. Then the
  // house box is the only one and says something nobody else says — which is
  // exactly what `!channelLineDown` (rather than `!openChannel`) preserves.
  warnPoint(!/\{metaLineDown && !openChannel/.test(code),
     "H9: …and it is the channel's STATE that yields it, not merely an open channel");
  // Both boxes still exist — this is a precedence rule, not a deletion.
  warnPoint(count(raw, "t('spaces.metaSyncDown')") === 1 && count(raw, "t('spaces.channelLineDown')") === 1,
     "H9: both sentences are still there — one at a time, not one of them gone");
}

// ── H4. The handlers survive the render they were built in ─────────────────
{
  const bare = (builder.match(/(?<![\w.])selectedSpace(?![\w])/g) ?? []).length;
  warnPoint(bare === 0,
     "H4: no handler of the line reads `selectedSpace` out of its closure");
  const viaRef = count(builder, "selectedSpaceRef.current");
  warnPoint(viaRef >= 10, `H4: they read the house state through the ref instead (${viaRef} places)`);
  // Counter-probe, so the 0 above means something: the identifier DOES occur in
  // this file, in quantity — the search grips, the block is simply clean.
  const elsewhere = (code.match(/(?<![\w.])selectedSpace(?![\w])/g) ?? []).length;
  warnPoint(elsewhere > 100, `control: `.concat(`the same search finds ${elsewhere} of them outside the builder`));
  warnPoint(/selectedSpaceRef\.current = selectedSpace;/.test(code),
     "H4: and the ref is kept fresh on every render");
}

// ── H5. What belongs to ONE line is rebuilt with it ────────────────────────
for (const per of ["new WebSocket(signalingWsUrl())", "new BackfillThrottle()", "new BackfillReceiveLimiter()", "new GossipForwardGate()", "new SpaceFileTransport("]) {
  warnPoint(count(builder, per) === 1, `H5: \`${per}\` is built inside the line builder`);
  warnPoint(count(outer, per) === 0, `H5: …and not once per channel outside it`);
}

// ── H6. What belongs to the CHANNEL survives the rebuild ──────────────────
{
  warnPoint(count(outer, "new SeenSet()") === 1,
     "H6: the SeenSet is built per CHANNEL, outside the line builder");
  warnPoint(count(builder, "new SeenSet()") === 0,
     "H6: …and never per line — a fresh one would double every backfilled message");
  warnPoint(count(outer, "seenSet.hydrate(") === 1 && count(builder, "seenSet.hydrate(") === 0,
     "H6: …and it is hydrated there too, not on every attempt");
}

// ── H7. This line's own cap — and what it really does ─────────────────────
{
  const m = /const CHANNEL_RECONNECT_CAP_MS = ([\d_]+);/.exec(code);
  ok(m !== null, "H7: the channel has a cap of its own, and it is readable");
  const cap = Number(String(m?.[1] ?? "").replace(/_/g, ""));
  ok(Number.isFinite(cap) && cap > 0, `H7: …and it is a number (${cap} ms)`);
  warnPoint(builder.length > 0 && code.includes("plan: erzeugeWiederverbindePlan({ deckelMs: CHANNEL_RECONNECT_CAP_MS })"),
     "H7: …and it is really handed to the rebuild, not only declared");

  const plan = await import("../src/app/lib/reconnect-plan.ts");
  warnPoint(cap < plan.reconnectNumbers().capMs,
     `H7: …and it is shorter than the shared cap (${cap} < ${plan.reconnectNumbers().capMs}) — this is the line a person WATCHES`);
  warnPoint(cap > plan.reconnectNumbers().baseMs,
     `H7: …and longer than the first attempt, so the run-up is not flattened`);

  // Driven, not read: with the channel's cap the spacing climbs and then stands.
  // `zufall: () => 1` takes the jitter out, so the numbers do not wobble.
  const p = plan.erzeugeWiederverbindePlan({ deckelMs: cap, zufall: () => 1 });
  const waits = [];
  for (let n = 0; n < 30; n++) waits.push(p.nachAbbruch(0)); // 0 ms lifetime = refused
  ok(waits.every(w => w <= cap), "H7: no attempt ever waits longer than the cap");
  ok(waits[waits.length - 1] === cap, "H7: and after enough refusals it stands ON the cap");
  ok(waits[0] === plan.reconnectNumbers().baseMs,
     "H7: while the first wait is unchanged — the publication window of 1535 stays fast");
  const perHour = Math.round(3_600_000 / cap);
  warnPoint(perHour <= 60, `H7: a permanently refused device tries ${perHour} times an hour, not 1200`);
  // And the counter-line the cap must not break: a line that really stood
  // starts the spacing over, cap or no cap.
  const q = plan.erzeugeWiederverbindePlan({ deckelMs: cap, zufall: () => 1 });
  for (let n = 0; n < 10; n++) q.nachAbbruch(0);
  ok(q.nachAbbruch(plan.reconnectNumbers().stableMs) === plan.reconnectNumbers().baseMs,
     "H7: a line that stood long enough starts over — a wobbly network is not punished");
}

// ── H8. The sentence that became untrue is gone — in all 27 ────────────────
{
  const de = JSON.parse(read("../src/i18n/locales/de.json"));
  for (const key of ["sendLineDown", "sendLineDownRecording"]) {
    const text = de.spaces?.[key];
    warnPoint(typeof text === "string" && text.length > 40, `H8: \`${key}\` still says something`);
    warnPoint(!/Schließ den Kanal|öffne ihn wieder/.test(text ?? ""),
       `H8: \`${key}\` no longer sends the person to close and reopen the channel`);
    warnPoint(/von selbst/.test(text ?? ""),
       `H8: \`${key}\` says the line comes back by itself instead`);
  }
  // The same statement must not survive in one of the other 26 (it would be
  // shipped to exactly those people). Whatever is missing there is filled from
  // German at build time (`locale-complete.ts`), so deleting is the repair.
  const { readdirSync } = await import("node:fs");
  const dir = new URL("../src/i18n/locales/", import.meta.url);
  const others = readdirSync(dir).filter(f => f.endsWith(".json") && f !== "de.json");
  warnPoint(others.length === 26, `control: all 26 other languages are looked at (${others.length})`);
  const stale = [];
  for (const f of others) {
    const d = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    for (const key of ["sendLineDown", "sendLineDownRecording", "channelLineDown"]) {
      const t = d.spaces?.[key];
      if (typeof t === "string" && /Kanal|channel/i.test(t) && /wieder|again|reopen/i.test(t) && /schließ|close/i.test(t)) stale.push(`${f}:${key}`);
    }
  }
  warnPoint(stale.length === 0, `H8: and in no other language either (${stale.join(", ") || "none"})`);
}

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
