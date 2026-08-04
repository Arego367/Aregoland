// Aufgabe 958c — Smoke-Test für den Gerät→eigener-PC-Weg der PC-Wolke
// (`src/app/lib/desktop-cloud-relay.ts`). Der echte Modul-Code hängt am
// Geräte-Kanal (WebRTC-Mesh + Konto-Krypto) und an localStorage — in Node nicht
// nachstellbar. Dieser Test bildet (wie `space-cloud-relay.smoke.mjs`, dessen
// Muster der Weg spiegelt) die reine Logik 1:1 nach:
//
//   1) Stück-Planung + Zusammensetzen nach `seq` — auch wenn die Stücke in
//      falscher Reihenfolge ankommen, mit Lücke, und bei der leeren Datei.
//   2) Gewinner-Auswahl: die ERSTE Zusage gewinnt, alle anderen bekommen ein
//      `cancel`; sagt nur „unsupported" oder gar nichts zurück, ist der PC nicht
//      erreichbar → Offline-Fehler (KEIN Server-Puffer).
//   3) Das Tor auf der PC-Seite: zugesagt wird NUR, wenn dieser PC den Ordner
//      wirklich hält (Geräte-Bindung). Ein zweiter PC desselben Kontos lehnt ab —
//      sonst schriebe er in seinen eigenen Ordner und die Dateien lägen verstreut.
//   4) Fremde Absender werden ignoriert; nach der Zusage zählt nur der Gewinner.
//   5) base64-Roundtrip und die Kopplung der Stückgröße an das Frame-Limit der
//      Geräte-Mesh (verschlüsselt + base64 muss unter 48 000 Zeichen bleiben).
//
// Lauf:  node tests/desktop-cloud-relay.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const CHUNK_SIZE = 4; // klein für den Test (Modul: 24 000)

// ── 1) Stück-Planung + Zusammensetzen ────────────────────────────────────────

function planChunks(total) {
  const out = [];
  let seq = 0;
  for (let off = 0; off < total || seq === 0; off += CHUNK_SIZE) {
    const last = off + CHUNK_SIZE >= total;
    out.push({ seq: seq++, start: off, end: Math.min(off + CHUNK_SIZE, total), last });
    if (last) break;
  }
  return out;
}

expect('10 Bytes → 3 Stücke, letztes markiert',
  planChunks(10).map((c) => [c.start, c.end, c.last]), [[0, 4, false], [4, 8, false], [8, 10, true]]);
expect('genau eine Stückgröße → ein Stück', planChunks(4).map((c) => [c.start, c.end, c.last]), [[0, 4, true]]);
expect('leere Datei → EIN leeres Stück (sonst wartet die Gegenseite ewig)',
  planChunks(0).map((c) => [c.start, c.end, c.last]), [[0, 0, true]]);

/** Spiegel der Sammel-Logik im Dispatcher: fertig, sobald alle 0..lastSeq da sind. */
function assemble(received) {
  const chunks = new Map();
  let lastSeq = null;
  for (const { seq, data, last } of received) {
    chunks.set(seq, data);
    if (last) lastSeq = seq;
    if (lastSeq != null && chunks.size === lastSeq + 1) {
      let out = '';
      for (let i = 0; i <= lastSeq; i++) out += chunks.get(i);
      return out;
    }
  }
  return null; // unvollständig
}

expect('Reihenfolge egal', assemble([
  { seq: 2, data: 'CD', last: true }, { seq: 0, data: 'AB', last: false }, { seq: 1, data: 'xy', last: false },
]), 'ABxyCD');
expect('Lücke → unvollständig, nichts wird ausgeliefert', assemble([
  { seq: 0, data: 'AB', last: false }, { seq: 2, data: 'CD', last: true },
]), null);
expect('leeres Stück ergibt die leere Datei', assemble([{ seq: 0, data: '', last: true }]), '');

// ── 2) Gewinner-Auswahl in der Angebots-Phase ────────────────────────────────

/**
 * Spiegel von `askOwnDevices`: die erste `accept`-Antwort gewinnt, alle anderen
 * Geräte bekommen ein `cancel`. Ohne Zusage → Offline.
 */
function pickWinner(devices, answers) {
  const cancelled = [];
  let winner = null;
  for (const { from, op } of answers) {
    if (winner) continue;
    if (op !== 'accept') continue;
    winner = from;
    for (const d of devices) if (d !== from) cancelled.push(d);
  }
  return { winner, cancelled, offline: winner === null };
}

const DEVICES = ['pc1', 'pc2', 'handy2'];
expect('erste Zusage gewinnt, Rest wird abgeräumt',
  pickWinner(DEVICES, [
    { from: 'pc2', op: 'reject' }, { from: 'pc1', op: 'accept' }, { from: 'handy2', op: 'accept' },
  ]),
  { winner: 'pc1', cancelled: ['pc2', 'handy2'], offline: false });
expect('nur Absagen → PC nicht erreichbar',
  pickWinner(DEVICES, [{ from: 'pc1', op: 'reject' }, { from: 'pc2', op: 'reject' }]),
  { winner: null, cancelled: [], offline: true });
expect('keine Antwort → PC nicht erreichbar',
  pickWinner(DEVICES, []), { winner: null, cancelled: [], offline: true });
expect('kein anderes Gerät verknüpft → sofort offline (kein Warten)',
  pickWinner([], []), { winner: null, cancelled: [], offline: true });

// ── 3) Das Tor auf der PC-Seite (Geräte-Bindung) ─────────────────────────────

/** Spiegel von `localDesktopAdapter` + `acceptIfMine`. */
function answerOffer(myDeviceId, chainSlots, folderId) {
  const slot = chainSlots.find((s) => s.folderId === folderId && s.provider === 'aregoland-desktop');
  if (!slot) return { op: 'reject', reason: 'unsupported' };
  const bound = slot.config?.desktop_device_id ?? null;
  // Ohne Bindung (Altbestand) gilt der Eintrag als eigener.
  if (bound !== null && bound !== myDeviceId) return { op: 'reject', reason: 'unsupported' };
  return { op: 'accept' };
}

const CHAIN = [{ folderId: 'f1', provider: 'aregoland-desktop', config: { desktop_device_id: 'pc1' } }];
expect('der gebundene PC sagt zu', answerOffer('pc1', CHAIN, 'f1'), { op: 'accept' });
expect('ein zweiter PC lehnt ab', answerOffer('pc2', CHAIN, 'f1').reason, 'unsupported');
expect('unbekannter Ordner → Absage', answerOffer('pc1', CHAIN, 'f-fremd').reason, 'unsupported');
expect('Altbestand ohne Bindung → zusagen',
  answerOffer('pc9', [{ folderId: 'f1', provider: 'aregoland-desktop', config: {} }], 'f1'), { op: 'accept' });
expect('anderer Anbieter am selben Ordner → nicht zuständig',
  answerOffer('pc1', [{ folderId: 'f1', provider: 'custom-s3', config: {} }], 'f1').reason, 'unsupported');

// ── 4) Absender-Regeln im Dispatcher ─────────────────────────────────────────

/** Spiegel: eigene Nachrichten ignorieren; nach der Zusage zählt nur der Gewinner. */
function accepts(msgFrom, { me, winner }) {
  if (!msgFrom || msgFrom === me) return false;
  if (winner && msgFrom !== winner) return false;
  return true;
}

expect('eigene Nachricht wird ignoriert', accepts('me', { me: 'me', winner: null }), false);
expect('vor der Zusage darf jedes eigene Gerät antworten', accepts('pc2', { me: 'me', winner: null }), true);
expect('nach der Zusage zählt nur der Gewinner', accepts('pc2', { me: 'me', winner: 'pc1' }), false);
expect('der Gewinner wird angenommen', accepts('pc1', { me: 'me', winner: 'pc1' }), true);

// ── 5) base64 + Kopplung an das Frame-Limit der Geräte-Mesh ──────────────────

const toB64 = (bytes) => Buffer.from(bytes).toString('base64');
const fromB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const probe = new Uint8Array([0, 1, 250, 255, 128, 64]);
expect('base64 hin und zurück', Array.from(fromB64(toB64(probe))), Array.from(probe));

// Ein Stück reist verschlüsselt + base64-kodiert durch die Geräte-Mesh und muss
// unter deren Frame-Limit bleiben, sonst zerlegt sie es noch einmal selbst.
const MODULE_CHUNK = 24_000;      // desktop-cloud-relay.ts
const MESH_FRAME_LIMIT = 48_000;  // device-sync-mesh.ts
const worstCase = Math.ceil(MODULE_CHUNK * 4 / 3) /* base64 */ + 512 /* Envelope + Felder */;
expect('Stückgröße passt in einen Mesh-Frame', worstCase < MESH_FRAME_LIMIT, true);

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle PC-Wolke-Relay-Smokes grün.');
