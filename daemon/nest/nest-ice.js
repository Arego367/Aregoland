// ICE servers for the Nest's direct line (cover 4220, Stage 1 part 2).
//
// The same source as the app (`turn-credentials.ts`): the server's own STUN,
// and short-lived TURN credentials from `/turn-credentials`, which answers
// only a device with a proven line (`x-session-token` from `auth_ok`, 2961e).
// Kept until half their lifetime is gone. No token or a failed ask → STUN only
// (or nothing): a line without TURN still works where both sides reach each
// other, and the next ask comes on the next attempt.

const FETCH_TIMEOUT_MS = 15_000;

/** `getToken()` → the proven line's session token, or null; `onRefused(token)` hears of a 401 (5584aa). */
export function createIceSource({ serverUrl, getToken, onRefused, fetchImpl = fetch, now = () => Date.now() }) {
  let cached = null; // { servers, until }
  return async function iceServers() {
    if (cached && cached.until > now()) return cached.servers;
    const token = getToken();
    if (!token) return cached?.servers ?? [];
    try {
      const res = await fetchImpl(`${serverUrl}/turn-credentials`, {
        headers: { 'x-session-token': token },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.status === 401) onRefused(token);
      if (!res.ok) return cached?.servers ?? [];
      const c = await res.json();
      const servers = [];
      if (Array.isArray(c?.stunUrls) && c.stunUrls.length) servers.push({ urls: c.stunUrls });
      if (Array.isArray(c?.urls) && c.urls.length && c.username && c.credential) {
        servers.push({ urls: c.urls, username: c.username, credential: c.credential });
      }
      const ttlMs = Number.isFinite(c?.ttl) && c.ttl > 0 ? c.ttl * 1000 : 0;
      cached = { servers, until: now() + Math.max(60_000, ttlMs / 2) };
      return servers;
    } catch {
      return cached?.servers ?? [];
    }
  };
}

// 5723: a child's place on a guardian's Nest talks to its contacts only over
// our TURN, so root on the host sees our relay's address and never a
// contact's. werift gathers host candidates after all when it finds no
// usable TURN entry (`forceTurn` needs server, user and password), so the
// mesh starts no connection at all without one (`relayOnlyServers` → []).

/** Only the TURN entries with credentials, each cut to its plain `turn:` URLs (UDP/TCP). */
export function relayOnlyServers(servers) {
  const out = [];
  for (const s of Array.isArray(servers) ? servers : []) {
    if (!s || typeof s.username !== 'string' || !s.username || typeof s.credential !== 'string' || !s.credential) continue;
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => typeof u === 'string' && u.startsWith('turn:'));
    if (urls.length) out.push({ urls, username: s.username, credential: s.credential });
  }
  return out;
}
