// Sicherheits-Regression Aufgabe 281 — /child-link verlangt kryptografischen
// Nachweis, dass das KIND die Verwalter-Verknüpfung autorisiert hat.
//
// Angriff (vorher live ausnutzbar): Wer eine fremde Aregoland-ID kennt, trug
// sich blind als Verwalter ein UND setzte das Opfer auf FSK 0. Jetzt blockiert:
//   1. Ohne Signatur/Timestamp                       → 400.
//   2. Falscher Public-Key (passt nicht zur child_id) → 403 key_id_mismatch.
//   3. Signatur mit fremdem Schlüssel (Angreifer)     → 403 invalid_signature.
//   4. Abgelaufener Timestamp                          → 400 timestamp_expired.
//   5. Gültige, vom Kind signierte Verknüpfung         → 200 + Verwalter gesetzt.
//   6. Kein FSK-0-Nebeneffekt ohne gültige Verknüpfung (Opfer ohne Eintrag
//      bleibt ohne Eintrag, kein heimliches Anlegen).
//
// 1353d: Die Unterschrift des Kindes allein reicht nicht mehr — der VERWALTER
// muss die Verknüpfung selbst bestätigen. Sein Code trägt nur seine
// Geräte-Kennung, und die hat jeder Kontakt liegen; wer sie kannte, hängte sich
// ungefragt als Kind an einen Fremden. Dazu geprüft:
//   7. Kind-Unterschrift ohne Verwalter-Teil           → 403 guardian_confirmation_required,
//      und danach steht beim Verwalter NICHTS.
//   8. Verwalter-Unterschrift von einem Fremden        → 403 invalid_guardian_signature.
//  10. Aufruf nach dem Muster vor 1357, ohne Einmal-Teil → 400 link_ticket_required.
//  11. Einmal-Teil in kaputter Form                     → 400 link_ticket_required.
//  12. Einmal-Teil vertauscht (Unterschrift deckt ihn)  → 403 invalid_signature.
//   9. Verwalter-Unterschrift auf eine ANDERE Bitte    → 403 (der Zeitstempel der
//      Bitte steckt im signierten String, also nicht ummünzbar).
//
// Lauf: node signaling-server/child-link-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity, signChildLink, whoamiOwnerRequest, makeChildLinkTicket } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-link-auth-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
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
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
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
// Aufgabe 280: sensible Felder gibt es nur gegen Eigentümer-Nachweis. `signer`
// (Identität mit priv/jwk) signiert die Anfrage; ohne `signer` unsigniert.
async function whoami(id, signer) {
  const init = signer ? await whoamiOwnerRequest(signer) : undefined;
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`, init);
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const ATTACKER = 'are-attacker-281';      // will sich als Verwalter eintragen
  const victim = await makeChildIdentity();  // Opfer-Kind, dessen ID öffentlich ist

  // 1) Roher Angriff von früher: nur die beiden IDs, kein Nachweis → 400.
  const r1 = await post('/child-link', { child_id: victim.id, parent_id: ATTACKER });
  assertEq(r1.status, 400, '1 unsignierter Angriff abgelehnt');

  // 2) Angreifer legt eigenen Schlüssel bei (passt nicht zur Opfer-ID) → 403.
  const attackerKp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const attackerJwk = await subtle.exportKey('jwk', attackerKp.publicKey);
  const ts2 = new Date().toISOString();
  // 1357: Der Einmal-Teil muss formgültig mitkommen, sonst prallt der Aufruf
  // schon an `link_ticket_required` ab und dieser Fall misst nicht mehr den
  // Schlüssel-Anker, den er messen soll.
  const ticket2 = makeChildLinkTicket();
  const sig2Raw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'child_link' + ATTACKER + ts2 + '.' + ticket2));
  const r2 = await post('/child-link', {
    child_id: victim.id, parent_id: ATTACKER,
    child_public_key_jwk: attackerJwk,
    signature: Buffer.from(sig2Raw).toString('base64'), timestamp: ts2,
    link_ticket: ticket2,
  });
  assertEq(r2.status, 403, '2 fremder Public-Key Status');
  assertEq(r2.json?.error, 'key_id_mismatch', '2 fremder Public-Key Fehler');

  // 3) Angreifer legt den ECHTEN Opfer-Key bei, signiert aber mit eigenem
  //    Private-Key (hat den privaten Schlüssel des Opfers nicht) → 403.
  const ts3 = new Date().toISOString();
  const ticket3 = makeChildLinkTicket();
  const sig3Raw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'child_link' + ATTACKER + ts3 + '.' + ticket3));
  const r3 = await post('/child-link', {
    child_id: victim.id, parent_id: ATTACKER,
    child_public_key_jwk: victim.jwk,
    signature: Buffer.from(sig3Raw).toString('base64'), timestamp: ts3,
    link_ticket: ticket3,
  });
  assertEq(r3.status, 403, '3 fremde Signatur Status');
  assertEq(r3.json?.error, 'invalid_signature', '3 fremde Signatur Fehler');

  // 4) Gültige Signatur, aber Timestamp älter als das Fenster → 400.
  //    1353d: Das Fenster ist 24 h (die Bitte wartet beim Verwalter), nicht mehr
  //    5 Minuten — der Test misst darum ab 25 h.
  const staleTs = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const ticket4 = makeChildLinkTicket();
  const staleSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, victim.priv,
    new TextEncoder().encode(victim.id + 'child_link' + ATTACKER + staleTs + '.' + ticket4));
  const r4 = await post('/child-link', {
    child_id: victim.id, parent_id: ATTACKER,
    child_public_key_jwk: victim.jwk,
    signature: Buffer.from(staleSig).toString('base64'), timestamp: staleTs,
    link_ticket: ticket4,
  });
  assertEq(r4.status, 400, '4 abgelaufener Timestamp Status');
  assertEq(r4.json?.error, 'timestamp_expired', '4 abgelaufener Timestamp Fehler');

  // 10) 1357: Ein Aufruf nach dem Muster von VOR 1357 — vollständig und richtig
  //     unterschrieben, nur ohne Einmal-Teil. Er muss abprallen, sonst stürbe der
  //     alte Code nur am Empfangs-Gate des Verwalters und nicht am Endpunkt
  //     (**S12**: unmöglich gemacht, nicht bloß in der Oberfläche verboten).
  const parentFuerAlt = await makeChildIdentity();
  const alterBody = await signChildLink(victim, parentFuerAlt);
  delete alterBody.link_ticket;
  const r10 = await post('/child-link', alterBody);
  assertEq(r10.status, 400, '10 ohne Einmal-Teil Status');
  assertEq(r10.json?.error, 'link_ticket_required', '10 ohne Einmal-Teil Fehler');

  // 11) Ein Teil in falscher Form (zu kurz / falsches Alphabet) zählt genauso
  //     wenig wie keiner.
  for (const kaputt of ['', 'abc', 'ABCDEF012345', '0123456789abcd', 'zzzzzzzzzzzz']) {
    const r11 = await post('/child-link', { ...(await signChildLink(victim, parentFuerAlt)), link_ticket: kaputt });
    assertEq(r11.json?.error, 'link_ticket_required', `11 kaputter Einmal-Teil ${JSON.stringify(kaputt)} abgewiesen`);
  }

  // 12) Und die Unterschrift deckt den Teil wirklich: derselbe Body mit einem
  //     ANDEREN, formgültigen Teil prallt an der Unterschrift ab. Sonst tauschte
  //     ihn der blinde Relay unterwegs aus.
  const r12 = await post('/child-link', { ...(await signChildLink(victim, parentFuerAlt)), link_ticket: makeChildLinkTicket() });
  assertEq(r12.status, 403, '12 vertauschter Einmal-Teil Status');
  assertEq(r12.json?.error, 'invalid_signature', '12 vertauschter Einmal-Teil Fehler');

  // 6a) Bis hierhin darf KEIN Eintrag fürs Opfer entstanden sein (kein FSK-0-
  //     Nebeneffekt, kein heimliches Anlegen durch fehlgeschlagene Versuche).
  const beforeValid = await whoami(victim.id);
  assertEq(beforeValid.status, 404, '6a Opfer hat nach Angriffen KEINEN Eintrag');

  // 7) 1353d: Kind unterschreibt, VERWALTER nicht → nichts entsteht.
  const parent = await makeChildIdentity();
  const r7 = await post('/child-link', await signChildLink(victim, parent, { guardian: false }));
  assertEq(r7.status, 403, '7 ohne Verwalter-Bestätigung Status');
  assertEq(r7.json?.error, 'guardian_confirmation_required', '7 ohne Verwalter-Bestätigung Fehler');
  const after7 = await whoami(victim.id);
  assertEq(after7.status, 404, '7 Opfer hat weiterhin KEINEN Eintrag');

  // 8) 1353d: Ein Fremder unterschreibt den Verwalter-Teil → abgewiesen.
  const stranger = await makeChildIdentity();
  const body8 = await signChildLink(victim, parent, { guardian: false });
  const gTs8 = new Date().toISOString();
  const gSig8 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, stranger.priv,
    new TextEncoder().encode(parent.id + 'child_link_confirm' + victim.id + body8.timestamp + gTs8));
  const r8 = await post('/child-link', {
    ...body8,
    guardian_signature: Buffer.from(gSig8).toString('base64'),
    guardian_timestamp: gTs8,
    guardian_public_key_jwk: stranger.jwk,
  });
  assertEq(r8.status, 403, '8 fremde Verwalter-Signatur Status');
  assertEq(r8.json?.error, 'key_id_mismatch', '8 fremder Verwalter-Schlüssel Fehler');

  // 9) 1353d: Der Verwalter bestätigt eine ANDERE Bitte, die Unterschrift wird auf
  //    diese hier umgemünzt. Der Zeitstempel der Bitte steckt im signierten
  //    String, also passt sie nicht.
  const fremdeBitte = await signChildLink(victim, parent);
  // Die beiden Bitten müssen verschiedene Zeitstempel tragen — sonst sind sie
  // dieselbe Bitte, und der Test misst nichts. `new Date()` löst in Millisekunden
  // auf, zwei Aufrufe hintereinander fallen also regelmäßig zusammen (in 8 Läufen
  // dreimal gemessen). Darum kurz warten UND nachrechnen, statt sich darauf zu
  // verlassen.
  await new Promise((r) => setTimeout(r, 5));
  const eigeneBitte = await signChildLink(victim, parent, { guardian: false });
  assertEq(eigeneBitte.timestamp !== fremdeBitte.timestamp, true, '9 die zwei Bitten sind wirklich verschieden');
  const r9 = await post('/child-link', {
    ...eigeneBitte,
    guardian_signature: fremdeBitte.guardian_signature,
    guardian_timestamp: fremdeBitte.guardian_timestamp,
    guardian_public_key_jwk: fremdeBitte.guardian_public_key_jwk,
  });
  assertEq(r9.status, 403, '9 ummünzte Verwalter-Signatur Status');
  assertEq(r9.json?.error, 'invalid_guardian_signature', '9 ummünzte Verwalter-Signatur Fehler');
  const after9 = await whoami(victim.id);
  assertEq(after9.status, 404, '9 Opfer hat NACH allen Angriffen keinen Eintrag');

  // 5) Echte Verknüpfung: Kind UND Verwalter unterschreiben → 200, Verwalter gesetzt.
  const PARENT = parent.id;
  const r5 = await post('/child-link', await signChildLink(victim, parent));
  assertEq(r5.status, 200, '5 gültige Verknüpfung Status');
  assertEq(r5.json?.ok, true, '5 gültige Verknüpfung ok');

  const after = await whoami(victim.id, victim);
  assertEq(after.json?.guardian_1, PARENT, '5 Verwalter ist der ECHTE Elternteil, nicht der Angreifer');
  assertEq(after.json?.fsk_stufe, 0, '5 FSK 0 nur als Folge der autorisierten Verknüpfung');

  // Aufgabe 280: UNSIGNIERT darf /whoami die sensiblen Felder NICHT mehr
  // herausgeben — guardian_1/2, is_child, linked_children fehlen. Seit 1276
  // auch die Stufe: sie sagt einem Fremden, ob hier ein Kind steht (R4).
  const leak = await whoami(victim.id);
  assertEq(leak.status, 200, '280 unsigniert weiter 200 (kein Fehler)');
  assertEq(leak.json?.guardian_1, undefined, '280 unsigniert KEIN guardian_1');
  assertEq(leak.json?.is_child, undefined, '280 unsigniert KEIN is_child');
  assertEq(leak.json?.linked_children, undefined, '280 unsigniert KEIN linked_children');
  assertEq(leak.json?.fsk_stufe, undefined, '1276 unsigniert KEINE fsk_stufe');

  // Fremder Signaturversuch (Angreifer-Schlüssel, der NICHT zur Opfer-ID hasht)
  // bleibt unautorisiert — sensible Felder fehlen weiter.
  const forgedTs = Date.now().toString();
  const forgedSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'whoami' + forgedTs));
  // 2955br: the owner proof travels only in the POST body (a query proof is
  // ignored altogether), so the forged proof goes there too.
  const forged = await fetch(`${BASE}/whoami/${encodeURIComponent(victim.id)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sig: Buffer.from(forgedSig).toString('base64'), ts: forgedTs, pubkey: attackerJwk }),
  });
  const forgedJson = await forged.json().catch(() => null);
  assertEq(forgedJson?.guardian_1, undefined, '280 fremde Signatur bleibt unautorisiert');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
