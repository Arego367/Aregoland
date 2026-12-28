// The Nest's own line to the signaling server (cover 4220, Stage 1 part 1,
// `Doku/Nest Entwurf 4220.md`).
//
// Until now the Nest spoke to the server only while it was being paired (its
// inbox, `account-pairing.js`) and otherwise only took bytes on its own HTTP
// address. Stage 1 makes it a device of the account that is ONLINE like a
// phone: it opens the line OUTWARD (no port at the router), logs in with the
// same line-bound proof the app uses (`auth`, `auth_v: 3`, 2955 — the identity
// key names a fresh session key, the session key signs this line's nonce), and
// keeps the line: an app-level ping every HEARTBEAT_MS, a new line on silence,
// exponential backoff after a drop, a long pause after a refused proof.
//
// No seal certificate: the Nest's identity key is a software key, and a
// software account needs none — senders seal to the identity key itself
// (`device-seal-key.ts`, 2952: „Ein Software-Konto braucht keine").
//
// What the line carries beyond presence (deliveries, the P2P setup for the
// werift line) comes with the next parts; `onMessage` hands every frame on.
// `lastOkAt()` is the source of „zuletzt gesehen" on the Nest side; it is kept
// in the account store (`line_last_ok`) so a restart does not forget it.

import { WebSocket } from '../websocket-client.js';
import { importPrivateKey, signWithKey } from '../identity.js';
import { askLineNonce } from './account-pairing.js';
import { randomBytes, randomInt } from 'node:crypto';

export const HEARTBEAT_MS = 30_000;
export const PONG_TIMEOUT_MS = 15_000;
export const RECONNECT_BASE_MS = 5_000;
export const RECONNECT_MAX_MS = 5 * 60_000;
/** After a refused proof (revoked, clock wrong) the Nest does not hammer the server. */
export const AUTH_ERROR_DELAY_MS = 15 * 60_000;
/**
 * 6252: a line not logged in (auth_ok) this long after `new WebSocket` is given
 * up and a new one scheduled. Without it a line whose handshake never finished,
 * or whose auth got no answer, stayed forever: no `close`, so no reconnect — the
 * Nest sat offline until restarted (aregoland-nest3, 11.12. 00:56Z, 10 h).
 */
export const LOGIN_TIMEOUT_MS = 30_000;

/**
 * 5584aa: the session token that comes with `auth_ok` ends after 12 h
 * (`session_token_ttl_ms`), however long the line stands. The line proves
 * itself again this long before the end and gets a fresh one. Must stay below
 * the server's SESSION_TOKEN_RENEW_MARGIN_MS (30 min): earlier, the server
 * hands back the same token.
 */
export const TOKEN_RENEW_BEFORE_MS = 15 * 60_000;
/** Between two renewals on one line, also when one got no answer or a 401 asks for one. */
export const TOKEN_RENEW_MIN_MS = 5 * 60_000;

// 5674: cover traffic of a child's place on a guardian's Nest. Root on the
// host sees the line's frames come and go (sizes and times, not content). The
// server sends a line that asks (`cover: true` in its `auth`) `cover` frames at
// random times, padded like the knocks it relays to it
// (`signaling-server/line-cover.js`). The line answers each one the way the
// place answers a knock: a moment later one frame out, the size of the `join`
// of a pair room. So both the knock coming in and the join going out happen
// at times that say nothing. The join itself is padded to the same size.
/** Outward frames of a cover line that must look alike are padded to multiples of this. */
export const COVER_ANSWER_BYTES = 1024;
/** The answer to a cover frame comes this long after it (the knock's check and the join's proof take as long). */
export const COVER_ANSWER_DELAY_MS = [40, 400];

/** `text` (a JSON object) padded with `_pad` (random letters) to a multiple of `bucket` bytes. */
export function padLineFrame(text, bucket = COVER_ANSWER_BYTES) {
  if (typeof text !== 'string' || !text.endsWith('}')) return text;
  const head = text.length > 2 ? `${text.slice(0, -1)},"_pad":"` : '{"_pad":"';
  const base = Buffer.byteLength(head) + 2;
  const n = Math.ceil(base / bucket) * bucket - base;
  const pad = randomBytes(Math.ceil(n * 3 / 4) + 3).toString('base64').replace(/[+/=]/g, 'A').slice(0, n);
  return `${head}${pad}"}`;
}

/**
 * The `auth` frame for THIS line: the same two signatures as the app's
 * `getLineProof` / the test mode's `goOnline` — identity → session key, session
 * key → `aregoland/ws-bind/v1|<id>|<nonce>|auth|`. A captured frame proves
 * nothing on another line. `hideOnlineStatus`: nobody sees the Nest as a person
 * online; its presence is for the account's own devices and the delivery.
 */
export async function buildNestAuthFrame({ deviceId, publicKeyJwk, privateKeyJwk, nonce, now = Date.now() }) {
  if (typeof nonce !== 'string' || !nonce) throw new Error('no line nonce');
  if (!deviceId || !publicKeyJwk || !privateKeyJwk) throw new Error('no identity');
  const timestamp = String(now);
  const { subtle } = globalThis.crypto;
  const identityKey = await importPrivateKey(privateKeyJwk);
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await subtle.exportKey('jwk', pair.publicKey);
  const sessionJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const signature = await signWithKey(identityKey,
    `aregoland/ws-session/v1|${deviceId}|${sessionJwk.x}|${sessionJwk.y}|${timestamp}`);
  const bindingRaw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
    new TextEncoder().encode(`aregoland/ws-bind/v1|${deviceId}|${nonce}|auth|`));
  return {
    type: 'auth', deviceId, publicKeyJwk, signature, timestamp,
    auth_v: 3, session_jwk: sessionJwk, binding: Buffer.from(bindingRaw).toString('base64'),
    hideOnlineStatus: true, watchIds: [],
  };
}

/** The next wait after `failures` drops in a row: doubled from the base, capped. */
export function nextReconnectDelay(failures, base = RECONNECT_BASE_MS, max = RECONNECT_MAX_MS) {
  const n = Math.max(0, Math.min(30, failures | 0));
  return Math.min(max, base * 2 ** n);
}

/**
 * Opens and keeps the Nest's line. Returns `{ close, isOnline, lastOkAt, send }`.
 * `store` (account store) keeps `line_last_ok`; `onMessage(msg)` gets every
 * parsed frame after the login; `WebSocketImpl` only for the test.
 */
export function startNestLine({
  wsUrl, deviceId, identity, store = null, log = () => {}, onMessage = null, onOnline = null,
  WebSocketImpl = WebSocket, heartbeatMs = HEARTBEAT_MS, pongTimeoutMs = PONG_TIMEOUT_MS,
  baseDelayMs = RECONNECT_BASE_MS, authErrorDelayMs = AUTH_ERROR_DELAY_MS, loginTimeoutMs = LOGIN_TIMEOUT_MS,
  cover = false, coverDelay = () => randomInt(COVER_ANSWER_DELAY_MS[0], COVER_ANSWER_DELAY_MS[1]),
  onRefused = null,
}) {
  let ws = null;
  let stopped = false;
  let online = false;
  let failures = 0;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let pongTimer = null;
  let lastOk = Number(store?.get?.('line_last_ok')) || 0;
  // 4220ax: the nonce of the line that stands — every room join is bound to it.
  let lineNonce = null;
  // 4220ax: the session token of the proven line (TURN credentials ask for it).
  let sessionToken = null;
  // 5584aa: when it ends, on the monotonic clock (the wall clock may jump).
  let tokenEndsAt = Infinity;
  let renewTimer = null;
  let renewedAt = -Infinity;
  const clock = () => performance.now();
  // Set per line while it is logged in: proves it again (see `renewSession`).
  let proveAgain = null;

  const dropToken = () => {
    clearTimeout(renewTimer);
    renewTimer = null;
    sessionToken = null;
    tokenEndsAt = Infinity;
    renewedAt = -Infinity;
    proveAgain = null;
  };

  const keepToken = (msg) => {
    clearTimeout(renewTimer);
    renewTimer = null;
    sessionToken = typeof msg.session_token === 'string' && msg.session_token ? msg.session_token : null;
    const ttl = msg.session_token_ttl_ms;
    const known = Number.isFinite(ttl) && ttl >= 0;
    tokenEndsAt = known ? clock() + ttl : Infinity;
    if (known) planRenewal(Math.max(TOKEN_RENEW_MIN_MS, ttl - TOKEN_RENEW_BEFORE_MS));
  };

  function planRenewal(delay) {
    clearTimeout(renewTimer);
    renewTimer = setTimeout(() => { renewSession(); }, delay);
    renewTimer.unref?.();
  }

  /**
   * 5584aa: a second `auth` on the standing line; its `auth_ok` brings the fresh
   * token (`keepToken`). true when it was started. A renewal nobody answers is
   * tried again after TOKEN_RENEW_MIN_MS; a dead line is the heartbeat's matter.
   */
  function renewSession() {
    if (!online || !proveAgain || clock() - renewedAt < TOKEN_RENEW_MIN_MS) return false;
    renewedAt = clock();
    planRenewal(TOKEN_RENEW_MIN_MS + 1_000);
    void proveAgain();
    return true;
  }

  const stopHeartbeat = () => {
    clearInterval(heartbeatTimer);
    clearTimeout(pongTimer);
    heartbeatTimer = null;
    pongTimer = null;
  };

  const schedule = (delay) => {
    if (stopped) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, delay);
    reconnectTimer.unref?.();
  };

  const markOk = () => {
    lastOk = Date.now();
    try { store?.set?.('line_last_ok', String(lastOk)); } catch { /* store closed */ }
  };

  function connect() {
    if (stopped) return;
    let line;
    try {
      line = new WebSocketImpl(wsUrl);
    } catch (err) {
      log(`[nest-line] Verbindung fehlgeschlagen: ${err.message}`);
      schedule(nextReconnectDelay(failures++, baseDelayMs));
      return;
    }
    ws = line;
    let authRefused = false;
    let lastError = '';
    let loginTimer = null;

    // 6252: the one way a line ends. Runs at most once per line (it unhooks the
    // line from `ws`), from its `close` or from `drop` — so a reconnect is
    // scheduled even when a socket never fires `close` (a hanging handshake, a
    // close handshake the dead peer never answers).
    const lineGone = (why) => {
      if (line !== ws) return;
      ws = null;
      clearTimeout(loginTimer);
      const wasOnline = online;
      online = false;
      lineNonce = null;
      dropToken();
      stopHeartbeat();
      if (stopped) return;
      const delay = authRefused ? authErrorDelayMs : nextReconnectDelay(failures++, baseDelayMs);
      if (wasOnline) log(`[nest-line] Leitung zu (${why}) — baue neu auf.`);
      else log(`[nest-line] Keine Leitung (${why}) — neuer Versuch in ${Math.round(delay / 1000)} s.`);
      schedule(delay);
    };
    const drop = (why) => {
      if (line !== ws) return;
      lineGone(why);
      try { line.terminate?.(); } catch { /* gone */ }
      try { line.close(); } catch { /* gone */ }
    };
    loginTimer = setTimeout(() => drop(`nicht angemeldet nach ${Math.round(loginTimeoutMs / 1000)} s`), loginTimeoutMs);
    loginTimer.unref?.();
    // The proof for this line, at the login and at every renewal (5584aa: the
    // server keeps the line's nonce, a second `auth` signs the same one).
    const sendAuth = async (nonce) => {
      const frame = await buildNestAuthFrame({
        deviceId, publicKeyJwk: identity.publicKeyJwk, privateKeyJwk: identity.privateKeyJwk, nonce,
      });
      if (line !== ws || line.readyState !== 1) return;
      // 5674: a child's place asks the server for cover frames (inside TLS, root does not see it).
      line.send(JSON.stringify(cover ? { ...frame, cover: true } : frame));
    };
    line.on('open', async () => {
      try {
        const nonce = await askLineNonce(line);
        if (!nonce) throw new Error('Server gab dieser Leitung keine Zufallszahl');
        if (line === ws) lineNonce = nonce;
        await sendAuth(nonce);
      } catch (err) {
        log(`[nest-line] Anmeldung nicht möglich: ${err.message}`);
        drop('Anmeldung nicht möglich');
      }
    });
    line.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'auth_ok') {
        if (msg.proven !== true) {
          // An unproven line is worth nothing for a device: the server hands it no
          // presence and no deliveries. Treated like a refused proof.
          authRefused = true;
          log('[nest-line] Server nahm den Nachweis nicht an — neuer Versuch später.');
          drop('Nachweis nicht angenommen');
          return;
        }
        if (line !== ws) return;
        clearTimeout(loginTimer);
        keepToken(msg);
        // 5584aa: the answer to a renewal — the line stood all along, nothing starts anew.
        if (online) { markOk(); return; }
        online = true;
        failures = 0;
        proveAgain = async () => {
          try { await sendAuth(lineNonce); } catch (err) { log(`[nest-line] Anmeldung nicht erneuert: ${err.message}`); }
        };
        markOk();
        log('[nest-line] Online (angemeldet als Gerät des Kontos).');
        stopHeartbeat();
        heartbeatTimer = setInterval(() => {
          if (line.readyState !== 1) return;
          try { line.send(JSON.stringify({ type: 'ping' })); } catch { /* gone */ }
          clearTimeout(pongTimer);
          pongTimer = setTimeout(() => {
            log('[nest-line] Keine Antwort auf das Lebenszeichen — neue Leitung.');
            drop('kein Lebenszeichen');
          }, pongTimeoutMs);
          pongTimer.unref?.();
        }, heartbeatMs);
        heartbeatTimer.unref?.();
        try { onOnline?.(); } catch { /* the caller's */ }
        return;
      }
      if (msg.type === 'pong') {
        clearTimeout(pongTimer);
        if (online) markOk();
        return;
      }
      if (msg.type === 'cover') {
        // 5674: answered like a knock, never handed on.
        if (cover && online) {
          const t = setTimeout(() => {
            if (line !== ws || line.readyState !== 1) return;
            try { line.send(padLineFrame('{"type":"cover"}')); } catch { /* gone */ }
          }, coverDelay());
          t.unref?.();
        }
        return;
      }
      if (msg.type === 'auth_error') {
        authRefused = true;
        log(`[nest-line] Anmeldung abgelehnt: ${msg.error ?? 'unbekannt'}`);
        // 5355: for the owner's Diagnose card — only that it was refused.
        try { onRefused?.(); } catch { /* the caller's */ }
        return;
      }
      if (online) {
        try { onMessage?.(msg); } catch (err) { log(`[nest-line] Fehler beim Verarbeiten: ${err.message}`); }
      }
    });
    line.on('close', (code) => {
      lineGone(lastError ? `${lastError}, Code ${code ?? '?'}` : `geschlossen, Code ${code ?? '?'}`);
    });
    // The close follows; its line names the error.
    line.on('error', (err) => { lastError = err?.message || 'Fehler'; });
  }

  connect();

  return {
    close() {
      stopped = true;
      online = false;
      dropToken();
      stopHeartbeat();
      clearTimeout(reconnectTimer);
      try { ws?.close(); } catch { /* gone */ }
    },
    isOnline: () => online,
    /** 4220ax: this line's nonce, for proofs bound to it (room joins); null when no line stands. */
    nonce: () => (online ? lineNonce : null),
    /** 4220ax: the proven line's session token, or null — also null once it has ended (5584aa). */
    sessionToken: () => (online && clock() < tokenEndsAt ? sessionToken : null),
    /**
     * 5584aa: the server answered 401 to `token`. If it is still the current one,
     * it stops counting and the line proves itself again. true when a renewal started.
     */
    tokenRefused(token) {
      if (!token || token !== sessionToken) return false;
      sessionToken = null;
      if (renewSession()) return true;
      // Renewed only just now: once more after the pause, not at the old plan's time.
      if (online) planRenewal(TOKEN_RENEW_MIN_MS);
      return false;
    },
    lastOkAt: () => lastOk,
    send(frame) {
      if (!online || !ws || ws.readyState !== 1) return false;
      // 5674: on a cover line a room's join (the answer to a real knock) is as big as a cover answer.
      const text = JSON.stringify(frame);
      try { ws.send(cover && frame?.type === 'join' ? padLineFrame(text) : text); return true; } catch { return false; }
    },
  };
}
