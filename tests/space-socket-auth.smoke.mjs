// Deckblatt 1273 Schritt A — die ECHTE Client-Anmeldung gegen den ECHTEN Server.
//
// `signaling-server/haus-ohne-anmeldung.smoke.mjs` klagt die SERVER-Seite ein:
// ohne nachgewiesene Sitzung kein Beitritt zu `space-chat:`/`space-meta:`. Was
// dort nicht geprüft werden kann: ob der Client denselben Nachweis baut, den der
// Server nachrechnet. Beide Seiten setzen die Zeichenkette getrennt zusammen —
// `<deviceId>auth<ts>` in `space-socket-auth.ts` und in `server.js`. Ein einziges
// verrücktes Zeichen auf einer Seite, und JEDER Haus-Chat läuft in `auth_error`,
// obwohl beide Dateien für sich gelesen richtig aussehen. Der Server-Lauf merkt
// davon nichts: er signiert mit seinem eigenen Test-Helfer, nicht mit App-Code.
//
// Darum hier: `attachSpaceSocketAuth` aus dem App-Code — die Funktion, an der die
// Kanal- und die Meta-Leitung im `SpacesScreen` hängen — redet mit einem echten
// signaling-server. Geprüft wird
//   1. der Nachweis geht durch: `onReady` feuert, der Beitritt gelingt,
//   2. der Sitzungs-Nachweis aus dem `auth_ok` wird abgelegt (er trägt die
//      HTTP-Wege dieses Hauses),
//   3. Gegenprobe: dieselbe Leitung OHNE die Anmeldung wird mit 4001 zugemacht —
//      belegt, dass hier nicht irgendetwas ohnehin durchgewunken wird,
//   4. Gegenprobe: eine bloß BEHAUPTETE Kennung (Anmeldung ohne Unterschrift)
//      kommt ebenfalls nicht hinein,
//   5. der gemerkte Nachweis wird WIRKLICH wiederverwendet (sonst ein
//      Fingerabdruck-Dialog je geöffnetem Kanal),
//   6. ein `auth_ok` mit `proven:false` gilt als Absage — der Server schickt
//      `auth_ok` nämlich auch einer unbewiesenen Sitzung,
//   7. ohne Identität kommt die Leitung gar nicht erst zustande,
//   8. dieselbe Frage für die beiden ANDEREN kanonischen Zeichenketten dieser
//      Änderung: `requestSpaceSync` und die Sender-Schlüssel-Verteilung.
//
// Prüfstein: ein Zeichen in der kanonischen Zeichenkette auf EINER der beiden
// Seiten ändern → 1 und 2 werden rot.
//
// WO DIESER LAUF LÄUFT: kuratiert im Deploy-Gate (`tests/core-flows-gate.sh`,
// Phase 1). Der Glob aus Phase 1b greift hier nicht — der sammelt nur
// `signaling-server/*.smoke.mjs`, und dieser Lauf muss App-Code laden, also über
// `tsx` starten.
//
// VERLÄSSLICHKEIT — gemessen, nicht geschätzt.
//
// Neu erhoben, nachdem 1535 den Aufbau geändert hat (06.09.2026, gemessen gegen
// f9ae5c9b + dem Anker-Zusatz weiter unten). Die alten Zahlen standen hier bis
// dahin und beschrieben einen Lauf ohne Haus; sie gelten nicht mehr. Je Mutant
// 3 Läufe, jedes Mal dieselbe Zahl, jeder Mutant vor dem Lauf im Baum
// nachgewiesen. In Klammern der Halt, an dem er stirbt — zwei Mutanten auf
// demselben Halt belegen den Rest nicht:
//   * Gegen den HEILEN Stand: 5 von 5 Läufen grün (13 Prüfungen). Kein falsches
//     Rot.
//   * Gegen den KAPUTTEN Stand, 8 Mutanten:
//       - kanonische Zeichenkette der Anmeldung verdreht      → 5 von 13 rot (a)
//       - der Client unterschreibt gar nicht mehr             → 5 (a)
//       - Anker nennt einen FREMDEN Gründer                   → 2 (b)
//       - das Feld `proven` wird ignoriert                    → 1 (c)
//       - der gemerkte Nachweis wird nicht wiederverwendet    → 1 (d)
//       - kanonische Zeichenkette am Haus-Abgleich verdreht   → 1 (e)
//       - Absender und Ziel im Schlüssel-Umschlag vertauscht  → 1 (f)
//       - der `auth`-Rahmen geht raus, BEVOR die Leitung
//         offen ist                                           → 0 rot  ⚠
//   * Einer, der GRÜN BLEIBEN MUSS: die Haus-Kennung durchgängig umbenennen
//     (Anker und Beitritt) — 3 von 3 grün. Der Lauf hängt an der Zusicherung,
//     nicht an einem Namen.
//
// Die Halte dazu:
//   (a) „der App-Nachweis wird angenommen" + „und der Beitritt gelingt"
//   (b) NUR „und der Beitritt gelingt" (die Anmeldung bleibt grün)
//   (c) „ein auth_ok mit proven=false gilt als Absage"
//   (d) „der Nachweis wurde wiederverwendet, nicht neu unterschrieben"
//   (e) „requestSpaceSync: die Unterschrift … wird anerkannt"
//   (f) „Sender-Schlüssel: die Unterschrift … wird anerkannt"
//
// ⚠ DER LETZTE FÄNGT NICHTS, UND DAS IST KEIN RÜCKSCHRITT DIESER ÄNDERUNG.
// Hier stand für ihn „5 rot". Gegengemessen wurde er darum auch gegen den Stand
// VOR 1535 (58ca7d42, mit dem damaligen Lauf und dem damaligen `server.js`):
// dort ebenfalls 0 von 3 rot. Er war auf dieser Maschine also schon vorher
// blind, die Zahl beschreibt eine andere Laufzeit. Der Grund ist eine Rennbahn:
// der Rahmen wird erst nach dem Unterschreiben geschickt, und bis das fertig
// ist, steht die Leitung ohnehin offen — der Mutant stellt den Schaden gar
// nicht her, statt dass der Lauf ihn übersähe. Ein Mutant, der ihn wirklich
// herstellt, fehlt; das ist die offene Stelle (gemeldet, Deckblatt 1682).
//
// Der Anker-Mutant (b) ist die Gegenprobe zum Aufbau selbst: er erzeugt genau
// das Bild, mit dem dieser Lauf im Gate rot war (Fehler #110) — Beitritt rot,
// Anmeldung grün. Ohne ihn wäre nicht belegt, dass der Anker den Beitritt
// wirklich trägt und der Lauf nicht aus irgendeinem anderen Grund durchkommt.
//
// Zwei Mutanten — (e) und (f) — waren beim ersten Anlauf GRÜN, und daran hängt
// eine Warnung für den nächsten Leser:
//   * Der Haus-Abgleich muss OHNE Sitzungs-Marke geprüft werden. Liegt eine bei,
//     nimmt der Server sie und schaut die Unterschrift gar nicht erst an — die
//     Zeichenkette ist dann unbeobachtbar.
//   * Absender und Ziel des Schlüssel-Umschlags müssen VERSCHIEDEN sein. Mit
//     derselben Kennung auf beiden Seiten ist ihre Reihenfolge unbeobachtbar.
//
// Lauf:  npx tsx tests/space-socket-auth.smoke.mjs

import { spawn } from 'node:child_process';
import { unlinkSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';
import { smokeDbPath } from '../signaling-server/test-db.mjs';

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

const TEST_DB = smokeDbPath('space-socket-auth-smoke.db');
const TEST_PORT = await smokePort();
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const { attachSpaceSocketAuth, resetSpaceSocketAuthCache } = await import('../src/app/lib/space-socket-auth.ts');
const { getSessionToken, setSessionToken } = await import('../src/app/auth/session-token.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const { requestSpaceSync } = await import('../src/app/lib/spaces-api.ts');
const { buildSenderKeyShareProof } = await import('../src/app/lib/sender-key-distribution.ts');
const { saeAnkerZeile } = await import('../signaling-server/test-space-anchor.mjs');

let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) { ok++; console.log(`✓ ${name}`); } else { bad++; console.error(`✗ ${name}`); } };

// Eine Software-Identität, wie sie die App im `jwk`-Pfad hält.
async function makeIdentity() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await globalThis.crypto.subtle.exportKey('jwk', kp.publicKey);
  const publicKeyJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  const privateKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  return {
    deviceId: await deriveDeviceIdFromJwk(publicKeyJwk),
    displayName: 'Prüfling',
    publicKeyJwk, privateKeyJwk,
    keyType: 'jwk',
    createdAt: new Date().toISOString(),
  };
}

const SPACE = 'space-1273-clientauth';
const ROOM = `space-meta:${SPACE}`;

// ── Der Prüfling gehört in sein Haus (1535) ───────────────────────────────
//
// Bis 1535 hing der Beitritt zu `space-meta:` allein an einer NACHGEWIESENEN
// Sitzung — genau der Frage, die dieser Lauf stellt. Seit 1535 kommt eine zweite
// davor: gehörst du hierher? Ein Prüfling ohne Haus fällt daran durch, und der
// Lauf wäre rot, ohne dass an seinem Gegenstand etwas kaputt ist (gemessen: die
// beiden Beitritts-Prüfungen rot, alle übrigen grün — Fehler #110).
//
// Also bekommt er sein eigenes Haus, als GRÜNDER. Der Nachweis-Riegel, um den
// es hier geht, bleibt dabei voll wirksam: er steht VOR dem Zugehörigkeits-
// Riegel (`join`-Zweig in `server.js`), und wer ihn nicht passiert, kommt zur
// zweiten Frage gar nicht erst. Belegt durch die Mutanten unten — die verdrehte
// kanonische Zeichenkette macht diesen Lauf weiterhin rot.
//
// WARUM DIREKT IN DIE DATENBANK und nicht über `/spaces/<id>/subscription`:
// der Anker-Endpunkt hat einen Alters-Riegel (`space:create` — die Zahl steht
// in `FSK_REQUIRED`, nicht hier: sie stand an dieser Stelle als 12 und war seit
// 1714et 16, Befund des Prüfers 1714gx). Die
// Hand-Freischaltung dafür (`AREGOLAND_ACCOUNT_FSK`) wird erst beim WS-LOGIN
// angewandt (`applyManualAccountFsk`) — also erst, nachdem dieser Lauf die
// Anmeldung schon gemessen haben müsste. Gemessen: 403 `fsk_zu_niedrig`. Der
// Umweg über eine Vorab-Leitung hätte die kanonische Zeichenkette der
// Anmeldung von Hand abgeschrieben, und genau diese Abschrift ist das, was
// dieser Lauf widerlegen soll.
//
// Die Identität muss dafür VOR dem Server-Start feststehen: die Anker-Zeile
// nennt ihren Gründer, und gesät wird vor dem ersten Hochfahren (danach hält
// `pragma user_version` den Server davon ab, die Tabellen zu verwerfen).
const identity = await makeIdentity();
saeAnkerZeile(TEST_DB, SPACE, identity.deviceId);

/** Alle `auth`-Rahmen, die das Modul über die Leitungen geschickt hat. */
const gesendeteAuthRahmen = [];

/** Leitung mit dem ECHTEN App-Nachweis. Liefert, was dabei herauskam. */
function verbindeMitAppNachweis(identity) {
  return new Promise((fertig) => {
    const ws = new globalThis.WebSocket(WS_URL);
    const ergebnis = { ready: false, joined: false, closeCode: null, authError: null };
    const schluss = () => { try { ws.close(); } catch {} fertig(ergebnis); };
    const frist = setTimeout(schluss, 2500);
    const original = ws.send.bind(ws);
    ws.send = (roh) => { try { const j = JSON.parse(roh); if (j?.type === 'auth') gesendeteAuthRahmen.push(j); } catch {} return original(roh); };
    const pruefer = attachSpaceSocketAuth(ws, identity, () => {
      ergebnis.ready = true;
      ws.send(JSON.stringify({ type: 'join', roomId: ROOM }));
    });
    ws.addEventListener('message', (ev) => {
      let data; try { data = JSON.parse(ev.data); } catch { return; }
      if (data?.type === 'auth_error') ergebnis.authError = data.error ?? 'unbekannt';
      if (pruefer(data)) return;
      if (data?.type === 'joined') { ergebnis.joined = true; clearTimeout(frist); schluss(); }
    });
    ws.addEventListener('close', (ev) => { ergebnis.closeCode = ev.code; clearTimeout(frist); fertig(ergebnis); });
    ws.addEventListener('error', () => { clearTimeout(frist); fertig(ergebnis); });
  });
}

/** Gegenprobe: dieselbe Leitung ohne Anmeldung (oder mit behaupteter Kennung). */
function verbindeRoh(authFrame) {
  return new Promise((fertig) => {
    const ws = new globalThis.WebSocket(WS_URL);
    const ergebnis = { joined: false, closeCode: null };
    const schluss = () => { try { ws.close(); } catch {} fertig(ergebnis); };
    const frist = setTimeout(schluss, 1500);
    ws.addEventListener('open', () => {
      if (authFrame) ws.send(JSON.stringify(authFrame));
      setTimeout(() => { try { ws.send(JSON.stringify({ type: 'join', roomId: ROOM })); } catch {} }, authFrame ? 250 : 0);
    });
    ws.addEventListener('message', (ev) => {
      let data; try { data = JSON.parse(ev.data); } catch { return; }
      if (data?.type === 'joined') { ergebnis.joined = true; clearTimeout(frist); schluss(); }
    });
    ws.addEventListener('close', (ev) => { ergebnis.closeCode = ev.code; clearTimeout(frist); fertig(ergebnis); });
    ws.addEventListener('error', () => { clearTimeout(frist); fertig(ergebnis); });
  });
}

// Absoluter Pfad, nicht relativ: der Lauf soll aus jedem Arbeitsverzeichnis
// funktionieren. Relativ scheitert er sonst als „Server nicht bereit" und liest
// sich wie ein Server-Fehler.
const child = spawn(process.execPath, [resolve(REPO, 'signaling-server/server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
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

  setSessionToken('');
  resetSpaceSocketAuthCache();
  const mit = await verbindeMitAppNachweis(identity);
  check('der App-Nachweis wird angenommen — die Sitzung steht', mit.ready === true && !mit.authError);
  check('und der Beitritt gelingt', mit.joined === true);
  check('der Sitzungs-Nachweis aus dem auth_ok liegt abgelegt vor', !!getSessionToken());

  const ohne = await verbindeRoh(null);
  check('Gegenprobe: ohne Anmeldung wird die Leitung mit 4001 zugemacht', ohne.joined === false && ohne.closeCode === 4001);

  const behauptet = await verbindeRoh({ type: 'auth', deviceId: identity.deviceId });
  check('Gegenprobe: eine bloß behauptete Kennung kommt ebenfalls nicht hinein', behauptet.joined === false && behauptet.closeCode === 4001);

  // Der gemerkte Nachweis darf die zweite Leitung nicht kaputtmachen: er wird
  // absichtlich wiederverwendet (sonst ein Fingerabdruck-Dialog je Kanal).
  const zweite = await verbindeMitAppNachweis(identity);
  check('eine zweite Leitung kommt mit demselben gemerkten Nachweis durch', zweite.ready === true && zweite.joined === true);

  // …und zwar WIRKLICH mit demselben. Ohne diese Zeile wäre die Prüfung darüber
  // auch dann grün, wenn der Speicher gar nicht griffe und jede Leitung neu
  // unterschriebe — und genau das ist der Fall, den er verhindern soll: bei
  // einem Schlüssel mit Antippen ein Fingerabdruck-Dialog je Kanal.
  const [ersterRahmen, zweiterRahmen] = gesendeteAuthRahmen;
  check('der Nachweis wurde wiederverwendet, nicht neu unterschrieben',
    gesendeteAuthRahmen.length >= 2
    && ersterRahmen.signature === zweiterRahmen.signature
    && ersterRahmen.timestamp === zweiterRahmen.timestamp);

  // Ohne Identität gibt es nichts nachzuweisen — die Leitung darf dann gar nicht
  // erst stehenbleiben (**S10**).
  {
    const ws = new globalThis.WebSocket(WS_URL);
    await new Promise((r) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', r, { once: true }); });
    let zu = false;
    ws.addEventListener('close', () => { zu = true; }, { once: true });
    let bereit = false;
    attachSpaceSocketAuth(ws, null, () => { bereit = true; });
    // Waits for the close event, not a fixed 300 ms: under gate load the clock lost (2585).
    const bis = Date.now() + 10_000;
    while (!zu && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
    // Fixed wait on purpose: absence check — onReady may not fire in this window.
    await new Promise((r) => setTimeout(r, 300));
    check('ohne Identität wird die Leitung zugemacht und nicht beigetreten',
      bereit === false && (ws.readyState === globalThis.WebSocket.CLOSING || ws.readyState === globalThis.WebSocket.CLOSED));
  }

  // `auth_ok` heißt nicht „angenommen": der Server schickt es auch einer bloß
  // BEHAUPTETEN Kennung und sagt das im Feld `proven`. Wer nur auf den Rahmen-Typ
  // schaut, tritt bei, wird mit 4001 zugemacht — und niemand erfährt warum.
  {
    const ws = new globalThis.WebSocket(WS_URL);
    await new Promise((r) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', r, { once: true }); });
    let zu = false;
    ws.addEventListener('close', () => { zu = true; }, { once: true });
    let bereit = false;
    const pruefer = attachSpaceSocketAuth(ws, identity, () => { bereit = true; });
    const behandelt = pruefer({ type: 'auth_ok', device_id: identity.deviceId, proven: false });
    // Waits for the close event, not a fixed 200 ms: under gate load the clock lost (2585).
    const bis = Date.now() + 10_000;
    while (!zu && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
    // Fixed wait on purpose: absence check — onReady may not fire in this window.
    await new Promise((r) => setTimeout(r, 200));
    check('ein auth_ok mit proven=false gilt als Absage, nicht als Erfolg',
      behandelt === true && bereit === false
      && (ws.readyState === globalThis.WebSocket.CLOSING || ws.readyState === globalThis.WebSocket.CLOSED));
  }

  // ── Die beiden ANDEREN kanonischen Zeichenketten dieser Änderung ───────────
  //
  // Dieselbe Begründung wie oben, nur an zwei weiteren Stellen: `requestSpaceSync`
  // und die Sender-Schlüssel-Verteilung bauen ihre Zeichenkette getrennt vom
  // Server zusammen. Ein Zeichen Unterschied, und der Haus-Abgleich bzw. die
  // Schlüssel-Verteilung scheitert still — geprüft wurde das bisher nur gegen
  // eine ABSCHRIFT derselben Zeichenkette im Server-Prüflauf, also gegen die
  // Annahme, die hier gerade widerlegt werden soll.
  //
  // `spaces-api.ts` baut seine Adressen aus einer Bau-Zeit-Variablen, die es
  // hier nicht gibt (die Adresse bleibt also relativ). Statt die Funktion
  // nachzubauen, wird `fetch` umgelenkt — so läuft der ECHTE Client-Code.
  const echtesFetch = globalThis.fetch;
  globalThis.fetch = (url, init) =>
    echtesFetch(typeof url === 'string' && url.startsWith('/') ? `${BASE}${url}` : url, init);
  try {
    localStorage.setItem('aregoland_identity', JSON.stringify(identity));

    // OHNE Sitzungs-Marke. Der Server nimmt beide Formen an — liegt eine gültige
    // Marke bei, prüft er die Unterschrift gar nicht erst, und die Zeichenkette
    // wäre unbeobachtbar. Gemessen: mit Marke bleibt dieser Fall auch dann grün,
    // wenn die Zeichenkette auf der Client-Seite verdreht ist.
    const gemerkteMarke = getSessionToken();
    setSessionToken('');
    const angenommen = await requestSpaceSync(identity.deviceId, identity.deviceId, SPACE);
    setSessionToken(gemerkteMarke ?? '');
    check('requestSpaceSync: die Unterschrift des Clients wird vom Server anerkannt', angenommen === true);

    // Ziel und Absender müssen VERSCHIEDEN sein — sonst ist ihre Reihenfolge in
    // der Zeichenkette unbeobachtbar, und ein Vertauschen bliebe grün.
    const ziel = await makeIdentity();
    const proof = await buildSenderKeyShareProof(SPACE, identity.deviceId, ziel.deviceId);
    check('…und sie kommt überhaupt zustande (kein leerer Nachweis)', !!proof.signature);
    const res = await echtesFetch(`${BASE}/space-sender-key-share`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_user_id: ziel.deviceId,
        payload: { sender_device_id: identity.deviceId, space_id: SPACE, signal_message: { type: 3, body: 'x' } },
        ...proof,
      }),
    });
    const koerper = await res.json().catch(() => ({}));
    check('Sender-Schlüssel: die Unterschrift des Clients wird vom Server anerkannt', res.status === 200);
    check('…und die Antwort verrät die Anwesenheit des Empfängers nicht', !('delivered' in koerper));
  } finally {
    globalThis.fetch = echtesFetch;
  }
} catch (err) {
  bad++;
  console.error('\n' + (err?.message || err));
  console.error(log.slice(-8).join(''));
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
}

console.log(`\n${ok} Prüfungen bestanden, ${bad} fehlgeschlagen.`);
process.exit(bad === 0 ? 0 : 1);
