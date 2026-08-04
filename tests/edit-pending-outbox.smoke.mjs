// Verhaltens-Smoke für die Bearbeiten-Outbox (937).
//
// HINTERGRUND. Der neue Text einer bearbeiteten Nachricht geht als Einweg-Ruf
// (`msg_edit`) über den DataChannel. Bis 937 wertete der Aufrufer den Rückgabe-
// wert von `sendEdit` gar nicht aus: ging der Ruf nicht raus (Gegenseite offline
// ODER — ab dem fail-closed-Riegel — Leitung noch ungeprüft), war die Korrektur
// ERSATZLOS weg und die Gegenseite behielt für immer den alten Text. Seit 937
// wartet sie lokal (edit-pending.ts, kein Server-Puffer) und geht beim nächsten
// Verbinden nach (flushPendingEdit in use-p2p-handlers.ts).
//
// Was dieser Lauf festhält:
//   1. Auf toter/ungeprüfter Leitung wartet die Korrektur lokal (kein Verlust).
//   2. Ein Flush auf derselben toten Leitung ändert nichts (sie bleibt liegen).
//   3. Steht die Leitung, geht sie mit dem NEUESTEN Text raus und ist weg.
//   4. Mehrfaches Bearbeiten stapelt sich nicht — ein Eintrag je Nachricht.
//   5. Löschen der Nachricht räumt die wartende Korrektur mit weg.
//   6. Wächter gegen Drift: der echte Aufrufer (App.tsx) wertet den Rückgabewert
//      aus und legt bei `false` ab; der echte Flush sendet und räumt bei Erfolg.
//
// `editMessage`/`flushOnce` spiegeln sendP2PEdit (App.tsx) und flushPendingEdit
// (use-p2p-handlers.ts) — werden die geändert, gehören diese Helfer mitgeändert.
//
// Gegenprobe vor dem Eintragen (jedes Mal rot): `addEditPending` aus dem
// `!sent`-Zweig von sendP2PEdit entfernt → Wächter rot; `removeEditPending` aus
// flushPendingEdit entfernt → Wächter rot; im Nachbau das Ersetzen nach msgId
// (Filter in addEditPending) durch ein blankes push ersetzt → Prüfung 4 rot.
//
// Läuft als:  npx tsx tests/edit-pending-outbox.smoke.mjs

import { readFileSync } from 'fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { loadEditPending, addEditPending, removeEditPending, clearEditPending } =
  await import('../src/app/lib/edit-pending.ts');

const ROOM = 'devA:devB';

/** Leitung: `up: false` = tot ODER ungeprüft (fail-closed) → sendEdit liefert false. */
function makeManager(line) {
  return {
    calls: [],
    async sendEdit(roomId, msgId, text) {
      this.calls.push({ roomId, msgId, text });
      return line.up;
    },
  };
}

/** Spiegelt sendP2PEdit (App.tsx). */
async function editMessage(manager, msgId, newText) {
  const sent = await manager.sendEdit(ROOM, msgId, newText);
  if (!sent) addEditPending(ROOM, msgId, newText);
  return sent;
}

/** Spiegelt flushPendingEdit (use-p2p-handlers.ts). */
async function flushOnce(manager) {
  for (const item of loadEditPending(ROOM)) {
    const sent = await manager.sendEdit(ROOM, item.msgId, item.text);
    if (sent) removeEditPending(ROOM, item.msgId);
    else break;
  }
}

// 1) Leitung tot/ungeprüft: die Korrektur wartet lokal.
const line = { up: false };
const manager = makeManager(line);
const sent = await editMessage(manager, 'm-1', 'Wir treffen uns um 15 Uhr');
ok(sent === false, 'auf toter/ungeprüfter Leitung geht die Korrektur NICHT raus');

const queued = loadEditPending(ROOM);
ok(queued.length === 1 && queued[0].msgId === 'm-1' && queued[0].text === 'Wir treffen uns um 15 Uhr',
  'sie wartet in der Bearbeiten-Outbox (kein stiller Verlust)');
ok(store.has('aregoland_edit_pending_' + ROOM),
  'sie liegt lokal auf dem Gerät (eigener room-gekeyter Topf, kein Server-Puffer)');

// 2) Flush auf derselben toten Leitung ändert nichts.
await flushOnce(manager);
ok(loadEditPending(ROOM).length === 1, 'ein Flush vor dem Verbinden lässt sie liegen');

// 4) Mehrfaches Bearbeiten: nur der neueste Text, ein Eintrag.
await editMessage(manager, 'm-1', 'Doch erst um 16 Uhr');
const after = loadEditPending(ROOM);
ok(after.length === 1 && after[0].text === 'Doch erst um 16 Uhr',
  'mehrfaches Bearbeiten ersetzt den Eintrag (nur der neueste Text, keine Zwischenstände)');

// 3) Leitung steht: die Korrektur geht mit dem neuesten Text raus und ist weg.
line.up = true;
manager.calls.length = 0;
await flushOnce(manager);
ok(manager.calls.length === 1 && manager.calls[0].msgId === 'm-1'
  && manager.calls[0].text === 'Doch erst um 16 Uhr',
  'nach dem Verbinden geht der NEUESTE Text nach');
ok(loadEditPending(ROOM).length === 0, 'zugestellt = aus der Outbox');

manager.calls.length = 0;
await flushOnce(manager);
ok(manager.calls.length === 0, 'ein zweiter Flush schickt nichts erneut');

// Reihenfolge: bricht eine Korrektur ab, bleibt der Rest liegen (break-on-fail).
line.up = false;
await editMessage(manager, 'm-2', 'zwei');
await editMessage(manager, 'm-3', 'drei');
ok(loadEditPending(ROOM).length === 2, 'mehrere Nachrichten warten nebeneinander');
manager.calls.length = 0;
await flushOnce(manager);
ok(manager.calls.length === 1 && loadEditPending(ROOM).length === 2,
  'bricht die erste ab, bleibt der Rest in der Outbox (Reihenfolge gewahrt)');

// 5) Löschen der Nachricht räumt ihre wartende Korrektur mit weg.
removeEditPending(ROOM, 'm-2');
const rest = loadEditPending(ROOM);
ok(rest.length === 1 && rest[0].msgId === 'm-3',
  'das Löschen einer Nachricht räumt genau ihre Korrektur (nicht die der anderen)');
clearEditPending(ROOM);
ok(loadEditPending(ROOM).length === 0 && !store.has('aregoland_edit_pending_' + ROOM),
  'Chatverlauf gelöscht → der ganze Topf ist weg (kein leerer Schlüssel bleibt liegen)');

// ── Wächter: der echte Code tut, was der Nachbau oben spiegelt ───────────────

const APP_SRC = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
const sendEditFn = APP_SRC.slice(
  APP_SRC.indexOf('const sendP2PEdit'),
  APP_SRC.indexOf('const sendP2PDelete'),
);
ok(/const sent = await manager\.sendEdit\(/.test(sendEditFn) && /if \(!sent\) addEditPending\(/.test(sendEditFn),
  'sendP2PEdit wertet den Rückgabewert aus und legt bei `false` in die Outbox');

const deleteFn = APP_SRC.slice(
  APP_SRC.indexOf('const sendP2PDelete'),
  APP_SRC.indexOf('const sendP2PChatClear'),
);
ok(/removeEditPending\(t\.roomId, msgId\)/.test(deleteFn),
  'sendP2PDelete räumt eine wartende Korrektur der gelöschten Nachricht mit weg');

const FLUSH_SRC = readFileSync(new URL('../src/app/hooks/use-p2p-handlers.ts', import.meta.url), 'utf8');
const flushFn = FLUSH_SRC.slice(
  FLUSH_SRC.indexOf('async function flushPendingEdit'),
  FLUSH_SRC.indexOf('// Buchungs-Outbox'),
);
ok(/await manager\.sendEdit\(roomId, item\.msgId, item\.text\)/.test(flushFn)
  && /if \(ok\) removeEditPending\(roomId, item\.msgId\)/.test(flushFn)
  && /else break;/.test(flushFn),
  'flushPendingEdit schickt jede wartende Korrektur und räumt sie bei Erfolg');
ok(/\.then\(\(\) => flushPendingEdit\(roomId\)\)/.test(FLUSH_SRC),
  'der Flush hängt HINTER dem Text-Flush (eine Korrektur vor ihrer Nachricht liefe ins Leere)');

const CHATS_SRC = readFileSync(new URL('../src/app/lib/chats.ts', import.meta.url), 'utf8');
ok(/'aregoland_edit_pending_',/.test(CHATS_SRC),
  'der Topf steht in ROOM_PENDING_PREFIXES (sonst bekäme er nie einen Reconnect-Anstoß)');
ok(/clearEditPending\(roomId\);/.test(CHATS_SRC),
  'clearChatLocal räumt die Bearbeiten-Outbox mit');

console.log(failed === 0 ? '\nAlle Prüfungen grün.' : `\n${failed} Prüfung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
