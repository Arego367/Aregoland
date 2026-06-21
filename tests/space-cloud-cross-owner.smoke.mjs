// Aufgabe 548l — Smoke-Test für die client-direkte Cross-Owner-Zustellung
// (Patienten-Kopie Haus → eigene Wolke des Mitglieds, Option A). Der A6b-
// Server-Abbau (524cs) hat /space-cloud-file/cross-owner/upload-urls + /commit
// entfernt; die Kopie reist jetzt P2P über den Haus-Sync-Envelope (Angebot →
// Annahme → Chunks → Bestätigung) und landet in der EIGENEN Wolke des Mitglieds.
//
// Der echte Modul-Code (`cross-owner-delivery.ts`) hängt an localStorage,
// crypto.subtle, der libsignal-Haus-Sync und der eigenen Wolke — in Node nicht
// nachstellbar. Dieser Test bildet (wie die anderen Wolke-Smokes) die NEUE reine
// Logik eigenständig nach und prüft:
//
//   1) Chunking: Bytes → Chunks (256 KB) → wieder zusammengesetzt = identisch.
//   2) Outbox-Reducer: enqueue → 'pending'; ack → entfernt; reject/no_cloud →
//      Status 'no_cloud' (bleibt in der Outbox); offline → bleibt 'pending'.
//   3) Empfänger-Entscheid: keine eigene Wolke → reject('no_cloud'); mit Wolke →
//      accept; danach Datei mit Herkunfts-Markern (source_space_id) im Index.
//
// Lauf:  node tests/space-cloud-cross-owner.smoke.mjs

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

// ── 1) Chunking (Nachbau encodeBase64/decodeBase64 + CHUNK_SIZE-Split) ────────
const CHUNK_SIZE = 256 * 1024;
const encodeBase64 = (bytes) => Buffer.from(bytes).toString('base64');
const decodeBase64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

function chunkAndReassemble(bytes) {
  const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_SIZE));
  const wire = [];
  for (let seq = 0; seq < totalChunks; seq++) {
    const start = seq * CHUNK_SIZE;
    const slice = bytes.subarray(start, Math.min(start + CHUNK_SIZE, bytes.length));
    wire.push({ seq, data: encodeBase64(slice), last: seq === totalChunks - 1 });
  }
  // Empfänger: nach seq sammeln, erst bei 'last' + vollständig zusammensetzen.
  const chunks = new Map();
  let lastSeq = null;
  for (const m of wire) { chunks.set(m.seq, decodeBase64(m.data)); if (m.last) lastSeq = m.seq; }
  if (lastSeq == null || chunks.size !== lastSeq + 1) return null; // unvollständig
  let total = 0;
  for (let i = 0; i <= lastSeq; i++) total += chunks.get(i).length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i <= lastSeq; i++) { const c = chunks.get(i); out.set(c, pos); pos += c.length; }
  return { out, totalChunks };
}

const small = new Uint8Array([1, 2, 3, 4, 5]);
const r1 = chunkAndReassemble(small);
expect('1a kleine Datei: 1 Chunk', r1.totalChunks, 1);
expect('1b kleine Datei: identisch', Array.from(r1.out), Array.from(small));

const big = new Uint8Array(CHUNK_SIZE * 2 + 777);
for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
const r2 = chunkAndReassemble(big);
expect('1c große Datei: 3 Chunks', r2.totalChunks, 3);
expect('1d große Datei: Länge', r2.out.length, big.length);
expect('1e große Datei: byte-genau identisch',
  Buffer.from(r2.out).equals(Buffer.from(big)), true);

// ── 2) Outbox-Reducer (Nachbau upsert/remove/setStatus) ──────────────────────
function makeOutbox() { return []; }
function upsert(box, item) { return [...box.filter((i) => i.deliveryId !== item.deliveryId), item]; }
function remove(box, id) { return box.filter((i) => i.deliveryId !== id); }
function setStatus(box, id, status) { return box.map((i) => (i.deliveryId === id ? { ...i, status } : i)); }

// Sender-Outcome je nach Empfänger-Antwort (Nachbau attemptDelivery-Auswertung).
function applyOutcome(box, id, reply) {
  if (!reply) return { box, result: 'queued_offline' };                   // offline
  if (reply.op === 'reject' && reply.reason === 'no_cloud') return { box: setStatus(box, id, 'no_cloud'), result: 'no_cloud' };
  if (reply.op === 'reject') return { box, result: 'queued_offline' };    // transient
  if (reply.op === 'ack') return { box: remove(box, id), result: 'sent' };
  return { box, result: 'queued_offline' };
}

let box = makeOutbox();
box = upsert(box, { deliveryId: 'd1', recipientDeviceId: 'm1', status: 'pending' });
expect('2a enqueue → pending', box.map((i) => [i.deliveryId, i.status]), [['d1', 'pending']]);

let s = applyOutcome(box, 'd1', null); box = s.box;
expect('2b offline → bleibt pending', [s.result, box.length], ['queued_offline', 1]);

s = applyOutcome(box, 'd1', { op: 'reject', reason: 'no_cloud' }); box = s.box;
expect('2c reject no_cloud → Status no_cloud, bleibt in Outbox',
  [s.result, box[0].status, box.length], ['no_cloud', 'no_cloud', 1]);

s = applyOutcome(box, 'd1', { op: 'ack' }); box = s.box;
expect('2d ack → aus Outbox entfernt', [s.result, box.length], ['sent', 0]);

// Doppel-Sendung verhindern: zweiter enqueue mit gleicher deliveryId überschreibt.
box = upsert(makeOutbox(), { deliveryId: 'd2', recipientDeviceId: 'm2', status: 'pending' });
box = upsert(box, { deliveryId: 'd2', recipientDeviceId: 'm2', status: 'pending' });
expect('2e enqueue idempotent pro deliveryId', box.length, 1);

// ── 3) Empfänger-Entscheid (Nachbau offer-Handler) ───────────────────────────
function onOffer(hasOwnCloud) {
  return hasOwnCloud ? { op: 'accept' } : { op: 'reject', reason: 'no_cloud' };
}
expect('3a Empfänger ohne eigene Wolke → reject no_cloud',
  onOffer(false), { op: 'reject', reason: 'no_cloud' });
expect('3b Empfänger mit eigener Wolke → accept', onOffer(true), { op: 'accept' });

// Empfänger legt die Kopie mit Herkunfts-Markern ab (Nachbau
// storeIncomingCrossOwnerFile → CloudFile-Felder).
function storeIncoming(owner, args) {
  return {
    owner_device_id: owner,
    name: args.name,
    source_space_id: args.sourceSpaceId,        // Marker: Cross-Owner-Kopie
    source_space_file_id: args.sourceSpaceFileId,
    source_space_name: args.sourceSpaceName || null,
    received_at: '2026-06-21T00:00:00.000Z',
  };
}
const stored = storeIncoming('m1', {
  name: 'Befund.pdf', mimeType: 'application/pdf',
  sourceSpaceId: 'space-7', sourceSpaceFileId: 'xown-abc', sourceSpaceName: 'Arztpraxis Süd',
});
expect('3c abgelegte Kopie trägt source_space_id (eigene Wolke des Mitglieds)',
  [stored.owner_device_id, stored.source_space_id, stored.source_space_name, !!stored.received_at],
  ['m1', 'space-7', 'Arztpraxis Süd', true]);

// ── 4) Idempotenter Empfang (Befund 1: verlorenes ack → kein Duplikat) ───────
// Re-Angebot einer bereits abgelegten deliveryId → sofort ack, KEIN zweites
// Speichern. Nachbau der isReceived-Logik im offer-Handler.
function receive(state, deliveryId) {
  if (state.received.includes(deliveryId)) return { op: 'ack', storedCount: state.stored }; // schon da
  state.stored += 1;
  state.received.push(deliveryId);
  return { op: 'ack', storedCount: state.stored };
}
const rstate = { received: [], stored: 0 };
const first = receive(rstate, 'd9');
expect('4a erste Zustellung legt ab', [first.op, first.storedCount], ['ack', 1]);
const again = receive(rstate, 'd9');   // ack ging verloren → Sender bietet erneut an
expect('4b Re-Angebot → ack OHNE zweites Ablegen', [again.op, again.storedCount], ['ack', 1]);
const other = receive(rstate, 'd10');
expect('4c andere deliveryId legt normal ab', other.storedCount, 2);

if (failed) { console.error('\nSMOKE FEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Cross-Owner-Smoke-Checks bestanden.');
