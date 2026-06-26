// Terminal-Kopplung des persönlichen Nest-Geräts (Aufgabe 577c).
//
// Das Nest-Gerät tritt einem bestehenden Konto bei wie jedes neue Gerät
// (src/app/lib/device-pairing.ts), nur OHNE Bildschirm/Kamera — die Kopplung
// läuft über das Terminal des Besitzers (SSH; nur wer Zugriff auf den Server
// hat, kann koppeln). Ablauf:
//
//  1. Das Nest-Gerät erzeugt seine Identität und druckt einen KOPPEL-CODE in die
//     Konsole — NUR seine öffentliche Identität (Aregoland-ID + Public-Key, kein
//     Geheimnis), exakt das kompakte Format des Geräte-QR (580 kompakt; 582c
//     einheitliches Kennzeichen `AG1d:<deviceId>:<rohPunkt-base64url>`, gebaut via buildDeviceAddCode).
//  2. Der Besitzer fügt den Code in der App ein (Wolke → Geräte & Sicherung →
//     „Gerät hinzufügen" → „Code einfügen"). Die App verschlüsselt ihren Konto-
//     Anker (eudi_hash) Ende-zu-Ende gegen den Public-Key des Nest-Geräts und
//     stellt ihn per Inbox-Relay zu (Server sieht nur Ciphertext, puffert nichts).
//  3. Das Nest-Gerät lauscht auf `inbox:<seine-id>`, entschlüsselt den Anker mit
//     seinem Private-Key und verknüpft sich per /identity/link (selbst signiert)
//     als Speicher-Gerät (cloud_device_mode='storage').
//
// EUDI-Slot: In der Testphase ist das Alter Selbstauskunft — ein echter EUDI-
// Bind kommt später (~2027). Die Verknüpfung selbst ist schon der EUDI-Anker-
// Pfad (eudi_hash), nur die Alters-Verbürgung fehlt noch. Kein FSK-/Verwalter-
// Gate: jeder darf so ein Gerät einrichten; bei Kindern koppelt der Verwalter
// (der Server propagiert Verwalter + FSK automatisch beim Link, 503b).

import { WebSocket } from 'ws';
import { importPrivateKey, signWithKey } from '../identity.js';
import {
  deriveDeviceIdFromJwk,
  decryptAccountAnchor,
  buildDeviceAddCode,
  DEVICE_ADD_ANCHOR_TYPE,
  DEVICE_ADD_ACK_TYPE,
} from './account-crypto.js';

/** Druckt den Koppel-Code + die Anleitung in die Konsole. */
function printPairingCode(deviceId, code, log) {
  log('');
  log('═══════════════════════════════════════════════════════════════════════');
  log('  Nest-Gerät koppeln — Code in der Aregoland-App einfügen:');
  log('');
  log('    Wolke → Geräte & Sicherung → „Gerät hinzufügen" → „Code einfügen"');
  log('');
  log(`  Aregoland-ID dieses Geräts: ${deviceId}`);
  log('');
  log('  Koppel-Code (eine Zeile, komplett kopieren):');
  log('');
  log(`  ${code}`);
  log('');
  log('  Danach verbindet sich das Gerät von selbst. (Strg+C bricht ab.)');
  log('═══════════════════════════════════════════════════════════════════════');
  log('');
}

/**
 * Wartet auf den verschlüsselten Konto-Anker in der eigenen Inbox und gibt den
 * eudi_hash zurück. Bleibt verbunden, bis der Anker kommt (reconnect bei
 * Verbindungs-Abbruch) — der Besitzer hat Zeit.
 */
function waitForAnchor({ wsUrl, deviceId, privateKeyJwk, reconnectMs, log }) {
  return new Promise((resolve, reject) => {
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
        log('[nest-pairing] Warte auf Kopplung in der App …');
      });
      ws.on('message', async (raw) => {
        if (settled) return;
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch { return; }
        if (msg.type !== DEVICE_ADD_ANCHOR_TYPE || typeof msg.sealed !== 'string') return;
        try {
          const eudiHash = await decryptAccountAnchor(privateKeyJwk, deviceId, msg.sealed);
          settled = true;
          try { ws.close(); } catch {}
          log(`[nest-pairing] Konto-Anker empfangen (von ${String(msg.from ?? '?').slice(0, 18)}…)`);
          resolve({ eudiHash, from: typeof msg.from === 'string' ? msg.from : null });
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
  log(`[nest-pairing] Gerät verknüpft (${deviceId}).`);

  // Speicher-Modus setzen — Mitgliedschaft unter dem EUDI reicht als Auth.
  const mode = await postJson(serverUrl, '/identity/cloud-device-mode', {
    eudi_hash: eudiHash,
    device_id: deviceId,
    target_device_id: deviceId,
    mode: 'storage',
  });
  if (!mode.ok) {
    // Nicht fatal — die Verknüpfung steht; der Modus kann auch in der App gesetzt
    // werden. Sichtbar melden statt still schlucken.
    log(`[nest-pairing] Hinweis: Speicher-Modus konnte nicht automatisch gesetzt werden (HTTP ${mode.status}) — in der App „Speicher-Gerät" wählen.`);
  } else {
    log('[nest-pairing] Speicher-Modus aktiv.');
  }
}

/**
 * 582i: Schickt die Empfangs-Bestätigung an die Inbox des scannenden Geräts —
 * reiner Live-Relay (kein Puffer). Best-effort: kurz verbinden, joinen, senden,
 * schließen. Scheitert das (Netz), bleibt es bei „Noch nicht bestätigt" in der
 * App — die Kopplung selbst steht trotzdem.
 */
function sendAnchorAck({ wsUrl, scannerId, deviceId, log }) {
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
        ws.send(JSON.stringify({ type: DEVICE_ADD_ACK_TYPE, from: deviceId }));
        log('[nest-pairing] Empfangs-Bestätigung an die App gesendet.');
      } catch {}
      setTimeout(() => { clearTimeout(timer); finish(); }, 800);
    });
    ws.on('error', () => { clearTimeout(timer); finish(); });
  });
}

/**
 * Führt die komplette Terminal-Kopplung aus und persistiert die Konto-Bindung im
 * Nest-Store. Gibt das Konto-Snapshot zurück.
 */
export async function runNestPairing({ cfg, identity, store, log }) {
  const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);

  const code = buildDeviceAddCode(deviceId, identity.publicKeyJwk);
  printPairingCode(deviceId, code, log);

  const { eudiHash, from } = await waitForAnchor({
    wsUrl: cfg.wsUrl,
    deviceId,
    privateKeyJwk: identity.privateKeyJwk,
    reconnectMs: cfg.pairingPollMs,
    log,
  });

  await linkAsStorageDevice({
    serverUrl: cfg.serverUrl,
    eudiHash,
    identity,
    deviceId,
    deviceName: cfg.deviceName,
    log,
  });

  // 582i: dem scannenden Gerät bestätigen, dass der Anker ankam und die Kopplung
  // vollzogen ist — sonst zeigt es nach 20 s „Noch nicht bestätigt", obwohl es
  // geklappt hat. Reiner Live-Relay an dessen Inbox (Server speichert nichts).
  if (from) {
    await sendAnchorAck({ wsUrl: cfg.wsUrl, scannerId: from, deviceId, log });
  }

  const account = {
    eudiHash,
    deviceId,
    deviceName: cfg.deviceName,
    cloudDeviceMode: 'storage',
    linkedAt: new Date().toISOString(),
  };
  store.saveAccount(account);
  log(`[nest-pairing] Kopplung abgeschlossen — dieses Gerät ist jetzt ein Speicher-Gerät des Kontos.`);
  return account;
}
