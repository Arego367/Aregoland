// 651c — Smoke-Test des Support-Anhang-Streams (multipart-Framing, Content-Length,
// Backpressure, Groessen-Deckel). Spiegelt streamSupportAssetToForgejo aus server.js
// gegen einen lokalen Upstream (statt Forgejo/https) und prueft:
//   1. der Upstream erhaelt EXAKT die gesendeten Datei-Bytes (Hash-Vergleich),
//   2. filename + content-type stehen korrekt im multipart-Header,
//   3. das Content-Length-Feld passt (preamble + datei + epilogue),
//   4. Ueberschreiten von maxBytes bricht sauber mit 413 ab.
// Halte die Spiegel-Funktion identisch zu server.js.  node support-stream.smoke.mjs
import http from 'http';
import { request as httpRequest } from 'http';
import { randomBytes, createHash } from 'crypto';
import { Readable } from 'stream';

function sanitizeFilename(name) {
  const base = String(name).split(/[\\/]/).pop() || 'screenshot.png';
  return base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'screenshot.png';
}

// Spiegel von streamSupportAssetToForgejo, aber gegen http(host/port) statt Forgejo-https.
function streamAsset({ host, port, filename, contentType, req, maxBytes }) {
  return new Promise((resolve) => {
    const boundary = '----aregoland' + randomBytes(16).toString('hex');
    const safeName = sanitizeFilename(filename);
    const rawCt = typeof contentType === 'string' ? contentType : '';
    const ct = rawCt.startsWith('image/') || rawCt.startsWith('video/') ? rawCt : 'application/octet-stream';
    const preamble = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="attachment"; filename="${safeName}"\r\n` +
        `Content-Type: ${ct}\r\n\r\n`,
      'utf8',
    );
    const epilogue = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const headers = { 'Content-Type': `multipart/form-data; boundary=${boundary}` };
    const declaredLen = Number(req.headers['content-length'] || 0);
    if (declaredLen > 0 && declaredLen <= maxBytes) {
      headers['Content-Length'] = String(preamble.length + declaredLen + epilogue.length);
    }
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const fReq = httpRequest({ method: 'POST', hostname: host, port, path: '/assets', headers }, (fRes) => {
      const chunks = [];
      let len = 0;
      fRes.on('data', (c) => { if (len < 8192) { chunks.push(c); len += c.length; } });
      fRes.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (fRes.statusCode >= 200 && fRes.statusCode < 300) {
          try { const a = JSON.parse(body); done({ ok: true, browser_download_url: a.browser_download_url }); }
          catch { done({ ok: false, status: 502, error: 'bad_asset_json' }); }
        } else { done({ ok: false, status: fRes.statusCode || 502, error: body.slice(0, 200) }); }
      });
    });
    fReq.on('error', (e) => done({ ok: false, status: 502, error: String(e?.message || e) }));
    fReq.setTimeout(120_000, () => { if (settled) return; try { fReq.destroy(); } catch {} done({ ok: false, status: 504, error: 'forgejo_timeout' }); });
    fReq.write(preamble);
    let total = 0;
    let aborted = false;
    let requestEnded = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > maxBytes) {
        aborted = true;
        try { req.destroy(); } catch {}
        try { fReq.destroy(new Error('too_large')); } catch {}
        done({ ok: false, status: 413, error: 'too_large' });
        return;
      }
      if (!fReq.write(chunk)) { req.pause(); fReq.once('drain', () => { if (!aborted) req.resume(); }); }
    });
    req.on('end', () => { if (aborted) return; requestEnded = true; fReq.end(epilogue); });
    req.on('error', (e) => { if (aborted) return; aborted = true; try { fReq.destroy(); } catch {} done({ ok: false, status: 400, error: String(e?.message || e) }); });
    req.on('close', () => { if (requestEnded || settled || aborted) return; aborted = true; try { fReq.destroy(new Error('client_aborted')); } catch {} done({ ok: false, status: 499, error: 'client_aborted' }); });
  });
}

// Mock-Upstream: liest den ganzen multipart-Body, extrahiert die Datei-Bytes zwischen
// dem Header-Leerzeilen-Ende und der Schluss-Boundary, gibt Hash/len/filename zurueck.
function startUpstream() {
  return new Promise((resolve) => {
    const srv = http.createServer((r, res) => {
      const ctHeader = r.headers['content-type'] || '';
      const m = /boundary=(.+)$/.exec(ctHeader);
      const boundary = m ? m[1] : '';
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        const body = Buffer.concat(chunks);
        const delim = Buffer.from(`--${boundary}`);
        const headEnd = body.indexOf(Buffer.from('\r\n\r\n'));
        const headerStr = body.slice(0, headEnd).toString('utf8');
        // Datei-Bytes = ab headEnd+4 bis zur letzten \r\n--boundary--
        const closing = Buffer.from(`\r\n--${boundary}--`);
        const fileStart = headEnd + 4;
        const fileEnd = body.lastIndexOf(closing);
        const fileBuf = body.slice(fileStart, fileEnd);
        srv._received = {
          headerStr,
          fileLen: fileBuf.length,
          fileHash: createHash('sha256').update(fileBuf).digest('hex'),
          declaredLen: Number(r.headers['content-length'] || 0),
        };
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ browser_download_url: 'http://x/attachments/abc' }));
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

// Ein Readable, das N Zufalls-Bytes in kleinen Chunks liefert (simuliert File-Upload).
function makeFileStream(bytes, contentLength) {
  const data = randomBytes(bytes);
  let off = 0;
  const rs = new Readable({
    read() {
      if (off >= data.length) { this.push(null); return; }
      const end = Math.min(off + 64 * 1024, data.length);
      this.push(data.slice(off, end));
      off = end;
    },
  });
  rs.headers = { 'content-length': String(contentLength ?? bytes) };
  return { rs, hash: createHash('sha256').update(data).digest('hex') };
}

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failed++; };

const srv = await startUpstream();
const { port } = srv.address();

// Test 1: 3 MB Foto, Content-Length gesetzt → Bytes intakt, Header korrekt.
{
  const { rs, hash } = makeFileStream(3 * 1024 * 1024);
  const r = await streamAsset({ host: '127.0.0.1', port, filename: 'foto bild.png', contentType: 'image/png', req: rs, maxBytes: 1024 * 1024 * 1024 });
  const rec = srv._received;
  ok(r.ok === true, 'Test1 Upload ok');
  ok(rec.fileHash === hash, 'Test1 Datei-Bytes unveraendert');
  ok(rec.fileLen === 3 * 1024 * 1024, 'Test1 Datei-Laenge stimmt');
  ok(/filename="foto_bild.png"/.test(rec.headerStr), 'Test1 filename entschaerft im Header');
  ok(/Content-Type: image\/png/.test(rec.headerStr), 'Test1 content-type im Header');
}

// Test 2: unbekannter MIME → octet-stream im multipart-Header.
{
  const { rs } = makeFileStream(1024);
  await streamAsset({ host: '127.0.0.1', port, filename: 'x.bin', contentType: '', req: rs, maxBytes: 1024 * 1024 * 1024 });
  ok(/Content-Type: application\/octet-stream/.test(srv._received.headerStr), 'Test2 unbekannter MIME → octet-stream');
}

// Test 3: Groessen-Deckel — Datei groesser als maxBytes → 413, kein Erfolg.
{
  const { rs } = makeFileStream(2 * 1024 * 1024, 2 * 1024 * 1024);
  const r = await streamAsset({ host: '127.0.0.1', port, filename: 'gross.mp4', contentType: 'video/mp4', req: rs, maxBytes: 1 * 1024 * 1024 });
  ok(r.ok === false && r.status === 413, 'Test3 Ueberschreitung → 413');
}

// Test 4: Content-Length-Feld = preamble + datei + epilogue (kein Off-by-one).
{
  const { rs } = makeFileStream(5000);
  await streamAsset({ host: '127.0.0.1', port, filename: 'a.png', contentType: 'image/png', req: rs, maxBytes: 1024 * 1024 * 1024 });
  ok(srv._received.fileLen === 5000, 'Test4 Datei-Laenge exakt (Content-Length-Rahmen korrekt)');
}

srv.close();
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
