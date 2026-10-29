// Wächter: der Abgleich lernt eigene Geräte von der Leitung, nicht aus dem Paket
// (Deckblatt 1530, S17).
//
// ANLASS (1477ah, gemessen 1530c): `handleIncomingFrame` schrieb `env.sender`
// bzw. `ack.sender` — die Kennung, die das Paket über sich BEHAUPTET — über
// `rememberDevice` in `knownDevices`, und zwar vor dem Entschlüsseln. Dieselbe
// Liste liest `loadOwnLinkedDeviceIds`, ein Bein von `isSenderProvenByActorProof`
// (1477). Solange `clusterAllow` noch null ist (Startfenster, vor dem ersten Seed),
// filterte nichts. `fromPeer` — der Peer, für den DIESES Gerät den Paar-Raum
// eingerichtet hat — stand im selben Geltungsbereich und wurde nicht benutzt.
//
// Was dieser Lauf festnagelt: im Fenster `clusterAllow === null` kommt über den
// Raum von AC-P eine FREMDE Kennung weder als Umschlag noch als Ack in
// `knownDevices`, an die Handler, in eine Quittung oder an die Outbox.
// GEGENPROBEN: der ehrliche Umschlag und das ehrliche Ack (Absender = Peer)
// kommen weiter durch, und ein ehrlicher, noch unbekannter Peer wird weiter
// gelernt — sonst wäre „alles verwerfen" genauso grün.
//
// Getrieben wird der echte Code: `handleIncomingFrame` und `rememberDevice`
// werden aus device-sync.ts herausgeschnitten und laufen gegen Stand-ins
// (kein Mesh, kein WebRTC, kein Netz).
//
// Läuft als:  npx tsx tests/device-sync-sender-binding.smoke.mjs

import { cut, drive, parse, findAll, callsTo, ts } from './harness/source-reader.mjs';
import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ok  ${msg}`);
  else { failed++; console.error(`  FEHLER  ${msg}`); }
}

const SYNC = 'src/app/lib/device-sync.ts';
const frame = cut(SYNC, 'handleIncomingFrame');
const open = cut(SYNC, 'openEnvelope');
ok(!!frame.node && !!open.node, 'handleIncomingFrame und openEnvelope stehen in device-sync.ts');
// 2943: P2P discovery from frames is gone — the Registry seed is the only source.
ok(!cut(SYNC, 'rememberDevice').node, '2943: rememberDevice gibt es nicht mehr (Ziel-Liste nur aus der Registry)');

const writes = [];
const outboxRemoved = [];
// 3996e: the core opens envelopes and receipts with the sync key it derived
// from the account secret (`keys`, as `startOnce` sets it). The frames here
// are sealed the way any sender seals them: AES-256-GCM under
// HKDF-SHA-256(secret, salt "aregoland-device-sync-key", info "v1").
const syncKeyOf = (secret) => Buffer.from(hkdfSync('sha256', Buffer.from(secret), Buffer.from('aregoland-device-sync-key'), Buffer.from('v1'), 32));
const seal = (plain, secret = 'K') => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', syncKeyOf(secret), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(plain), 'utf8'), c.final(), c.getAuthTag()]);
  return { iv: iv.toString('base64'), ciphertext: ct.toString('base64') };
};
// 2943: a small stand-in for the local store (replay memory, sealed peers).
const store = new Map();
// 3996b: the replay memory and the sealed peers live in the core's account
// card (part `sync`); the core writes them through the store door, which
// reads this same map.
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.dispatchEvent ??= () => true;
const { queryCard, actCard, CoreCard } = await import('../src/app/lib/core/app-core.ts');
const scope = {
  writeLocal: (k, v) => { writes.push([k, v]); store.set(k, v); return true; },
  readLocal: (k) => (store.has(k) ? store.get(k) : null),
  SEEN_KEY: 'seen', SEALED_PEERS_KEY: 'sealedPeers',
  SEEN_PERSIST_LIMIT: 2000, SEEN_PERSIST_DELAY_MS: 1_500, SEALED_PEERS_LIMIT: 64,
  RECENT_SEND_WINDOW_MS: 5_000,
  KNOWN_DEVICES_KEY: 'known',
  CLUSTER_PROBE_THROTTLE_MS: 60_000,
  removeDeviceSyncOutbox: (id) => outboxRemoved.push(id),
  logDiag() {}, diagShortId: (x) => x,
  clampFutureTimestamps() {}, isSnapshotEvent: () => false,
  getPrevAccountSecret: () => null,
  handleRotationFrame() {},
  syncAsk: (q) => queryCard(CoreCard.Account, { sync: q }),
  syncAct: (a) => actCard(CoreCard.Account, { sync: a }),
};
const handler = frame.node ? drive(frame.text, scope, { name: SYNC }).value : null;
const openEnvelope = open.node ? drive(open.text, scope, { name: SYNC }).value : null;
// 2943: the real methods onto `self` (3996b: the replay memory and the sealed
// peers they ask are the core's, `seenOf` instead of `seenMap`).
const methods = {};
for (const m of ['seenOf', 'rememberSeen', 'flushSeen', 'isSealedPeer', 'noteSealedPeer', 'noteSentTo', 'sentRecently', 'drainOutboxTo']) {
  const c = cut(SYNC, m);
  ok(!!c.node, `2943: ${m} steht in device-sync.ts`);
  if (c.node) methods[m] = drive(c.text, scope, { name: SYNC }).value;
}

function sync(known = ['AC-P'], clusterAllow = null) {
  // A new manager starts the core's run memory again from the store (its constructor).
  scope.syncAct({ op: 'forget' });
  scope.syncAct({ op: 'keys', eudi: 'E', secret: 'K' });
  const self = {
    hasKey: true, ownDeviceId: 'AC-EIGEN',
    seenMemory: null, seenSaveTimer: null, sealedPeers: null, recentlySent: new Map(),
    inflight: new Set(), ...methods,
    knownDevices: new Set(known), clusterAllow,
    received: [], acks: [], meshSyncs: 0,
    openEnvelope,
    syncMeshPeers() { this.meshSyncs++; },
    seedKnownDevices: async () => {},
    decryptFailures: [],
    markInitialSnapshotReceived() {}, noteDecryptSuccess() {}, dropPrevKey() {},
    noteDecryptFailure(id) { this.decryptFailures.push(id); },
    sendAck(ob, to, sealed = true) { this.acks.push([ob, to, sealed]); },
  };
  self.handlers = [(ev, from) => self.received.push(from)];
  return self;
}
let n = 0;
// An envelope of an old (pre-2943) sender: the bare event, no `_bind`;
// `garbage` = a ciphertext no key opens.
const envelope = (sender, ciphertext = 'sealed') =>
  JSON.stringify({ id: `e-${++n}`, ...(ciphertext === 'garbage' ? { iv: 'aXY=', ciphertext } : seal({ type: 'probe' })), sender, ob: `ob-${n}` });
const ack = (sender, from = sender, to = 'AC-EIGEN', secret = 'K') =>
  JSON.stringify({ _dsack2: 1, sender, ...seal({ _ack: { ob: `ob-ack-${++n}`, from, to } }, secret) });
const clearAck = (sender) => JSON.stringify({ _dsack: `ob-ack-${++n}`, sender });
const boundEnvelope = (sender, bind = {}) => {
  const id = `e-${++n}`; const ob = `ob-${n}`;
  const b = { id, sender, ob, ...bind };
  return JSON.stringify({ id, ...seal({ type: 'probe', _bind: { id: b.id, sender: b.sender, ob: b.ob || null } }), sender, ob });
};
const run = async (self, raw, fromPeer) => { try { await handler?.call(self, raw, fromPeer); } catch (err) { failed++; console.error(err); } };

// ── 1. Umschlag mit fremder Kennung über den Raum von AC-P ──────────────────
{
  writes.length = 0;
  const s = sync();
  await run(s, envelope('AC-FREMD'), 'AC-P');
  ok(!s.knownDevices.has('AC-FREMD'), 'Umschlag: die Kennung aus dem Paket landet NICHT in knownDevices (clusterAllow null)');
  ok(writes.length === 0, '… und nichts wird in den Speicher geschrieben, aus dem loadOwnLinkedDeviceIds liest');
  ok(s.received.length === 0, '… der Umschlag erreicht keinen Handler');
  ok(s.acks.length === 0, '… und wird nicht quittiert');
}

// ── 2. Ack mit fremder Kennung über den Raum von AC-P ───────────────────────
{
  writes.length = 0; outboxRemoved.length = 0;
  const s = sync();
  await run(s, ack('AC-FREMD'), 'AC-P');
  ok(!s.knownDevices.has('AC-FREMD'), 'Ack: die Kennung aus dem Paket landet NICHT in knownDevices');
  ok(writes.length === 0, '… kein Schreiben in den Speicher');
  ok(outboxRemoved.length === 0, '… und es löscht keinen Outbox-Eintrag');
}

// ── 3. GEGENPROBE: der ehrliche Umschlag kommt durch ────────────────────────
{
  const s = sync();
  await run(s, envelope('AC-P'), 'AC-P');
  ok(s.received.length === 1 && s.received[0] === 'AC-P', 'Gegenprobe: ehrlicher Umschlag (Absender = Peer) erreicht die Handler');
  ok(s.acks.length === 1 && s.acks[0][1] === 'AC-P', '… und wird an den Peer quittiert');
}

// ── 4. GEGENPROBE: das ehrliche Ack löscht seinen Outbox-Eintrag ────────────
{
  outboxRemoved.length = 0;
  const s = sync();
  await run(s, ack('AC-P'), 'AC-P');
  ok(outboxRemoved.length === 1, 'Gegenprobe: ehrliches Ack löscht den Outbox-Eintrag');
}

// ── 5. 2943: kein Lernen aus Paketen mehr ────────────────────────────────
{
  writes.length = 0;
  const s = sync([]);
  await run(s, envelope('AC-NEU'), 'AC-NEU');
  ok(!s.knownDevices.has('AC-NEU') && writes.length === 0, '2943: ein Umschlag schreibt nichts in knownDevices (nur die Registry tut das)');
}

// ── 5b. 2943: Quittungen sind versiegelt ─────────────────────────────────
{
  store.clear(); outboxRemoved.length = 0;
  const old = sync();
  await run(old, clearAck('AC-P'), 'AC-P');
  ok(outboxRemoved.length === 1, '2943: Klartext-Quittung eines alten Geschwisters (nie versiegelt gesehen) zählt noch');
  await run(old, clearAck('AC-DRITT'), 'AC-P');
  ok(outboxRemoved.length === 1, '… aber nicht mit fremdem Absender');
  outboxRemoved.length = 0;
  const s = sync();
  await run(s, ack('AC-P'), 'AC-P');
  ok(outboxRemoved.length === 1, '2943: versiegelte Quittung zählt — und merkt sich AC-P als versiegelt sprechend');
  outboxRemoved.length = 0;
  await run(s, clearAck('AC-P'), 'AC-P');
  ok(outboxRemoved.length === 0, '2943: danach löscht eine Klartext-Quittung von AC-P nichts mehr (fälschbar)');
  await run(sync(), clearAck('AC-P'), 'AC-P');
  ok(outboxRemoved.length === 0, '… auch nicht nach einem Neustart (die Marke ist gespeichert)');
  const b = sync();
  await run(b, boundEnvelope('AC-Q'), 'AC-Q');
  await run(b, clearAck('AC-Q'), 'AC-Q');
  ok(outboxRemoved.length === 0, '2943: ein gebundener Umschlag markiert den Peer ebenso (keine Klartext-Quittung mehr)');
  await run(s, ack('AC-P', 'AC-P', 'AC-ANDERES'), 'AC-P');
  ok(outboxRemoved.length === 0, '2943: eine versiegelte Quittung an ein anderes Gerät zählt hier nicht');
  await run(s, ack('AC-P', 'AC-DRITT'), 'AC-P');
  ok(outboxRemoved.length === 0, '2943: eine versiegelte Quittung, deren Absender nicht die Leitung ist, zählt nicht');
  await run(s, ack('AC-P', 'AC-P', 'AC-EIGEN', 'FALSCH'), 'AC-P');
  ok(outboxRemoved.length === 0, '2943: eine Quittung ohne den Sync-Schlüssel zählt nicht');
}

// ── 5c. 2943: Klartext-Felder sind an den Inhalt gebunden ─────────────────
{
  const s = sync();
  await run(s, boundEnvelope('AC-P'), 'AC-P');
  ok(s.received.length === 1 && s.acks.length === 1 && s.acks[0][2] === true,
    '2943: gebundener Umschlag kommt durch und wird VERSIEGELT quittiert');
  const t = sync();
  await run(t, boundEnvelope('AC-P', { ob: 'ob-fremd' }), 'AC-P');
  ok(t.received.length === 0 && t.acks.length === 0, '2943: umgehängte Ack-ID (ob) → kein Handler, keine Quittung');
  const u = sync();
  await run(u, envelope('AC-P'), 'AC-P');
  ok(u.acks.length === 1 && u.acks[0][2] === false, '2943: Umschlag eines alten Senders (ohne Bindung) bekommt die Klartext-Quittung, die er lesen kann');
  // Replay of an opened id under another ob: no receipt for the foreign ob.
  const v = sync();
  const first = boundEnvelope('AC-P');
  await run(v, first, 'AC-P');
  const moved = JSON.parse(first); moved.ob = 'ob-anderer-eintrag';
  await run(v, JSON.stringify(moved), 'AC-P');
  ok(v.acks.length === 1, '2943: Wiederholung derselben id mit fremder ob bekommt keine Quittung');
  await run(v, first, 'AC-P');
  ok(v.acks.length === 2 && v.acks[1][0] === JSON.parse(first).ob, '… die echte Wiederholung schon');
}

// ── 5d. 2943: derselbe Umschlag zweimal gleichzeitig → einmal geöffnet ────
{
  const s = sync();
  const e = boundEnvelope('AC-P');
  await Promise.all([run(s, e, 'AC-P'), run(s, e, 'AC-P')]);
  ok(s.received.length === 1, '2943: parallel doppelt eingetroffen → genau einmal an die Handler');
}

// ── 5e. 2943: replay after a restart ─────────────────────────────────────
{
  store.clear();
  const s = sync();
  const e = boundEnvelope('AC-P');
  await run(s, e, 'AC-P');
  ok(s.received.length === 1, '2943: Umschlag geöffnet');
  s.flushSeen();
  ok(store.has('aregoland_device_sync_seen'), '… und die Id ist gespeichert');
  const after = sync(); // fresh manager = app restart
  await run(after, e, 'AC-P');
  ok(after.received.length === 0, '2943: dieselbe Id nach dem Neustart erreicht keinen Handler');
  ok(after.acks.length === 1 && after.acks[0][2] === true, '… wird aber (versiegelt) quittiert, damit der Sender aufhört');
  const big = sync();
  for (let i = 0; i < 2100; i++) big.rememberSeen(`x-${i}`, null, true);
  big.flushSeen();
  const rows = JSON.parse(store.get('aregoland_device_sync_seen'));
  ok(rows.length === 2000 && rows[0][0] === 'x-100', `2943: gespeichert werden nur die letzten 2000 (${rows.length})`);
  if (big.seenSaveTimer) clearTimeout(big.seenSaveTimer);
}

// ── 5f. 2943: the outbox drain skips what was just sent to that peer ────────
{
  const sent = [];
  const s = sync();
  s.mesh = { sendTo: (peer, raw) => { sent.push([peer, raw]); return true; } };
  s.encodeEnvelope = async (_ev, id) => `env:${id}`;
  scope.loadDeviceSyncOutbox = () => [{ id: 'ob-1', event: {} }, { id: 'ob-2', event: {} }];
  s.noteSentTo('AC-P', 'ob-1'); // the live broadcast carried ob-1 to AC-P
  s.drainOutboxTo('AC-P');
  await new Promise((r) => setTimeout(r, 0));
  ok(sent.length === 1 && sent[0][1] === 'env:ob-2', '2943: Drain an AC-P schickt nur ob-2 (ob-1 ging eben live raus)');
  s.drainOutboxTo('AC-Q');
  await new Promise((r) => setTimeout(r, 0));
  ok(sent.length === 3, '… an einen anderen Peer gehen beide');
  s.recentlySent.get('AC-P').set('ob-1', Date.now() - 6_000);
  s.recentlySent.get('AC-P').set('ob-2', Date.now() - 6_000);
  s.drainOutboxTo('AC-P');
  await new Promise((r) => setTimeout(r, 0));
  ok(sent.length === 5, '… und nach dem Zeitfenster wieder beide');
}

// ── 6. Unentschlüsselbarer Umschlag mit fremder Kennung (1530l) ────────────
// Liegt der Riegel erst hinter dem Entschlüsseln, schreibt der Fehlschlag-Zweig
// die BEHAUPTETE Kennung in die Abgleich-Ausfall-Liste (`noteDecryptFailure`,
// persistiert, zeigt einen Hinweis) — dieselbe S17-Form in einem zweiten Speicher.
{
  const s = sync();
  await run(s, envelope('AC-FREMD', 'garbage'), 'AC-P');
  ok(s.decryptFailures.length === 0, 'unentschlüsselbarer Umschlag mit fremder Kennung: kein Eintrag in der Abgleich-Ausfall-Liste');
  const h = sync();
  await run(h, envelope('AC-P', 'garbage'), 'AC-P');
  ok(h.decryptFailures.length === 1 && h.decryptFailures[0] === 'AC-P', 'Gegenprobe: ehrlicher unentschlüsselbarer Umschlag wird weiter gezählt');
}

// ── 7. Die Bindung gilt auch für gelistete Kennungen (1530l) ──────────────
// Ein Riegel nur für NICHT gelistete Kennungen ließe ein Geschwister als ein
// anderes Geschwister an die Handler.
{
  outboxRemoved.length = 0;
  const s = sync(['AC-P', 'AC-FREMD'], new Set(['AC-P', 'AC-FREMD']));
  await run(s, envelope('AC-FREMD'), 'AC-P');
  ok(s.received.length === 0 && s.acks.length === 0, 'gelistete fremde Kennung über den Raum von AC-P: kein Handler, keine Quittung');
  await run(s, ack('AC-FREMD'), 'AC-P');
  ok(outboxRemoved.length === 0, '… und ihr Ack löscht keinen Outbox-Eintrag');
}

// ── 8. Verdrahtung: `fromPeer` ist die Leitung, nicht das Paket (1530l) ────
// Die ganze Zusage hängt daran, dass `fromPeer` `link.peerId` ist. Gelesen über
// den TypeScript-Parser, nicht über Text.
{
  const src = parse(SYNC);
  const wires = findAll(src, (x) => ts.isPropertyAssignment(x) && x.name.getText() === 'onFrame');
  const fwd = wires.filter((w) => {
    const f = w.initializer;
    if (!ts.isArrowFunction(f) || f.parameters.length !== 2) return false;
    const second = f.parameters[1].name.getText();
    const calls = callsTo(f, 'handleIncomingFrame');
    const assigns = findAll(f, (x) => ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken && x.left.getText() === second);
    // 1530o: a second binding of the same name inside the arrow (`const fromPeer =
    // …` in a block, a nested parameter) shadows the parameter while the argument
    // TEXT still reads `fromPeer` — refused outright.
    const shadows = findAll(f.body, (x) => ts.isIdentifier(x) && x.text === second && x.parent
      && (ts.isVariableDeclaration(x.parent) || ts.isParameter(x.parent) || ts.isBindingElement(x.parent)
        || ts.isFunctionDeclaration(x.parent) || ts.isClassDeclaration(x.parent)) && x.parent.name === x);
    return calls.length === 1 && calls[0].arguments[1]?.getText() === second && assigns.length === 0 && shadows.length === 0;
  });
  ok(wires.length === 1 && fwd.length === 1, 'device-sync.ts: onFrame reicht sein zweites Argument unverändert an handleIncomingFrame');
  const mesh = parse('src/app/lib/device-sync-mesh.ts');
  const deliveries = findAll(mesh, (x) => ts.isCallExpression(x) && x.expression.getText().replace(/\s+/g, '') === 'this.cb.onFrame');
  ok(deliveries.length >= 1 && deliveries.every((c) => c.arguments[1]?.getText() === 'link.peerId'),
     `device-sync-mesh.ts: jede Zustellung (${deliveries.length}) nennt link.peerId als Absender`);
  // 1530o: … and `link.peerId` is not relabelled after the link is made. The link
  // is created as an object literal (`peerId,`), which is no assignment; any
  // `x.peerId = …` / `x.peerId ??= …` could set it from a frame's claimed sender.
  const relabels = findAll(mesh, (x) => ts.isBinaryExpression(x)
    && x.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && x.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    && ts.isPropertyAccessExpression(x.left) && x.left.name.text === 'peerId');
  ok(relabels.length === 0, `device-sync-mesh.ts: keine Zuweisung an .peerId nach dem Anlegen (${relabels.length})`);
  // 1530o: `cb.onFrame` only ever as the callee of a call — an alias
  // (`const deliver = this.cb.onFrame`) would escape the delivery check above.
  const onFrameRefs = findAll(mesh, (x) => ts.isPropertyAccessExpression(x) && x.name.text === 'onFrame' && /\bcb$/.test(x.expression.getText()));
  const loose = onFrameRefs.filter((x) => !(ts.isCallExpression(x.parent) && x.parent.expression === x));
  const destructured = findAll(mesh, (x) => ts.isBindingElement(x) && (x.propertyName ?? x.name).getText() === 'onFrame');
  ok(onFrameRefs.length === deliveries.length && loose.length === 0 && destructured.length === 0,
     `device-sync-mesh.ts: cb.onFrame steht nur als Aufruf da (${loose.length + destructured.length} lose)`);
}

console.log(failed ? `\n${failed} Prüfung(en) rot.` : '\nAlle Prüfungen grün.');
process.exit(failed ? 1 : 0);
