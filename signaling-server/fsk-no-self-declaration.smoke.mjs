// Sicherheits-Regression Aufgabe 1056b/c — die FSK-Stufe ist keine Selbstauskunft.
//
// P1 (Aras, Deckblatt 1041): „Jedes Konto beginnt im sichersten Zustand, mehr gibt
// es nur gegen Nachweis." Ein Konto kann seine Stufe darum nicht mehr selbst
// setzen — weder über die App-Oberfläche noch an ihr vorbei per direktem Aufruf.
//
// Dieser Test ersetzt `fsk-eudi-upgrade-auth.smoke.mjs`. Der prüfte, dass die
// Selbstauskunft wenigstens SIGNIERT ist (Aufgabe 284: nur der Kontoinhaber darf
// sich selbst hochstufen). Diese Hürde ist jetzt gegenstandslos: der Endpunkt
// existiert nicht mehr, weil auch der Kontoinhaber sein Alter nicht mehr
// behaupten darf. Was der alte Test absicherte — „ein Fremder kann ein Konto
// nicht auf 18 heben und die Eltern-Aufsicht abwerfen" — steht hier weiter drin,
// nur schärfer: es geht jetzt für NIEMANDEN mehr, auch nicht für den Inhaber.
//
// Geprüft wird:
//   1. POST /fsk/eudi-upgrade existiert nicht mehr                      → 404.
//   2. Der WS-Login BEHAUPTET eine Stufe (fsk_stufe: 18)                → wirkungslos.
//      Das war das eigentliche Loch: der Login schrieb `MAX(gemeldet, Konto)`,
//      und zwar BEVOR die Eigentümer-Signatur geprüft war. Wer eine fremde
//      Aregoland-ID kannte, hob jedes Konto ohne Schlüssel auf FSK 18 — bei
//      einem Kind riss das zusätzlich die serverseitige Kind-Erkennung auf.
//   3. Der Verwalter-Weg funktioniert weiter (0, 6 und seit 1714 auch 12 — der
//      Ausgang aus seiner Zuständigkeit) und bleibt bei 16/18 dicht.
//   4. Die Hand-Freischaltung (AREGOLAND_ACCOUNT_FSK) setzt die Stufe, und bei
//      18 löst sie die Verwalter-Aufsicht wie früher automatisch (555c).
//      1353c: Umgekehrt kommt ein Konto, das schon auf 18 steht, gar nicht mehr
//      in eine Verknüpfung hinein (`child_is_adult`) — der Riegel steht seitdem
//      am Server statt nur in der Oberfläche.
//   5. 1346: Ein UNBESTÄTIGTES Konto als Verwalter setzt keine Stufe — sonst
//      wäre die Selbstauskunft bloß auf zwei Konten verteilt.
//
// Lauf: node signaling-server/fsk-no-self-declaration.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import {
  makeChildIdentity, signChildLink, signWhoamiQuery, signGuardianSettingUpdate, online, signWsAuth,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-no-self-declaration-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Die Identitäten entstehen VOR dem Server-Start: ihre Aregoland-IDs sind
// Fingerabdrücke frisch erzeugter Schlüssel und müssen in die Freischalt-Liste,
// die der Server beim Start einliest. `erwachsen` und `verwalter` stehen drin
// (18), das Kind bewusst nicht — sonst könnte Schritt 3 nicht zeigen, dass ein
// nicht freigeschaltetes Konto auf 0 bleibt.
//
// 1346: `verwalter` steht seit jetzt AUCH auf 18, und das ist der ganze Punkt —
// vorher war er selbst FSK 0 und hob sein „Kind" trotzdem auf 6. Genau diese
// Selbstauskunft über zwei Konten fuhr dieser Test grün, ohne sie zu benennen
// (gemessen in 1345d). Der Riegel dafür sitzt in `denyIfGuardianUnconfirmed`;
// die volle Matrix steht in `guardian-confirmed.smoke.mjs`, hier bleibt der
// Gegen-Beleg (Schritt 5), dass ein unbestätigtes Konto nichts setzen kann.
const kind = await makeChildIdentity();
const erwachsen = await makeChildIdentity();
const verwalter = await makeChildIdentity();
const unbestaetigt = await makeChildIdentity();
// 1353c: Steht ebenfalls auf 18 in der Liste, meldet sich aber ERST NACH dem
// Verknüpfen an. Nur so ist der Zustand „hat Verwalter UND ist freigeschaltet"
// überhaupt noch herstellbar — `/child-link` weist ein Konto, das schon auf 18
// steht, jetzt mit `child_is_adult` ab.
const nachtraeglich = await makeChildIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [erwachsen.id]: 18, [verwalter.id]: 18, [nachtraeglich.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(id, signer) {
  const q = signer ? await signWhoamiQuery(signer) : '';
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}${q}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}

/**
 * Meldet ein Gerät per WS an und BEHAUPTET dabei `fsk`. Gibt die Verbindung zurück.
 * 2912v: `owner` = die Identität, die die Anmeldung unterschreibt. Die
 * Hand-Freischaltung greift seitdem nur beim NACHGEWIESENEN Login — ein
 * unsignierter schreibt keine `user_auth`-Zeile mehr.
 */
async function loginClaiming(deviceId, fsk, owner = null) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const proof = owner ? { ...(await signWsAuth(owner)), publicKeyJwk: owner.jwk } : {};
  ws.send(JSON.stringify({ type: 'auth', deviceId, fsk_stufe: fsk, ...proof }));
  await new Promise((r) => setTimeout(r, 250));
  return ws;
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // Der Verwalter muss online sein: seine Signatur wird gegen den live im
  // WS-Login bewiesenen Schlüssel geprüft (374), der Server hält keinen Vorrat.
  sockets.push(await online(TEST_PORT, verwalter));

  // Vorbereitung: Verwalter sauber (vom Kind signiert) verknüpfen → FSK 0.
  const link = await post('/child-link', await signChildLink(kind, verwalter));
  assertEq(link.status, 200, '0 Vorbereitung: Verwalter verknüpft');
  const linked = await whoami(kind.id, kind);
  assertEq(linked.json?.guardian_1, verwalter.id, '0 Verwalter gesetzt');
  assertEq(linked.json?.fsk_stufe, 0, '0 Kind startet auf FSK 0');

  // 1) Der Selbstauskunfts-Endpunkt ist weg. Auch ein perfekt signierter Aufruf
  //    findet nichts mehr — es gibt keine Stelle, die eine behauptete Zahl nimmt.
  const gone = await post('/fsk/eudi-upgrade', { device_id: kind.id, verified_age: 18 });
  assertEq(gone.status, 404, '1 /fsk/eudi-upgrade ist entfernt');

  // 2) Das eigentliche Loch: die im Login behauptete Stufe. Ein Fremder braucht
  //    dafür nur die Aregoland-ID des Opfers — keinen Schlüssel, keine Signatur.
  sockets.push(await loginClaiming(kind.id, 18));
  const nachAngriff = await whoami(kind.id, kind);
  assertEq(nachAngriff.json?.fsk_stufe, 0, '2 behauptete FSK 18 wirkungslos');
  assertEq(nachAngriff.json?.guardian_1, verwalter.id, '2 Verwalter unverändert (keine Loslösung)');

  // Auch ein unverknüpftes Konto hebt sich so nicht an.
  sockets.push(await loginClaiming(erwachsen.id, 0, erwachsen));
  // (erwachsen steht in der Freischalt-Liste — der Login setzt darum gleich 18,
  //  das ist Schritt 4. Für den Selbst-Test nimmt Schritt 2 das Kind.)

  // 3) Der Verwalter-Weg bleibt: 0 → 6 geht, und seit 1714 auch 6 → 12.
  //
  // **Bis 1714 stand hier das Gegenteil** („12 wird abgelehnt, nur EUDI/Hand"),
  // und die Zeile ist bewusst umgestellt statt gestrichen: die Menge des
  // Verwalters wächst um GENAU einen Wert, {0,6} → {0,6,12}. Die 12 ist dabei
  // kein Einstellwert, sondern der Ausgang aus seiner Zuständigkeit — ab dort
  // greift `isChildSelfDetermined` und das Kind entscheidet selbst (Aras,
  // 06.09.2026: „das Kind soll dann selber alles weiter machen").
  //
  // 16 und 18 bleiben dicht, und DAS ist die Zusicherung, die diese Stelle
  // heute trägt: die obere Hälfte darf der Verwalter weiterhin nicht vergeben.
  // Ohne die zweite Hälfte hätte das Öffnen der 12 hier nur eine Prüfung
  // weggenommen statt eine verschoben.
  const auf6 = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kind.id, 'fsk', { fsk_level: 6 }));
  assertEq(auf6.status, 200, '3 Verwalter setzt FSK 6');
  assertEq((await whoami(kind.id, kind)).json?.fsk_stufe, 6, '3 Kind steht auf 6');

  // JE EIN EIGENES KIND je Zusicherung — `kind` bleibt darum auf 6 stehen.
  // Sonst stürbe ein Mutant am falschen Riegel: wer den Ausgang auf 12 genommen
  // hat, prallt danach an `isChildSelfDetermined` ab, und die Ablehnung von 16
  // bewiese nur noch, dass dieses Kind selbstbestimmt ist — nicht, dass die
  // obere Hälfte für den Verwalter zu ist. (Schritt 5 unten braucht `kind`
  // zusätzlich unter 12, aus genau demselben Grund.)
  const kindAusgang = await makeChildIdentity();
  sockets.push(await online(TEST_PORT, kindAusgang));
  await post('/child-link', await signChildLink(kindAusgang, verwalter));
  const auf12 = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kindAusgang.id, 'fsk', { fsk_level: 12 }));
  assertEq(auf12.status, 200, '3 Verwalter setzt FSK 12 (der Ausgang, seit 1714)');
  assertEq((await whoami(kindAusgang.id, kindAusgang)).json?.fsk_stufe, 12, '3 Kind steht auf 12');

  // Ab 12 ist der Verwalter draußen — jeder weitere Auftrag prallt ab, und zwar
  // schon am allgemeinen Riegel, nicht erst an der Stufen-Liste.
  const nachAusgang = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kindAusgang.id, 'fsk', { fsk_level: 0 }));
  assertEq(nachAusgang.status, 403, '3 ab 12 greift kein Verwalter-Auftrag mehr');
  assertEq((await whoami(kindAusgang.id, kindAusgang)).json?.fsk_stufe, 12, '3 Kind bleibt auf 12');

  // Die obere Hälfte bleibt dicht — an einem Kind, das noch auf 0 steht.
  const kindHoch = await makeChildIdentity();
  sockets.push(await online(TEST_PORT, kindHoch));
  await post('/child-link', await signChildLink(kindHoch, verwalter));
  for (const hoch of [16, 18]) {
    const zuHoch = await post('/child-settings/update',
      await signGuardianSettingUpdate(verwalter, kindHoch.id, 'fsk', { fsk_level: hoch }));
    assertEq(zuHoch.status, 400, `3 Verwalter darf FSK ${hoch} nicht setzen`);
    assertEq(zuHoch.json?.error, 'fsk_level_invalid', `3 Fehlercode fsk_level_invalid (${hoch})`);
    assertEq((await whoami(kindHoch.id, kindHoch)).json?.fsk_stufe, 0, `3 Kind bleibt auf 0 (${hoch})`);
  }

  // 4) Hand-Freischaltung: `erwachsen` steht auf 18 in der geprüften Liste und
  //    hat sich oben angemeldet. Die Stufe greift beim Login.
  assertEq((await whoami(erwachsen.id, erwachsen)).json?.fsk_stufe, 18,
    '4 Hand-Freischaltung setzt FSK 18');

  //    1353c: Ein Konto, das JETZT SCHON bestätigt auf 18 steht, kann sich nicht
  //    mehr zum Kind machen — der Riegel steht am Server, nicht nur in der
  //    Oberfläche (FSK-Regel 2, dahinter S17). Vorher ging genau das: scannen,
  //    und das Erwachsenen-Konto fiel auf FSK 0.
  const adultLink = await post('/child-link', await signChildLink(erwachsen, verwalter));
  assertEq(adultLink.status, 403, '4 bestätigtes Erwachsenen-Konto kann sich nicht verknüpfen');
  assertEq(adultLink.json?.error, 'child_is_adult', '4 Fehlercode child_is_adult');
  assertEq((await whoami(erwachsen.id, erwachsen)).json?.fsk_stufe, 18, '4 seine Stufe bleibt 18');
  assertEq((await whoami(erwachsen.id, erwachsen)).json?.guardian_1, null, '4 und es bekommt keinen Verwalter');

  //    Und die Hand-Freischaltung löst bei 18 die Verwalter-Aufsicht — wie früher
  //    der EUDI-Weg (555c). Herstellbar ist dieser Zustand nur noch in dieser
  //    Reihenfolge: erst verknüpfen (Konto steht auf 0), dann anmelden.
  const relink = await post('/child-link', await signChildLink(nachtraeglich, verwalter));
  assertEq(relink.status, 200, '4 Vorbereitung: nachträglich Freigeschalteter bekommt Verwalter');
  // Der /child-link setzt die Stufe kontoweit auf 0 zurück — genau der Zustand,
  // in dem die Hand-Freischaltung beim nächsten Login greifen muss.
  assertEq((await whoami(nachtraeglich.id, nachtraeglich)).json?.fsk_stufe, 0, '4 nach Verknüpfung wieder 0');

  sockets.push(await loginClaiming(nachtraeglich.id, 0, nachtraeglich));
  const geloest = await whoami(nachtraeglich.id, nachtraeglich);
  assertEq(geloest.json?.fsk_stufe, 18, '4 Hand-Freischaltung greift erneut');
  assertEq(geloest.json?.guardian_1, null, '4 Verwalter-Verknüpfung automatisch gelöst');

  // 5) 1346 — dieselbe Selbstauskunft, nur über zwei Konten: ein UNBESTÄTIGTES
  //    Konto (FSK 0, steht in keiner Liste) belegt den zweiten Verwalter-Platz
  //    des Kindes und will es auf 6 setzen. Genau so hat es 1345d gemessen, und
  //    genau so lief es hier grün durch, bis der Riegel kam.
  //
  //    Die VERKNÜPFUNG selbst bleibt mit Absicht offen (200): sie zu verweigern
  //    hieße, eine Absage an die Stufe einer MITGESCHICKTEN Kennung zu hängen —
  //    dann wäre der Endpunkt eine Alters-Auskunft über Dritte (R4, dieselbe
  //    Falle wie bei `founderFskLevels`). Wirkungslos ist sie trotzdem.
  sockets.push(await online(TEST_PORT, unbestaetigt));
  // 1586: Der zweite Platz braucht die Zustimmung des vorhandenen Verwalters.
  // Am Neuen prüft `/child-link` weiterhin KEINE Stufe — genau das misst dieser
  // Fall, und daran ändert die Zustimmung nichts.
  const zweiterLink = await post('/child-link', await signChildLink(kind, unbestaetigt, { consentFrom: verwalter }));
  assertEq(zweiterLink.status, 200, '5 unbestätigtes Konto darf sich eintragen');
  const versuch = await post('/child-settings/update',
    await signGuardianSettingUpdate(unbestaetigt, kind.id, 'fsk', { fsk_level: 6 }));
  assertEq(versuch.status, 403, '5 unbestätigter Verwalter setzt keine Stufe');
  assertEq(versuch.json?.error, 'guardian_not_confirmed', '5 Fehlercode guardian_not_confirmed');

  //    Gegenprobe in der anderen Richtung: `kind` (FSK 6, unbestätigt) ist jetzt
  //    selbst als Verwalter eingetragen — und setzt beim anderen genauso nichts.
  const kindLink = await post('/child-link', await signChildLink(unbestaetigt, kind));
  assertEq(kindLink.status, 200, '5 Gegenrichtung: Verknüpfung angelegt');
  const gegen = await post('/child-settings/update',
    await signGuardianSettingUpdate(kind, unbestaetigt.id, 'fsk', { fsk_level: 6 }));
  assertEq(gegen.status, 403, '5 Gegenrichtung ebenfalls abgewiesen');
  assertEq((await whoami(unbestaetigt.id, unbestaetigt)).json?.fsk_stufe, 0,
    '5 das andere Konto bleibt auf FSK 0');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
