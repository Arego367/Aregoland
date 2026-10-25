/**
 * Aregoland — Client-seitiger OAuth-Login nach RFC 7636 (PKCE) für Google Drive
 * (Aufgabe 524a, Schritt A4).
 *
 * Hintergrund (Aras-Entscheidung 521, Verstoß 1 + Aras 524n): Bisher kannte der
 * SERVER den Schlüssel zu OneDrive/Google Drive — der Code-Exchange lief über
 * `/user-cloud-provider/oauth/{start,callback}` mit dem `client_secret` im
 * Server-env, und der `refresh_token` wurde serverseitig verschlüsselt abgelegt.
 * Das ist Server-Wissen über fremde Konten und verstößt gegen „der Server
 * speichert nichts".
 *
 * Hier redet das GERÄT direkt mit Google: PKCE (Proof Key for Code Exchange,
 * RFC 7636) ersetzt den `client_secret`. Wir erzeugen lokal einen `code_verifier`
 * + `code_challenge` (S256), schicken die Challenge mit zum Authorize-Endpunkt
 * und tauschen den Code am Token-Endpunkt direkt gegen `refresh_token` +
 * `access_token` — ohne Geheimnis, ohne unseren Server. Die Tokens leben danach
 * client-seitig im Wolke-Index (`providerAccountRef.config`, Aufgabe 524a A1) und
 * gleichen sich nur über den verschlüsselten Geräte-Sync-Kanal an die eigenen
 * Geräte ab. Der Server sieht den Schlüssel NIE.
 *
 * PKCE ist KEINE Fremd-Abhängigkeit (CEO 524r/524s, Aras 524n): es ist ein
 * Standard-Login-Verfahren (RFC 7636), kein fremdes Code-Paket. Wir bauen den
 * Login selbst nach diesem Standard — fällt unter „Standards übernehmen".
 *
 * Constraint (Aras 524n, Schritt W):
 *  - Google Drive: Konsole vorhanden → Direkt/PKCE-Weg. Braucht eine öffentliche
 *    OAuth-Client-ID (kein Secret) + registrierte Redirect-URI aus der Google-
 *    Cloud-Konsole. Solange `VITE_GOOGLE_DRIVE_CLIENT_ID` nicht gesetzt ist, ist
 *    der PKCE-Weg inaktiv und das Wallet fällt auf den bisherigen Server-Weg
 *    zurück (keine Verhaltensänderung).
 *  - OneDrive: KEIN Microsoft-Entwickler-Konto → bleibt vorerst auf dem alten
 *    Server-Proxy-Weg (deferred). Kein PKCE hier, bis Aras ein MS-Konto anlegt.
 *
 * Hinweis Byte-Transfer: Dieses Modul liefert nur den LOGIN + die client-seitige
 * Token-Haltung. Der direkte Datei-Transfer Gerät↔Google (ohne Server-Proxy) ist
 * Teil von 524d / 524j und wird dort gebaut.
 */

import {
  readRecords,
  saveAndBroadcastRecord,
  removeAndBroadcastRecord,
  stampUpdatedAt,
  type CloudIndexProviderAccountRecord,
} from '@/app/lib/cloud-index-sync';
import type { CloudProviderAccount } from '@/app/lib/cloud-provider-api';
import { notifyGuardiansIfChildCloudService } from '@/app/lib/parent-inbox';
import { writeLocal, localKey } from "@/app/lib/local-store";
import { isDemoRun } from "@/app/lib/demo-run";
import { cardsReady, whenCards } from '@/app/lib/core/app-core';

// ── Konfiguration (öffentliche, nicht-geheime Werte aus der Konsole) ─────────
//
// Die Client-ID einer PKCE-App ist öffentlich — sie ist kein Secret. Sie kommt
// als Build-Zeit-Variable aus der Vite-Umgebung. Solange sie fehlt, ist der
// PKCE-Weg deaktiviert (Wallet nutzt den Server-Weg weiter).
type ViteEnv = {
  VITE_GOOGLE_DRIVE_CLIENT_ID?: string;
  VITE_GOOGLE_DRIVE_SCOPE?: string;
};
const ENV = (import.meta as unknown as { env?: ViteEnv }).env ?? {};

/** Google-Drive-Scope. Default `drive.file` = nur von dieser App erstellte/
 *  geöffnete Dateien (kleinster sinnvoller Zugriff, kein Voll-Drive-Lesen). */
const GOOGLE_DRIVE_SCOPE = ENV.VITE_GOOGLE_DRIVE_SCOPE || 'https://www.googleapis.com/auth/drive.file';
const GOOGLE_AUTHORIZE_BASE = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** Öffentliche Google-Client-ID (oder null, wenn nicht konfiguriert). */
export function getGoogleDriveClientId(): string | null {
  const id = (ENV.VITE_GOOGLE_DRIVE_CLIENT_ID || '').trim();
  return id || null;
}

/**
 * 2949h: Google sends the login back only to an https address (plain http only
 * to `localhost` while developing). The desktop shell runs on its own origin
 * (`tauri://localhost`, `http://tauri.localhost`) that Google never redirects
 * to — there the button would start a login that can never return.
 */
export function isGoogleRedirectOriginUsable(origin: string): boolean {
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
}

/**
 * True, wenn der Google-Drive-PKCE-Weg verfügbar ist: Client-ID konfiguriert
 * UND die App läuft auf einer Adresse, zu der Google zurückleiten kann.
 */
export function isGoogleDrivePkceReady(): boolean {
  if (getGoogleDriveClientId() === null) return false;
  if (typeof window === 'undefined' || !window.location) return false;
  return isGoogleRedirectOriginUsable(window.location.origin);
}

// ── RFC 7636: code_verifier + code_challenge (S256) ──────────────────────────

const VERIFIER_UNRESERVED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

/** base64url ohne Padding (RFC 7636 Appendix A). */
function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Erzeugt einen `code_verifier`: 64 zufällige Zeichen aus dem RFC-7636-
 * unreserved-Set (43–128 Zeichen erlaubt). Hoher Entropie-Gehalt aus
 * `crypto.getRandomValues`.
 */
export function generateCodeVerifier(): string {
  const raw = new Uint8Array(64);
  crypto.getRandomValues(raw);
  let out = '';
  for (const b of raw) out += VERIFIER_UNRESERVED[b % VERIFIER_UNRESERVED.length];
  return out;
}

/** `code_challenge = base64url(SHA-256(code_verifier))` (method S256). */
export async function deriveCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

/** Zufalls-`state` gegen CSRF beim Redirect (single-use, lokal abgeglichen). */
export function generateState(): string {
  const raw = new Uint8Array(16);
  crypto.getRandomValues(raw);
  return base64UrlEncode(raw);
}

// ── Authorize-URL + Token-Austausch (direkt mit Google, ohne Server) ─────────

export interface GoogleAuthorizeParams {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

/** Baut die Google-Authorize-URL für den PKCE-Flow (response_type=code, S256). */
export function buildGoogleAuthorizeUrl(p: GoogleAuthorizeParams): string {
  const params = new URLSearchParams({
    client_id: p.clientId,
    response_type: 'code',
    redirect_uri: p.redirectUri,
    scope: GOOGLE_DRIVE_SCOPE,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
    state: p.state,
  });
  return `${GOOGLE_AUTHORIZE_BASE}?${params.toString()}`;
}

/**
 * Leave the page for Google's login — the one way both Google buttons take.
 *
 * Refused in the demo (3193, P5-6): the page leaves for Google, and Google
 * sends it back to the origin root without `?demo`, which boots the REAL app
 * with the real account in this tab. Thrown, so the caller shows its "could not
 * start" sentence exactly as it does offline — the demo is offline anyway.
 */
export function leaveForGoogleAuthorize(url: string): void {
  if (isDemoRun()) throw new Error('demo_mode_no_oauth');
  window.location.href = url;
}

export interface GoogleTokenResponse {
  refresh_token: string;
  access_token: string;
  expires_at: number;
}

interface RawGoogleToken {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

/**
 * Tauscht den Authorization-Code DIREKT bei Google gegen Tokens — public client,
 * KEIN `client_secret`, nur der `code_verifier` (PKCE). Läuft nicht über unseren
 * Server. (Im reinen Browser-Tab kann Googles Token-Endpunkt je nach Client-Typ
 * per CORS abweisen; in der installierten Aregoland-App gibt es diese Schranke
 * nicht — analog WebDAV/SFTP aus Schritt I.)
 */
export async function exchangeGoogleCode(args: {
  clientId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    client_id: args.clientId,
    code: args.code,
    redirect_uri: args.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: args.codeVerifier,
  });
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = (await res.json().catch(() => ({}))) as RawGoogleToken;
  if (!res.ok || !json.access_token) {
    throw new Error(`google_token_exchange_failed: ${json.error || res.status}${json.error_description ? ` (${json.error_description})` : ''}`);
  }
  if (!json.refresh_token) {
    // Ohne refresh_token kann sich das Gerät später nicht erneuern. Tritt auf,
    // wenn access_type=offline/prompt=consent fehlt — bei uns gesetzt.
    throw new Error('google_no_refresh_token');
  }
  return {
    refresh_token: json.refresh_token,
    access_token: json.access_token,
    expires_at: Date.now() + (Number(json.expires_in) || 3600) * 1000,
  };
}

/**
 * Erneuert den `access_token` direkt bei Google (Google rotiert refresh_tokens
 * nicht — der bestehende bleibt gültig). Public client, kein Secret.
 */
export async function refreshGoogleAccessToken(args: {
  clientId: string;
  refreshToken: string;
}): Promise<{ access_token: string; expires_at: number }> {
  const body = new URLSearchParams({
    client_id: args.clientId,
    refresh_token: args.refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = (await res.json().catch(() => ({}))) as RawGoogleToken;
  if (!res.ok || !json.access_token) {
    throw new Error(`google_token_refresh_failed: ${json.error || res.status}`);
  }
  return {
    access_token: json.access_token,
    expires_at: Date.now() + (Number(json.expires_in) || 3600) * 1000,
  };
}

// ── Pending-PKCE-Cache (überlebt den Redirect zu Google) ─────────────────────
//
// Beim Redirect verlassen wir die SPA; nach dem Callback (`?...&code=&state=`)
// brauchen wir wieder `code_verifier` + Provider/Label/Owner. Wie der
// Server-Weg (consumePendingOAuth) liegt das in localStorage — hier ZUSÄTZLICH
// mit dem geheimen `code_verifier`, der niemals an Google im Redirect, sondern
// erst beim Token-POST mitgeht.
const PENDING_PKCE_KEY = localKey("aregoland.cloudOAuthPkce.pending.v1", {
  stays: "secret",
  why: "Geheimer code_verifier des laufenden Anmelde-Rücksprungs in diesem Browser.",
});

export interface PendingPkce {
  state: string;
  provider: 'google-drive';
  label: string;
  owner: string;
  redirectUri: string;
  clientId: string;
  codeVerifier: string;
  createdAt: number;
}

export function rememberPendingPkce(pending: PendingPkce): void {
  writeLocal(PENDING_PKCE_KEY, JSON.stringify(pending));
}

/**
 * 2949h: how long a started Google login may take. Google's authorization code
 * itself lives only minutes; a verifier older than this is a dead login that
 * would otherwise lie in storage forever (it is a secret).
 */
export const PENDING_PKCE_TTL_MS = 15 * 60 * 1000;

function readPendingPkce(): PendingPkce | null {
  const raw = localStorage.getItem(PENDING_PKCE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PendingPkce;
  } catch {
    return null;
  }
}

/** Drops the pending login (secret verifier included). */
export function clearPendingPkce(): void {
  try { localStorage.removeItem(PENDING_PKCE_KEY); } catch { /* no storage */ }
}

/**
 * Takes the pending login for this `state` (single use). A wrong state leaves it
 * alone (another tab's return); an expired one is removed and not returned.
 */
export function consumePendingPkce(state: string, now: number = Date.now()): PendingPkce | null {
  const parsed = readPendingPkce();
  if (!parsed) {
    if (localStorage.getItem(PENDING_PKCE_KEY) !== null) clearPendingPkce(); // unreadable
    return null;
  }
  if (parsed.state !== state) return null;
  clearPendingPkce();
  if (!(typeof parsed.createdAt === 'number' && now - parsed.createdAt <= PENDING_PKCE_TTL_MS)) return null;
  return parsed;
}

// ── Rücksprung von Google (app-weit, 2949h) ──────────────────────────────────
//
// Google leitet auf die Origin-Wurzel zurück; die App startet dann auf der
// Startseite, nicht in der Wolke. Darum hängt die Rückkehr NICHT am Wolke-
// Bildschirm: `handleGoogleOAuthReturn` läuft beim App-Start (BackgroundPiece,
// nach der Anmeldung der Abgleich-Töpfe, 2949s Punkt 7) und zusätzlich, wo die
// Anbieter-Liste steht. Ergebnis geht per Ereignis an eine offene Liste und
// bleibt bis zum Abholen liegen (`takeGoogleOAuthReturn`).

export type GoogleOAuthReturnResult =
  | { kind: 'none' }
  | { kind: 'added'; accountId: string; label: string }
  | { kind: 'failed'; reason: 'expired' | 'cancelled' | 'owner_mismatch' | 'exchange_failed' };

/** Fired on `window` with the result as `detail` once a return was handled. */
export const GOOGLE_OAUTH_RETURN_EVENT = 'aregoland-cloud-oauth-return';

let lastReturn: GoogleOAuthReturnResult | null = null;
let running: Promise<GoogleOAuthReturnResult> | null = null;

/** The last handled return, once (for a list that mounts after the return ran). */
export function takeGoogleOAuthReturn(): GoogleOAuthReturnResult | null {
  const r = lastReturn;
  lastReturn = null;
  return r;
}

function stripOAuthParams(): void {
  try {
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);
  } catch { /* no history (tests) */ }
}

function finish(result: GoogleOAuthReturnResult): GoogleOAuthReturnResult {
  if (result.kind !== 'none') {
    lastReturn = result;
    try { window.dispatchEvent(new CustomEvent(GOOGLE_OAUTH_RETURN_EVENT, { detail: result })); } catch { /* no DOM */ }
  }
  return result;
}

/**
 * Handles a Google redirect back into the app, wherever the app booted. Only a
 * return that matches OUR pending `state` is touched; anything else in the URL
 * stays. `owner` defaults to this device's identity. Safe to call more than
 * once — the pending login is single use, a parallel call shares the run.
 */
export function handleGoogleOAuthReturn(owner?: string): Promise<GoogleOAuthReturnResult> {
  if (running) return running;
  running = runGoogleOAuthReturn(owner).finally(() => { running = null; });
  return running;
}

async function runGoogleOAuthReturn(ownerArg?: string): Promise<GoogleOAuthReturnResult> {
  if (typeof window === 'undefined' || !window.location) return { kind: 'none' };
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state');
  if (!state) return { kind: 'none' };
  const pending = readPendingPkce();
  if (!pending || pending.state !== state) return { kind: 'none' };
  // 3642: the new account goes into the cloud index (card 10, the core's cards
  // module, loaded after the first paint) — this runs at the start, so it waits.
  if (!cardsReady()) await whenCards();

  // From here the return is ours: verifier and URL parameters go in every case.
  const pkce = consumePendingPkce(state);
  stripOAuthParams();
  if (!pkce) return finish({ kind: 'failed', reason: 'expired' });
  // Google reports a refusal (`access_denied`) or any other failure as `error`.
  if (params.get('error')) return finish({ kind: 'failed', reason: 'cancelled' });
  const code = params.get('code');
  if (!code) return finish({ kind: 'failed', reason: 'exchange_failed' });

  let owner = ownerArg;
  if (owner === undefined) {
    const { loadIdentity } = await import('@/app/auth/identity');
    owner = loadIdentity()?.deviceId ?? '';
  }
  if (!owner || pkce.owner !== owner) return finish({ kind: 'failed', reason: 'owner_mismatch' });
  try {
    const tokens = await exchangeGoogleCode({
      clientId: pkce.clientId, code, redirectUri: pkce.redirectUri, codeVerifier: pkce.codeVerifier,
    });
    const rec = saveLocalPkceAccount({ owner, label: pkce.label, tokens, clientId: pkce.clientId });
    return finish({ kind: 'added', accountId: rec.id, label: rec.label || 'Google Drive' });
  } catch {
    return finish({ kind: 'failed', reason: 'exchange_failed' });
  }
}

// ── Konto-Ablage im lokalen Wolke-Index (providerAccountRef) ─────────────────
//
// PKCE-Konten leben NICHT auf dem Server, sondern als providerAccountRef-Record
// im Wolke-Index (Aufgabe 524a A1). id-Namensraum `account:<uuid>`, damit es
// nicht mit den Ordner-Ketten-Positionen (`<folderId>:<pos>`, Schritt A3)
// kollidiert. `config` trägt die Tokens — Klartext lokal, verschlüsselt auf der
// Geräte-Sync-Wire, NIE zum Server.
const ACCOUNT_ID_PREFIX = 'account:';

export interface PkceAccountConfig {
  pkce: true;
  clientId: string;
  refresh_token: string;
  access_token: string;
  expires_at: number;
  scope: string;
}

/** Legt ein neues PKCE-Google-Konto im lokalen Index an und broadcastet es. */
export function saveLocalPkceAccount(args: {
  owner: string;
  label: string;
  tokens: GoogleTokenResponse;
  clientId: string;
}): CloudIndexProviderAccountRecord {
  const id = `${ACCOUNT_ID_PREFIX}${crypto.randomUUID()}`;
  const config: PkceAccountConfig = {
    pkce: true,
    clientId: args.clientId,
    refresh_token: args.tokens.refresh_token,
    access_token: args.tokens.access_token,
    expires_at: args.tokens.expires_at,
    scope: GOOGLE_DRIVE_SCOPE,
  };
  const record = stampUpdatedAt<CloudIndexProviderAccountRecord>({
    id,
    updatedAt: '',
    provider: 'google-drive',
    label: args.label,
    config: config as unknown as Record<string, unknown>,
    // The exchange just worked — that is a passed test.
    lastTestAt: new Date().toISOString(),
    lastTestOk: true,
    createdAt: Date.now(),
  });
  saveAndBroadcastRecord('providerAccountRef', record, 'add');
  // 590b: Bindet ein Kind unter FSK 16 eine eigene Google-Drive-Cloud an, bekommt
  // der Verwalter eine reine Info darüber (gegated; bei Erwachsenen/FSK 16+ no-op).
  notifyGuardiansIfChildCloudService('google-drive', args.label || 'Google Drive');
  return record;
}

/** Aktualisiert die Tokens eines bestehenden PKCE-Kontos (nach Refresh). */
export function updateLocalPkceTokens(
  id: string,
  patch: { access_token: string; expires_at: number; refresh_token?: string },
): void {
  const rec = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef').find((r) => r.id === id);
  if (!rec) return;
  const cfg = { ...(rec.config as unknown as PkceAccountConfig) };
  cfg.access_token = patch.access_token;
  cfg.expires_at = patch.expires_at;
  if (patch.refresh_token) cfg.refresh_token = patch.refresh_token;
  saveAndBroadcastRecord('providerAccountRef', stampUpdatedAt({
    ...rec,
    config: cfg as unknown as Record<string, unknown>,
  }));
}

/** Entfernt ein PKCE-Konto aus dem lokalen Index (alle Geräte). */
export function deleteLocalPkceAccount(id: string): void {
  removeAndBroadcastRecord('providerAccountRef', id);
}

const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

/**
 * 2949h: removing the account also withdraws Aregoland's access at Google —
 * otherwise the refresh token stays valid and the app stays listed in the
 * person's Google account. Best effort: offline, the local removal still
 * happens and the person can withdraw access at Google themselves.
 */
export async function revokeAndDeleteLocalPkceAccount(id: string): Promise<{ revoked: boolean }> {
  const rec = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef').find((r) => r.id === id);
  const token = (rec?.config as Partial<PkceAccountConfig> | undefined)?.refresh_token;
  let revoked = false;
  if (token) {
    try {
      const res = await fetch(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
      });
      // 400 invalid_token = already withdrawn at Google; counts as done.
      revoked = res.ok || res.status === 400;
    } catch { /* offline — local removal still happens */ }
  }
  deleteLocalPkceAccount(id);
  return { revoked };
}

function markPkceTest(id: string, ok: boolean): string {
  const at = new Date().toISOString();
  const rec = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef').find((r) => r.id === id);
  if (rec) saveAndBroadcastRecord('providerAccountRef', stampUpdatedAt({ ...rec, lastTestAt: at, lastTestOk: ok }));
  return at;
}

/**
 * 2949h: a real connection test for a Google account — the refresh token is
 * used against Google. A withdrawn or expired grant (`invalid_grant`) fails here
 * and the account shows "Verbindung fehlgeschlagen" instead of a fixed "ok".
 */
export async function testLocalPkceAccount(id: string): Promise<{ ok: boolean; detail?: string; last_test_at: string }> {
  const rec = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef').find((r) => r.id === id);
  const cfg = rec?.config as Partial<PkceAccountConfig> | undefined;
  if (!rec || !cfg?.pkce || !cfg.clientId || !cfg.refresh_token) {
    return { ok: false, detail: 'account_not_found', last_test_at: new Date().toISOString() };
  }
  try {
    const refreshed = await refreshGoogleAccessToken({ clientId: cfg.clientId, refreshToken: cfg.refresh_token });
    updateLocalPkceTokens(id, refreshed);
    return { ok: true, last_test_at: markPkceTest(id, true) };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err), last_test_at: markPkceTest(id, false) };
  }
}

/** True, wenn die Konto-ID zu einem client-seitigen PKCE-Konto gehört. */
export function isLocalPkceAccountId(id: string): boolean {
  return id.startsWith(ACCOUNT_ID_PREFIX);
}

/**
 * PKCE-Konten als `CloudProviderAccount[]` für die Wallet-Anzeige — gemerged
 * neben den Server-Konten. Tokens werden NICHT mitgegeben (nur Anzeige-Daten).
 */
export function listLocalPkceAccounts(): CloudProviderAccount[] {
  const out: CloudProviderAccount[] = [];
  for (const rec of readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')) {
    if (!isLocalPkceAccountId(rec.id)) continue;
    const cfg = rec.config as unknown as Partial<PkceAccountConfig>;
    if (!cfg?.pkce) continue;
    out.push({
      id: rec.id,
      provider: 'google-drive',
      label: rec.label || 'Google Drive',
      quota_bytes: null,
      used_bytes: 0,
      created_at: rec.createdAt ? new Date(rec.createdAt).toISOString() : rec.updatedAt,
      updated_at: rec.updatedAt,
      // 2949h: the stored result of the last real test (none yet → no status).
      last_test_at: rec.lastTestAt || '',
      last_test_ok: Boolean(rec.lastTestOk),
    });
  }
  return out;
}

/**
 * Liefert einen gültigen access_token für ein PKCE-Konto, erneuert ihn bei
 * Bedarf (5-Min-Skew) direkt bei Google. Für den späteren Direkt-Byte-Transfer
 * (524d/524j) gedacht.
 */
export async function getValidPkceAccessToken(id: string): Promise<string | null> {
  const rec = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef').find((r) => r.id === id);
  if (!rec) return null;
  const cfg = rec.config as unknown as PkceAccountConfig;
  if (!cfg?.pkce) return null;
  if (Date.now() < cfg.expires_at - 5 * 60 * 1000) return cfg.access_token;
  let refreshed: { access_token: string; expires_at: number };
  try {
    refreshed = await refreshGoogleAccessToken({ clientId: cfg.clientId, refreshToken: cfg.refresh_token });
  } catch (err) {
    // 2949h: a withdrawn grant shows on the account, not only in a failed upload.
    if (err instanceof Error && /invalid_grant/.test(err.message)) markPkceTest(id, false);
    throw err;
  }
  updateLocalPkceTokens(id, refreshed);
  return refreshed.access_token;
}
