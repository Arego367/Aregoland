// Nest-Byte-Empfang — der eigene HTTP-Endpunkt des Nest-Speicher-Geräts (577h, Weg B).
//
// Variante A / Weg B: das immer-an Speicher-Gerät kann WebRTC von sich aus nicht
// initiieren; darum öffnet es eine EIGENE erreichbare Adresse, zu der die Geräte des
// Besitzers ihre verschlüsselten Nest-Bytes DIREKT hochladen — kein Server im Pfad,
// kein Fremd-Baustein (reines Node-`http`). Der Server hilft anderswo nur beim
// Sich-Finden; hier fließen die Bytes Gerät→Gerät.
//
// Auth: Bearer-Token, das BEIDE Seiten aus dem EUDI-Hash ableiten — nur Konto-Geräte
// kennen es. Der Body ist E2E mit dem ebenfalls abgeleiteten AES-GCM-Schlüssel
// verschlüsselt; das Gerät entschlüsselt mit demselben Material (es ist der Besitzer-
// Knoten, kein fremder Server), prüft den Klartext-Fingerabdruck gegen den
// angekündigten und legt die Bytes via `nestStorage.accept` ab (dopplungsfrei,
// inhalts-adressiert, Limit-geprüft).
//
//   PUT /nest/object
//     Authorization: Bearer <authToken>
//     X-Nest-Area:  photos | videos | documents
//     X-Nest-Hash:  <sha256-hex der Klartext-Bytes>
//     X-Nest-Name:  <url-encoded Anzeigename>     (optional)
//     X-Nest-Mime:  <mime>                         (optional)
//     Body: iv(12) || ciphertext || authTag(16)
//   → 200 { ok, hash, deduped? }   | 401 Auth | 400 Format | 409 Hash | 507 Limit
//
//   GET  /nest/health  → 200 { ok: true }   (für die Erreichbarkeits-Prüfung)

import { createServer } from 'http';
import { createHash } from 'crypto';
import { deriveNestByteMaterial, tokenMatches, decryptUploadBody } from './nest-byte-crypto.js';

const AREAS = new Set(['photos', 'videos', 'documents']);

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

/**
 * Startet den Byte-Empfangs-Server. `nestStorage` ist die Speicher-Schicht
 * (nest-storage.js), `eudiHash` der Konto-Anker dieses Geräts. Gibt einen
 * `{ server, close() }`-Handle zurück. Bei bytePort=0 läuft nichts (aus).
 */
export function startByteServer({ cfg, nestStorage, eudiHash, log = () => {} }) {
  if (!cfg.bytePort) {
    log('[nest-byte] HTTP-Endpunkt aus (NEST_BYTE_PORT=0).');
    return { server: null, close() {} };
  }
  if (!nestStorage) {
    log('[nest-byte] Speicher-Backend nicht bereit — Byte-Empfang nicht gestartet.');
    return { server: null, close() {} };
  }

  const { key, authToken } = deriveNestByteMaterial(eudiHash);

  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/nest/health') {
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method !== 'PUT' || req.url !== '/nest/object') {
        sendJson(res, 404, { ok: false, error: 'not_found' });
        return;
      }

      // Auth: Bearer-Token aus dem EUDI-Hash (nur Konto-Geräte).
      const auth = req.headers['authorization'] || '';
      const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!tokenMatches(authToken, given)) {
        sendJson(res, 401, { ok: false, error: 'unauthorized' });
        return;
      }

      const area = String(req.headers['x-nest-area'] || '');
      const declaredHash = String(req.headers['x-nest-hash'] || '');
      if (!AREAS.has(area) || !/^[0-9a-f]{64}$/.test(declaredHash)) {
        sendJson(res, 400, { ok: false, error: 'bad_request' });
        return;
      }

      let body;
      try {
        body = await readBody(req, cfg.byteMaxBytes);
      } catch {
        sendJson(res, 413, { ok: false, error: 'too_large' });
        return;
      }

      const plain = decryptUploadBody(key, body);
      if (!plain) {
        sendJson(res, 400, { ok: false, error: 'decrypt_failed' });
        return;
      }

      // Fingerabdruck prüfen: der entschlüsselte Inhalt MUSS dem angekündigten
      // Hash entsprechen (sicheres Löschen auf der Gegenseite hängt daran).
      const actualHash = createHash('sha256').update(plain).digest('hex');
      if (actualHash !== declaredHash) {
        sendJson(res, 409, { ok: false, error: 'hash_mismatch' });
        return;
      }

      // Inhalts-adressiert ablegen (der Schlüssel IST der Fingerabdruck → dopplungsfrei).
      const result = await nestStorage.accept(actualHash, area, plain);
      if (!result.ok) {
        const status = result.reason === 'quota_exceeded' ? 507 : 500;
        sendJson(res, status, { ok: false, error: result.reason || 'store_failed' });
        return;
      }
      sendJson(res, 200, { ok: true, hash: result.hash, deduped: !!result.deduped });
    } catch (err) {
      try { sendJson(res, 500, { ok: false, error: 'server_error' }); } catch {}
      log(`[nest-byte] Fehler: ${err.message}`);
    }
  });

  server.on('error', (err) => {
    log(`[nest-byte] HTTP-Server-Fehler: ${err.message}`);
  });
  server.listen(cfg.bytePort, cfg.byteHost, () => {
    log(`[nest-byte] Byte-Empfang bereit auf ${cfg.byteHost}:${cfg.bytePort} (PUT /nest/object).`);
    log('[nest-byte] Diese Adresse trägt der Besitzer in seinen Geräten als Nest-Speicher-Gerät ein.');
  });

  return {
    server,
    close() { try { server.close(); } catch {} },
  };
}
