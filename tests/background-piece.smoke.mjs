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
 * Aufruf: npx tsx tests/background-piece.smoke.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  ok(arm >= 0, 'App.tsx: armListenLatch() is not called at module level');
  ok(lazyPiece >= 0, 'App.tsx: BackgroundPiece is not loaded lazily with withChunkRecovery');
  ok(/^const BackgroundPiece = lazy\(backgroundPiece\);$/m.test(app), 'App.tsx: the piece is not rendered from the marked loader');
  ok(arm >= 0 && lazyPiece >= 0 && arm < lazyPiece, 'App.tsx: the latch must be armed before the piece is referenced');
  ok(/<BackgroundBoundary>[\s\S]*<BackgroundPiece[\s\S]*<\/BackgroundBoundary>/.test(app), 'App.tsx: BackgroundPiece is not rendered inside BackgroundBoundary');
  ok(/<ListenLatchBanner \/>/.test(app), 'App.tsx: ListenLatchBanner is not rendered — a shut latch would be silent (P14)');
  // 1966r: its own row ABOVE the screen area — among the screens' banners an open
  // chat scrolled it out of sight (tests/listen-latch-banner.spec.ts measures it).
  // 1966an: that row is now the one place for every app-wide banner, and it is
  // bounded (tests/listen-notice-cover.smoke.mjs, tests/banner-row-reflow.spec.ts).
  const rowStart = app.indexOf('<BannerRow>');
  const rowEnd = app.indexOf('</BannerRow>');
  ok(rowStart > 0 && rowEnd > rowStart && app.slice(rowStart, rowEnd).includes('<ListenLatchBanner />'),
    'App.tsx: ListenLatchBanner no longer stands in the banner row above the screen area — inside a screen, an open chat hides it');
  ok(/<\/BannerRow>\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<div className="flex-1 min-h-0 relative\b[^"]*">/.test(app),
    'App.tsx: the screen area no longer stands directly below the banner row');
  for (const hook of ['use-p2p-handlers', 'use-inbox-listener', 'use-calendar-sync-outbox', 'use-mls-commit-receiver']) {
    ok(!new RegExp(`from "@/app/hooks/${hook}"`).test(app), `App.tsx imports ${hook} again — it belongs to the background piece`);
  }
  ok(!/startDeviceSync\(/.test(app), 'App.tsx starts device sync itself again — that belongs to the background piece');

  // Schritt F: the event and state surfaces come from the piece, never statically.
  const piece = lies('src/app/components/BackgroundPiece.tsx');
  const surfaces = [...piece.matchAll(/^export \{ (?:default as )?(\w+) \} from "@\/app\/components\/(\w+)";$/gm)];
  ok(surfaces.length >= 12, `BackgroundPiece.tsx: surface re-exports not found (${surfaces.length})`);
  for (const [, name, file] of surfaces) {
    ok(!new RegExp(`from "@/app/components/${file}"`).test(app), `App.tsx imports ${file} statically again — it would pull it back before the first paint`);
    ok(new RegExp(`^const ${name} = lazy\\(\\(\\) => backgroundPiece\\(\\)\\.then\\(\\(m\\) => \\(\\{ default: m\\.${name} \\}\\)\\)\\);$`, 'm').test(app),
      `App.tsx: ${name} is not loaded from the background piece`);
    const uses = [...app.matchAll(new RegExp(`<${name}\\b`, 'g'))].map((m) => m.index);
    ok(uses.length > 0 && uses.every((i) => app.slice(Math.max(0, i - 12), i) === '<AfterPaint>'), `App.tsx: <${name}> is not wrapped in <AfterPaint> — waiting for it would blank the app`);
  }
  const gates = ['AccountLockedModal', 'LockScreen', 'SecurityGateScreen', 'UpdateRequiredScreen', 'NativeUpdateRequiredScreen', 'IncomingCallBanner'];
  for (const gate of gates) {
    ok(new RegExp(`^import [^;]*\\b${gate}\\b[^;]* from "@/app/components/${gate}";$`, 'm').test(app), `App.tsx: the gate ${gate} is no longer static — it must stand in the first frame (S16)`);
    ok(!surfaces.some(([, name]) => name === gate), `BackgroundPiece.tsx re-exports the gate ${gate}`);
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
  for (const [name, pos] of steps) ok(pos >= 0, `BackgroundPiece.tsx: ${name} not found`);
  for (let i = 1; i < steps.length; i++) {
    ok(steps[i - 1][1] < steps[i][1], `BackgroundPiece.tsx: ${steps[i - 1][0]} must come before ${steps[i][0]}`);
  }
  ok((piece.match(/openListening\(\)/g) ?? []).length === 1, 'BackgroundPiece.tsx: openListening() must be called exactly once');

  const opener = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name) && /openListening\(\)/.test(code(readFileSync(full, 'utf8')))) opener.push(path.relative(ROOT, full));
    }
  };
  walk(path.join(ROOT, 'src'));
  ok(opener.length === 2 && opener.includes('src/app/components/BackgroundPiece.tsx') && opener.includes('src/app/lib/listen-latch.ts'),
    `openListening() is called outside the background piece: ${opener.join(', ')}`);
}

// ── 3. The mux asks the latch before it builds a socket ──────────────────────
{
  const mux = code(lies('src/app/lib/signaling-mux.ts'));
  const boot = mux.slice(mux.indexOf('private boot(): void {'));
  const gate = boot.search(/if \(!isListening\(\)\) \{\s*whenListening\(this\.bootWhenListening\);\s*return;\s*\}/);
  const socket = boot.indexOf('new WebSocket(');
  ok(gate >= 0, 'SignalingMux.boot(): the latch check is gone');
  ok(gate >= 0 && socket > gate, 'SignalingMux.boot(): a socket is built before the latch is asked');
  ok((mux.match(/new WebSocket\(/g) ?? []).length === 1, 'signaling-mux.ts: a second place builds a socket — it would bypass the latch');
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
      ok(gate.test(window), `${file}: ${label} #${n} starts without asking the latch first — it would wait and then blame the other side`);
      from = at + act.length;
    }
    ok(n > 0, `${file}: ${label} not found — the check would test nothing`);
  };
  const body = (text, head) => {
    const at = text.indexOf(head);
    if (at < 0) return '';
    const end = text.indexOf('\n  }, [', at);
    return end < 0 ? '' : text.slice(at, end);
  };

  // 1:1 — at the tap, and at every step of the wait.
  const chat = code(lies('src/app/components/ChatScreen.tsx'));
  ok(/const listenDownReason = useCallback\(\(\): string \| null => \{\s*const keys = listenLatchReasonKeys\(\);/.test(chat),
    'ChatScreen.tsx: listenDownReason() no longer asks listenLatchReasonKeys()');
  before('src/app/components/ChatScreen.tsx', /listenDownReason\(\)/, 'setOutgoingDialing(true)', 'the 1:1 call');
  const flush = body(chat, 'const tryFlushPendingCall = useCallback(');
  ok(/listenDownReason\(\)[\s\S]*endOutgoingDialing\(true\)[\s\S]*startCall\(/.test(flush),
    'ChatScreen.tsx: a pending call no longer ends with the notice\'s reason while it waits (1966ad)');
  const unreachable = chat.split('\n').filter((z) => z.includes("t('chat.call.errUnreachable')"));
  ok(unreachable.length >= 2, 'ChatScreen.tsx: the unreachable timeouts not found — the check would test nothing');
  for (const z of unreachable) {
    ok(/listenDownReason\(\) \?\? t\('chat\.call\.errUnreachable'\)/.test(z),
      `ChatScreen.tsx: a timeout blames the other side without asking the latch: ${z.trim()}`);
  }
  const groupBranch = chat.indexOf('if (isGroup && onStartGroupCall)');
  const ownGuard = chat.indexOf('const latchReason = listenDownReason();');
  ok(groupBranch > 0 && ownGuard > groupBranch,
    'ChatScreen.tsx: the group chat asks the latch itself again — its reason comes from the group call');

  // Group — one start, one join; callers only show what comes back.
  const app = code(lies('src/app/App.tsx'));
  ok(/function groupCallRefusal\(\): string \| null \{[\s\S]*?listenLatchReasonKeys\(\)/.test(app),
    'App.tsx: groupCallRefusal() no longer asks the latch');
  before('src/app/App.tsx', /groupCallRefusal\(\)/, 'openDirectFanout("group-call"', 'the group call ring');
  const begin = body(app, 'const beginGroupCall = useCallback(');
  ok(/groupCallRefusal\(\)[\s\S]*mgr\.join\(/.test(begin), 'App.tsx: beginGroupCall() joins without asking groupCallRefusal() — accepting would bypass it');
  ok(/const listenFailure = useListenLatchFailure\(\);\s*useEffect\(\(\) => \{[\s\S]*?groupCallLateReasonRef\.current[\s\S]*?groupCallManagerRef\.current\?\.leave\(\)/.test(app),
    'App.tsx: a group call no longer ends with the reason when the latch fails while it waits (1966ae)');
  ok(!/void startGroupCall\(/.test(app), 'App.tsx: a caller drops the reason startGroupCall() returns — it would bail silently (1966ae)');
  ok((app.match(/return startGroupCall\(\{/g) ?? []).length === 2, 'App.tsx: group chat and group profile no longer pass on the reason of startGroupCall()');
  ok(/onStartGroupCall=\{startGroupCall\}/.test(app), 'App.tsx: the Kreis no longer gets startGroupCall() itself');
  ok(!/areChildCallsBlocked\(\)\) return i18n\.t\("groupCall\.callsDisabled"\);\s*(?:const meta|void startGroupCall|return startGroupCall)/.test(app),
    'App.tsx: a group call caller checks a reason itself again — it belongs to startGroupCall()');
  const kreis = code(lies('src/app/components/KreisScreen.tsx'));
  ok(!/listenLatch/.test(kreis), 'KreisScreen.tsx asks the latch itself again — the reason comes from the group call');
  ok(/const reason = onStartGroupCall\(/.test(kreis), 'KreisScreen.tsx: the reason of the group call is not shown at the group');
  const profile = code(lies('src/app/components/GroupProfileScreen.tsx'));
  ok((profile.match(/setCallError\(onStartCall\("(audio|video)", setCallError\)\)/g) ?? []).length === 2,
    'GroupProfileScreen.tsx: a call button drops the reason (1966ae)');

  // Space — at the tap, and while joining.
  before('src/app/components/SpacesScreen.tsx', /listenLatchReasonKeys\(\)/, 'mgr.join(', 'the space call join');
  const spaces = code(lies('src/app/components/SpacesScreen.tsx'));
  ok(/if \(!listenFailure \|\| spaceCallState !== "joining"\) return;[\s\S]*?setSpaceCallError\([\s\S]*?spaceCallManagerRef\.current\?\.leave\(\)/.test(spaces),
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
    ok(!/\b(window|document)\.addEventListener\(|swContainer\??\.addEventListener\(|serviceWorker\??\.addEventListener\(/.test(text),
      `${hook}.ts: a raw addEventListener on window/document/service worker — use listenEarly, or its early events are lost`);
    const calls = [...text.matchAll(/listenEarly\((\w+), ([^,]+), \w+, '([^']+)'\)/g)];
    ok(calls.length > 0, `${hook}.ts: no listenEarly call found`);
    for (const [, target, typeExpr, site] of calls) {
      const type = typeExpr.startsWith("'") || typeExpr.startsWith('"') ? typeExpr.slice(1, -1) : constants.get(typeExpr.trim());
      const kind = targetKind[target];
      ok(kind !== undefined, `${hook}.ts: listenEarly on unknown target ${target}`);
      ok(type !== undefined, `${hook}.ts: event type ${typeExpr} could not be resolved`);
      ok(kind !== undefined && EARLY_EVENTS[kind].includes(type),
        `${hook}.ts: ${kind}|${type} is not in EARLY_EVENTS — events of that type before the piece listens are lost`);
      ok(site === hook, `${hook}.ts: listenEarly site '${site}' should be '${hook}'`);
    }
  }
}

console.log(`background-piece: ${gruen} gruen, ${rot} rot`);
if (rot > 0) process.exit(1);
