// Smoke-Test für den Server-Anker eines Hauses (Card 6.83).
//
// Der Server führt den Gründer in eigenen Zeilen — `public_spaces.gruender_id`
// (Verzeichnis-Eintrag) und `space_subscriptions.gruender_id` (Anker auch für
// private Häuser). Wechselt der Gründer auf den Geräten (manuelle Übergabe oder
// Inaktivitäts-Nachfolge), erfuhr der Server davon nie: der Anker blieb auf dem
// alten Gründer stehen, und der neue konnte weder den Verzeichnis-Eintrag
// pflegen noch sonst eine Gründer-Aktion ausführen.
//
// `POST /spaces/:id/founder-anchor` zieht den Anker nach. Zwei Formen:
//   * Abgabe   — signiert vom EINGETRAGENEN Anker-Gründer (Body mit
//     `new_founder_id`). Wer den Anker hält, darf ihn weitergeben.
//   * Anspruch — signiert vom neuen Gründer (ohne `new_founder_id`), aber nur,
//     wenn der Anker-Gründer nachweislich lange still ist. Solange er
//     Lebenszeichen sendet, ist der Anker unbeweglich.
// Die Erbfolge selbst prüft der Server NICHT (er kennt weder Mitglieder noch
// `heirOrder` — P2P); das validieren die Clients lokal, wie bei `heir-accept`.
//
// Lauf: `node signaling-server/founder-anchor.smoke.mjs`.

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



    // ── Auth-Tor ──────────────────────────────────────────────────────────────

    await check('unsigniert → 401 signature_required', async () => {
      const res = await fetch(anchorUrl('space-anchor-auth'), {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('fremde Signatur (ID-Spoofing) → 401 invalid_signature', async () => {
      // Mallory behauptet, der Erbe zu sein, signiert aber mit SEINEM Schlüssel.
      const ts = Date.now();
      const canonical = `space-founder-anchor-claim|space-anchor-auth|${heir.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await claim('space-anchor-auth', heir, { timestamp: ts, signature });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const res = await claim('space-anchor-auth', heir, { timestamp: Date.now() - 6 * 60 * 1000 });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    await check('Haus ohne Anker → 404 unknown_space (legt KEINE Zeile an)', async () => {
      const res = await claim('space-anchor-unbekannt', heir);
      assertEq(res.status, 404, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'unknown_space', 'error');
    });

    // ── Aktiver Gründer behält seinen Anker ───────────────────────────────────

    const publicSpace = gebundeneHausKennung(founder.deviceId, 'anchor-public');
    await check('Vorbereitung: Verzeichnis-Eintrag angelegt', async () => {
      const res = await registerSpace(publicSpace, founder);
      assertEq(res.status, 200, 'status');
    });

    await check('Anspruch bei aktivem Gründer → 409 founder_active', async () => {
      // Der Verzeichnis-Eintrag wurde eben aufgefrischt — das ist ein frisches
      // Lebenszeichen, also bleibt der Anker unbeweglich.
      const res = await claim(publicSpace, heir);
      assertEq(res.status, 409, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'founder_active', 'error');
    });

    await check('Abgabe durch Nicht-Anker → 403 not_anchor', async () => {
      const res = await give(publicSpace, mallory, mallory.deviceId);
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_anchor', 'error');
    });

    await check('Anspruch des Ankers auf sich selbst → 200 unchanged', async () => {
      const res = await claim(publicSpace, founder);
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.unchanged, true, 'unchanged');
      assertEq(data.anchor, founder.deviceId, 'anchor');
    });

    // ── Abgabe durch den eingetragenen Gründer ────────────────────────────────

    await check('Abgabe durch den Anker → 200, Anker steht auf dem Nachfolger', async () => {
      const res = await give(publicSpace, founder, heir.deviceId);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).anchor, heir.deviceId, 'anchor');
    });

    await check('nach der Abgabe: der Nachfolger pflegt den Verzeichnis-Eintrag', async () => {
      // Das ist der eigentliche Zweck — vorher antwortete `POST /spaces` dem
      // neuen Gründer mit 403 „nicht der Gründer dieses Raums", und der Eintrag
      // wäre 30 Tage nach dem letzten Lebenszeichen des ALTEN Gründers aus dem
      // Verzeichnis gefallen.
      const res = await registerSpace(publicSpace, heir, 'Anker-Testhaus (Nachfolger)');
      assertEq(res.status, 200, 'status');
    });

    await check('nach der Abgabe: der alte Gründer ist raus → 403 beim Verzeichnis', async () => {
      const res = await registerSpace(publicSpace, founder);
      assertEq(res.status, 403, 'status');
    });

    await check('nach der Abgabe: der alte Gründer kann den Anker nicht zurückholen', async () => {
      const res = await give(publicSpace, founder, founder.deviceId);
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_anchor', 'error');
    });

    // ── Anspruch, wenn der Server kein Lebenszeichen mehr kennt ───────────────

    const privateSpace = gebundeneHausKennung(founder.deviceId, 'anchor-privat');
    let privateSpaceAlId = null;
    await check('Vorbereitung: Abo-Zeile als Anker eines privaten Hauses', async () => {
      // 1130a: angelegt vom angemeldeten Gründer (FSK 18) — gegründet wird ab 18.
      const res = await initSubscription(privateSpace, founder);
      assertEq(res.status, 200, 'status');
      privateSpaceAlId = (await res.json()).al_id ?? null;
    });

    // ── 1101c: JEDES Haus bekommt seine AL-H-ID, immer ───────────────────────
    //
    // Aras: „jedes Haus soll immer eine eigene ID bekommen, immer." Die Vergabe
    // hing vorher am Verzeichnis (`POST /spaces`) — ein Haus, das nicht in der
    // Suche steht, bekam nie eine. Jetzt vergibt der Gründer-Anker sie: derselbe
    // Aufruf, den der Gründer beim Mount für JEDES seiner Häuser macht.

    await check('1101c: das Haus bekommt seine AL-H-ID ohne Verzeichnis-Eintrag', async () => {
      assertTrue(typeof privateSpaceAlId === 'string' && privateSpaceAlId.startsWith('AL-H-'),
        `AL-H-ID erwartet, bekam ${JSON.stringify(privateSpaceAlId)}`);
      // Die Gegenprobe zur Bedingung aus dem Auftrag: die Kennung darf NICHT
      // über einen Verzeichnis-Eintrag laufen. Es gibt keinen — der Server
      // kennt von diesem Haus weiterhin keinen Namen, keine Beschreibung,
      // keine Tags und keine Mitgliederzahl.
      const dir = await fetch(`${BASE}/spaces?q=${encodeURIComponent(privateSpace)}`);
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

    await check('Vorbereitung: Anker liegt auf einer ID ohne jedes Lebenszeichen', async () => {
      // 1130a: Die Übergabe ist der Weg, auf dem ein Anker heute auf einer ID
      // landen kann, von der der Server nie etwas gehört hat.
      const res = await give(privateSpace, founder, deadFounder.deviceId);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).anchor, deadFounder.deviceId, 'anchor');
    });

    await check('Anspruch ohne jedes Lebenszeichen → 200, Anker wandert', async () => {
      // Kein Verzeichnis-Eintrag und kein Konto-Heartbeat: der Server kennt vom
      // Anker-Gründer überhaupt kein Lebenszeichen mehr. Bliebe der Anker dann
      // stehen, wäre er für immer auf einer toten ID eingefroren.
      const res = await claim(privateSpace, heir);
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.anchor, heir.deviceId, 'anchor');
      assertEq(data.unchanged, false, 'unchanged');
    });

    await check('Anker-Wechsel gilt auch für die Abo-Zeile', async () => {
      // Ohne diese Zeile wäre ein leerer Token nicht von einem gültigen zu
      // unterscheiden — beide gäben unten dasselbe her, und der Fall prüfte
      // nur noch sich selbst.
      assertTrue(!!tokens[heir.deviceId], 'Sitzungs-Nachweis des Erben liegt vor');
      // Gelesen wird als der ERBE — er ist nach dem Wechsel der Gründer, also der
      // Einzige, dem der Server die Zeile noch zeigt (1273 Schritt D).
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(privateSpace)}/subscription`,
        { headers: { 'x-session-token': tokens[heir.deviceId] ?? '' } });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).gruender_id, heir.deviceId, 'gruender_id');
    });

    await check('1101c: die AL-H-ID überlebt den Gründer-Wechsel', async () => {
      // Sie gehört dem HAUS, nicht dem Menschen — ein Erbe erbt sie mit.
      const res = await initSubscription(privateSpace, heir);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).al_id, privateSpaceAlId, 'al_id');
    });

    // ── Laufende Erben-Übergabe hat Vorrang ──────────────────────────────────

    await check('Erben-Übergabe bleibt dem Erben-Weg vorbehalten', async () => {
      // Solange eine Übergabe läuft, entscheidet `heir-accept` samt lokaler
      // Erbfolge-Prüfung der Clients — sonst ließe sich sie über den Anker
      // umgehen. Ohne laufende Übergabe (heutiger Stand) gibt es nichts zu
      // umgehen; die Statusabfrage muss dann leer sein.
      // Mit dem Nachweis des Erben gefragt (seit 1273 Schritt D filtert der Weg
      // je Kennung nach Zugehörigkeit) — sonst wäre das leere Ergebnis unten
      // schon durch den Riegel erklärt und sagte über die Übergabe nichts.
      assertTrue(!!tokens[heir.deviceId], 'Sitzungs-Nachweis des Erben liegt vor');
      const res = await fetch(`${BASE}/spaces/founder-deletion-status?space_ids=${encodeURIComponent(privateSpace)}`,
        { headers: { 'x-session-token': tokens[heir.deviceId] ?? '' } });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(Object.keys(data.deletions ?? {}).length, 0, 'keine laufende Übergabe');
    });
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

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
