// 1714 — POST /fsk/self-set: die Stufe, die ein Konto sich SELBST gibt.
//
// Aras, Deckblatt 1714: „Das ist die harte FSK Stufen, die sollten nicht mehr
// hart sein. Dies soll jeder frei wählen können bei Erstellung der Konto und sie
// beliebig ändern." Entschieden als Grundsatz in 1715; P1 trägt seitdem den
// Block „Ausgesetzt, solange Entwicklungsphase ist".
//
// **AUSGESETZT IST NUR DIE HERKUNFT DER STUFE, NIE IHRE WIRKUNG** — und auch die
// Herkunft ist nicht freigegeben, sondern VERLEGT. Das ist die Zusicherung, die
// dieser Lauf festnagelt: Der Server nimmt weiterhin keine im Vorbeigehen
// gemeldete Stufe entgegen (das war 1056, unser eigener gemessener Fehler — der
// WS-Login schrieb die vom Gerät behauptete Stufe, und damit hob JEDER FREMDE
// ein fremdes Konto auf 18). Sie kommt aus einem eigenen, unterschriebenen
// Aufruf, und WER unterschrieben hat, liest der Server am Anker (**S17**).
//
// Geprüft wird, je Zusicherung ein eigener Halt:
//   1. Ohne/mit falscher Unterschrift          → 403, Stufe unverändert.
//   2. Unterschrift für Stufe 6, eingereicht
//      als Stufe 18                            → 403. Die Stufe ist MIT
//      unterschrieben; sonst wäre eine abgefangene Unterschrift für jede
//      beliebige Stufe gültig.
//   3. B unterschreibt, nennt A's Kennung      → 403. Das ist 1056, und es
//      bleibt zu.
//   4. Ungültige Stufe (7), und die 6 (seit 5022 keine Wahl mehr) → 400.
//   5. Hoch (0 → 21) und RUNTER (21 → 14)      → 200. Das Runter ist die neue
//      Richtung; alle Wege vor 1714 stiegen nur.
//   6. Kontoweit: das Zweitgerät zieht mit — auch nach unten. Ohne das läse
//      `getAccountFsk` (es nimmt das Maximum über alle Zeilen) weiter die alte,
//      höhere Stufe, und die Senkung wäre wirkungslos, und zwar still.
//   7. Verwalter-Ausnahme (2990): ein betreutes Kind unter 12 wählt 0 und 6
//      nicht (403 guardian_sets_fsk) — die setzt sein Verwalter, und der setzt
//      NUR 0 oder 6 (12 → 400 fsk_level_invalid). 12+ schaltet das Kind selbst
//      frei (der Platz des EUDI-Nachweises). Danach greift kein Verwalter-
//      Auftrag mehr (child_self_verified), und die Verknüpfung bleibt (S15).
//   7b. Ohne offene WS-Verbindung trägt der selbst-zertifizierende Weg — der
//      Fall aus dem Eingang, wo die Anmeldung gerade erst anläuft. Mit
//      Gegenprobe: ohne mitgelieferten Schlüssel geht es dort wirklich nicht.
//   8. Der Phasen-Hebel (AREGOLAND_FSK_SELF_SET=0) macht den Weg ganz zu, mit
//      einem Grund statt eines stillen Nein (**P14**). Zweiter Server, weil der
//      Hebel beim Start gelesen wird.
//
// Lauf: node signaling-server/fsk-self-set.smoke.mjs
//
// Verlässlichkeit, gemessen gegen 7fb15b56, je 5 Läufe:
//
// Die letzten zwei Mutanten sind ein PAAR und gehören zusammen gelesen: der eine
// nimmt den Fingerabdruck-Vergleich weg (dann kommt ein Fremder durch), der
// andere den ganzen selbst-zertifizierenden Weg (dann kommt der Eingang nicht
// durch). Nur beide zusammen belegen, dass der Weg da ist UND nichts lockert.
//   heiler Baum 0/5 rot (davor und danach gemessen, beide 0/5).
//   JE HALT EIN EIGENER MUTANT, jeder stirbt an einem ANDEREN:
//     `const valid = true`                       -> Halt 1 (Unterschrift nötig)
//     Unterschrift über ALLE Stufen durchprobiert -> Halt 2 (an die Stufe gebunden)
//     Schlüssel aus dem Paket OHNE Fingerabdruck-
//       Vergleich (`verifyEcdsaSignatureWithJwk`
//       statt `verifyIdentityOwnership`)          -> Halt 3, 5/5 rot (S17, das 1056-Loch)
//     der selbst-zertifizierende Weg wieder weg
//       (`verifyEcdsaSignature` allein)           -> Halt 7b (der Eingangs-Fall)
//     `FSK_LEVELS.includes` entfernt              -> Halt 4 (500 statt 400)
//     eigene Zeile nur `AND fsk_stufe < ?`        -> Halt 5 (das Runter)
//     Weitergabe nur `AND fsk_stufe < ?`          -> Halt 6 (Zweitgerät nach unten)
//     Verwalter-Ausnahme entfernt                 -> Halt 7, 5/5 rot
//       (5685: seit 0 keine eigene Wahl ist, fängt die Stufen-Prüfung die 0
//       schon vorher ab; die Ausnahme ist ein Riegel für eine wachsende Liste
//       und dieser Mutant bleibt heute grün — gemessen ist Halt 4/7 an der 0)
//     Hebel fest auf `true`                       -> Halt 8
//   Und einer, der GRÜN bleiben muss: die interne Funktion umbenannt und alle
//     Grund-Texte umformuliert -> ALL PASS. Der Lauf hängt an der FORM (Status,
//     Fehlercode, tatsächliche Stufe), nicht an Namen oder Wortlaut. Die
//     FEHLERCODES sind dabei bewusst Vertrag und nicht Wortlaut — auf sie
//     schaltet die Oberfläche ihren Grund um (**P14**).
//
// Ein Mutant, der zuerst grün blieb, gehört zur Messung: der Angriff in Halt 3
// legte anfangs `fremder.pubJwk` bei — das Feld heißt `jwk`, der Wert war
// `undefined`, und der Mutant wurde nie erreicht. Das Grün war ein Geist, kein
// Beleg. Darum steht der Feldname jetzt richtig und dauerhaft im Angriff.
//
// Im Deploy-Gate: ja, über den Glob in Phase 1b (`for f in signaling-server/*smoke.mjs`
// in `tests/core-flows-gate.sh`) — die Datei muss dafür nirgends eingetragen
// werden, sie ist mit dem Namen drin.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import {
  makeChildIdentity, signChildLink, whoamiOwnerRequest, signGuardianSettingUpdate,
  signIdentityLink, signEudiRegister, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-self-set-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// Zweiter Server für Schritt 8 — der Phasen-Hebel wird beim Start gelesen.
const OFF_DB = smokeDbPath('fsk-self-set-off-smoke.db');
const OFF_PORT = await smokePort();
const OFF_BASE = `http://127.0.0.1:${OFF_PORT}`;

for (const p of [TEST_DB, OFF_DB]) {
  for (const q of [p, p + '-wal', p + '-shm']) { try { if (existsSync(q)) unlinkSync(q); } catch {} }
}

const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');

/**
 * Unterschreibt genau das, was der Server prüft: `id + 'fsk_self_set' + level + ts`.
 *
 * `signedLevel` / `signedId` weichen bewusst ab, wo ein Angriff sie abweichen
 * ließe — damit die Halte 2 und 3 die BINDUNG messen und nicht bloß, dass
 * überhaupt eine Unterschrift dabei ist.
 */
async function signSelfSet(identity, level, { signedLevel = null, signedId = null, timestamp = null } = {}) {
  const ts = timestamp ?? new Date().toISOString();
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv,
    new TextEncoder().encode((signedId ?? identity.id) + 'fsk_self_set' + (signedLevel ?? level) + ts),
  );
  return { device_id: identity.id, fsk_level: level, signature: b64(sig), timestamp: ts };
}

const allein = await makeChildIdentity();      // wählt frei, hoch und runter
const zweitgeraet = await makeChildIdentity(); // dasselbe Konto, zweites Gerät
const fremder = await makeChildIdentity();     // greift `allein` an
const kind = await makeChildIdentity();        // hat einen Verwalter
const verwalter = await makeChildIdentity();
const hebelKonto = await makeChildIdentity();  // für den ausgeschalteten Server
// 1714: meldet sich NIE per WS an — der Fall aus dem Eingang, wo die Anmeldung
// gerade erst anläuft.
const ohneWs = await makeChildIdentity();

function startServer(db, port, extraEnv = {}) {
  const c = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: db, PORT: port, NODE_ENV: 'test', S3_BUCKET: '', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = [];
  c.stdout.on('data', (b) => out.push(['out', b.toString()]));
  c.stderr.on('data', (b) => out.push(['err', b.toString()]));
  c.exited = null;
  c.on('exit', (code, signal) => { c.exited = { code, signal }; });
  c.out = out;
  return c;
}

const child = startServer(TEST_DB, TEST_PORT, {
  AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [verwalter.id]: 18 }),
});
const offChild = startServer(OFF_DB, OFF_PORT, { AREGOLAND_FSK_SELF_SET: '0' });

async function waitForReady(proc, base, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exited) throw new Error(`Server beim Start beendet (code=${proc.exited.code})`);
    try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body, base = BASE) {
  const r = await fetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function stufe(identity, base = BASE) {
  const init = await whoamiOwnerRequest(identity);
  const r = await fetch(`${base}/whoami/${encodeURIComponent(identity.id)}`, init);
  return (await r.json().catch(() => null))?.fsk_stufe;
}

let failed = false;
const sockets = [];
try {
  await waitForReady(child, BASE);
  await waitForReady(offChild, OFF_BASE);
  console.log('server ready');

  for (const who of [allein, zweitgeraet, fremder, kind, verwalter]) {
    sockets.push(await online(TEST_PORT, who));
  }

  // Vorbedingung: ohne sie prüfen alle Halte darunter gegen ein Konto, das der
  // Server gar nicht führt, und ein 403 wäre trivial wahr.
  assertEq(await stufe(allein), 0, '0 Vorbedingung: das Konto steht am Anfang auf 0');

  // ── 1) Ohne und mit falscher Unterschrift ────────────────────────────────
  const ohne = await post('/fsk/self-set', { device_id: allein.id, fsk_level: 18, timestamp: new Date().toISOString() });
  assertEq(ohne.status, 400, '1 ohne Unterschrift → 400');
  const falsch = await post('/fsk/self-set', {
    ...(await signSelfSet(allein, 18)), signature: b64(new Uint8Array(64)),
  });
  assertEq(falsch.status, 403, '1 mit unbrauchbarer Unterschrift → 403');
  assertEq(falsch.json?.error, 'invalid_signature', '1 Fehlercode invalid_signature');
  assertEq(await stufe(allein), 0, '1 die Stufe ist unverändert');

  // ── 2) Die Unterschrift ist an die STUFE gebunden ────────────────────────
  // Gültig unterschrieben — aber für 6, eingereicht als 18. Ohne die Stufe in
  // der unterschriebenen Zeichenkette ginge das durch.
  const umgebogen = await post('/fsk/self-set', await signSelfSet(allein, 18, { signedLevel: 6 }));
  assertEq(umgebogen.status, 403, '2 Unterschrift für 6, eingereicht als 18 → 403');
  assertEq(await stufe(allein), 0, '2 die Stufe ist unverändert');

  // ── 3) 1056: ein Fremder hebt kein fremdes Konto ─────────────────────────
  // `fremder` unterschreibt mit SEINEM Schlüssel und nennt die Kennung von
  // `allein`. Genau das ging vor 1056b, und genau das bleibt zu.
  // Der Angreifer legt seinen EIGENEN Schlüssel bei. Heute ignoriert der
  // Endpunkt das Feld — es steht trotzdem dauerhaft hier, denn genau daran
  // scheitert der Riegel, wenn ihn jemand später zu einem selbst-zertifizierenden
  // Pfad umbaut (wie ihn `/child-link` aus gutem Grund hat). Ohne das Feld misst
  // dieser Halt nur, dass der Anker BENUTZT wird, nicht dass ein mitgelieferter
  // Schlüssel abgelehnt wird.
  const angriff = await post('/fsk/self-set', {
    ...(await signSelfSet(fremder, 18, { signedId: allein.id })), device_id: allein.id, public_key_jwk: fremder.jwk,
  });
  assertEq(angriff.status, 403, '3 fremde Unterschrift auf fremder Kennung → 403');
  assertEq(await stufe(allein), 0, '3 das angegriffene Konto bleibt auf 0');

  // ── 4) Ungültige Stufe ───────────────────────────────────────────────────
  const krumm = await post('/fsk/self-set', await signSelfSet(allein, 7));
  assertEq(krumm.status, 400, '4 Stufe 7 → 400');
  assertEq(krumm.json?.error, 'fsk_level_invalid', '4 Fehlercode fsk_level_invalid');
  const sechs = await post('/fsk/self-set', await signSelfSet(allein, 6));
  assertEq(sechs.status, 400, '4 Stufe 6 ist keine Wahl mehr → 400 (5022)');
  assertEq(sechs.json?.error, 'fsk_level_invalid', '4 die 6: Fehlercode fsk_level_invalid');
  // 5685 (Vision 1B.2B.3C, ceo 5685b): 0 is the start level, no own choice.
  const null0 = await post('/fsk/self-set', await signSelfSet(allein, 0));
  assertEq(null0.status, 400, '4 Stufe 0 ist keine eigene Wahl → 400 (5685)');
  assertEq(null0.json?.error, 'fsk_level_invalid', '4 die 0: Fehlercode fsk_level_invalid');
  assertEq(await stufe(allein), 0, '4 die Startstufe 0 bleibt stehen');

  // ── 5) Hoch und runter ───────────────────────────────────────────────────
  const hoch = await post('/fsk/self-set', await signSelfSet(allein, 21));
  assertEq(hoch.status, 200, '5 hoch: 0 → 21 angenommen (5022)');
  assertEq(await stufe(allein), 21, '5 das Konto steht auf 21');

  const runter = await post('/fsk/self-set', await signSelfSet(allein, 14));
  assertEq(runter.status, 200, '5 RUNTER: 21 → 14 angenommen (die neue Richtung)');
  assertEq(await stufe(allein), 14, '5 das Konto steht auf 14');

  // ── 6) Kontoweit — auch nach unten ───────────────────────────────────────
  // Beide Geräte an denselben Konto-Anker hängen, dann von EINEM aus setzen.
  const anker = 'selfset' + 'a'.repeat(57);
  await post('/eudi/register', await signEudiRegister(allein, anker));
  await post('/identity/link', await signIdentityLink(zweitgeraet, anker));
  assertEq(await stufe(allein), 14, '6 Vorbedingung: der Anker hat die Stufe nicht verstellt');

  await post('/fsk/self-set', await signSelfSet(allein, 18));
  assertEq(await stufe(zweitgeraet), 18, '6 das Zweitgerät zieht nach OBEN mit');
  const kontoRunter = await post('/fsk/self-set', await signSelfSet(allein, 12));
  assertEq(kontoRunter.status, 200, '6 Senkung angenommen');
  assertEq(await stufe(zweitgeraet), 12, '6 das Zweitgerät zieht auch nach UNTEN mit');

  // ── 7) Verwalter-Ausnahme (2990) ─────────────────────────────────────────
  await post('/child-link', await signChildLink(kind, verwalter));
  assertEq(await stufe(kind), 0, '7 Vorbedingung: das betreute Kind steht auf 0');
  // 5685: 0 is nobody's own choice — the level check refuses it before the
  // guardian exception is asked.
  const kindSechs = await post('/fsk/self-set', await signSelfSet(kind, 0));
  assertEq(kindSechs.status, 400, '7 betreutes Kind unter 12 setzt 0 nicht selbst');
  assertEq(kindSechs.json?.error, 'fsk_level_invalid', '7 Fehlercode fsk_level_invalid (5685)');
  assertEq(await stufe(kind), 0, '7 seine Stufe ist unverändert');

  // Der Verwalter setzt 6 — und nur 0 oder 6: die 12 ist kein Verwalter-Wert mehr.
  const verwalterZwoelf = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kind.id, 'fsk', { fsk_level: 12 }));
  assertEq(verwalterZwoelf.status, 400, '7 der Verwalter setzt 12 nicht');
  assertEq(verwalterZwoelf.json?.error, 'fsk_level_invalid', '7 Fehlercode fsk_level_invalid');
  assertEq(await stufe(kind), 0, '7 die 12 vom Verwalter kam nicht an');
  const verwalterSechs = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kind.id, 'fsk', { fsk_level: 6 }));
  assertEq(verwalterSechs.status, 200, '7 der Verwalter setzt 6');
  assertEq(await stufe(kind), 6, '7 und die 6 kommt an');

  // 12+ schaltet das Kind selbst frei — der Platz des EUDI-Nachweises.
  const kindAchtzehn = await post('/fsk/self-set', await signSelfSet(kind, 18));
  assertEq(kindAchtzehn.status, 200, '7 das betreute Kind schaltet 18 selbst frei');
  assertEq(await stufe(kind), 18, '7 und die Wahl kommt an');
  const abZwoelf = await post('/fsk/self-set', await signSelfSet(kind, 12));
  assertEq(abZwoelf.status, 200, '7 ab 12 wählt das Kind frei, auch nach unten bis 12');
  assertEq(await stufe(kind), 12, '7 und die Wahl kommt an');

  // Ab 12 greift kein Verwalter-Auftrag mehr — und die Absage ist
  // `child_self_verified`, nicht `not_guardian`: die Verknüpfung steht noch (S15).
  const nachher = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kind.id, 'fsk', { fsk_level: 6 }));
  assertEq(nachher.status, 403, '7 ab 12 kein Verwalter-Auftrag');
  assertEq(nachher.json?.error, 'child_self_verified', '7 die Verknüpfung bleibt (S15)');
  assertEq(await stufe(kind), 12, '7 nichts wurde gesenkt');

  // ── 7b) Ohne offene WS-Verbindung — der Fall aus dem Eingang ─────────────
  //
  // `verifyEcdsaSignature` liest den Schlüssel ausschließlich aus einer FERTIG
  // angemeldeten WS-Verbindung. Im Eingang gibt es die noch nicht: das Konto ist
  // eine Sekunde alt, die Anmeldung läuft gerade erst an. Ohne den
  // selbst-zertifizierenden Weg (`verifyIdentityOwnership` mit mitgeliefertem
  // Schlüssel) scheiterte die Wahl dort mit `invalid_signature` — und die
  // Oberfläche schriebe „die Bestätigung auf deinem Gerät kam nicht zustande",
  // also den FALSCHEN Grund (**P14**).
  //
  // Dieses Konto meldet sich nirgends an. Damit der Server es überhaupt kennt,
  // legt der Anker seine Zeile an — genau der Weg, den auch der Eingang geht
  // (`createOwnAccount` ruft `/eudi/register`, bevor die Wahl kommt).
  const ohneWsAnker = 'nows' + 'b'.repeat(60);
  await post('/eudi/register', await signEudiRegister(ohneWs, ohneWsAnker));
  assertEq(await stufe(ohneWs), 0, '7b Vorbedingung: das Konto steht auf 0');

  // Erst die Gegenprobe: OHNE mitgelieferten Schlüssel geht es wirklich nicht.
  // Ohne sie misst der Halt darunter nur, dass irgendetwas durchkommt.
  const ohneSchluessel = await post('/fsk/self-set', await signSelfSet(ohneWs, 16));
  assertEq(ohneSchluessel.status, 403, '7b ohne WS und ohne Schlüssel → 403 (die Gegenprobe)');

  const mitSchluessel = await post('/fsk/self-set', {
    ...(await signSelfSet(ohneWs, 16)), public_key_jwk: ohneWs.jwk,
  });
  assertEq(mitSchluessel.status, 200, '7b ohne WS, mit eigenem Schlüssel → angenommen');
  assertEq(await stufe(ohneWs), 16, '7b und die Wahl kommt an');

  // ── 8) Der Phasen-Hebel ──────────────────────────────────────────────────
  sockets.push(await online(OFF_PORT, hebelKonto));
  assertEq(await stufe(hebelKonto, OFF_BASE), 0, '8 Vorbedingung: das Konto steht auf 0');
  const zu = await post('/fsk/self-set', await signSelfSet(hebelKonto, 18), OFF_BASE);
  assertEq(zu.status, 403, '8 Hebel aus → 403');
  assertEq(zu.json?.error, 'self_set_disabled', '8 Fehlercode self_set_disabled');
  // Kein stilles Nein: der Grund steht dabei (**P14**).
  assertEq(typeof zu.json?.message === 'string' && zu.json.message.length > 10, true, '8 mit einem Grund für Menschen');
  assertEq(await stufe(hebelKonto, OFF_BASE), 0, '8 die Stufe ist unverändert');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of child.out.slice(-15)) console.error(`[${s}] ${l.trimEnd()}`);
  for (const [s, l] of offChild.out.slice(-5)) console.error(`[off:${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  offChild.kill('SIGKILL');
  for (const p of [TEST_DB, OFF_DB]) {
    for (const q of [p, p + '-wal', p + '-shm']) { try { if (existsSync(q)) unlinkSync(q); } catch {} }
  }
  process.exit(failed ? 1 : 0);
}
