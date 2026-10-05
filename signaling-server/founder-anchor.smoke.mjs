// Der Server-Anker eines Hauses — und die Tür, die 1617 zugemacht hat (Card 6.83).
//
// Der Server führt den Gründer in eigenen Zeilen — `public_spaces.gruender_id`
// (Verzeichnis-Eintrag) und `space_subscriptions.gruender_id` (Anker auch für
// private Häuser). Wer dort steht, pflegt den Verzeichnis-Eintrag, setzt das
// Abo, veröffentlicht die Anwesenheits-Liste. Der Anker ist also die Antwort auf
// „wem gehört dieses Haus".
//
// BIS 1617 GAB ES VIER WEGE, IHN OHNE UNSER ZUTUN ZU BEWEGEN:
//   * `POST /spaces/:id/founder-anchor` mit `new_founder_id`  — Abgabe (`give`)
//   * `POST /spaces/:id/founder-anchor` ohne `new_founder_id` — Anspruch (`claim`)
//   * `POST /spaces/:id/heir-accept`                          — der Erbe nimmt an
//   * `POST /spaces/:id/heir-decline`                         — der nächste rückt
//
// Aras (1617c): „nieder damit komplett und ein Button Gründer Übertragung
// beantragen. Das wars dann. Keine Automatisierung, keine Erbfolge, nichts der
// gleichen. Damit schließen wir diese Tür zu, damit kann keiner manipulieren
// oder hacken oder sonst noch was machen."
//
// DIESER LAUF IST DER TÜRWÄCHTER. Er wird rot, sobald einer der vier Wege
// wieder etwas bewegt.
//
// UND ER MISST NICHT DIE ANTWORT, SONDERN DIE WIRKUNG. Ein Lauf, der „404"
// zusichert, ist grün, sobald der Server gar nicht läuft — 404 ist auch das,
// was ein abgestürzter Prozess über einen Reverse-Proxy hinterlässt. Darum
// zweierlei:
//
//   1. EIN ANKER DER MESSUNG ganz oben: ein Weg, den es SICHER gibt
//      (`POST /space-founder-transfer-request`), antwortet wie erwartet. Ohne
//      ihn sagt kein einziges „geht nicht" darunter etwas aus.
//   2. Jeder ausgebaute Weg wird KORREKT UNTERSCHRIEBEN versucht — genau so,
//      wie er vor 1617 funktioniert hätte — und danach wird der Anker
//      NACHGELESEN. Zugesichert ist nicht „der Endpunkt sagt nein", sondern
//      „das Haus gehört danach noch demselben Menschen".
//
// Was an ihre Stelle getreten ist, misst `space-founder-transfer.smoke.mjs`:
// der Gründer beantragt, ein Mensch bei uns gibt frei, der Benannte nimmt
// selbst an ([[6.117]]).
//
// GEMESSEN — die Zahlen stehen am Ende dieser Datei.
//
// Lauf: `node signaling-server/founder-anchor.smoke.mjs`.
// Im Deploy-Gate: ja, Phase 1b sammelt `signaling-server/*.smoke.mjs` per Glob.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('founder-anchor-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`${label}`);
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: nur die volle 96-Bit-ID zertifiziert sich selbst — Spiegel von
  // deriveDeviceIdFromJwk in server.js. Der Endpunkt prüft den mitgelieferten
  // public_key_jwk selbst-zertifizierend, also genügt sie (kein WS-Login nötig).
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}

const JSON_H = { 'Content-Type': 'application/json' };

function anchorUrl(spaceId) {
  return `${BASE}/spaces/${encodeURIComponent(spaceId)}/founder-anchor`;
}

async function claim(spaceId, who, overrides = {}) {
  const timestamp = overrides.timestamp ?? Date.now();
  const canonical = `space-founder-anchor-claim|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = overrides.signature ?? await signCanonical(who.privateKey, canonical);
  return fetch(anchorUrl(spaceId), {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ device_id: who.deviceId, signature, timestamp, public_key_jwk: who.publicKeyJwk }),
  });
}

async function give(spaceId, who, newFounderId) {
  const timestamp = Date.now();
  const canonical = `space-founder-anchor-give|${spaceId}|${who.deviceId}|${newFounderId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  return fetch(anchorUrl(spaceId), {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ device_id: who.deviceId, new_founder_id: newFounderId, signature, timestamp, public_key_jwk: who.publicKeyJwk }),
  });
}

/** Der Erben-Weg, wie er vor 1617 aussah — korrekt unterschrieben. */
async function heirAccept(spaceId, who) {
  const timestamp = Date.now();
  const canonical = `space-heir-accept|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  return fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/heir-accept`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ device_id: who.deviceId, signature, timestamp, public_key_jwk: who.publicKeyJwk }),
  });
}
async function heirDecline(spaceId, who) {
  const timestamp = Date.now();
  const canonical = `space-heir-decline|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  return fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/heir-decline`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ device_id: who.deviceId, signature, timestamp, public_key_jwk: who.publicKeyJwk }),
  });
}

/** Verzeichnis-Eintrag anlegen/auffrischen — nur der eingetragene Gründer darf das. */
async function registerSpace(spaceId, who, name = 'Anker-Testhaus') {
  const timestamp = Date.now();
  const canonical = `register-space|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  return fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, name, beschreibung: '', sprache: 'de', tags: [], mitgliederzahl: 1,
      gruender_id: who.deviceId, fsk: 18,
      signature, timestamp, gruender_public_key_jwk: who.publicKeyJwk,
    }),
  });
}

/** Abo-Zeile anlegen — der Gründer-Anker auch für rein private Häuser. */
async function initSubscription(spaceId, who) {
  const timestamp = Date.now();
  const canonical = `space-sub-init|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  return fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ gruender_id: who.deviceId, signature, timestamp, gruender_public_key_jwk: who.publicKeyJwk }),
  });
}

// 1057c: Identitäten VOR dem Server-Start — ihre IDs müssen in die
// Hand-Freischalt-Liste, die der Server beim Hochfahren einliest.
const founder = await generateIdentity();
const heir = await generateIdentity();
const mallory = await generateIdentity();
// 1057c: Eigene Identität für den Teil „der Server kennt gar kein Lebenszeichen
// mehr". Sie meldet sich NIE an — genau das ist ihr Zweck. Die drei oben müssen
// sich dagegen einmal anmelden (Alters-Riegel am Verzeichnis), und ein WS-Login
// hinterlässt ein Lebenszeichen, das diesen Fall sonst unmöglich machte.
//
// 1130a: Sie legt den Anker deshalb nicht mehr selbst an — Häuser gründet nur
// noch FSK 18, und die Stufe steht in `user_auth`, also genau in der Zeile, die
// es hier nicht geben darf. Der Anker wird ihr jetzt ÜBERGEBEN (`give`), von
// einem angemeldeten Erwachsenen. Das trifft den echten Fall sogar besser: der
// Anker landet auf jemandem, der danach nie wieder auftaucht.
const deadFounder = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // 1057c: Ein öffentliches Haus veröffentlicht nur, wer FSK 16 hat.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.deviceId]: 18, [heir.deviceId]: 18, [mallory.deviceId]: 18,
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    // 1057c: Ein öffentliches Haus veröffentlicht nur, wer FSK 16 hat — und die
    // hand-geprüfte Stufe schreibt der Server beim WS-Login in die Konto-Zeile
    // (applyManualAccountFsk). Dieser Test arbeitet sonst rein über signierte
    // HTTP-Aufrufe mit selbst-zertifizierendem Schlüssel; die drei Konten melden
    // sich darum einmal kurz an und gehen sofort wieder offline (an der geprüften
    // Anker-Mechanik ändert das nichts).
    // 1273 Schritt D: Die Lese-Wege am Haus verlangen jetzt den `x-session-token`
    // aus genau diesem Login. Er überlebt das Schließen der Leitung (er hängt am
    // Gerät, nicht am Socket), also greifen wir ihn hier ab und benutzen ihn
    // weiter unten.
    const tokens = {};
    for (const who of [founder, heir, mallory]) {
      const ws = await online(TEST_PORT, { id: who.deviceId, jwk: who.publicKeyJwk, priv: who.privateKey },
        { onAuthOk: (m) => { tokens[who.deviceId] = m.session_token ?? null; } });
      ws.close();
    }
    await new Promise((r) => setTimeout(r, 250));



    // ── ANKER DER MESSUNG: ein Weg, den es SICHER gibt ───────────────────────
    //
    // Ohne diesen Punkt sagt kein „geht nicht" weiter unten etwas aus: ein
    // abgestürzter Server antwortet auf ALLES mit nichts, und der Lauf wäre
    // grün, während in Wahrheit gar nichts gemessen wurde. Gefragt wird der
    // Weg, der die vier ausgebauten ERSETZT — er muss antworten, und zwar mit
    // seiner eigenen Absage, nicht mit „gibt es nicht".
    await check('Anker der Messung: der Antrags-Weg antwortet (ohne Unterschrift 401)', async () => {
      // Vollständiger Rumpf bis auf die Unterschrift: so antwortet der Endpunkt
      // mit SEINEM eigenen Riegel (401), nicht mit der Pflichtfeld-Absage davor.
      // Ein 400 „missing_fields" wäre auch eine Antwort, sagte aber nur, dass
      // irgendetwas den Pfad annimmt — nicht, dass der Nachweis-Riegel steht.
      const res = await fetch(`${BASE}/space-founder-transfer-request`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: 'egal', gruender_id: 'egal', neuer_gruender_id: 'egal2',
          uebergabe: { v: 1 }, empfaenger_name: 'X', institution: 'Y',
          email: 'a@b.de', begruendung: 'Anker der Messung',
        }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    // ── Das Haus, an dem gemessen wird ───────────────────────────────────────

    const publicSpace = gebundeneHausKennung(founder.deviceId, 'anchor-public');
    await check('Vorbereitung: Verzeichnis-Eintrag angelegt', async () => {
      const res = await registerSpace(publicSpace, founder);
      assertEq(res.status, 200, 'status');
    });
    await check('Vorbereitung: die Abo-Zeile trägt den Gründer als Anker', async () => {
      const res = await initSubscription(publicSpace, founder);
      assertEq(res.status, 200, 'status');
    });

    // Der Anker wird an ZWEI Stellen nachgelesen, und beide müssen zusammen
    // stimmen: die Abo-Zeile (die Wahrheit für jedes Haus) und die Wirkung im
    // Verzeichnis (nur der eingetragene Gründer darf ihn auffrischen). Eine
    // Stelle allein könnte auseinanderlaufen, ohne dass es auffällt — genau
    // dieser Riss ist der Defekt, den 1569 meldet.
    async function ankerIst(wer, label) {
      assertTrue(!!tokens[founder.deviceId], 'Sitzungs-Nachweis des Gründers liegt vor');
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(publicSpace)}/subscription`,
        { headers: { 'x-session-token': tokens[wer.deviceId] ?? tokens[founder.deviceId] ?? '' } });
      assertEq(res.status, 200, `${label}: Abo-Zeile lesbar`);
      assertEq((await res.json()).gruender_id, wer.deviceId, `${label}: gruender_id`);
      const dir = await registerSpace(publicSpace, wer);
      assertEq(dir.status, 200, `${label}: er pflegt den Verzeichnis-Eintrag`);
    }

    await check('Vorbereitung: der Anker steht wirklich auf dem Gründer', async () => {
      await ankerIst(founder, 'Ausgangslage');
    });

    // ── TÜRWÄCHTER: die vier ausgebauten Wege bewegen nichts ─────────────────
    //
    // Jeder Versuch ist KORREKT UNTERSCHRIEBEN und genau so gebaut, wie er vor
    // 1617 funktioniert hätte. Gemessen wird nicht die Antwort, sondern der
    // Anker danach.

    await check('AUSGEBAUT: Abgabe durch den Anker-Gründer bewegt nichts (give)', async () => {
      const res = await give(publicSpace, founder, heir.deviceId);
      assertTrue(!res.ok, `erwartet: kein Erfolg, bekam ${res.status}`);
      await ankerIst(founder, 'nach give');
    });

    await check('AUSGEBAUT: Anspruch eines anderen bewegt nichts (claim)', async () => {
      const res = await claim(publicSpace, heir);
      assertTrue(!res.ok, `erwartet: kein Erfolg, bekam ${res.status}`);
      await ankerIst(founder, 'nach claim');
    });

    await check('AUSGEBAUT: der Erbe kann nicht annehmen (heir-accept)', async () => {
      const res = await heirAccept(publicSpace, heir);
      assertTrue(!res.ok, `erwartet: kein Erfolg, bekam ${res.status}`);
      await ankerIst(founder, 'nach heir-accept');
    });

    await check('AUSGEBAUT: der Erbe kann nicht ablehnen (heir-decline)', async () => {
      const res = await heirDecline(publicSpace, heir);
      assertTrue(!res.ok, `erwartet: kein Erfolg, bekam ${res.status}`);
      await ankerIst(founder, 'nach heir-decline');
    });

    await check('AUSGEBAUT: die Übergabe-Statusabfrage gibt es nicht mehr', async () => {
      // Sie war der Weg, auf dem ein Gerät erfuhr, dass es an der Reihe ist.
      // Ohne sie fängt keine Übernahme mehr an.
      assertTrue(!!tokens[heir.deviceId], 'Sitzungs-Nachweis des Erben liegt vor');
      const res = await fetch(`${BASE}/spaces/founder-deletion-status?space_ids=${encodeURIComponent(publicSpace)}`,
        { headers: { 'x-session-token': tokens[heir.deviceId] ?? '' } });
      assertTrue(!res.ok, `erwartet: kein Erfolg, bekam ${res.status}`);
    });

    await check('und der Fremde kommt auf keinem der Wege an den Anker', async () => {
      // Mallory gehört zu diesem Haus überhaupt nicht. Vor 1617 war er der
      // Angreifer aus 1582: der Anspruch-Weg fragte weder nach Zugehörigkeit
      // noch nach Rang.
      for (const versuch of [
        () => claim(publicSpace, mallory),
        () => give(publicSpace, mallory, mallory.deviceId),
        () => heirAccept(publicSpace, mallory),
      ]) {
        const res = await versuch();
        assertTrue(!res.ok, `erwartet: kein Erfolg, bekam ${res.status}`);
      }
      await ankerIst(founder, 'nach den Fremd-Versuchen');
    });

    // ── 1101c: JEDES Haus bekommt seine AL-H-ID, immer ───────────────────────
    //
    // Aras: „jedes Haus soll immer eine eigene ID bekommen, immer." Die Vergabe
    // hing vorher am Verzeichnis (`POST /spaces`) — ein Haus, das nicht in der
    // Suche steht, bekam nie eine. Jetzt vergibt der Gründer-Anker sie: derselbe
    // Aufruf, den der Gründer beim Mount für JEDES seiner Häuser macht.
    //
    // Steht hier und nicht bei den Türen darüber, weil es dieselbe Zeile
    // betrifft und denselben Aufruf — nicht, weil es dazugehört.

    const privateSpace = gebundeneHausKennung(founder.deviceId, 'anchor-privat');
    let privateSpaceAlId = null;
    await check('Vorbereitung: Abo-Zeile als Anker eines privaten Hauses', async () => {
      const res = await initSubscription(privateSpace, founder);
      assertEq(res.status, 200, 'status');
      privateSpaceAlId = (await res.json()).al_id ?? null;
    });

    await check('1101c: das Haus bekommt seine AL-H-ID ohne Verzeichnis-Eintrag', async () => {
      assertTrue(typeof privateSpaceAlId === 'string' && privateSpaceAlId.startsWith('AL-H-'),
        `AL-H-ID erwartet, bekam ${JSON.stringify(privateSpaceAlId)}`);
      // Die Gegenprobe zur Bedingung aus dem Auftrag: die Kennung darf NICHT
      // über einen Verzeichnis-Eintrag laufen. Es gibt keinen — der Server
      // kennt von diesem Haus weiterhin keinen Namen, keine Beschreibung,
      // keine Tags und keine Mitgliederzahl.
      const dir = await fetch(`${BASE}/spaces?q=${encodeURIComponent(privateSpace)}`,
        { headers: { 'x-session-token': tokens[founder.deviceId] ?? '' } });
      assertEq(dir.status, 200, 'status');
      const treffer = ((await dir.json()).spaces ?? []).filter((sp) => sp.space_id === privateSpace);
      assertEq(treffer.length, 0, 'kein Verzeichnis-Eintrag entstanden');
    });

    await check('1101c: die AL-H-ID ist unveränderlich (first-wins)', async () => {
      // Der Anker-Aufruf läuft bei jedem Mount erneut. Zöge er jedes Mal eine
      // neue Nummer, wäre die Kennung wertlos.
      const res = await initSubscription(privateSpace, founder);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).al_id, privateSpaceAlId, 'al_id');
    });

    // „Die AL-H-ID überlebt den Gründer-Wechsel" stand bis 1617 hier und ist
    // nach `space-founder-transfer.smoke.mjs` gewandert: dort gibt es einen
    // echten Gründer-Wechsel, hier keinen mehr.

  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

// ── GEMESSEN, nicht geschätzt ───────────────────────────────────────────────
//
// Gegen `4c7d142` (main, 06.09.2026), Node v22.22.1: 5 von 5 Läufen grün, je 13
// Prüfungen, kein Flackern.
//
// DER MUTANT, UM DEN ES HIER GEHT, ist nicht ein weggenommener Riegel, sondern
// ein WIEDER EINGEBAUTER WEG — genau das, was ein späterer Umbau tun würde:
//
//   * `POST /spaces/:id/heir-accept` neu angelegt, so schlicht wie möglich
//     (Kennung aus dem Rumpf, `swingFounderAnchor`, 200) → 3 Halte rot, stirbt
//     an „AUSGEBAUT: der Erbe kann nicht annehmen". Rot wird dabei auch
//     `founder-gone-action.smoke.mjs` (2 Halte).
//
// Dazu der Riegel, der den Weg heute zuhält:
//   * `GET /spaces` wieder per Präfix statt exakt (Phantom-Akzeptanz)
//     → 1 rot, stirbt an „AUSGEBAUT: die Übergabe-Statusabfrage gibt es nicht
//     mehr". Das ist kein erfundener Fall: genau so stand es beim Bauen da, und
//     die ausgebaute Statusabfrage antwortete mit 200 samt Haus-Verzeichnis.
//
// WAS DIESER LAUF NICHT MISST, ausdrücklich: den Modus-Riegel IN
// `moveFounderAnchor`. Er ist über HTTP nicht erreichbar, solange die Endpunkte
// weg sind — ein Mutant darauf bleibt hier grün. Gemessen wird er direkt an der
// Funktion, in `space-founder-transfer.smoke.mjs` (Halte M1/M2). Beides zusammen
// ist der doppelte Boden: der Weg ist zu, und falls jemand einen neuen daneben
// baut, hält die Funktion.

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
