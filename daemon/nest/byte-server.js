// Nest-Byte-Empfang — der eigene HTTP-Endpunkt des Nest-Speicher-Geräts (577h, Weg B).
//
// Variante A / Weg B: das immer-an Speicher-Gerät kann WebRTC von sich aus nicht
// initiieren; darum öffnet es eine EIGENE erreichbare Adresse, zu der die Geräte des
// Besitzers ihre verschlüsselten Nest-Bytes DIREKT hochladen — kein Server im Pfad,
// kein Fremd-Baustein (reines Node-`http`). Der Server hilft anderswo nur beim
// Sich-Finden; hier fließen die Bytes Gerät→Gerät.
//
// Auth: Bearer-Token, das BEIDE Seiten aus dem Konto-Geheimnis ableiten (662,
// verteilt über den E2E-Kopplungs-Anker) — nur Konto-Geräte kennen es, der Server
// kann es nicht nachrechnen. Der Body ist E2E mit dem ebenfalls abgeleiteten
// AES-GCM-Schlüssel verschlüsselt; das Gerät entschlüsselt mit demselben Material
// (es ist der Besitzer-Knoten, kein fremder Server), prüft den Klartext-
// Fingerabdruck gegen den angekündigten und legt die Bytes via `nestStorage.accept`
// ab (dopplungsfrei, inhalts-adressiert, Limit-geprüft).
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
//
//   Rückholweg (843) — gleiche Auth, Antwort verschlüsselt (`iv‖ct+tag`):
//   GET  /nest/objects[?area=photos|videos|documents]
//     Authorization: Bearer — Antwort: iv‖ct+tag über JSON
//       { ok, objects: [{ hash, area, name, mime, sizeBytes, storedAt }] }
//   GET  /nest/object/<sha256-hex>
//     Authorization: Bearer — Antwort: iv‖ct+tag über die KLARTEXT-Bytes
//       (der Client entschlüsselt mit demselben Konto-Material und prüft den
//        Fingerabdruck) | 404, wenn der Fingerabdruck hier nicht gehalten wird
//
// Abgleich-Speicher (717 Welle D — das Nest als Daten-Drehscheibe):
//   POST /nest/sync/push   Authorization: Bearer — Body: iv||ct||tag über
//     JSON { changes: NestChangeEntry[] } → 200 { ok, applied, maxSeq }
//   GET  /nest/sync/pull?since=<seq>  Authorization: Bearer — Antwort: iv||ct||tag
//     über JSON { maxSeq, full, changes } (Nutzer-DATEN verlassen das Nest nie
//     im Klartext, auch nicht auf dem direkten Konto-eigenen Weg)

import { createServer } from 'http';
import { createHash } from 'crypto';
import { deriveNestByteMaterial, tokenMatches, decryptUploadBody, encryptResponseBody } from './nest-byte-crypto.js';
import { parseStorageLimit } from './storage-quota.js';

const AREAS = new Set(['photos', 'videos', 'documents']);
/** Höchstgröße eines Einstellungs-Body (verschlüsseltes kleines JSON). */
const SETTINGS_MAX_BYTES = 64 * 1024;
/** Höchstgröße eines Abgleich-Push (verschlüsseltes JSON; Voll-Stand inklusive). */
const SYNC_PUSH_MAX_BYTES = 32 * 1024 * 1024;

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
 * (nest-storage.js), `accountSecret` das Konto-Geheimnis aus der Kopplung (662 —
 * der E2E-Schlüssel-Seed), `store` der lokale Konto-Store (Name + Limit
 * persistieren), `account` die Konto-Bindung (Geräte-ID + Default-Name). Gibt
 * einen `{ server, close() }`-Handle zurück. Bei bytePort=0 oder fehlendem
 * Konto-Geheimnis (Bestands-Kopplung vor 662 — neu koppeln) läuft nichts (aus).
 *
 * Neben dem Byte-Empfang (`PUT /nest/object`) bietet der Server die
 * App-Einstellungen des Nests (588b): `GET/PUT /nest/settings` setzen Geräte-Name
 * und Speicher-Limit aus der App über DENSELBEN gekoppelten Kanal (Bearer-Token
 * aus dem Konto-Geheimnis, verschlüsselter Body) — nicht mehr beim Install.
 */
export function startByteServer({ cfg, nestStorage, accountSecret, store, account, syncStore = null, log = () => {} }) {
  if (!cfg.bytePort) {
    log('[nest-byte] HTTP-Endpunkt aus (NEST_BYTE_PORT=0).');
    return { server: null, close() {} };
  }
  if (!nestStorage) {
    log('[nest-byte] Speicher-Backend nicht bereit — Byte-Empfang nicht gestartet.');
    return { server: null, close() {} };
  }
  if (!accountSecret) {
    log('[nest-byte] Kein Konto-Geheimnis (Kopplung vor 662) — Byte-Empfang aus. Bitte einmal neu koppeln: aregoland-nest-pair');
    return { server: null, close() {} };
  }

  const { key, authToken } = deriveNestByteMaterial(accountSecret);

  /** Aktueller Einstellungs-Stand für die App (GET + Antwort auf PUT). */
  async function settingsState() {
    let diskFreeBytes = null;
    try { diskFreeBytes = await nestStorage.diskFreeBytes(); } catch { /* egal */ }
    return {
      ok: true,
      deviceId: account?.deviceId ?? null,
      deviceName: (store?.get('device_name') || account?.deviceName || '').toString(),
      storageLimitRaw: (store?.get('storage_limit_raw') || '').toString(),
      limitBytes: nestStorage.limitBytes,
      usedBytes: nestStorage.usage(),
      diskFreeBytes,
    };
  }

  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/nest/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      // Auth: Bearer-Token aus dem Konto-Geheimnis (nur Konto-Geräte) — für alle
      // Routen außer dem reinen Health-Probe.
      const auth = req.headers['authorization'] || '';
      const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const authed = tokenMatches(authToken, given);

      // ── App-Einstellungen (588b): Name + Speicher-Limit über den Kanal ──────
      if (req.url === '/nest/settings') {
        if (!authed) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
        if (req.method === 'GET') {
          sendJson(res, 200, await settingsState());
          return;
        }
        if (req.method === 'PUT') {
          let body;
          try { body = await readBody(req, SETTINGS_MAX_BYTES); }
          catch { sendJson(res, 413, { ok: false, error: 'too_large' }); return; }
          const plain = decryptUploadBody(key, body);
          if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
          let patch;
          try { patch = JSON.parse(plain.toString('utf8')); } catch { patch = null; }
          if (!patch || typeof patch !== 'object') { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }

          // Geräte-Name (optional): leeren String erlaubt (= zurück zum Default).
          if (typeof patch.deviceName === 'string' && store) {
            const name = patch.deviceName.slice(0, 80);
            store.set('device_name', name);
            log(`[nest-byte] Geräte-Name aus der App gesetzt: „${name || '(leer → Default)'}".`);
          }
          // Speicher-Limit (optional): roher String, leer = kein Limit (freie Platte).
          if (typeof patch.storageLimitRaw === 'string') {
            const raw = patch.storageLimitRaw.trim().slice(0, 32);
            const bytes = parseStorageLimit(raw);
            if (store) store.set('storage_limit_raw', raw);
            nestStorage.setLimit(bytes);
            log(bytes == null
              ? '[nest-byte] Speicher-Limit aus der App entfernt — nutzt jetzt den freien Platz der Platte.'
              : `[nest-byte] Speicher-Limit aus der App gesetzt: ${raw}.`);
          }
          sendJson(res, 200, await settingsState());
          return;
        }
        sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
        return;
      }

      // ── Abgleich-Speicher (717 Welle D): Push + Pull der Verteiler-Töpfe ────
      if (req.url === '/nest/sync/push' && req.method === 'POST') {
        if (!authed) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
        if (!syncStore) { sendJson(res, 503, { ok: false, error: 'sync_store_unavailable' }); return; }
        let body;
        try { body = await readBody(req, SYNC_PUSH_MAX_BYTES); }
        catch { sendJson(res, 413, { ok: false, error: 'too_large' }); return; }
        const plain = decryptUploadBody(key, body);
        if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
        let payload;
        try { payload = JSON.parse(plain.toString('utf8')); } catch { payload = null; }
        if (!payload || !Array.isArray(payload.changes)) {
          sendJson(res, 400, { ok: false, error: 'bad_request' });
          return;
        }
        const result = syncStore.applyChanges(payload.changes);
        sendJson(res, 200, { ok: true, applied: result.applied, maxSeq: result.maxSeq });
        return;
      }
      if (req.url && req.url.startsWith('/nest/sync/pull') && req.method === 'GET') {
        if (!authed) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
        if (!syncStore) { sendJson(res, 503, { ok: false, error: 'sync_store_unavailable' }); return; }
        let since = 0;
        try { since = Number(new URL(req.url, 'http://x').searchParams.get('since') || 0); } catch { since = 0; }
        const result = syncStore.changesSince(since);
        const encrypted = encryptResponseBody(key, Buffer.from(JSON.stringify(result), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }

      // ── Rückholweg (843): Liste + einzelnes Objekt zurückholen ─────────────
      // Nur Konto-Geräte (derselbe Bearer aus dem Konto-Geheimnis), kein neuer
      // Vertrauens-Kreis. Beide Antworten verschlüsselt wie die Sync-Pull-Antwort
      // (`iv‖ct+tag`) — Nutzer-Daten (auch Anzeige-Namen) verlassen das Nest nie
      // im Klartext, auch nicht auf dem direkten Konto-eigenen Weg.
      if (req.url && req.url.startsWith('/nest/objects') && req.method === 'GET') {
        if (!authed) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
        let area = null;
        try { area = new URL(req.url, 'http://x').searchParams.get('area'); } catch { area = null; }
        // Ein GESETZTER, aber ungültiger Bereich → leere Liste (klarere Semantik als
        // „alles"). null (kein area-Parameter) = alle Bereiche.
        const objects = (area != null && !AREAS.has(area)) ? [] : nestStorage.list(area);
        const encrypted = encryptResponseBody(key, Buffer.from(JSON.stringify({ ok: true, objects }), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }
      const objectMatch = req.method === 'GET' && /^\/nest\/object\/([0-9a-f]{64})$/.exec(req.url || '');
      if (objectMatch) {
        if (!authed) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
        let bytes;
        try {
          bytes = await nestStorage.getByHash(objectMatch[1]);
        } catch {
          sendJson(res, 404, { ok: false, error: 'not_found' });
          return;
        }
        const encrypted = encryptResponseBody(key, bytes);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }

      if (req.method !== 'PUT' || req.url !== '/nest/object') {
        sendJson(res, 404, { ok: false, error: 'not_found' });
        return;
      }
      if (!authed) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }

      const area = String(req.headers['x-nest-area'] || '');
      const declaredHash = String(req.headers['x-nest-hash'] || '');
      if (!AREAS.has(area) || !/^[0-9a-f]{64}$/.test(declaredHash)) {
        sendJson(res, 400, { ok: false, error: 'bad_request' });
        return;
      }

      // Anzeige-Meta für die Rückhol-Liste (843) — optional, robust gelesen.
      // Der Name kommt url-kodiert; ein defektes %-Escape darf nicht werfen.
      let uploadName = null;
      const rawName = req.headers['x-nest-name'];
      if (rawName) { try { uploadName = decodeURIComponent(String(rawName)).slice(0, 200); } catch { uploadName = null; } }
      const uploadMime = req.headers['x-nest-mime'] ? String(req.headers['x-nest-mime']).slice(0, 100) : null;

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
      const result = await nestStorage.accept(actualHash, area, plain, { name: uploadName, mime: uploadMime });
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
    log(`[nest-byte] Byte-Empfang bereit auf ${cfg.byteHost}:${cfg.bytePort} (PUT/GET /nest/object(s), GET/PUT /nest/settings, POST/GET /nest/sync).`);
    log('[nest-byte] Diese Adresse trägt der Besitzer in der App als Nest-Speicher-Gerät ein — dort stellt er auch Name + Limit ein.');
  });

  return {
    server,
    close() { try { server.close(); } catch {} },
  };
}
