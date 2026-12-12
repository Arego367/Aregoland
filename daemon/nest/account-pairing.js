// Kopplung des Nest-Knotens mit EINEM Code (5927k; vorher zwei Codes, 598b/598h).
//
// Der Knoten tritt einem bestehenden Konto bei — ohne Bildschirm/Kamera:
//
//  1. Der Knoten erzeugt seine Identität und hinterlegt sie als Rendezvous auf
//     dem Signaling-Server (`/code`): server-sichtbar nur deviceId + Public-Key,
//     der Info-Block (Name/Host/OS/Zeit) reist mit dem Code verschlüsselt. Das
//     Terminal zeigt den 12-Zeichen-Code (6 einmalige + 6 aus dem Schlüssel des
//     Nests, `nestKeyHalf`) und den Weg in der App.
//  2. Der Code hat für den Menschen KEINE Zeitgrenze: der Knoten legt ihn alle
//     KEEP_CODE_MS erneut hin (der Server verlängert denselben Nest-Code, und
//     ein eingelöster, aber nicht zu Ende gebrachter Code liegt danach wieder da)
//     — bis das Nest verbunden ist.
//  3. Der Besitzer tippt den Code in der App ein (Wolke → Hinzufügen → Nest
//     hinzufügen). Die App löst ihn ein, prüft die Schlüssel-Hälfte und schickt
//     den Konto-Anker Ende-zu-Ende verschlüsselt gegen den Public-Key des Knotens
//     per Inbox-Relay. Der Server sieht nur Ciphertext.
//  4. Der Knoten nimmt den ERSTEN Anker, der sich öffnen lässt, verknüpft sich
//     per /identity/link als Speicher-Gerät und zeigt im Terminal, mit wem:
//     „✓ Verbunden mit {Name} ({AL-ID}).“
//
// Sicherheit (Aras, 5927i/Q1411 „Nur der eine Code“): wer den Code zuerst
// eintippt, bekommt das Nest. Es ist eine frische Einrichtung — nimmt ein Fremder
// es in diesem Moment, steht sein Name im Terminal, und man löscht das Nest und
// fängt neu an. Code A (der Rückweg-Code) ist damit weg. Ein schon verbundenes
// Nest (Übernahme, 5357) nimmt weiter nur einen Anker DESSELBEN Kontos.

import { createInterface } from 'readline';
import { openSync, closeSync, createReadStream, readFileSync, unlinkSync } from 'fs';
import { hostname, type as osType, release as osRelease } from 'os';
import { WebSocket } from '../websocket-client.js';
import { importPrivateKey, signWithKey } from '../identity.js';
import {
  deriveDeviceIdFromJwk,
  decryptNestPairAnchor,
  generateNestShortCode,
  buildNestRendezvousPayload,
  sealInfoWithCode,
  NEST_PAIR_ANCHOR_TYPE,
  NEST_PAIR_ACK_TYPE,
  nestAckProof,
  nestKeyHalf,
  sealPairAddr,
} from './account-crypto.js';

/** Code A aus der Datei (2098bq): so lange wird auf ihn gewartet. Großzügig —
 *  dazwischen liegt ein Mensch, der Code S eintippt und in der App annimmt. */
const CODE_A_FILE_TIMEOUT_MS = 15 * 60 * 1000;
/** Und so oft wird nachgesehen, ob die Datei schon da ist. */
const CODE_A_FILE_POLL_MS = 1000;

/**
 * 6264: the Nest's home-network address for the pairing ack — `name` (its
 * mDNS name, `al-nest[-n].local`, null without one), `ip` (its own private
 * IPv4, null without one) and `port` (the byte port). null while the byte
 * door is off (port 0): then there is nothing to reach.
 */
export function homeAddrFor(cfg, host, ips) {
  const port = Number(cfg?.bytePort) | 0;
  if (port <= 0 || port > 65535) return null;
  const name = typeof host === 'string' && /^[a-z0-9-]{1,63}$/i.test(host) ? `${host.toLowerCase()}.local` : null;
  const ip = (ips ?? []).map((o) => o?.address).find((a) => typeof a === 'string' && isLocalIPv4(a) && !a.startsWith('127.')) ?? null;
  if (!name && !ip) return null;
  return { name, ip, port };
}

function isLocalIPv4(a) {
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (!v4) return false;
  const [x, y] = [Number(v4[1]), Number(v4[2])];
  return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168);
}

/** Sammelt den öffentlichen Info-Block für den Annehmen-Dialog (wer/was/wo/wann).
 *  Alles öffentlich, kein Geheimnis. `ts` = wann der Code erzeugt wurde. */
function collectNodeInfo(cfg) {
  return {
    name: cfg.deviceName,                 // wer  — Geräte-Name (Nest (<host>))
    kind: 'nest-storage',                 // was  — Nest (Speicher-Gerät)
    host: hostname(),                     // wo   — Server-Name
    os: `${osType()} ${osRelease()}`.trim(),
    ts: new Date().toISOString(),         // wann — Erzeugungs-Zeit
    // 6116bn: this Nest takes an anchor with only the verifier (no material).
    verifier: 1,
  };
}

/** 5927k: the time the Nest lays its code again (the server holds it 5 min). */
export const KEEP_CODE_MS = 60 * 1000;

/** 5927k: the only lines the person reads after the install (designer sheet
 *  Nest-einrichten-Fassung2-5927, „Terminal, nach der Installation“). The app
 *  path stands in NEST_APP_PATH — check-nest-pair-text.mjs holds it to the
 *  app's own words. */
export const NEST_APP_PATH = '(Wolke → Hinzufügen → Nest hinzufügen):';
export function pairingCodeLines(code, keyHalf = '') {
  return [
    '',
    'Das Nest ist installiert.',
    '',
    'Gib diesen Code in der Aregoland-App ein',
    NEST_APP_PATH,
    '',
    // 2949al: 12 characters — the one-time half and, after the dash, the half
    // from this Nest's key (the app checks it; see nestKeyHalf).
    `    ${code.split('').join(' ')}${keyHalf ? ` – ${keyHalf.split('').join(' ')}` : ''}`,
    '',
    'Warte auf die App …',
  ];
}

/** 5927k: the last line — who the Nest belongs to now. Text from the anchor,
 *  so through terminalSafeName. */
export function linkedLine(name, alId) {
  const who = terminalSafeName(name) || 'deinem Konto';
  const id = alId ? ` (${terminalSafeName(alId)})` : '';
  return `✓ Verbunden mit ${who}${id}.`;
}

/**
 * Hinterlegt die öffentliche Identität (deviceId + Public-Key) plus den mit Code S
 * verschlüsselten Info-Block als EINMAL-Rendezvous auf dem Signaling-Server
 * (`/code`) und gibt Code, Payload und Blob zurück (5927k: keepCode legt sie
 * erneut hin). Exakt der Kontakt-Kurzcode-
 * Weg (share.ts), nur für den Nest-Typ. Bei (sehr seltener) Code-Kollision (409)
 * wird ein neuer Code probiert. Der Server sieht nur Public-Key + Ciphertext.
 */
async function registerNestRendezvous({ serverUrl, deviceId, publicKeyJwk, info, log }) {
  const payload = buildNestRendezvousPayload(deviceId, publicKeyJwk);
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateNestShortCode();
    const sealed = await sealInfoWithCode(code, JSON.stringify(info ?? {}));
    const res = await postJson(serverUrl, '/code', { code, payload, sealed });
    if (res.status === 409) continue; // Kollision → neuer Code
    if (!res.ok) {
      throw new Error(`Code-Hinterlegung fehlgeschlagen (HTTP ${res.status}): ${res.json?.error ?? res.text}`);
    }
    const returned = typeof res.json?.code === 'string' ? res.json.code : code;
    log(`[nest-pairing] Code hinterlegt.`);
    return { code: returned, payload, sealed };
  }
  throw new Error('Kurzcode konnte nicht vergeben werden (mehrfach kollidiert)');
}

/**
 * 5927k: keeps the code there until the Nest is linked — no time limit for the
 * person. Every `everyMs` the same code goes to the server again: a current
 * server extends the same Nest code (200 `kept`); a redeemed code that did not
 * end in a link (the app cancelled) is laid anew (200); an older server answers
 * 409 while the code still stands — then it is simply still there. A failed
 * post is tried again next time. `stop()` ends it.
 */
export function keepCode({ serverUrl, code, payload, sealed, log, everyMs = KEEP_CODE_MS, post = postJson }) {
  let stopped = false;
  const timer = setInterval(async () => {
    if (stopped) return;
    try {
      const res = await post(serverUrl, '/code', { code, payload, sealed });
      if (res.ok && !res.json?.kept) log('[nest-pairing] Code erneut hinterlegt.');
      else if (!res.ok && res.status !== 409) log(`[nest-pairing] Code nicht erneuert (HTTP ${res.status}) — nächster Versuch gleich.`);
    } catch (err) {
      log(`[nest-pairing] Code nicht erneuert (${err.message}) — nächster Versuch gleich.`);
    }
  }, everyMs);
  timer.unref?.();
  return { stop() { stopped = true; clearInterval(timer); } };
}

/**
 * Der `join` in die EIGENE Inbox, mit Eigentums-Nachweis im selben Rahmen.
 *
 * Im Raum `inbox:<id>` stellt der Server nur an eine Leitung zu, die genau diese
 * Kennung nachgewiesen hat (1315): sonst hörte jeder mit, der dem Raum beitritt —
 * und beitreten muss dort jeder Absender. Der Knoten meldet sich beim Koppeln
 * nicht an (kein `auth`, keine Sitzung, nichts in den Anwesenheits-Tabellen),
 * er beweist seine Kennung darum im `join`. Das ist derselbe Nachweis wie im
 * `auth`-Handshake (2955): an die Leitung gebunden, und die Kennung ist der
 * Fingerabdruck des mitgeschickten Schlüssels.
 *
 * Bei jedem (Wieder-)Verbinden frisch unterschrieben: der Server nimmt den
 * Zeitstempel nur ±5 Minuten an, das Warten auf den Besitzer dauert länger.
 * `now` gibt es nur für den Prüflauf (abgelaufener Nachweis).
 *
 * 2955: `nonce` is the nonce THIS line was given (`auth_challenge`, see
 * askLineNonce); the proof is bound to the line, as in the app: the node's key
 * names a fresh session key (`aregoland/ws-session/v1|…`), the session key
 * signs the nonce (`aregoland/ws-bind/v1|<id>|<nonce>|join|`), `auth_v: 3`. A
 * captured frame proves nothing on another line. The old `<id>auth<ts>` is
 * refused by the server since 2955bs.
 */
export async function buildInboxListenJoin({ deviceId, publicKeyJwk, privateKeyJwk, nonce, now = Date.now() }) {
  if (typeof nonce !== 'string' || !nonce) throw new Error('no line nonce');
  const timestamp = String(now);
  const identityKey = await importPrivateKey(privateKeyJwk);
  const frame = { type: 'join', roomId: `inbox:${deviceId}`, deviceId, publicKeyJwk, timestamp };
  const { subtle } = globalThis.crypto;
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await subtle.exportKey('jwk', pair.publicKey);
  const sessionJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const signature = await signWithKey(identityKey,
    `aregoland/ws-session/v1|${deviceId}|${sessionJwk.x}|${sessionJwk.y}|${timestamp}`);
  const bindingRaw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
    new TextEncoder().encode(`aregoland/ws-bind/v1|${deviceId}|${nonce}|join|`));
  return { ...frame, signature, auth_v: 3, session_jwk: sessionJwk, binding: Buffer.from(bindingRaw).toString('base64') };
}

/**
 * 2955: ask the server for this line's nonce. null when it does not answer
 * within `timeoutMs` — then there is no proof, and the line is opened anew.
 */
export function askLineNonce(ws, timeoutMs = 3_000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.off('message', onMessage); } catch {}
      resolve(v);
    };
    const onMessage = (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg?.type === 'auth_challenge' && typeof msg.nonce === 'string' && msg.nonce && msg.nonce.length <= 64) finish(msg.nonce);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      ws.on('message', onMessage);
      ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
    } catch { finish(null); }
  });
}

/**
 * Wartet auf den verschlüsselten Nest-Kopplungs-Anker in der eigenen Inbox.
 * Bleibt verbunden (reconnect bei Abbruch) — der Besitzer hat Zeit.
 *
 * 2949al (M1): Es zählt nicht mehr der ERSTE Anker, der sich öffnen lässt.
 * Öffnen lässt sich jeder, der gegen diesen Knoten verschlüsselt wurde — und
 * dafür genügen Kennung und öffentlicher Schlüssel, die jeder sieht, der Code S
 * eingelöst hat. Ein Fremder schickte so seinen eigenen Code A voraus, und die
 * fünf Versuche des Besitzers liefen ins Leere. Jetzt sammelt der Knoten weiter,
 * während Code A abgefragt wird, und nimmt den Anker, zu dem der getippte Code
 * passt. `first` löst mit dem ersten Anker auf (dann beginnt die Abfrage),
 * `anchors` wächst weiter, `close()` beendet das Zuhören.
 */
/** 6297: a pairing line not open this long is dropped and tried again. */
export const OPEN_TIMEOUT_MS = 30_000;

export function collectAnchors({
  wsUrl, deviceId, publicKeyJwk, privateKeyJwk, reconnectMs, log,
  // 3510al: the house node collects its own anchor kind the same way.
  anchorType = NEST_PAIR_ANCHOR_TYPE,
  openAnchor = (sealed) => decryptNestPairAnchor(privateKeyJwk, deviceId, sealed),
  tag = '[nest-pairing]',
}) {
  const anchors = [];
  let closed = false;
  let ws = null;
  let resolveFirst;
  const first = new Promise((resolve) => { resolveFirst = resolve; });
  // 5927k: next() hands out the arrived anchors one after the other, in order.
  let handed = 0;
  const waiters = [];
  const handOut = () => {
    while (waiters.length && handed < anchors.length) waiters.shift()(anchors[handed++]);
  };

  const connect = () => {
    if (closed) return;
    let sock;
    try {
      sock = new WebSocket(wsUrl);
    } catch (err) {
      log(`${tag} Verbindung fehlgeschlagen: ${err.message} — neuer Versuch …`);
      setTimeout(connect, reconnectMs);
      return;
    }
    ws = sock;
    let opened = false;
    let openTimer = null;
    // 6297: the one way a line ends, at most once per socket — from its
    // `close`, an `error` before `open`, or `drop`. Before, only `close` started
    // the next try, and Node's built-in WebSocket answers a refused handshake
    // (the server restarting while someone pairs) with `error` alone: the
    // listener stopped for good and the anchor never arrived.
    const gone = () => {
      if (ws !== sock) return;
      ws = null;
      clearTimeout(openTimer);
      if (!closed) setTimeout(connect, reconnectMs);
    };
    const drop = () => {
      if (ws !== sock) return;
      gone();
      try { sock.terminate?.(); } catch {}
      try { sock.close(); } catch {}
    };
    openTimer = setTimeout(() => {
      log(`${tag} Leitung nicht offen nach ${Math.round(OPEN_TIMEOUT_MS / 1000)} s — neuer Versuch …`);
      drop();
    }, OPEN_TIMEOUT_MS);
    openTimer.unref?.();
    sock.on('open', async () => {
      opened = true;
      clearTimeout(openTimer);
      if (ws !== sock) return;
      let joinFrame;
      try {
        const nonce = await askLineNonce(sock);
        if (!nonce) throw new Error('Server gab dieser Leitung keine Zufallszahl');
        joinFrame = await buildInboxListenJoin({ deviceId, publicKeyJwk, privateKeyJwk, nonce });
      } catch (err) {
        // Ohne Nachweis kommt der Anker nie an — sagen, statt still zu warten.
        log(`${tag} Nachweis konnte nicht unterschrieben werden: ${err.message} — neuer Versuch …`);
        drop();
        return;
      }
      if (sock !== ws || sock.readyState !== 1) return;
      try { sock.send(JSON.stringify(joinFrame)); } catch {}
      if (!anchors.length) log(`${tag} Warte auf das Annehmen in der App …`);
    });
    sock.on('message', async (raw) => {
      if (closed || ws !== sock) return;
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'inbox_listen_refused') {
        // Der Server hat den Nachweis nicht angenommen — dann kommt hier NICHTS
        // an. Häufigster Grund bei einem Heim-Server: die Uhr geht mehr als fünf
        // Minuten falsch. Neu verbinden heißt neu unterschreiben; bleibt die Uhr
        // falsch, steht die Zeile bei jedem Anlauf wieder da (P14).
        log(`${tag} Der Server nimmt den Nachweis dieses Geräts nicht an — `
          + 'bitte die Uhrzeit des Servers prüfen (NTP). Neuer Versuch …');
        drop();
        return;
      }
      if (msg.type !== anchorType || typeof msg.sealed !== 'string') return;
      try {
        const openedAnchor = await openAnchor(msg.sealed);
        // Ein Deckel: wer Anker flutet, verdrängt nicht den des Besitzers —
        // die ersten zählen, danach wird verworfen.
        if (anchors.length >= 32) return;
        const anchor = { ...openedAnchor, from: typeof msg.from === 'string' ? msg.from : null };
        anchors.push(anchor);
        resolveFirst(anchor);
        handOut();
      } catch (err) {
        // Fremder/kaputter Anker — ignorieren, weiter warten.
        log(`${tag} Anker nicht entschlüsselbar (wird ignoriert): ${err.message}`);
      }
    });
    sock.on('close', () => gone());
    sock.on('error', (err) => {
      log(`${tag} Socket-Fehler: ${err?.message ?? 'unbekannt'}`);
      if (!opened) gone();
      else drop();
    });
  };
  connect();
  return {
    first,
    anchors,
    next() { return new Promise((resolve) => { waiters.push(resolve); handOut(); }); },
    close() { closed = true; try { ws?.close(); } catch {} },
  };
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

/**
 * 2949f (M1): The name of the pairing device comes from the anchor — text from
 * outside, printed into the owner's terminal. Control characters out (an
 * escape sequence could rewrite what the terminal shows, e.g. a fake Code A
 * prompt), length capped.
 */
export function terminalSafeName(name) {
  // eslint-disable-next-line no-control-regex
  return String(name ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '?').slice(0, 80);
}

/** Vergleich der beiden Codes: unabhängig von Groß-/Kleinschreibung und Leerzeichen. */
const normCode = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');

/**
 * 2949al: `expected` is the one code, or a function that says whether the typed
 * code belongs to ANY of the anchors that arrived (collectAnchors).
 */
function codeMatches(expected, typed) {
  if (typeof expected === 'function') return !!expected(normCode(typed));
  return normCode(typed) === normCode(expected);
}

/**
 * Code A aus einer DATEI holen statt vom Terminal (2098bq, `NEST_PAIR_CODE_A_FILE`).
 *
 * Warum es das gibt: die Kopplung braucht sonst ein echtes Terminal, und in einem
 * Container hat man keins — `pct exec` bringt keins mit und nimmt eine abgesetzte
 * Sitzung beim Beenden mit. Ein Argument oder `stdin` hilft dabei nicht: Code A
 * zeigt die App erst, NACHDEM Code S eingelöst ist, also lange nach dem Start.
 * Eine Datei schon: die Kopplung läuft abgesetzt weiter, und der Code kommt
 * später von irgendwo her hinein (`echo ABC123 > /run/aregoland-nest-code-a`).
 *
 * Am gegenseitigen Beweis ändert das nichts — Code A zeigt weiterhin NUR die App
 * des Besitzers, und wer ihn hier hineinschreiben kann, hat auf diesem Gerät
 * ohnehin schon das Sagen. Nur der Weg der Eingabe ist ein anderer, nicht die
 * Hürde. Gelesen wird die erste nicht-leere Zeile; danach wird die Datei
 * gelöscht (ein Einmal-Code hat nichts liegen zu bleiben).
 *
 * KEIN stiller Ersatz für das Terminal: der Weg greift nur, wenn der Besitzer
 * die Variable ausdrücklich gesetzt hat. Sonst bliebe bei `curl … | bash` die
 * Pipe die Eingabe — genau der Grund, warum sonst `/dev/tty` genommen wird.
 */
async function confirmCodeAFromFile({ expected, path, scannerName, log, timeoutMs, pollMs, title }) {
  log('');
  log('═══════════════════════════════════════════════════════════════════════');
  log(`  ${title} — Schritt 2 von 2 (ohne Terminal)`);
  if (scannerName) log(`  Anfrage von: ${terminalSafeName(scannerName)}`);
  log('  Die App zeigt jetzt einen Bestätigungs-Code (Code A).');
  log(`  Schreib ihn in diese Datei:  echo <Code A> > ${path}`);
  log('═══════════════════════════════════════════════════════════════════════');

  const deadline = Date.now() + timeoutMs;
  let attempts = 0;
  while (Date.now() < deadline) {
    let typed = null;
    try {
      const raw = readFileSync(path, 'utf8');
      typed = raw.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? null;
    } catch {
      typed = null; // noch nicht da — weiter warten
    }
    if (typed != null) {
      try { unlinkSync(path); } catch { /* egal — gelesen ist gelesen */ }
      if (codeMatches(expected, typed)) return true;
      attempts += 1;
      log(`  Code stimmt nicht. Bitte erneut in die Datei schreiben (Versuch ${attempts}/5).`);
      if (attempts >= 5) break;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  log(`[nest-pairing] Kein gültiger Code A aus ${path} — Kopplung abgebrochen.`);
  return false;
}

/** Fragt Code A ab und prüft ihn gegen den erwarteten Wert. Erlaubt ein paar
 *  Fehlversuche (Vertipper) und bricht sonst sauber ab. Vergleich unabhängig von
 *  Groß-/Kleinschreibung und Leerzeichen. Ohne `codeAFile` am Terminal, mit ihm
 *  aus der Datei (2098bq).
 *
 *  Ausgeführt (`confirmCodeAForTest`) für `tests/nest-pair-code-a-file.smoke.mjs`
 *  — dieselbe Absicht wie `encryptNestPairAnchorForTest` in `account-crypto.js`:
 *  der Datei-Weg ist ein Eingabe-Weg für den gegenseitigen Beweis und wird
 *  gefahren, nicht nur behauptet. Die Wartezeiten sind dafür überschreibbar; der
 *  echte Aufruf lässt sie weg und bekommt die Vorgaben. */
async function confirmCodeA({
  expected, scannerName, log, codeAFile = null,
  fileTimeoutMs = CODE_A_FILE_TIMEOUT_MS, filePollMs = CODE_A_FILE_POLL_MS,
  // 3510al: the house node asks with its own heading.
  title = 'Nest koppeln',
}) {
  if (codeAFile) {
    return confirmCodeAFromFile({
      expected, path: codeAFile, scannerName, log,
      timeoutMs: fileTimeoutMs, pollMs: filePollMs, title,
    });
  }
  const tty = openTtyInput(log);
  if (!tty) return false;
  const rl = createInterface({ input: tty.input, output: process.stdout, terminal: false });
  const ask = (q) => new Promise((res) => rl.question(q, res));
  const norm = normCode;

  log('');
  log('═══════════════════════════════════════════════════════════════════════');
  log(`  ${title} — Schritt 2 von 2`);
  if (scannerName) log(`  Anfrage von: ${terminalSafeName(scannerName)}`);
  log('  Die App zeigt jetzt einen Bestätigungs-Code (Code A).');
  log('  Tippe genau DIESEN in der App angezeigten Code hier unten ein.');
  log('═══════════════════════════════════════════════════════════════════════');

  let ok = false;
  try {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const typed = await ask('  Code A aus der App hier eingeben: ');
      if (codeMatches(expected, typed)) { ok = true; break; }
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
 * Verknüpft dieses Gerät unter dem eudi_hash als reines Speicher-Gerät: EIN
 * selbst signierter /identity/link-Aufruf mit role:'storage'. Der Server setzt
 * damit eudi_verified=0, KEINE Personen-AL-ID, is_storage_device=1 und
 * cloud_device_mode='storage' im selben Aufruf und lehnt ab, falls das Konto noch
 * kein Personen-Gerät hat (611d — ein Nest bootstrappt nie ein Konto).
 */
export async function linkAsStorageDevice({ serverUrl, eudiHash, identity, deviceId, storageProof = null, log }) {
  const privateKey = await importPrivateKey(identity.privateKeyJwk);
  const timestamp = new Date().toISOString();
  const signature = await signWithKey(privateKey, `${deviceId}identity_link${eudiHash}${timestamp}`);

  // 611d: role:'storage' — der Knoten verknüpft sich als reines Speicher-Gerät.
  // Der Server setzt damit im SELBEN Aufruf is_storage_device=1, keine Personen-
  // AL-ID, kein eudi_verified und cloud_device_mode='storage' und lehnt ab, falls
  // das Konto noch kein Personen-Gerät hat (ein Nest bootstrappt nie ein Konto).
  // Vorher kam der Speicher-Modus erst in einem zweiten Aufruf danach, sodass das
  // Nest fälschlich zum Konto-Anker wurde (611a/611c; die Anker-Rolle ist mit 717
  // ganz abgeschafft).
  const link = await postJson(serverUrl, '/identity/link', {
    eudi_hash: eudiHash,
    device_id: deviceId,
    // 3409: no name — the server keeps none (2.7.17); the Nest's name stays on
    // the Nest and in the account's own device roster.
    key_material: 'software',
    public_key_jwk: identity.publicKeyJwk,
    signature,
    timestamp,
    role: 'storage',
    // 5670b: a person device of the account vouches for this storage link.
    ...(storageProof ? { storage_proof: storageProof } : {}),
  });
  if (!link.ok) {
    throw new Error(`identity/link fehlgeschlagen (HTTP ${link.status}): ${link.json?.error ?? link.text}`);
  }
  log(`[nest-pairing] Nest als Speicher-Gerät verknüpft (${deviceId}).`);
  log('[nest-pairing] Speicher-Modus aktiv (im Verknüpfungs-Aufruf gesetzt).');
}

/**
 * Schickt die Erfolgs-Bestätigung an die Inbox des koppelnden App-Geräts — reiner
 * Live-Relay (kein Puffer). Best-effort: kurz verbinden, joinen, senden, schließen.
 * Scheitert das, steht die Kopplung trotzdem; die App zeigt dann „noch nicht
 * bestätigt", obwohl sie geklappt hat.
 */
function sendPairAck({ wsUrl, scannerId, deviceId, ackNonce, addr = null, log }) {
  // 1301u: Beweis vorab rechnen. Ohne Zahl (ältere App) oder bei einem Fehler
  // geht die Bestätigung ohne Beweis raus — eine gelungene Kopplung darf nicht
  // als gescheitert enden.
  const beweis = ackNonce ? nestAckProof(ackNonce, scannerId, deviceId).catch(() => null) : Promise.resolve(null);
  return beweis.then((proof) => new Promise((resolve) => {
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
        ws.send(JSON.stringify({ type: NEST_PAIR_ACK_TYPE, from: deviceId, ok: true, ...(proof ? { proof } : {}), ...(addr ? { addr } : {}) }));
        log('[nest-pairing] Erfolgs-Bestätigung an die App gesendet.');
      } catch {}
      setTimeout(() => { clearTimeout(timer); finish(); }, 800);
    });
    ws.on('error', () => { clearTimeout(timer); finish(); });
  }));
}

/**
 * Führt die komplette gegenseitige Terminal-Kopplung aus und persistiert die
 * Konto-Bindung im Nest-Store. Gibt das Konto-Snapshot zurück, oder null, wenn die
 * Bestätigung (Code A) fehlschlug/abgebrochen wurde.
 */
/**
 * 5675: a storage device takes ITSELF out of its account — a guest place at
 * its wipe (place-claim.js). One self-signed /identity/unlink with itself as
 * the target (`<id>identity_unlink<hash><id><ts>`); the server lets a storage
 * device remove only itself. Done = 200, or the link is gone already (403
 * `caller_not_linked_under_eudi` — e.g. the guest removed it from a device
 * first; 404 `target_not_linked`). Anything else throws; the caller tries
 * again later.
 */
export async function unlinkStorageSelf({ serverUrl, eudiHash, identity, deviceId }) {
  const privateKey = await importPrivateKey(identity.privateKeyJwk);
  const timestamp = new Date().toISOString();
  const signature = await signWithKey(privateKey, `${deviceId}identity_unlink${eudiHash}${deviceId}${timestamp}`);
  const r = await postJson(serverUrl, '/identity/unlink', {
    eudi_hash: eudiHash,
    device_id: deviceId,
    target_device_id: deviceId,
    public_key_jwk: identity.publicKeyJwk,
    signature,
    timestamp,
  });
  const gone = (r.status === 404 && r.json?.error === 'target_not_linked')
    || (r.status === 403 && r.json?.error === 'caller_not_linked_under_eudi');
  if (r.ok || gone) return true;
  throw new Error(`identity/unlink fehlgeschlagen (HTTP ${r.status}): ${r.json?.error ?? r.text}`);
}

/** 5357: the same account, whatever the spelling of the hash. */
export function sameAccountHash(a, b) {
  const n = (h) => String(h ?? '').trim().toLowerCase();
  return !!n(a) && n(a) === n(b);
}

/**
 * 5927k: whether an arrived anchor may link this Nest. A new Nest takes any
 * anchor that opens; a Nest that is linked already (`onlyAccount`, 5357
 * take-over) only one of that same account — another account's anchor is
 * passed over and the Nest waits on.
 */
export function anchorFits(anchor, onlyAccount = null) {
  if (!anchor || typeof anchor.eudiHash !== 'string' || !anchor.eudiHash) return false;
  return !onlyAccount || sameAccountHash(anchor.eudiHash, onlyAccount);
}

/**
 * `onlyAccount` (5357): the take-over of a Nest that is paired already — only an
 * anchor of that same account (`eudi_hash`) may pair it anew; others are passed
 * over with a plain line, nothing is linked for them.
 *
 * `say` (5927k): the lines the person reads (pairingCodeLines, linkedLine);
 * `log` the details. Without `say` both go to `log`.
 *
 * `keepEveryMs` and `collect` exist for nest-one-code.smoke.mjs only.
 */
export async function runNestPairing({
  cfg, identity, store, log, say = log, onlyAccount = null,
  keepEveryMs = KEEP_CODE_MS, collect = collectAnchors, link = linkAsStorageDevice, ack = sendPairAck,
  register = registerNestRendezvous, onCode = null, homeAddr = null,
}) {
  const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);

  const laid = await register({
    serverUrl: cfg.serverUrl,
    deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    info: collectNodeInfo(cfg),
    log,
  });
  const keyHalf = await nestKeyHalf(identity.publicKeyJwk, laid.code);
  for (const line of pairingCodeLines(laid.code, keyHalf)) say(line);
  // 5995o: the same 12 characters for the home page and the home network's
  // service record (nest-home.js) — only while this pairing waits.
  onCode?.(`${laid.code}${keyHalf}`);
  const kept = keepCode({ serverUrl: cfg.serverUrl, ...laid, log, everyMs: keepEveryMs });

  const collector = collect({
    wsUrl: cfg.wsUrl,
    deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    privateKeyJwk: identity.privateKeyJwk,
    reconnectMs: cfg.pairingPollMs,
    log,
  });

  // 5927k: the first anchor that fits links the Nest — no Code A. A link the
  // server refuses (e.g. a child's device still waiting for the guardian's
  // yes) does not end the pairing: the code stays, the next anchor may come.
  let chosen = null;
  try {
    for (;;) {
      const anchor = await collector.next();
      if (!anchorFits(anchor, onlyAccount)) {
        say('Ein Gerät eines anderen Kontos wollte dieses Nest verbinden — abgewiesen. Warte weiter auf die App …');
        continue;
      }
      try {
        await link({
          serverUrl: cfg.serverUrl,
          eudiHash: anchor.eudiHash,
          identity,
          deviceId,
          storageProof: anchor.storageProof,
          log,
        });
        chosen = anchor;
        break;
      } catch (err) {
        log(`[nest-pairing] Verknüpfen abgelehnt: ${err.message}`);
        say('Das Verbinden hat nicht geklappt. Der Code gilt weiter — bitte in der App noch einmal eingeben.');
      }
    }
  } finally {
    kept.stop();
    collector.close();
  }
  const { eudiHash, material, verifier, ackNonce, from } = chosen;

  // Der App bestätigen, dass die Kopplung vollzogen ist (sonst „noch nicht
  // bestätigt"). Reiner Live-Relay an deren Inbox (Server speichert nichts).
  if (from) {
    // 6264 (Aras Q1603): where the app finds this Nest in the home network —
    // sealed with the anchor's ack number, which only the app and this Nest
    // know (it came inside the sealed anchor): the server relays it unread.
    const here = ackNonce && homeAddr ? homeAddr() : null;
    const addr = here ? await sealPairAddr(ackNonce, here).catch(() => null) : null;
    await ack({ wsUrl: cfg.wsUrl, scannerId: from, deviceId, ackNonce, addr, log });
  }

  const account = {
    eudiHash,
    material,
    verifier,
    deviceId,
    deviceName: cfg.deviceName,
    cloudDeviceMode: 'storage',
    linkedAt: new Date().toISOString(),
  };
  store.saveAccount(account);
  // 5995o: who the Nest belongs to, for the home page and the console
  // („Verbunden mit {Name} ({AL-ID})“) after a restart too. The name as the
  // anchor carried it (the page escapes it), cut like the device name.
  store.set('owner_name', String(chosen.scannerName ?? '').trim().slice(0, 80));
  store.set('owner_al_id', String(chosen.alId ?? '').trim().slice(0, 40));
  log('[nest-pairing] Kopplung abgeschlossen — dieses Nest ist jetzt ein Speicher-Gerät des Kontos.');
  say('');
  say(linkedLine(chosen.scannerName, chosen.alId));
  if (!material && !verifier) {
    // Ältere App ohne Konto-Geheimnis im Anker (662): Kopplung steht, aber der
    // Byte-Empfang bleibt aus, bis mit einer aktuellen App neu gekoppelt wurde.
    log('[nest-pairing] HINWEIS: Die App hat kein Konto-Geheimnis mitgeschickt (alte App-Version). Byte-Empfang bleibt aus — App aktualisieren und erneut koppeln.');
  }
  return account;
}

/** 5927k: the question to a linked Nest at the install — the designer's words
 *  (Nest-einrichten-Fassung2-5927, „Terminal, schon verbunden“). */
export const PAIR_AGAIN_QUESTION = 'Dieses Nest ist schon verbunden. Neu mit deinem Konto verbinden? [J/n] ';

/**
 * 5927k: whether a linked Nest pairs anew at the install. `NEST_PAIR_AGAIN`
 * answers it ahead (install-proxmox.sh asks on the host, where the terminal
 * is); otherwise the terminal is asked — Enter is yes. No terminal and no
 * answer: it stays as it is.
 */
export async function pairAgainAnswer(preset, askTty = askOnTty) {
  if (preset === 'yes') return true;
  if (preset === 'no') return false;
  const typed = await askTty(PAIR_AGAIN_QUESTION);
  if (typed == null) return false;
  return !/^\s*n/i.test(typed);
}

function askOnTty(question) {
  return new Promise((resolve) => {
    let fd;
    try { fd = openSync('/dev/tty', 'r'); } catch { resolve(null); return; }
    const input = createReadStream(null, { fd, autoClose: false });
    const rl = createInterface({ input, output: process.stdout, terminal: false });
    rl.question(question, (answer) => { rl.close(); input.destroy(); try { closeSync(fd); } catch {} resolve(answer); });
  });
}

/** Test-Einstieg auf {@link confirmCodeA} (siehe dort, warum es ihn gibt). */
export const confirmCodeAForTest = confirmCodeA;
/** 3510al: the house node's pairing (`daemon/pairing.js`) asks for Code A the same way. */
export { confirmCodeA, normCode };
