/**
 * The background piece and its latch keep their order (Deckblatt 1966, card 0.35).
 *
 * WHY THE SOURCE AND NOT THE BUNDLE. The gate runs before building, and what
 * goes wrong here goes wrong silently: a receiver that registers after the line
 * opens drops frames nobody sees missing; an event fired before the piece
 * listens is simply gone. `tests/listen-latch.spec.ts` pins the mechanism; this
 * pins that the app still USES it the way the mechanism assumes.
 *
 * Checked:
 *   1. `App.tsx` arms the latch at module level, before the lazy piece, and no
 *      longer imports the receiving hooks itself.
 *   2. `BackgroundPiece.tsx` keeps the order: handlers → connection requests →
 *      inbox → outbox → device sync with every init → `openListening()`, and
 *      `openListening()` is called nowhere else in `src/`.
 *   3. `SignalingMux.boot()` asks the latch before it constructs a socket.
 *   4. In the piece's hooks every listener on window, document or the service
 *      worker goes through `listenEarly`, and every type it names is recorded
 *      in `EARLY_EVENTS` — a type missing there would lose its early events.
 *
 * WHAT IS DRIVEN, NOT READ (2373b). The three bolts of 1-3 used to be matched
 * as source text, so an `if (true) {} else` in front of the latch check in
 * `boot()` or an `if (false)` in front of `armListenLatch();` kept the wording
 * and the test green (1352h). Now: the `armListenLatch()` call must be a LIVE
 * module-level statement of App.tsx (parsed, not matched); the piece's
 * `startDeviceSync().then(…)` callback is cut out and driven — `openListening`
 * must be its last call, after the inits, and must not run when an init
 * throws; `SignalingMux.boot()` is cut out and driven — with the latch shut it
 * must wait on `whenListening` and build no socket, with it open it builds one.
 * Measured mutants (each red twice): `if (true) { } else` before the latch
 * check in boot, the check commented out, `const isListening = () => true;`
 * in boot -> 3; `if (false)` before `armListenLatch();` -> 1; `if (false)`
 * before `openListening();`, `openListening()` moved before the inits, the
 * inits wrapped in try/catch -> 2.
 *
 * Aufruf: npx tsx tests/background-piece.smoke.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ts, parse, callsTo, calleeText, isLive, shadowedLocally, cut, drive } from './harness/source-reader.mjs';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (p) => readFileSync(path.join(ROOT, p), 'utf8');
/** Without comment lines — a comment that names a call must not satisfy the check. */
const code = (text) =>
  text.split('\n').filter((z) => { const t = z.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*'); }).join('\n');

let rot = 0;
let gruen = 0;
const ok = (bedingung, text) => {
  if (bedingung) gruen++;
  else { rot++; console.error(`  ✗ ${text}`); }
};

// ── 1. App.tsx arms the latch where the piece is loaded ───────────────────────
{
  const app = code(lies('src/app/App.tsx'));
  const arm = app.search(/^armListenLatch\(\);$/m);
  const lazyPiece = app.search(/^const loadBackgroundPiece = withChunkRecovery\(\(\) => import\("@\/app\/components\/BackgroundPiece"\)\);$/m);
  warnPoint(arm >= 0, 'App.tsx: armListenLatch() is not called at module level');
  warnPoint(lazyPiece >= 0, 'App.tsx: BackgroundPiece is not loaded lazily with withChunkRecovery');
  warnPoint(/^const BackgroundPiece = lazy\(backgroundPiece\);$/m.test(app), 'App.tsx: the piece is not rendered from the marked loader');
  warnPoint(arm >= 0 && lazyPiece >= 0 && arm < lazyPiece, 'App.tsx: the latch must be armed before the piece is referenced');
  // Parsed, not matched: the call must RUN when the module loads — a
  // statement of its own at module level, not behind a constant condition,
  // not shadowed, and before the piece's loader is declared.
  {
    const sf = parse('src/app/App.tsx');
    const loader = sf.statements.find((st) => ts.isVariableStatement(st)
      && st.declarationList.declarations.some((d) => d.name.getText(sf) === 'loadBackgroundPiece'));
    const live = callsTo(sf, 'armListenLatch').filter((c) => ts.isIdentifier(c.expression)
      && isLive(c, sf) && !shadowedLocally('armListenLatch', c, sf)
      && sf.statements.includes(c.parent));
    warnPoint(!!loader, 'App.tsx: the declaration of loadBackgroundPiece not found — the order check would test nothing');
    warnPoint(live.length === 1, `App.tsx: armListenLatch() is not a live module-level statement (${live.length} found) — the latch is never armed`);
    warnPoint(live.length === 1 && !!loader && live[0].parent.end <= loader.getStart(sf),
      'App.tsx: the live armListenLatch() must run before loadBackgroundPiece is declared');
  }
  warnPoint(/<BackgroundBoundary>[\s\S]*<BackgroundPiece[\s\S]*<\/BackgroundBoundary>/.test(app), 'App.tsx: BackgroundPiece is not rendered inside BackgroundBoundary');
  warnPoint(/<ListenLatchBanner \/>/.test(app), 'App.tsx: ListenLatchBanner is not rendered — a shut latch would be silent (P14)');
  // 1966r: its own row ABOVE the screen area — among the screens' banners an open
  // chat scrolled it out of sight (tests/listen-latch-banner.spec.ts measures it).
  // 1966an: that row is now the one place for every app-wide banner, and it is
  // bounded (tests/listen-notice-cover.smoke.mjs, tests/banner-row-reflow.spec.ts).
  const rowStart = app.indexOf('<BannerRow>');
  const rowEnd = app.indexOf('</BannerRow>');
  warnPoint(rowStart > 0 && rowEnd > rowStart && app.slice(rowStart, rowEnd).includes('<ListenLatchBanner />'),
    'App.tsx: ListenLatchBanner no longer stands in the banner row above the screen area — inside a screen, an open chat hides it');
  warnPoint(/<\/BannerRow>\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<div className="flex-1 min-h-0 relative\b[^"]*">/.test(app),
    'App.tsx: the screen area no longer stands directly below the banner row');
  for (const hook of ['use-p2p-handlers', 'use-inbox-listener', 'use-calendar-sync-outbox', 'use-mls-commit-receiver']) {
    warnPoint(!new RegExp(`from "@/app/hooks/${hook}"`).test(app), `App.tsx imports ${hook} again — it belongs to the background piece`);
  }
  warnPoint(!/startDeviceSync\(/.test(app), 'App.tsx starts device sync itself again — that belongs to the background piece');

  // Schritt F: the event and state surfaces come from the piece, never statically.
  const piece = lies('src/app/components/BackgroundPiece.tsx');
  const surfaces = [...piece.matchAll(/^export \{ (?:default as )?(\w+) \} from "@\/app\/components\/(\w+)";$/gm)];
  warnPoint(surfaces.length >= 12, `BackgroundPiece.tsx: surface re-exports not found (${surfaces.length})`);
  for (const [, name, file] of surfaces) {
    warnPoint(!new RegExp(`from "@/app/components/${file}"`).test(app), `App.tsx imports ${file} statically again — it would pull it back before the first paint`);
    warnPoint(new RegExp(`^const ${name} = lazy\\(\\(\\) => backgroundPiece\\(\\)\\.then\\(\\(m\\) => \\(\\{ default: m\\.${name} \\}\\)\\)\\);$`, 'm').test(app),
      `App.tsx: ${name} is not loaded from the background piece`);
    const uses = [...app.matchAll(new RegExp(`<${name}\\b`, 'g'))].map((m) => m.index);
    warnPoint(uses.length > 0 && uses.every((i) => app.slice(Math.max(0, i - 12), i) === '<AfterPaint>'), `App.tsx: <${name}> is not wrapped in <AfterPaint> — waiting for it would blank the app`);
  }
  const gates = ['AccountLockedModal', 'LockScreen', 'SecurityGateScreen', 'UpdateRequiredScreen', 'NativeUpdateRequiredScreen', 'IncomingCallBanner'];
  for (const gate of gates) {
    warnPoint(new RegExp(`^import [^;]*\\b${gate}\\b[^;]* from "@/app/components/${gate}";$`, 'm').test(app), `App.tsx: the gate ${gate} is no longer static — it must stand in the first frame (S16)`);
    warnPoint(!surfaces.some(([, name]) => name === gate), `BackgroundPiece.tsx re-exports the gate ${gate}`);
  }
}

// ── 2. The order inside the piece ────────────────────────────────────────────
{
  const piece = code(lies('src/app/components/BackgroundPiece.tsx'));
  const at = (re) => piece.search(re);
  const steps = [
    ['useP2PHandlers(', at(/useP2PHandlers\(p2pHandlers\)/)],
    ['useMlsCommitReceiver(', at(/useMlsCommitReceiver\(identity\)/)],
    ['connection requests', at(/staggerConnects\(roomIds/)],
    ['useInboxListener(', at(/useInboxListener\(inboxListener\)/)],
    ['useCalendarSyncOutbox(', at(/useCalendarSyncOutbox\(\{ identity, manager \}\)/)],
    ['startDeviceSync()', at(/startDeviceSync\(\)\s*\n\s*\.then/)],
    ['last init', at(/void refreshRecoveryDepositIfStale\(\);/)],
    ['openListening()', at(/openListening\(\);/)],
  ];
  for (const [name, pos] of steps) warnPoint(pos >= 0, `BackgroundPiece.tsx: ${name} not found`);
  for (let i = 1; i < steps.length; i++) {
    warnPoint(steps[i - 1][1] < steps[i][1], `BackgroundPiece.tsx: ${steps[i - 1][0]} must come before ${steps[i][0]}`);
  }
  warnPoint((piece.match(/openListening\(\)/g) ?? []).length === 1, 'BackgroundPiece.tsx: openListening() must be called exactly once');

  // Driven: the callback the piece hands to `startDeviceSync().then(…)` in
  // the effect that opens the latch. Every name it calls becomes a recording
  // stub, so the log is the order in which it really calls them.
  const PIECE = 'src/app/components/BackgroundPiece.tsx';
  // The latch effect's chain `startDeviceSync().then(cb).catch(…);` stands as
  // a statement of its own; the anchor listener's `void startDeviceSync()…`
  // does not open the latch and is not meant.
  const afterSync = cut(PIECE, (n) => {
    if (!ts.isArrowFunction(n) || !ts.isCallExpression(n.parent) || n.parent.arguments[0] !== n) return false;
    if (calleeText(n.parent) !== 'startDeviceSync().then') return false;
    const chain = n.parent.parent?.parent; // `.catch(…)` around it
    return !!chain && ts.isCallExpression(chain) && ts.isExpressionStatement(chain.parent);
  });
  ok(afterSync.text !== '', 'BackgroundPiece.tsx: the startDeviceSync().then(…) callback of the latch effect not found');
  if (afterSync.text) {
    const log = [];
    const run = drive(afterSync.text, {}, { name: 'cut.tsx', log });
    run.value();
    const calls = log.filter((e) => e.call).map((e) => e.name);
    const opens = calls.filter((c) => c === 'openListening').length;
    ok(calls.includes('initContactSync') && calls.includes('initDesktopCloudRelay') && calls.includes('refreshRecoveryDepositIfStale'),
      `counter-probe: the driven callback runs the inits (${calls.length} calls)`);
    ok(opens === 1, `BackgroundPiece.tsx: after device sync, openListening() runs ${opens} times, not once — the line never opens`);
    ok(opens === 1 && calls[calls.length - 1] === 'openListening',
      'BackgroundPiece.tsx: openListening() is not the last call after device sync — the line opens before everything listens');
    // An init that throws must leave the latch shut (the .catch reports it).
    const log2 = [];
    let threw = false;
    try {
      drive(afterSync.text, { initWorldSync: () => { throw new Error('init failed'); } }, { name: 'cut.tsx', log: log2 }).value();
    } catch { threw = true; }
    const calls2 = log2.filter((e) => e.call).map((e) => e.name);
    ok(calls2.includes('initContactSync'), 'counter-probe: the second drive reaches the inits before the failing one');
    ok(threw && !calls2.includes('openListening'),
      'BackgroundPiece.tsx: a failing init still opens the line — half registered, the latch must stay shut');
  }

  const opener = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name) && /openListening\(\)/.test(code(readFileSync(full, 'utf8')))) opener.push(path.relative(ROOT, full));
    }
  };
  walk(path.join(ROOT, 'src'));
  warnPoint(opener.length === 2 && opener.includes('src/app/components/BackgroundPiece.tsx') && opener.includes('src/app/lib/listen-latch.ts'),
    `openListening() is called outside the background piece: ${opener.join(', ')}`);
}

// ── 3. The mux asks the latch before it builds a socket ──────────────────────
{
  const mux = code(lies('src/app/lib/signaling-mux.ts'));
  const boot = mux.slice(mux.indexOf('private boot(): void {'));
  const gate = boot.search(/if \(!isListening\(\)\) \{\s*whenListening\(this\.bootWhenListening\);\s*return;\s*\}/);
  const socket = boot.indexOf('new WebSocket(');
  warnPoint(gate >= 0, 'SignalingMux.boot(): the latch check is gone');
  warnPoint(gate >= 0 && socket > gate, 'SignalingMux.boot(): a socket is built before the latch is asked');
  warnPoint((mux.match(/new WebSocket\(/g) ?? []).length === 1, 'signaling-mux.ts: a second place builds a socket — it would bypass the latch');

  // Driven: `boot()` cut out of the class and run on a stand-in mux with one
  // room. The latch and the socket are the test's; what boot touches is the
  // measurement.
  const bootCut = cut('src/app/lib/signaling-mux.ts', (n) => ts.isMethodDeclaration(n) && n.name.getText() === 'boot'
    && ts.isClassDeclaration(n.parent) && n.parent.name?.getText() === 'SignalingMux');
  ok(bootCut.text !== '', 'signaling-mux.ts: SignalingMux.boot() not found');
  if (bootCut.text) {
    const bootWith = (listening) => {
      const seen = { sockets: 0, waiters: [] };
      class FakeSocket { constructor() { seen.sockets++; } }
      const mux = {
        destroyed: false,
        rooms: new Map([['room-1', {}]]),
        bootWhenListening: () => {},
        reproved: new Set(),
        resetJoins() {},
        scheduleReconnect() {},
        reconnectTimer: undefined,
      };
      const boot = drive(bootCut.text, {
        isListening: () => listening,
        whenListening: (fn) => { seen.waiters.push(fn); },
        WebSocket: FakeSocket,
        signalingWsUrl: () => 'wss://test.invalid/ws',
        logDiag: () => {},
      }, { strict: true }).value;
      boot.call(mux);
      seen.mux = mux;
      return seen;
    };
    const open = bootWith(true);
    ok(open.sockets === 1 && open.mux.ws instanceof Object, 'counter-probe: with the latch open, the driven boot() builds the socket');
    const shut = bootWith(false);
    ok(shut.sockets === 0, 'SignalingMux.boot(): with the latch shut a socket is built anyway — frames arrive before anyone listens');
    ok(shut.waiters.length === 1 && shut.waiters[0] === shut.mux.bootWhenListening,
      'SignalingMux.boot(): with the latch shut it does not wait on whenListening(this.bootWhenListening) — the line would never open');
  }
}

// ── 3b. Nothing waits on a line that is known not to open (1966z, 1966aj) ────
// The reason comes from the place where a call is started AND waited on — not
// from each caller. There are three such places, one per kind of call:
//   1:1       ChatScreen `initiateCall` (tap) + `tryFlushPendingCall` (wait);
//   group     App `startGroupCall` (tap, for group chat, group profile, Kreis)
//             + `beginGroupCall` (also accepting) + the waiting effect;
//   space     SpacesScreen `handleJoinSpaceCall` (tap) + the joining effect.
{
  const before = (file, gate, act, label) => {
    const text = code(lies(file));
    let from = 0;
    let n = 0;
    for (;;) {
      const at = text.indexOf(act, from);
      if (at < 0) break;
      n++;
      const window = text.slice(Math.max(0, at - 1500), at);
      warnPoint(gate.test(window), `${file}: ${label} #${n} starts without asking the latch first — it would wait and then blame the other side`);
      from = at + act.length;
    }
    warnPoint(n > 0, `${file}: ${label} not found — the check would test nothing`);
  };
  const body = (text, head) => {
    const at = text.indexOf(head);
    if (at < 0) return '';
    const end = text.indexOf('\n  }, [', at);
    return end < 0 ? '' : text.slice(at, end);
  };

  // 1:1 — at the tap, and at every step of the wait.
  const chat = code(lies('src/app/components/ChatScreen.tsx'));
  // 1902r: the question is `lineDownReasonKeys()` — the latch FIRST, then the
  // line held by another tab of this device (signaling-line-state.ts).
  const lineState = code(lies('src/app/lib/signaling-line-state.ts'));
  warnPoint(/export function lineDownReasonKeys\([\s\S]*?\{\s*const latch = listenLatchReasonKeys\(failure\);\s*if \(latch\) return/.test(lineState),
    'signaling-line-state.ts: lineDownReasonKeys() no longer asks the latch first');
  warnPoint(/const listenDownReason = useCallback\(\(\): string \| null => \{\s*const keys = lineDownReasonKeys\(\);/.test(chat),
    'ChatScreen.tsx: listenDownReason() no longer asks lineDownReasonKeys()');
  before('src/app/components/ChatScreen.tsx', /listenDownReason\(\)/, 'setOutgoingDialing(true)', 'the 1:1 call');
  const flush = body(chat, 'const tryFlushPendingCall = useCallback(');
  warnPoint(/listenDownReason\(\)[\s\S]*endOutgoingDialing\(true\)[\s\S]*startCall\(/.test(flush),
    'ChatScreen.tsx: a pending call no longer ends with the notice\'s reason while it waits (1966ad)');
  const unreachable = chat.split('\n').filter((z) => z.includes("t('chat.call.errUnreachable')"));
  warnPoint(unreachable.length >= 2, 'ChatScreen.tsx: the unreachable timeouts not found — the check would test nothing');
  for (const z of unreachable) {
    warnPoint(/listenDownReason\(\) \?\? t\('chat\.call\.errUnreachable'\)/.test(z),
      `ChatScreen.tsx: a timeout blames the other side without asking the latch: ${z.trim()}`);
  }
  const groupBranch = chat.indexOf('if (isGroup && onStartGroupCall)');
  const ownGuard = chat.indexOf('const latchReason = listenDownReason();');
  warnPoint(groupBranch > 0 && ownGuard > groupBranch,
    'ChatScreen.tsx: the group chat asks the latch itself again — its reason comes from the group call');

  // Group — one start, one join; callers only show what comes back.
  const app = code(lies('src/app/App.tsx'));
  warnPoint(/function groupCallRefusal\(\): string \| null \{[\s\S]*?lineDownReasonKeys\(\)/.test(app),
    'App.tsx: groupCallRefusal() no longer asks the latch');
  before('src/app/App.tsx', /groupCallRefusal\(\)/, 'openDirectFanout("group-call"', 'the group call ring');
  const begin = body(app, 'const beginGroupCall = useCallback(');
  warnPoint(/groupCallRefusal\(\)[\s\S]*mgr\.join\(/.test(begin), 'App.tsx: beginGroupCall() joins without asking groupCallRefusal() — accepting would bypass it');
  warnPoint(/const listenFailure = useListenLatchFailure\(\);\s*useEffect\(\(\) => \{[\s\S]*?groupCallLateReasonRef\.current[\s\S]*?groupCallManagerRef\.current\?\.leave\(\)/.test(app),
    'App.tsx: a group call no longer ends with the reason when the latch fails while it waits (1966ae)');
  warnPoint(!/void startGroupCall\(/.test(app), 'App.tsx: a caller drops the reason startGroupCall() returns — it would bail silently (1966ae)');
  warnPoint((app.match(/return startGroupCall\(\{/g) ?? []).length === 2, 'App.tsx: group chat and group profile no longer pass on the reason of startGroupCall()');
  warnPoint(/onStartGroupCall=\{startGroupCall\}/.test(app), 'App.tsx: the Kreis no longer gets startGroupCall() itself');
  warnPoint(!/areChildCallsBlocked\(\)\) return i18n\.t\("groupCall\.callsDisabled"\);\s*(?:const meta|void startGroupCall|return startGroupCall)/.test(app),
    'App.tsx: a group call caller checks a reason itself again — it belongs to startGroupCall()');
  const kreis = code(lies('src/app/components/KreisScreen.tsx'));
  warnPoint(!/listenLatch/.test(kreis), 'KreisScreen.tsx asks the latch itself again — the reason comes from the group call');
  warnPoint(/const reason = onStartGroupCall\(/.test(kreis), 'KreisScreen.tsx: the reason of the group call is not shown at the group');
  const profile = code(lies('src/app/components/GroupProfileScreen.tsx'));
  warnPoint((profile.match(/setCallError\(onStartCall\("(audio|video)", setCallError\)\)/g) ?? []).length === 2,
    'GroupProfileScreen.tsx: a call button drops the reason (1966ae)');

  // Space — at the tap, and while joining.
  before('src/app/components/SpacesScreen.tsx', /listenLatchReasonKeys\(\)/, 'mgr.join(', 'the space call join');
  const spaces = code(lies('src/app/components/SpacesScreen.tsx'));
  warnPoint(/if \(!listenFailure \|\| spaceCallState !== "joining"\) return;[\s\S]*?setSpaceCallError\([\s\S]*?spaceCallManagerRef\.current\?\.leave\(\)/.test(spaces),
    'SpacesScreen.tsx: a joining space call no longer ends with the reason when the latch fails');

  before('src/app/lib/desktop-cloud-relay.ts', /listenLatchFailure\(\)/, 'return new Promise<string>((resolve, reject) => {', 'the desktop cloud offer');
}

// ── 4. Every early listener is recorded ──────────────────────────────────────
{
  const { EARLY_EVENTS } = await import('../src/app/lib/early-events.ts');
  const targetKind = { window: 'window', document: 'document', swContainer: 'serviceWorker' };
  ok(EARLY_EVENTS.window.length > 40, `early-events.ts: EARLY_EVENTS could not be read (${EARLY_EVENTS.window.length} window types)`);

  const constants = new Map();
  const collect = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) collect(full);
      else if (/\.(ts|tsx)$/.test(name)) {
        for (const m of readFileSync(full, 'utf8').matchAll(/export const ([A-Z_]+) = ['"]([^'"]+)['"]/g)) constants.set(m[1], m[2]);
      }
    }
  };
  collect(path.join(ROOT, 'src'));

  for (const hook of ['use-p2p-handlers', 'use-inbox-listener', 'use-calendar-sync-outbox', 'use-mls-commit-receiver']) {
    const text = code(lies(`src/app/hooks/${hook}.ts`));
    warnPoint(!/\b(window|document)\.addEventListener\(|swContainer\??\.addEventListener\(|serviceWorker\??\.addEventListener\(/.test(text),
      `${hook}.ts: a raw addEventListener on window/document/service worker — use listenEarly, or its early events are lost`);
    const calls = [...text.matchAll(/listenEarly\((\w+), ([^,]+), \w+, '([^']+)'\)/g)];
    warnPoint(calls.length > 0, `${hook}.ts: no listenEarly call found`);
    for (const [, target, typeExpr, site] of calls) {
      const type = typeExpr.startsWith("'") || typeExpr.startsWith('"') ? typeExpr.slice(1, -1) : constants.get(typeExpr.trim());
      const kind = targetKind[target];
      warnPoint(kind !== undefined, `${hook}.ts: listenEarly on unknown target ${target}`);
      warnPoint(type !== undefined, `${hook}.ts: event type ${typeExpr} could not be resolved`);
      warnPoint(kind !== undefined && EARLY_EVENTS[kind].includes(type),
        `${hook}.ts: ${kind}|${type} is not in EARLY_EVENTS — events of that type before the piece listens are lost`);
      warnPoint(site === hook, `${hook}.ts: listenEarly site '${site}' should be '${hook}'`);
    }
  }
}

console.log(`background-piece: ${gruen} gruen, ${rot} rot`);
if (rot > 0) process.exit(1);
