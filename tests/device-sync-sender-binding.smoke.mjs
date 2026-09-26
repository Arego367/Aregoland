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

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ok  ${msg}`);
  else { failed++; console.error(`  FEHLER  ${msg}`); }
}

const SYNC = 'src/app/lib/device-sync.ts';
const frame = cut(SYNC, 'handleIncomingFrame');
const remember = cut(SYNC, 'rememberDevice');
ok(!!frame.node && !!remember.node, 'handleIncomingFrame und rememberDevice stehen in device-sync.ts');

const KEY = { key: 'K' };
const writes = [];
const outboxRemoved = [];
const decryptEvent = async (key, _iv, ciphertext) => (ciphertext === `sealed:${key?.key}` ? { type: 'probe' } : null);
const scope = {
  decryptEvent,
  writeLocal: (k, v) => writes.push([k, v]),
  KNOWN_DEVICES_KEY: 'known',
  CLUSTER_PROBE_THROTTLE_MS: 60_000,
  removeDeviceSyncOutbox: (id) => outboxRemoved.push(id),
  logDiag() {}, diagShortId: (x) => x,
  clampFutureTimestamps() {}, isSnapshotEvent: () => false,
  getPrevAccountSecret: () => null,
  handleRotationFrame() {},
  SEEN_LIMIT: 1000,
};
const handler = frame.node ? drive(frame.text, scope, { name: SYNC }).value : null;
const rememberDevice = remember.node ? drive(remember.text, scope, { name: SYNC }).value : null;

function sync(known = ['AC-P'], clusterAllow = null) {
  const self = {
    key: KEY, prevKey: null, ownDeviceId: 'AC-EIGEN', seen: new Set(),
    knownDevices: new Set(known), clusterAllow, clusterProbeAt: new Map(),
    received: [], acks: [], meshSyncs: 0,
    rememberDevice,
    syncMeshPeers() { this.meshSyncs++; },
    seedKnownDevices: async () => {},
    decryptFailures: [],
    markInitialSnapshotReceived() {}, noteDecryptSuccess() {}, dropPrevKey() {},
    noteDecryptFailure(id) { this.decryptFailures.push(id); },
    sendAck(ob, to) { this.acks.push([ob, to]); },
  };
  self.handlers = [(ev, from) => self.received.push(from)];
  return self;
}
let n = 0;
const envelope = (sender, ciphertext = 'sealed:K') => JSON.stringify({ id: `e-${++n}`, iv: 'iv', ciphertext, sender, ob: `ob-${n}` });
const ack = (sender) => JSON.stringify({ _dsack: `ob-ack-${++n}`, sender });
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

// ── 5. GEGENPROBE: ein ehrlicher, noch unbekannter Peer wird weiter gelernt ─
{
  writes.length = 0;
  const s = sync([]);
  await run(s, envelope('AC-NEU'), 'AC-NEU');
  ok(s.knownDevices.has('AC-NEU') && writes.length === 1, 'Gegenprobe: der Peer selbst wird im Fenster weiter gelernt');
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
