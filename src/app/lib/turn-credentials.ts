/**
 * TURN/STUN access for a WebRTC setup (449c, 769) — moved out of
 * `p2p-manager.ts` (3724) so that `device-sync-mesh.ts`, which the browser
 * extension runs too, reaches it without pulling in the whole manager.
 */
import { dropRefusedSessionToken, getSessionToken, SESSION_TOKEN_CHANGED_EVENT } from '@/app/auth/session-token';

// ── TURN Credential-Beschaffung (server-seitig, 449c) ────────────────────────
// Das HMAC-Geheimnis lebt nur noch im Signaling-Server (TURN_SECRET, kein
// VITE_-Prefix) — früher steckte es als VITE_TURN_SECRET im Bundle (auslesbar).
// Der Browser holt kurzlebige Zugangsdaten per fetch vom /turn-credentials-
// Endpoint und cached sie bis kurz vor Ablauf, damit nicht jeder Anruf einen
// Request macht. Bei Fetch-Fehler: nur STUN (graceful degrade, kein Crash).
//
// 769: Der Abruf hängt nicht mehr am Anruf. Zwei Teile:
//   (1) Vorabruf im Hintergrund (initTurnPrefetch, aus main.tsx) — beim App-Start,
//       bei jedem `online`-Ereignis und zur Halbzeit der Gültigkeit. Im Normalfall
//       liegen die Daten beim Anruf-Aufbau also längst da (Cache-Treffer, 0 ms).
//   (2) Bleibt nur der Kaltstart-Fall (Cache leer), wartet der Aufbau HÖCHSTENS
//       TURN_WAIT_MS und baut dann OHNE TURN weiter. Ein Anruf ohne TURN ist besser
//       als gar keiner: wer TURN zwingend braucht (strenges NAT/CGNAT), dessen Anruf
//       scheitert im Zeitlimit-Fall ohnehin — er scheitert nur schneller. Wer TURN
//       nicht braucht (gleiches WLAN), gewinnt einen Anruf, der sonst an der 30-s-
//       Klingel-Frist gestorben wäre.

// Dieselbe Lese-Form wie in `spaces-api.ts`/`space-bans.ts`: unter Vite gleich,
// und unter Node (Prüfläufe am echten Manager) fehlt `env` einfach.
const SIGNALING_HTTP_BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const TURN_REFRESH_MARGIN_MS = 5 * 60 * 1000; // 5 Min vor Ablauf erneuern

/**
 * 769: So lange wartet ein Anruf-Aufbau HÖCHSTENS auf die Zugangsdaten, bevor er
 * ohne TURN weiterbaut. Ein normaler Abruf liegt im Millisekunden-Bereich — wer
 * 5 s braucht, hat ein Netz-Problem, das TURN meist auch nicht mehr rettet.
 * Dank des Vorabrufs trifft das Limit fast nie jemanden.
 */
const TURN_WAIT_MS = 5_000;

/**
 * 769: Leck-Schutz für den Abruf SELBST (nicht fürs Warten). Bewusst großzügiger
 * als TURN_WAIT_MS: gibt der Anrufer nach 5 s auf, läuft der Abruf im Hintergrund
 * weiter und wärmt den Cache für den nächsten Versuch — nur ewig hängen darf er
 * nicht. Ohne AbortController hinge ein toter Request bis zum Reload.
 */
const TURN_FETCH_ABORT_MS = 20_000;

/**
 * 769: So lange wird ein LANGSAMER Fehlschlag gemerkt. Sinn: drei Anruf-Versuche
 * hintereinander sollen nicht dreimal in dasselbe Warte-Limit laufen. Nicht
 * länger, weil ein Funkloch nach einer halben Minute oft weg ist und wir TURN
 * nicht unnötig lange wegwerfen wollen.
 */
const TURN_FAILURE_MEMORY_MS = 30_000;

/**
 * 769: Ab dieser Dauer gilt ein Fehlschlag als LANGSAM — und nur langsame werden
 * gemerkt.
 *
 * Warum überhaupt unterschieden: STUN und TURN kommen aus DERSELBEN Antwort.
 * Solange das Gedächtnis scharf ist, liefert `buildIceServers()` also auch kein
 * STUN — der Aufbau hat dann nur Host-Kandidaten und trägt faktisch nur im
 * gleichen WLAN. Das ist der Preis des Gedächtnisses, und er lohnt nur dort, wo
 * das Fragen wirklich weh tut: beim hängenden Server, für den es gedacht ist.
 *
 * Ein Server, der in Millisekunden mit einem Fehler antwortet (falsches Geheimnis,
 * kaputte Konfiguration, halb hochgefahren — Signaling steht, nur die TURN-
 * Auskunft klemmt), kostet uns nichts. Den fragen wir beim nächsten Anruf ruhig
 * nochmal: vielleicht liefert er inzwischen wieder, und bis dahin ist genau das
 * der Fall, in dem STUN noch nützlich wäre. „Anruf ging schief, sofort nochmal"
 * ist das übliche Nutzer-Verhalten — dieser zweite Versuch darf nicht schlechter
 * sein als vor dem Gedächtnis.
 */
const TURN_SLOW_FAILURE_MS = 1_000;

/**
 * 769: Untergrenze für den Auffrisch-Timer. Der Server liefert 1 h Gültigkeit
 * (Halbzeit = 30 Min), aber ein `ttl`, das kleiner ist als gedacht, darf keine
 * enge Schleife auslösen.
 */
const TURN_MIN_REFRESH_MS = 60_000;

/**
 * 769: Abstand, in dem die Hintergrund-Auffrischung nach einem FEHLSCHLAG erneut
 * probiert. Ohne das risse der Auffrisch-Faden am ersten Server-Schluckauf ab
 * (der Timer plant sich sonst nur aus dem Erfolgsfall neu) und wäre für den Rest
 * der Sitzung tot — genau der Kaltstart-Fall, den der Vorabruf abschaffen soll.
 * Deutlich seltener als die Halbzeit: nach einem Erfolg trägt der Cache noch
 * ~25 Min, das reicht für mehrere Anläufe, ohne den Server vollzuspammen.
 */
const TURN_RETRY_REFRESH_MS = 5 * 60 * 1000;

interface TurnCredentials {
  username?: string;
  credential?: string;
  ttl: number;
  urls: string[];
  /** 550a: STUN-Adressen unseres EIGENEN Servers (coturn macht STUN+TURN) —
   *  ersetzt das früher fest verdrahtete Google-STUN. Braucht keine Zugangsdaten. */
  stunUrls?: string[];
}

let _turnCache: { creds: TurnCredentials; expiresAt: number } | null = null;
/** 769: Zeitpunkt, bis zu dem wir nach einem Fehlschlag gar nicht erst fragen. */
let _turnFailedUntil = 0;
let _turnRefreshTimer: ReturnType<typeof setTimeout> | null = null;
/** 769: Hintergrund-Auffrischung nur, wenn initTurnPrefetch() sie eingeschaltet hat. */
let _turnPrefetchOn = false;

function turnCacheHit(now: number): TurnCredentials | null {
  if (_turnCache && _turnCache.expiresAt - TURN_REFRESH_MARGIN_MS > now) return _turnCache.creds;
  return null;
}

/**
 * 769: Nächste Hintergrund-Auffrischung planen (immer nur EINE — ein schon
 * geplanter Timer wird ersetzt). Läuft nur, wenn initTurnPrefetch() den Vorabruf
 * eingeschaltet hat.
 */
function scheduleTurnRefreshIn(delayMs: number): void {
  if (_turnRefreshTimer) {
    clearTimeout(_turnRefreshTimer);
    _turnRefreshTimer = null;
  }
  if (!_turnPrefetchOn) return;
  _turnRefreshTimer = setTimeout(() => {
    _turnRefreshTimer = null;
    void fetchTurnCredentials(true);
  }, delayMs);
}

/**
 * 769: Nach einem Abruf den Faden weiterspinnen — der Auffrisch-Timer plant sich
 * IMMER neu, auch nach einem Fehlschlag. Sonst risse die Kette am ersten
 * Server-Schluckauf ab und die Hintergrund-Auffrischung wäre für den Rest der
 * Sitzung tot (der Cache trüge noch ~25 Min, danach hinge jeder Anruf wieder am
 * Live-Abruf — genau das, was der Vorabruf verhindern soll).
 *
 * Ausnahme `ttl <= 0`: der Server hat gar kein TURN konfiguriert und antwortet
 * `{urls: [], ttl: 0}` (der lokale Dev-Default). Dann gibt es schlicht nichts
 * frisch zu halten — der Timer entfällt, statt sinnlos im Minutentakt dieselbe
 * leere Antwort zu holen. Vorabruf, `online` und der Anruf-Abruf decken den Fall
 * ab, falls doch mal TURN dazukommt. (Gegen eine ENGE Schleife schützt hier
 * nicht diese Wache, sondern der `TURN_MIN_REFRESH_MS`-Boden unten — auch ein
 * unerwartet winziges `ttl` wird nie schneller als eine Minute wiederholt.)
 */
function scheduleTurnRefreshAfter(ttlMs: number | null): void {
  if (ttlMs === null) {
    scheduleTurnRefreshIn(TURN_RETRY_REFRESH_MS); // Fehlschlag → später nochmal
    return;
  }
  if (ttlMs <= 0) return;
  scheduleTurnRefreshIn(Math.max(TURN_MIN_REFRESH_MS, Math.floor(ttlMs / 2)));
}

async function runTurnFetch(): Promise<TurnCredentials | null> {
  const startedAt = Date.now(); // entscheidet, ob ein Fehlschlag als langsam gilt
  const ctrl = new AbortController();
  const abortTimer = setTimeout(() => ctrl.abort(), TURN_FETCH_ABORT_MS);
  try {
    // 2961e: der Server gibt Relay-Zugangsdaten nur einem angemeldeten Gerät.
    // Ohne Token gar nicht erst fragen — die Antwort wäre ein 401; der Abruf
    // kommt mit SESSION_TOKEN_CHANGED_EVENT wieder (initTurnPrefetch).
    const token = getSessionToken();
    if (!token) throw new Error('turn-credentials: no session yet');
    const res = await fetch(`${SIGNALING_HTTP_BASE}/turn-credentials`, {
      signal: ctrl.signal,
      headers: { 'x-session-token': token },
    });
    // 3359: the route answers 401 only for the token — it no longer counts.
    if (res.status === 401) dropRefusedSessionToken(token);
    if (!res.ok) throw new Error(`turn-credentials HTTP ${res.status}`);
    const creds = (await res.json()) as TurnCredentials;
    if (!Array.isArray(creds.urls)) throw new Error('turn-credentials malformed');
    const ttlMs = (creds.ttl || 0) * 1000;
    // `ttl: 0` (Server ohne TURN-Konfiguration) ist damit bewusst NICHT cachebar —
    // expiresAt liegt sofort in der Vergangenheit, der nächste Abruf holt wirklich
    // neu. Genau das ist gewollt: gäbe es später doch TURN, wollen wir es sehen.
    _turnCache = { creds, expiresAt: Date.now() + ttlMs };
    _turnFailedUntil = 0; // Erfolg hebt ein Fehler-Gedächtnis auf
    scheduleTurnRefreshAfter(ttlMs);
    return creds;
  } catch {
    // Nur LANGSAME Fehlschläge merken (s. TURN_SLOW_FAILURE_MS): ein Server, der
    // sofort mit einem Fehler antwortet, kostet uns nichts — den fragen wir beim
    // nächsten Anruf ruhig nochmal, statt 30 s lang auch das STUN aus derselben
    // Antwort wegzuwerfen. Gemerkt wird ab JETZT: der jüngste Beleg zählt (gibt
    // ein Aufbau am Warte-Limit auf und stirbt der Abruf später am Abbruch,
    // verlängert das die Sperre entsprechend — beides sind langsame Fehlschläge).
    if (Date.now() - startedAt >= TURN_SLOW_FAILURE_MS) {
      _turnFailedUntil = Date.now() + TURN_FAILURE_MEMORY_MS;
    }
    scheduleTurnRefreshAfter(null);
    return null;
  } finally {
    clearTimeout(abortTimer);
  }
}

/**
 * 769: Zugangsdaten besorgen — OHNE Warte-Limit (Hintergrund-Pfad).
 * `force` übergeht Cache und Fehler-Gedächtnis: zur Halbzeit gilt der Cache ja
 * noch (er soll trotzdem erneuert werden), und nach einem Netz-Wechsel sagt ein
 * Fehlschlag von eben über das neue Netz nichts mehr.
 *
 * Bewusst OHNE Bündelung paralleler Abrufe: die würde zwei logisch unabhängige
 * Aufbauten aneinanderketten (der eine wartet auf den Abruf des anderen). Auf
 * einem echten Gerät ist ein doppelter Abruf ohnehin nur im Kaltstart-Fenster
 * möglich — danach greift der Cache.
 */
async function fetchTurnCredentials(force = false): Promise<TurnCredentials | null> {
  if (!force) {
    const now = Date.now();
    const hit = turnCacheHit(now);
    if (hit) return hit;
    if (now < _turnFailedUntil) return null;
  }
  return runTurnFetch();
}

/**
 * 769: Auf einen Abruf höchstens `ms` warten. Wir geben auf, der Abruf nicht —
 * er läuft weiter und wärmt den Cache für den nächsten Anruf (und hebt bei Erfolg
 * das Fehler-Gedächtnis wieder auf).
 */
function waitAtMost(p: Promise<TurnCredentials | null>, ms: number): Promise<TurnCredentials | null> {
  return new Promise((resolve) => {
    let settled = false;
    const t = setTimeout(() => {
      if (settled) return;
      settled = true;
      // Aufgeben ist der langsame Fehlschlag schlechthin — es hat gerade `ms`
      // gewartet, und genau dafür ist das Gedächtnis da: sonst liefe der nächste
      // Anruf-Versuch in dasselbe Limit. Landet der Abruf doch noch, räumt
      // runTurnFetch das Gedächtnis wieder ab (und der Cache-Treffer sticht es
      // ohnehin).
      //
      // Die Dauer wird auch hier geprüft, statt sich darauf zu verlassen, dass
      // der einzige Aufrufer TURN_WAIT_MS (5 s) übergibt: dieselbe Regel wie in
      // runTurnFetch, lokal sichtbar. Sonst hinge die Richtigkeit an zwei
      // Konstanten weit auseinander — fiele TURN_WAIT_MS je unter die Schwelle,
      // würden hier wieder schnelle Fehlschläge gemerkt (genau der Fehler, den
      // die Unterscheidung behebt), ohne dass ein Test anschlägt. `ms` IST die
      // gewartete Zeit, wenn dieser Timer feuert.
      if (ms >= TURN_SLOW_FAILURE_MS) {
        _turnFailedUntil = Date.now() + TURN_FAILURE_MEMORY_MS;
      }
      resolve(null);
    }, ms);
    void p.then(
      (v) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        resolve(v);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        resolve(null);
      },
    );
  });
}

/**
 * 769: Zugangsdaten für einen Anruf-Aufbau — hier gilt das Warte-Limit.
 * Reihenfolge zählt: der Cache sticht IMMER zuerst, auch wenn kurz zuvor etwas
 * fehlschlug (ein Vorabruf kann inzwischen gelandet sein).
 */
async function turnCredentialsForSetup(): Promise<TurnCredentials | null> {
  const now = Date.now();
  const hit = turnCacheHit(now);
  if (hit) return hit; // Normalfall dank Vorabruf
  if (now < _turnFailedUntil) return null; // frischer Fehlschlag → gar nicht erst fragen
  return waitAtMost(runTurnFetch(), TURN_WAIT_MS);
}

/**
 * 769: Vorabruf einschalten — aus `main.tsx`, vor dem ersten Render.
 * Seit 2961e verlangt der Endpoint die Sitzung (`x-session-token`). Beim
 * Kaltstart liegt meist noch der Token vom letzten Lauf da; fehlt er oder ist er
 * abgelaufen, holt der neue Token aus dem WS-Login den Abruf nach.
 * Idempotent; ohne `window` (Node/Smoke-Tests) ein No-Op.
 */
export function initTurnPrefetch(): void {
  if (_turnPrefetchOn || typeof window === 'undefined') return;
  _turnPrefetchOn = true;
  window.addEventListener('online', () => {
    // Netz gewechselt → das alte Fehler-Urteil ist hinfällig, sofort neu fragen.
    _turnFailedUntil = 0;
    void fetchTurnCredentials(true);
  });
  window.addEventListener(SESSION_TOKEN_CHANGED_EVENT, () => {
    // Neue Sitzung → ein 401 von vorhin sagt nichts mehr, sofort neu fragen.
    _turnFailedUntil = 0;
    void fetchTurnCredentials(true);
  });
  void fetchTurnCredentials(true);
}

export async function buildIceServers(): Promise<RTCIceServer[]> {
  // 550a: Souveränität (Säule 5) — Geräte finden sich über UNSEREN eigenen
  // STUN-Server (coturn auf dem Aregoland-Knoten), nicht mehr über Google. Beide
  // Adressen (STUN ohne, TURN mit Zugangsdaten) liefert /turn-credentials.
  const servers: RTCIceServer[] = [];
  const turn = await turnCredentialsForSetup();
  if (turn) {
    if (turn.stunUrls && turn.stunUrls.length) {
      servers.push({ urls: turn.stunUrls });
    }
    if (turn.urls.length && turn.username && turn.credential) {
      servers.push({ urls: turn.urls, username: turn.username, credential: turn.credential });
    }
  }
  return servers;
}
