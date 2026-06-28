// Gegenseitige Terminal-Kopplung des Nest-Knotens (Aufgabe 598b).
//
// Der Knoten tritt einem bestehenden Konto bei — OHNE Bildschirm/Kamera, über das
// Terminal des Besitzers (nur wer Zugriff auf den Server hat, kann koppeln). Anders
// als die frühere Ein-Weg-Kopplung (577c) gibt es jetzt einen Code in JEDE Richtung,
// damit kein Mitleser sich dazwischenschiebt:
//
//  1. Der Knoten erzeugt seine Identität und druckt CODE S in die Konsole — seine
//     öffentliche Identität (Aregoland-ID + Public-Key) plus ein Info-Block
//     (Name/Host/OS/Zeit) für den Annehmen-Dialog der App. Kein Geheimnis.
//  2. Der Besitzer fügt Code S in der App ein (Wolke → „Nest hinzufügen").
//  3. Die App zeigt „Ein Nest will sich verbinden" mit den Infos → Annehmen/Ablehnen.
//  4. Bei Annehmen erzeugt die App CODE A (kurzer Bestätigungs-Code), zeigt ihn an
//     UND schickt ihn — zusammen mit dem Konto-Anker (eudi_hash) — Ende-zu-Ende
//     verschlüsselt gegen den Public-Key des Knotens per Inbox-Relay zu. Der Server
//     sieht nur Ciphertext, puffert nichts.
//  5. Der Knoten entschlüsselt den Anker, kennt damit den erwarteten Code A und
//     VERLANGT ihn am Terminal. Nur bei Übereinstimmung verknüpft er sich per
//     /identity/link (selbst signiert) als Speicher-Gerät (cloud_device_mode='storage').
//
// Damit ist der Loop beidseitig vom selben Menschen bestätigt: Code S reist
// Terminal→App (Mensch tippt ihn ein), Code A reist App→Terminal (Mensch tippt ihn
// zurück). Wer nur Code S abgreift, kann den Knoten nicht kapern — er bräuchte
// zusätzlich den Terminal-Zugang UND den entschlüsselbaren Anker.
//
// EUDI-Slot: In der Testphase ist das Alter Selbstauskunft — ein echter EUDI-Bind
// kommt später (~2027). Die Verknüpfung selbst ist schon der EUDI-Anker-Pfad.

import { createInterface } from 'readline';
import { openSync, createReadStream } from 'fs';
import { hostname, type as osType, release as osRelease } from 'os';
import { WebSocket } from 'ws';
import { importPrivateKey, signWithKey } from '../identity.js';
import {
  deriveDeviceIdFromJwk,
  decryptNestPairAnchor,
  buildNestPairCode,
  NEST_PAIR_ANCHOR_TYPE,
  NEST_PAIR_ACK_TYPE,
} from './account-crypto.js';

/** Sammelt den öffentlichen Info-Block für den Annehmen-Dialog (wer/was/wo/wann).
 *  Alles öffentlich, kein Geheimnis. `ts` = wann der Code erzeugt wurde. */
function collectNodeInfo(cfg) {
  return {
    name: cfg.deviceName,                 // wer  — Geräte-Name (Nest (<host>))
    kind: 'nest-storage',                 // was  — Speicher-Knoten
    host: hostname(),                     // wo   — Server-Name
    os: `${osType()} ${osRelease()}`.trim(),
    ts: new Date().toISOString(),         // wann — Erzeugungs-Zeit
  };
}

/** Druckt Code S + die Anleitung in die Konsole. */
function printPairingCode(deviceId, code, log) {
  log('');
  log('═══════════════════════════════════════════════════════════════════════');
  log('  Nest-Knoten koppeln — Schritt 1 von 2');
  log('');
  log('  Füge diesen Code in der App ein:');
  log('    Wolke → Geräte & Sicherung → „Nest hinzufügen" → Code einfügen');
  log('');
  log(`  Aregoland-ID dieses Knotens: ${deviceId}`);
  log('');
  log('  Code S (eine Zeile, komplett kopieren):');
  log('');
  log(`  ${code}`);
  log('');
  log('  Danach zeigt die App „Ein Nest will sich verbinden" → Annehmen.');
  log('  (Strg+C bricht ab.)');
  log('═══════════════════════════════════════════════════════════════════════');
  log('');
}

/**
 * Wartet auf den verschlüsselten Nest-Kopplungs-Anker in der eigenen Inbox und
 * gibt eudi_hash + erwarteten Code A zurück. Bleibt verbunden, bis der Anker kommt
 * (reconnect bei Abbruch) — der Besitzer hat Zeit.
 */
function waitForAnchor({ wsUrl, deviceId, privateKeyJwk, reconnectMs, log }) {
  return new Promise((resolve) => {
    let settled = false;
    let ws = null;

    const connect = () => {
      if (settled) return;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        log(`[nest-pairing] Verbindung fehlgeschlagen: ${err.message} — neuer Versuch …`);
        setTimeout(connect, reconnectMs);
        return;
      }
      ws.on('open', () => {
        try { ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${deviceId}` })); } catch {}
        log('[nest-pairing] Warte auf das Annehmen in der App …');
      });
      ws.on('message', async (raw) => {
        if (settled) return;
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch { return; }
        if (msg.type !== NEST_PAIR_ANCHOR_TYPE || typeof msg.sealed !== 'string') return;
        try {
          const { eudiHash, codeA, scannerName } = await decryptNestPairAnchor(privateKeyJwk, deviceId, msg.sealed);
          settled = true;
          try { ws.close(); } catch {}
          resolve({ eudiHash, codeA, scannerName, from: typeof msg.from === 'string' ? msg.from : null });
        } catch (err) {
          // Fremder/kaputter Anker — ignorieren, weiter warten.
          log(`[nest-pairing] Anker nicht entschlüsselbar (wird ignoriert): ${err.message}`);
        }
      });
      ws.on('close', () => { if (!settled) setTimeout(connect, reconnectMs); });
      ws.on('error', (err) => { log(`[nest-pairing] Socket-Fehler: ${err.message}`); try { ws.close(); } catch {} });
    };
    connect();
  });
}

/** Öffnet eine interaktive Eingabe-Quelle: bevorzugt das echte Terminal (/dev/tty),
 *  damit die Code-A-Abfrage auch dann funktioniert, wenn der Installer per
 *  `curl … | bash` läuft (dann ist stdin die Pipe, nicht die Tastatur). Gibt null
 *  zurück, wenn kein Terminal verfügbar ist (z.B. systemd-Dienst). */
function openTtyInput(log) {
  if (process.stdin.isTTY) return { input: process.stdin, close: () => {} };
  try {
    const fd = openSync('/dev/tty', 'r');
    const stream = createReadStream(null, { fd });
    return { input: stream, close: () => { try { stream.close(); } catch {} } };
  } catch {
    log('[nest-pairing] Kein interaktives Terminal — Code A kann nicht abgefragt werden.');
    return null;
  }
}

/** Fragt Code A am Terminal ab und prüft ihn gegen den erwarteten Wert. Erlaubt
 *  ein paar Fehlversuche (Vertipper) und bricht sonst sauber ab. Vergleich
 *  unabhängig von Groß-/Kleinschreibung und Leerzeichen. */
async function confirmCodeA({ expected, scannerName, log }) {
  const tty = openTtyInput(log);
  if (!tty) return false;
  const rl = createInterface({ input: tty.input, output: process.stdout, terminal: false });
  const ask = (q) => new Promise((res) => rl.question(q, res));
  const norm = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');

  log('');
  log('═══════════════════════════════════════════════════════════════════════');
  log('  Nest-Knoten koppeln — Schritt 2 von 2');
  if (scannerName) log(`  Anfrage von: ${scannerName}`);
  log('  Die App zeigt jetzt einen Bestätigungs-Code (Code A).');
  log('═══════════════════════════════════════════════════════════════════════');

  let ok = false;
  try {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const typed = await ask('  Code A aus der App hier eingeben: ');
      if (norm(typed) === norm(expected)) { ok = true; break; }
      log(`  Code stimmt nicht. Bitte erneut (Versuch ${attempt}/5).`);
    }
  } finally {
    rl.close();
    tty.close();
  }
  if (!ok) log('[nest-pairing] Kein gültiger Code A — Kopplung abgebrochen.');
  return ok;
}

/** POST-Helfer mit JSON-Body. */
async function postJson(serverUrl, path, body) {
  const res = await fetch(`${serverUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { ok: res.ok, status: res.status, json, text };
}

/**
 * Verknüpft dieses Gerät unter dem eudi_hash (/identity/link, selbst signiert)
 * und setzt seinen Wolke-Modus auf 'storage' (/identity/cloud-device-mode).
 */
async function linkAsStorageDevice({ serverUrl, eudiHash, identity, deviceId, deviceName, log }) {
  const privateKey = await importPrivateKey(identity.privateKeyJwk);
  const timestamp = new Date().toISOString();
  const signature = await signWithKey(privateKey, `${deviceId}identity_link${eudiHash}${timestamp}`);

  const link = await postJson(serverUrl, '/identity/link', {
    eudi_hash: eudiHash,
    device_id: deviceId,
    device_name: deviceName,
    key_material: 'software',
    public_key_jwk: identity.publicKeyJwk,
    signature,
    timestamp,
  });
  if (!link.ok) {
    throw new Error(`identity/link fehlgeschlagen (HTTP ${link.status}): ${link.json?.error ?? link.text}`);
  }
  log(`[nest-pairing] Knoten verknüpft (${deviceId}).`);

  // Speicher-Modus setzen — Mitgliedschaft unter dem EUDI reicht als Auth.
  const mode = await postJson(serverUrl, '/identity/cloud-device-mode', {
    eudi_hash: eudiHash,
    device_id: deviceId,
    target_device_id: deviceId,
    mode: 'storage',
  });
  if (!mode.ok) {
    log(`[nest-pairing] Hinweis: Speicher-Modus konnte nicht automatisch gesetzt werden (HTTP ${mode.status}) — in der App „Dauer-Sicherung" wählen.`);
  } else {
    log('[nest-pairing] Speicher-Modus aktiv.');
  }
}

/**
 * Schickt die Erfolgs-Bestätigung an die Inbox des koppelnden App-Geräts — reiner
 * Live-Relay (kein Puffer). Best-effort: kurz verbinden, joinen, senden, schließen.
 * Scheitert das, steht die Kopplung trotzdem; die App zeigt dann „noch nicht
 * bestätigt", obwohl sie geklappt hat.
 */
function sendPairAck({ wsUrl, scannerId, deviceId, log }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; try { ws.close(); } catch {} resolve(); };
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      resolve();
      return;
    }
    const timer = setTimeout(finish, 4000);
    ws.on('open', () => {
      try {
        ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${scannerId}` }));
        ws.send(JSON.stringify({ type: NEST_PAIR_ACK_TYPE, from: deviceId, ok: true }));
        log('[nest-pairing] Erfolgs-Bestätigung an die App gesendet.');
      } catch {}
      setTimeout(() => { clearTimeout(timer); finish(); }, 800);
    });
    ws.on('error', () => { clearTimeout(timer); finish(); });
  });
}

/**
 * Führt die komplette gegenseitige Terminal-Kopplung aus und persistiert die
 * Konto-Bindung im Nest-Store. Gibt das Konto-Snapshot zurück, oder null, wenn die
 * Bestätigung (Code A) fehlschlug/abgebrochen wurde.
 */
export async function runNestPairing({ cfg, identity, store, log }) {
  const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);

  const code = buildNestPairCode(deviceId, identity.publicKeyJwk, collectNodeInfo(cfg));
  printPairingCode(deviceId, code, log);

  const { eudiHash, codeA, scannerName, from } = await waitForAnchor({
    wsUrl: cfg.wsUrl,
    deviceId,
    privateKeyJwk: identity.privateKeyJwk,
    reconnectMs: cfg.pairingPollMs,
    log,
  });

  // Gegenseitiger Beweis: Code A am Terminal verlangen, BEVOR verknüpft wird.
  const confirmed = await confirmCodeA({ expected: codeA, scannerName, log });
  if (!confirmed) return null;

  await linkAsStorageDevice({
    serverUrl: cfg.serverUrl,
    eudiHash,
    identity,
    deviceId,
    deviceName: cfg.deviceName,
    log,
  });

  // Der App bestätigen, dass die Kopplung vollzogen ist (sonst „noch nicht
  // bestätigt"). Reiner Live-Relay an deren Inbox (Server speichert nichts).
  if (from) {
    await sendPairAck({ wsUrl: cfg.wsUrl, scannerId: from, deviceId, log });
  }

  const account = {
    eudiHash,
    deviceId,
    deviceName: cfg.deviceName,
    cloudDeviceMode: 'storage',
    linkedAt: new Date().toISOString(),
  };
  store.saveAccount(account);
  log('[nest-pairing] Kopplung abgeschlossen — dieser Knoten ist jetzt ein Speicher-Gerät des Kontos.');
  return account;
}
