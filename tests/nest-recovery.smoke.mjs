// Smoke: Konto-Rettung per EUDI am echten Nest-Byte-Server (Aufgabe 867).
//
// Der harte Punkt, den dieser Test festnagelt: das Nest hält den Tresor, kann ihn
// aber NICHT öffnen. Deshalb wird hier die App-Seite (Ableitung aus dem
// EUDI-Nachweis + AES-GCM-Seal) mit reinem Node-`crypto` nachgebaut — exakt so,
// wie `src/app/auth/eudi-recovery.ts` es im Browser mit Web-Crypto tut — und
// dann geprüft:
//   * Hinterlegen geht nur mit dem KONTO-Bearer (das darf nur ein Gerät, das
//     schon drin ist).
//   * Abholen geht mit der MARKE aus dem Nachweis — ohne Konto-Geheimnis, denn
//     genau das hat das wiederhergestellte Gerät ja nicht mehr.
//   * Eine falsche Marke bekommt nichts (401), auch nicht der Konto-Bearer.
//   * Der abgeholte Umschlag geht mit dem richtigen Nachweis auf und mit einem
//     falschen nicht — der Daemon selbst hat den Schlüssel nie gesehen.

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCipheriv, createDecipheriv, pbkdf2Sync, hkdfSync, randomBytes } from 'node:crypto';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nest-recovery-'));
const SECRET = 'account-secret-test-867';
const PROOF = 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ';
const WRONG_PROOF = 'ZZZZ-EFGH-JKLM-NPQR-STUV-WXYZ';

// ── Nachbau von src/app/auth/eudi-recovery.ts (Client-Seite) ──────────────────

const ROOT_SALT = 'aregoland/eudi-recovery/v1';
const ROOT_ITERATIONS = 200_000;
const HKDF_SALT_ID = 'aregoland-eudi-recovery-id';
const HKDF_SALT_KEY = 'aregoland-eudi-recovery-key';
const HKDF_INFO = 'v1';

function normalizeProof(raw) {
  return String(raw ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
}

function base64UrlNoPad(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deriveRecoveryMaterial(proofValue) {
  const root = pbkdf2Sync(normalizeProof(proofValue), Buffer.from(ROOT_SALT), ROOT_ITERATIONS, 32, 'sha256');
  const idBits = Buffer.from(hkdfSync('sha256', root, Buffer.from(HKDF_SALT_ID), Buffer.from(HKDF_INFO), 32));
  const key = Buffer.from(hkdfSync('sha256', root, Buffer.from(HKDF_SALT_KEY), Buffer.from(HKDF_INFO), 32));
  return { recoveryId: base64UrlNoPad(idBits), key };
}

/** `iv(12) || ct+tag` als base64 — dasselbe Layout wie der Web-Crypto-Client. */
function sealVault(key, vault) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(vault), 'utf8')), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]).toString('base64');
}

function openVault(key, sealed) {
  const buf = Buffer.from(sealed, 'base64');
  if (buf.length < 12 + 16) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(buf.length - 16));
    const plain = Buffer.concat([decipher.update(buf.subarray(12, buf.length - 16)), decipher.final()]);
    return JSON.parse(plain.toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Zweite, UNABHÄNGIGE Ableitung — Zeile für Zeile der Web-Crypto-Pfad aus
 * `src/app/auth/eudi-recovery.ts` (`deriveEudiRecoveryMaterial`). Stimmen beide
 * Wege nicht überein, hinterlegt die App einen Tresor, den sie nie wieder
 * aufbekommt: der Fehler fiele erst dann auf, wenn jemand sein Gerät WIRKLICH
 * verloren hat — also genau zu spät. Darum hier festgenagelt.
 */
async function deriveRecoveryMaterialWebCrypto(proofValue) {
  const subtle = globalThis.crypto.subtle;
  const enc = new TextEncoder();
  const normalized = normalizeProof(proofValue);
  const pbkdfKey = await subtle.importKey('raw', enc.encode(normalized), 'PBKDF2', false, ['deriveBits']);
  const rootBits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(ROOT_SALT), iterations: ROOT_ITERATIONS },
    pbkdfKey, 256,
  );
  const root = await subtle.importKey('raw', rootBits, 'HKDF', false, ['deriveBits']);
  const idBits = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_ID), info: enc.encode(HKDF_INFO) }, root, 256,
  );
  const keyBits = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_KEY), info: enc.encode(HKDF_INFO) }, root, 256,
  );
  return { recoveryId: base64UrlNoPad(new Uint8Array(idBits)), key: Buffer.from(new Uint8Array(keyBits)) };
}

/** Transport-Umschlag um den PUT-Body (Konto-Schlüssel), wie `pushRecoveryVault`. */
function sealBody(key, obj) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(obj), 'utf8')), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]);
}

async function main() {
  const backend = createFsStorage(dir);
  const store = openNestStore(dir);
  const nest = createNestStorage({ backend, store, limitBytes: null });
  const account = { eudiHash: 'eudi-anchor-867', deviceId: 'AC-1111-2222-3333-4444-5555-6666', deviceName: 'Nest (test)' };
  const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024 };

  const handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account, log: () => {} });
  assert.ok(handle.server, 'Server gestartet');
  // Waits for the server to listen, not a fixed 150 ms: under gate load the clock lost (2585).
  // A failed listen rejects here (`once` throws on 'error') instead of hanging.
  await once(handle.server, 'listening');

  const { key: accountKey, authToken } = deriveNestByteMaterial(SECRET);
  const base = `http://127.0.0.1:${cfg.bytePort}`;
  const accountAuth = { Authorization: `Bearer ${authToken}` };

  const good = deriveRecoveryMaterial(PROOF);
  const wrong = deriveRecoveryMaterial(WRONG_PROOF);
  assert.notStrictEqual(good.recoveryId, wrong.recoveryId, 'anderer Nachweis → andere Marke');
  assert.notStrictEqual(good.key.toString('hex'), wrong.key.toString('hex'), 'anderer Nachweis → anderer Schlüssel');
  // Marke und Schlüssel dürfen NICHT derselbe Wert sein — sonst könnte das Nest
  // aus der gespeicherten Marke den Tresor aufschließen.
  assert.notStrictEqual(
    Buffer.from(good.recoveryId, 'base64url').toString('hex'), good.key.toString('hex'),
    'Marke ≠ Tresor-Schlüssel (getrennte HKDF-Domänen)',
  );
  console.log('  ok  Ableitung: Marke und Schlüssel sind getrennt');

  // Der App-Pfad (Web-Crypto) MUSS dasselbe herausbekommen wie der Node-Pfad —
  // sonst legt die App einen Tresor ab, den niemand je wieder aufbekommt.
  const viaWeb = await deriveRecoveryMaterialWebCrypto(PROOF);
  assert.strictEqual(viaWeb.recoveryId, good.recoveryId, 'Web-Crypto ↔ Node: gleiche Marke');
  assert.strictEqual(viaWeb.key.toString('hex'), good.key.toString('hex'), 'Web-Crypto ↔ Node: gleicher Schlüssel');
  // Getippt mit Leerzeichen und klein geschrieben → derselbe Nachweis.
  const sloppy = await deriveRecoveryMaterialWebCrypto(' abcd efgh jklm npqr stuv wxyz ');
  assert.strictEqual(sloppy.recoveryId, good.recoveryId, 'Abtipp-Toleranz: Groß/klein + Leerzeichen egal');
  console.log('  ok  Web-Crypto ↔ Node identisch (inkl. Abtipp-Toleranz)');

  // ── 1. Nichts hinterlegt → 404 ─────────────────────────────────────────────
  const empty = await fetch(`${base}/nest/recovery`, { headers: { Authorization: `Bearer ${good.recoveryId}` } });
  assert.strictEqual(empty.status, 404, 'ohne Tresor → 404');
  console.log('  ok  ohne hinterlegte Rettung → 404');

  // ── 2. Hinterlegen nur mit Konto-Bearer ────────────────────────────────────
  const vault = {
    v: 1,
    eudi_hash: account.eudiHash,
    account_secret: SECRET,
    guardian_ids: ['AC-AAAA-BBBB-CCCC-DDDD-EEEE-FFFF'],
    created_at: new Date().toISOString(),
  };
  const sealed = sealVault(good.key, vault);
  const putBody = sealBody(accountKey, { recoveryId: good.recoveryId, sealed });

  const putNoAuth = await fetch(`${base}/nest/recovery`, {
    method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: putBody,
  });
  assert.strictEqual(putNoAuth.status, 401, 'PUT ohne Konto-Bearer → 401');

  // Die Marke allein reicht zum HINTERLEGEN nicht — sonst könnte ein Fremder den
  // Tresor überschreiben und den Besitzer aussperren.
  const putWithMark = await fetch(`${base}/nest/recovery`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${good.recoveryId}`, 'Content-Type': 'application/octet-stream' },
    body: putBody,
  });
  assert.strictEqual(putWithMark.status, 401, 'PUT mit Marke statt Konto-Bearer → 401');

  const put = await fetch(`${base}/nest/recovery`, {
    method: 'PUT', headers: { ...accountAuth, 'Content-Type': 'application/octet-stream' }, body: putBody,
  });
  assert.strictEqual(put.status, 200, 'PUT mit Konto-Bearer → 200');
  assert.ok((await put.json()).storedAt, 'storedAt gesetzt');
  console.log('  ok  Hinterlegen nur mit Konto-Bearer');

  // ── 3. Das Nest hält NUR den verschlossenen Umschlag ───────────────────────
  const held = store.loadRecoveryVault();
  assert.strictEqual(held.recoveryId, good.recoveryId, 'Marke gespeichert');
  assert.strictEqual(held.sealed, sealed, 'Umschlag unverändert gespeichert');
  // Aus allem, was auf der Platte des Nests liegt (Konto-Geheimnis, eudi_hash,
  // Marke), darf sich der Tresor NICHT öffnen lassen.
  for (const candidate of [
    deriveNestByteMaterial(SECRET).key,
    Buffer.from(account.eudiHash.padEnd(32, '0').slice(0, 32), 'utf8'),
    Buffer.from(held.recoveryId, 'base64url'),
  ]) {
    assert.strictEqual(openVault(candidate, held.sealed), null, 'Nest-eigenes Material öffnet den Tresor nicht');
  }
  console.log('  ok  Nest kann den Tresor nicht öffnen');

  // ── 4. Abholen mit der Marke — OHNE Konto-Geheimnis ────────────────────────
  const denied = await fetch(`${base}/nest/recovery`, { headers: { Authorization: `Bearer ${wrong.recoveryId}` } });
  assert.strictEqual(denied.status, 401, 'falsche Marke → 401');

  const noMark = await fetch(`${base}/nest/recovery`);
  assert.strictEqual(noMark.status, 401, 'ohne Marke → 401');

  const got = await fetch(`${base}/nest/recovery`, { headers: { Authorization: `Bearer ${good.recoveryId}` } });
  assert.strictEqual(got.status, 200, 'richtige Marke → 200');
  const payload = await got.json();
  assert.strictEqual(payload.ok, true, 'ok true');
  assert.strictEqual(payload.sealed, sealed, 'derselbe Umschlag zurück');
  console.log('  ok  Abholen allein mit der Marke aus dem Nachweis');

  // ── 5. Öffnen: nur der richtige Nachweis ───────────────────────────────────
  assert.strictEqual(openVault(wrong.key, payload.sealed), null, 'falscher Nachweis öffnet nicht');
  const opened = openVault(good.key, payload.sealed);
  assert.ok(opened, 'richtiger Nachweis öffnet');
  assert.strictEqual(opened.eudi_hash, account.eudiHash, 'Konto-Anker im Tresor');
  assert.strictEqual(opened.account_secret, SECRET, 'Konto-Geheimnis im Tresor');
  assert.deepStrictEqual(opened.guardian_ids, vault.guardian_ids, 'Verwalter-IDs im Tresor (876)');
  console.log('  ok  Tresor öffnet nur mit dem richtigen Nachweis');

  // ── 6. Stand-Auskunft: die App darf ihre Anzeige am echten Stand prüfen ────
  // Ohne sie wäre „der Weg zurück steht" nur ein Merker vom letzten Hinterlegen
  // und leuchtete weiter grün, nachdem das Nest neu aufgesetzt wurde.
  const stateNoAuth = await fetch(`${base}/nest/recovery/state`);
  assert.strictEqual(stateNoAuth.status, 401, 'Stand ohne Konto-Bearer → 401');
  const stateMark = await fetch(`${base}/nest/recovery/state`, { headers: { Authorization: `Bearer ${good.recoveryId}` } });
  assert.strictEqual(stateMark.status, 401, 'Stand mit Marke statt Konto-Bearer → 401');
  const state = await (await fetch(`${base}/nest/recovery/state`, { headers: accountAuth })).json();
  assert.strictEqual(state.hasVault, true, 'Tresor gemeldet');
  assert.strictEqual(state.recoveryId, good.recoveryId, 'Marke gemeldet — daran erkennt die App einen Fremd-Tresor');
  assert.ok(state.storedAt, 'Zeitpunkt gemeldet');
  console.log('  ok  Stand-Auskunft fürs Konto-Gerät');

  // ── 7. Fremde Marke überschreibt NICHT von selbst ──────────────────────────
  // Der gefährlichste Fall: ein zweites Gerät des Besitzers hat einen eigenen
  // Nachweis und legt darunter ab. Ginge das still durch, wäre der anderswo
  // aufgeschriebene Nachweis wertlos — und auffallen würde es erst nach einem
  // echten Geräte-Verlust, also genau zu spät.
  const otherSealed = sealVault(wrong.key, { ...vault, account_secret: 'anderes-geheimnis' });
  const clash = await fetch(`${base}/nest/recovery`, {
    method: 'PUT', headers: { ...accountAuth, 'Content-Type': 'application/octet-stream' },
    body: sealBody(accountKey, { recoveryId: wrong.recoveryId, sealed: otherSealed }),
  });
  assert.strictEqual(clash.status, 409, 'andere Marke ohne replace → 409');
  assert.strictEqual(store.loadRecoveryVault().recoveryId, good.recoveryId, 'alter Tresor unangetastet');

  // Derselbe Nachweis darf dagegen jederzeit auffrischen (nach einer
  // Konto-Geheimnis-Rotation ist genau das nötig).
  const refresh = await fetch(`${base}/nest/recovery`, {
    method: 'PUT', headers: { ...accountAuth, 'Content-Type': 'application/octet-stream' },
    body: sealBody(accountKey, { recoveryId: good.recoveryId, sealed: sealVault(good.key, { ...vault, account_secret: 'frisch-rotiert' }) }),
  });
  assert.strictEqual(refresh.status, 200, 'gleiche Marke → auffrischen erlaubt');
  assert.strictEqual(
    openVault(good.key, store.loadRecoveryVault().sealed).account_secret, 'frisch-rotiert',
    'aufgefrischter Inhalt drin',
  );

  // Ausdrücklich ersetzen geht — aber nur auf Ansage.
  const replaced = await fetch(`${base}/nest/recovery`, {
    method: 'PUT', headers: { ...accountAuth, 'Content-Type': 'application/octet-stream' },
    body: sealBody(accountKey, { recoveryId: wrong.recoveryId, sealed: otherSealed, replace: true }),
  });
  assert.strictEqual(replaced.status, 200, 'andere Marke mit replace → 200');
  assert.strictEqual(store.loadRecoveryVault().recoveryId, wrong.recoveryId, 'jetzt die neue Marke');
  // Zurück auf den guten Stand für die restlichen Checks.
  await fetch(`${base}/nest/recovery`, {
    method: 'PUT', headers: { ...accountAuth, 'Content-Type': 'application/octet-stream' },
    body: sealBody(accountKey, { recoveryId: good.recoveryId, sealed, replace: true }),
  });
  console.log('  ok  fremde Marke überschreibt nur auf Ansage');

  // ── 8. Form-Prüfung + Wegwerfen ────────────────────────────────────────────
  const bad = await fetch(`${base}/nest/recovery`, {
    method: 'PUT', headers: { ...accountAuth, 'Content-Type': 'application/octet-stream' },
    body: sealBody(accountKey, { recoveryId: 'zu kurz', sealed }),
  });
  assert.strictEqual(bad.status, 400, 'unplausible Marke → 400');
  assert.strictEqual(store.loadRecoveryVault().recoveryId, good.recoveryId, 'guter Tresor bleibt unangetastet');

  const delNoAuth = await fetch(`${base}/nest/recovery`, { method: 'DELETE' });
  assert.strictEqual(delNoAuth.status, 401, 'DELETE ohne Konto-Bearer → 401');
  assert.ok(store.loadRecoveryVault(), 'Tresor noch da');

  const del = await fetch(`${base}/nest/recovery`, { method: 'DELETE', headers: accountAuth });
  assert.strictEqual(del.status, 200, 'DELETE mit Konto-Bearer → 200');
  assert.strictEqual(store.loadRecoveryVault(), null, 'Tresor weg');
  const afterDel = await fetch(`${base}/nest/recovery`, { headers: { Authorization: `Bearer ${good.recoveryId}` } });
  assert.strictEqual(afterDel.status, 404, 'nach dem Wegwerfen → 404');
  console.log('  ok  Form-Prüfung + Wegwerfen');

  handle.close();
  store.close();
  console.log('nest-recovery smoke: OK');
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
    // A red run skips close() and the server would hold the process until the gate's timeout (2585).
    if (process.exitCode) process.exit();
  });
