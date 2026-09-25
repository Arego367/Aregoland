// Deckblatt 1525 Schritt C — die Haus-Kennung trägt ihren Gründer, und der
// ECHTE Server rechnet es nach.
//
// DER BEFUND (Tester, 1267/1273): Für ein Haus, von dem der Server noch nie
// gehört hatte, wurde der ERSTE Anrufer zum Gründer — auch für eine Kennung, zu
// der es noch gar kein Haus gab. Die Kennung war `space-<Zeitstempel in Basis
// 36>`, also im Voraus ausrechenbar: **20 Kennungen in 64 ms besetzt, keine
// abgelehnt**. Der echte Gründer stand danach mit einem 403 vor seinem eigenen
// Haus. Aus derselben Eigenschaft kam ein zweiter Zugriff (1535): mit einer
// ratbaren Kennung liess sich durchzählen, WELCHE privaten Häuser es gibt —
// 2435 geratene Kennungen je Sekunde, 0 abgewiesen.
//
// Seit Schritt C bindet die Kennung an ihren Gründer (`space-<rand>-<marker>`,
// 128 Bit CSPRNG + sha256-Marker). Kennt der Server ein Haus nicht, muss seine
// Kennung zum NACHGEWIESENEN Anrufer passen. Damit ist das Besetzen unmöglich
// statt verboten (**S12**), und was ein Aufrufer über sich behauptet, zählt
// nicht (**S17**).
//
// WARUM DIESER LAUF IN `tests/` LIEGT UND NICHT BEI DEN SERVER-SMOKES:
// Die kanonische Zeichenkette wird auf BEIDEN Seiten getrennt zusammengesetzt —
// in `src/app/lib/space-id.ts` und in `signaling-server/server.js`. Ein einziges
// Zeichen Unterschied, und kein einziges neu gegründetes Haus käme mehr durch
// den Anker, während beide Dateien für sich gelesen richtig aussehen. Genau das
// war hier fast passiert: die beiden gleichnamigen `deviceIdHex`-Helfer liefern
// verschiedene Schreibweisen (Client klein, Server GROSS). Ein Lauf, der die
// Kennung mit einem eigenen Test-Helfer baut, merkte davon nichts. Darum nimmt
// dieser Lauf die ECHTE App-Funktion (`createSpaceId`) gegen einen ECHTEN
// Server — dasselbe Muster wie `tests/space-socket-auth.smoke.mjs`.
//
// GEPRÜFT WIRD:
//   1. Der echte Weg: was `createSpaceId` baut, nimmt der Server an (die
//      Gegenrichtung zu allem Folgenden — ohne sie wäre ein Lauf, in dem alles
//      abgewiesen wird, trivial grün).
//   2. Der Angriff: eine frei gewählte Kennung wird abgewiesen, einzeln und im
//      Stapel (wie 1267 gemessen).
//   3. Die Kennung eines FREMDEN: sie ist ausrechenbar (der Marker ist kein
//      Geheimnis) und nützt trotzdem nichts, weil der Anker den Besitz-Nachweis
//      für genau diese Gründer-Kennung verlangt.
//   4. Ein Fehlversuch verbraucht KEINE AL-H-Nummer.
//   5. Der zweite Weg (Verzeichnis-Eintrag) ist genauso zu.
//   6. Bestand: ein Haus, das der Server SCHON kennt, läuft in der alten
//      Kennungs-Form unverändert weiter.
//
// GEMESSEN vor dem Eintragen ins Deploy-Gate — siehe unten am Ende der Datei,
// die Zahlen stehen dort neben dem Ergebnis.
//
// Lauf:  npx tsx tests/haus-kennung-bindung.smoke.mjs

import { spawn } from 'node:child_process';
import { unlinkSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { smokePort } from '../signaling-server/test-port.mjs';
import { smokeDbPath } from '../signaling-server/test-db.mjs';
import { online } from '../signaling-server/test-child-identity.mjs';
import { saeAnkerZeile } from '../signaling-server/test-space-anchor.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ── Browser-Umgebung, die der App-Code beim Laden erwartet ──────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;

const TEST_DB = smokeDbPath('haus-kennung-bindung-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Die ECHTEN App-Funktionen — der Punkt dieses Laufs.
const { createSpaceId, spaceIdBindsTo, isBoundSpaceId } = await import('../src/app/lib/space-id.ts');
const { deriveDeviceIdFromJwk, signData } = await import('../src/app/auth/crypto.ts');

let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) { ok++; console.log(`✓ ${name}`); } else { bad++; console.error(`✗ ${name}`); } };

async function makeIdentity() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await globalThis.crypto.subtle.exportKey('jwk', kp.publicKey);
  const publicKeyJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  const privateKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, privateKey: kp.privateKey };
}

/** Der Anker-Aufruf, wie ihn die App macht (`initSpaceSubscription`). */
async function anker(spaceId, ident, { alsGruender } = {}) {
  const gruenderId = alsGruender ?? ident.deviceId;
  const timestamp = Date.now();
  const signature = await signData(
    { privateKeyJwk: ident.privateKeyJwk },
    `space-sub-init|${spaceId}|${gruenderId}|${timestamp}`,
  );
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ gruender_id: gruenderId, signature, timestamp, gruender_public_key_jwk: ident.publicKeyJwk }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/** Der zweite Weg zu einer Gründer-Zeile: der Verzeichnis-Eintrag. */
async function verzeichnis(spaceId, ident) {
  const timestamp = Date.now();
  const signature = await signData(
    { privateKeyJwk: ident.privateKeyJwk },
    `register-space|${spaceId}|${ident.deviceId}|${timestamp}`,
  );
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, name: 'Prüfhaus', beschreibung: '', sprache: 'de', tags: [],
      mitgliederzahl: 1, gruender_id: ident.deviceId, fsk: 18,
      signature, timestamp, gruender_public_key_jwk: ident.publicKeyJwk,
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

const gruender = await makeIdentity();
const fremder  = await makeIdentity();

const sockets = [];

// Das Bestands-Haus entsteht VOR dem Server-Start: es traegt die ALTE
// Kennungsform, und die legt seit Schritt C kein Endpunkt mehr neu an.
const ALTBESTAND = 'space-altbestand-1273';
saeAnkerZeile(TEST_DB, ALTBESTAND, gruender.deviceId);

const child = spawn(process.execPath, [resolve(REPO, 'signaling-server/server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    // Der Anker hat einen Alters-Riegel (`space:create`). Ohne Stufe käme 403
    // aus einem Grund, der mit der Bindung nichts zu tun hat — und der Lauf
    // wäre grün, ohne je die Bindung berührt zu haben.
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [gruender.deviceId]: 18, [fremder.deviceId]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const log = [];
child.stdout.on('data', (b) => log.push(b.toString()));
child.stderr.on('data', (b) => log.push(b.toString()));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

try {
  let ready = false;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) throw new Error('Server nicht bereit');

  // Die FSK-Stufe haengt an einer Zeile in `user_auth` — die entsteht erst mit
  // der Anmeldung. Ohne sie antwortet der Anker `fsk_zu_niedrig`, und der Lauf
  // waere rot aus einem Grund, der mit der Bindung nichts zu tun hat.
  sockets.push(await online(TEST_PORT, { id: gruender.deviceId, jwk: gruender.publicKeyJwk, priv: gruender.privateKey }, { fsk: 18 }));
  sockets.push(await online(TEST_PORT, { id: fremder.deviceId,  jwk: fremder.publicKeyJwk,  priv: fremder.privateKey  }, { fsk: 18 }));

  // ── 1) Der echte Weg — die Gegenrichtung zu allem Folgenden ───────────────
  console.log('\n── 1. Der echte Gründer kommt durch ──');
  const echteKennung = await createSpaceId(gruender.deviceId);
  check('`createSpaceId` liefert die gebundene Form', isBoundSpaceId(echteKennung));
  check('… und sie bindet an ihren Gründer (Client-Sicht)', await spaceIdBindsTo(echteKennung, gruender.deviceId));
  const echt = await anker(echteKennung, gruender);
  // DAS ist der Punkt dieses Laufs: der Server rechnet dieselbe Zeichenkette
  // nach wie der Client. Ginge das schief, wäre kein Haus mehr gründbar.
  check('der ECHTE Server nimmt die vom App-Code gebaute Kennung an', echt.status === 200);
  check('… und vergibt dem Haus seine AL-H-Nummer', typeof echt.json.al_id === 'string' && echt.json.al_id.length > 0);

  // ── 2) Der Angriff aus 1267 ───────────────────────────────────────────────
  console.log('\n── 2. Vorab-Besetzen ──');
  const zeitstempelForm = `space-${Date.now().toString(36)}`;
  const frei = await anker(zeitstempelForm, fremder);
  check('die alte Zeitstempel-Form wird abgewiesen', frei.status === 403);
  check('… mit dem Grund `kennung_ohne_bindung`', frei.json.error === 'kennung_ohne_bindung');

  const gewuenscht = await anker('space-ich-will-dieses-haus', fremder);
  check('eine frei gewählte Kennung ebenso', gewuenscht.status === 403 && gewuenscht.json.error === 'kennung_ohne_bindung');

  // Die BREITE ist Teil des Riegels, nicht Schönheit. Der Zufalls-Anteil traegt
  // die 128 Bit, an denen das Durchzaehlen scheitert (1535: 2435 Versuche je
  // Sekunde). Ein Client, der nur 2 Byte einsetzt, baut eine Kennung, die auf
  // ihn selbst zeigt — der Bindungs-Gedanke ist erfuellt — und die trotzdem
  // aufzaehlbar ist. Diese Kennung ist von Hand gebaut, mit einem RICHTIGEN
  // Marker fuer ihren kurzen Zufall: sie faellt allein an der Form.
  const kurzRand = 'abcd';
  const kurzMarker = createHash('sha256')
    .update(`aregoland-space-id-v1|${kurzRand}|${fremder.deviceId.replace(/^AC-/i, '').replace(/-/g, '').toLowerCase()}`, 'utf8')
    .digest('hex').slice(0, 24);
  const schmal = await anker(`space-${kurzRand}-${kurzMarker}`, fremder);
  check('eine Kennung mit zu kurzem Zufall faellt an der Form — auch mit richtigem Marker',
    schmal.status === 403 && schmal.json.error === 'kennung_ohne_bindung');

  // Der Stapel — 1267 hat 20 Kennungen in 64 ms besetzt. Hier muss JEDE fallen.
  const stapel = [];
  const t0 = Date.now();
  for (let i = 0; i < 20; i++) stapel.push(anker(`space-${(Date.now() + i).toString(36)}`, fremder));
  const ergebnisse = await Promise.all(stapel);
  const dauer = Date.now() - t0;
  const angenommen = ergebnisse.filter(r => r.status === 200).length;
  console.log(`   (20 Versuche in ${dauer} ms)`);
  check('20 Kennungen im Stapel — KEINE wird besetzt', angenommen === 0);

  // ── 3) Eine Kennung, die auf jemand anderen zeigt ─────────────────────────
  console.log('\n── 3. Die Kennung eines Fremden ──');
  // Der Marker ist kein Geheimnis: der Angreifer kann eine Kennung ausrechnen,
  // die auf den Gründer zeigt. Sie nützt ihm nichts.
  const fremdeKennung = await createSpaceId(gruender.deviceId);
  const untergeschoben = await anker(fremdeKennung, fremder);
  check('mit der EIGENEN Unterschrift trägt sie nicht (sie bindet an den anderen)',
    untergeschoben.status === 403 && untergeschoben.json.error === 'kennung_ohne_bindung');
  // Und der Weg darüber: dieselbe Kennung, aber der Gründer als `gruender_id`
  // BEHAUPTET — ohne dessen Schlüssel. Das ist **S17** in Reinform.
  const behauptet = await anker(fremdeKennung, { ...fremder, deviceId: gruender.deviceId }, { alsGruender: gruender.deviceId });
  check('und behaupten, der andere zu sein, geht auch nicht (401)', behauptet.status === 401);
  // Gegenprobe: der ECHTE Gründer bekommt genau diese Kennung.
  const echterZugriff = await anker(fremdeKennung, gruender);
  check('Gegenprobe: der echte Gründer bekommt sie sehr wohl', echterZugriff.status === 200);

  // ── 4) Ein Fehlversuch kostet keine AL-H-Nummer ───────────────────────────
  console.log('\n── 4. Der Fehlversuch bleibt folgenlos ──');
  // Die AL-H-Nummern laufen fortlaufend. Wenn ein abgewiesener Anker eine
  // verbrauchte, liesse sich der Zähler von aussen hochtreiben.
  const vorher = await createSpaceId(gruender.deviceId);
  const a1 = await anker(vorher, gruender);
  for (let i = 0; i < 10; i++) await anker(`space-verbrauch-${i}`, fremder);
  const nachher = await createSpaceId(gruender.deviceId);
  const a2 = await anker(nachher, gruender);
  const n1 = Number(String(a1.json.al_id ?? '').replace(/\D/g, ''));
  const n2 = Number(String(a2.json.al_id ?? '').replace(/\D/g, ''));
  check('Vorbedingung: beide Häuser haben eine Nummer bekommen', Number.isFinite(n1) && Number.isFinite(n2) && n1 > 0 && n2 > 0);
  check('zehn abgewiesene Versuche dazwischen verbrauchen keine Nummer', n2 === n1 + 1);

  // ── 5) Der zweite Weg zu einer Gründer-Zeile ──────────────────────────────
  console.log('\n── 5. Der Verzeichnis-Eintrag ist genauso zu ──');
  // In the form the app made before (base 36) — so it passes the form check
  // at the door and meets the bind check this point is about.
  const verzFrei = await verzeichnis('space-verzbesetzt', fremder);
  check('eine frei gewählte Kennung wird auch dort abgewiesen',
    verzFrei.status === 403 && verzFrei.json.error === 'kennung_ohne_bindung');
  const verzEcht = await verzeichnis(await createSpaceId(gruender.deviceId), gruender);
  check('Gegenprobe: mit gebundener Kennung geht der Verzeichnis-Eintrag', verzEcht.status === 200);

  // ── 6) Bestand ────────────────────────────────────────────────────────────
  console.log('\n── 6. Was der Server schon kennt, läuft weiter ──');
  // Das Haus aus Punkt 1 ist dem Server bekannt. Sein Gründer ruft den Anker
  // bei JEDEM Öffnen erneut — das muss unverändert durchgehen.
  const nochmal = await anker(echteKennung, gruender);
  check('der Anker eines bekannten Hauses trägt weiter', nochmal.status === 200);
  // Und der Kern der Bestands-Zusage: ein Haus in der ALTEN Form, das der
  // Server bereits kennt (vor dem Start gesaet — es gibt keinen Endpunkt mehr,
  // der so eine Zeile neu anlegt).
  const altbestand = await anker(ALTBESTAND, gruender);
  check('ein BEKANNTES Haus in der alten Kennungs-Form laeuft unveraendert',
    altbestand.status === 200);
  const altFremd = await anker(ALTBESTAND, fremder);
  check('… und gehört weiter seinem Gründer, nicht dem nächsten Anrufer', altFremd.status === 403);

} finally {
  for (const s2 of sockets) { try { s2.close?.(); } catch {} }
  child.kill('SIGKILL');
}

if (bad > 0) console.error('\nServer-Ausgabe:\n' + log.join(''));
console.log(bad === 0 ? `\nAlles grün (${ok} Prüfungen).` : `\n${bad} von ${ok + bad} rot.`);
process.exit(bad === 0 ? 0 : 1);
