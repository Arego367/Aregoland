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
  const lazyPiece = app.search(/^const BackgroundPiece = lazy\(withChunkRecovery\(\(\) => import\("@\/app\/components\/BackgroundPiece"\)\)\);$/m);
  ok(arm >= 0, 'App.tsx: armListenLatch() is not called at module level');
  ok(lazyPiece >= 0, 'App.tsx: BackgroundPiece is not loaded lazily with withChunkRecovery');
  ok(arm >= 0 && lazyPiece >= 0 && arm < lazyPiece, 'App.tsx: the latch must be armed before the piece is referenced');
  ok(/<BackgroundBoundary>[\s\S]*<BackgroundPiece[\s\S]*<\/BackgroundBoundary>/.test(app), 'App.tsx: BackgroundPiece is not rendered inside BackgroundBoundary');
  ok(/<ListenLatchBanner \/>/.test(app), 'App.tsx: ListenLatchBanner is not rendered — a shut latch would be silent (P14)');
  for (const hook of ['use-p2p-handlers', 'use-inbox-listener', 'use-calendar-sync-outbox', 'use-mls-commit-receiver']) {
    ok(!new RegExp(`from "@/app/hooks/${hook}"`).test(app), `App.tsx imports ${hook} again — it belongs to the background piece`);
  }
  ok(!/startDeviceSync\(/.test(app), 'App.tsx starts device sync itself again — that belongs to the background piece');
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
