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
 *
 * Since 3835i (card 10) the login's local rules run in the core (`core/src/
 * cards/cloud/pkce.rs`, cards module): verifier, challenge, state, the
 * authorize URL, the redirect address (on the browser's URL parse), the
 * pending login with its TTL and the PKCE accounts in the index. This file is
 * the adapter; the token exchange, refresh and revocation at Google stay here
 * (network), so does the guardians' notice (590b).
 */

import {
  removeAndBroadcastRecord,
  broadcastIndexRecord,
  type CloudIndexProviderAccountRecord,
} from '@/app/lib/cloud-index-sync';
import { providerUrlParts } from '@/app/lib/cloud-provider-url';
import type { CloudProviderAccount } from '@/app/lib/cloud-provider-api';
import { notifyGuardiansIfChildCloudService } from '@/app/lib/parent-inbox';
import { localKey } from "@/app/lib/local-store";
import { isDemoRun } from "@/app/lib/demo-run";
import { cardsReady, whenCards, actCard, queryCard, CoreCard } from '@/app/lib/core/app-core';

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { pkce: q });

/** One action of the PKCE part; its events fired, its index record handed to the sync engine. */
function act<T extends { events?: string[]; index?: string | null }>(a: Record<string, unknown>): T {
  const done = actCard<T>(CoreCard.Cloud, { pkce: a });
  // `remember` and `clear` answer nothing.
  if (done === null) return done;
  if (typeof window !== 'undefined') for (const name of done.events ?? []) window.dispatchEvent(new Event(name));
  if (done.index) broadcastIndexRecord('providerAccountRef', done.index);
  return done;
}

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
  return ask<boolean>({ q: 'redirectUsable', parts: providerUrlParts(origin) });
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

/**
 * Erzeugt einen `code_verifier`: 64 zufällige Zeichen aus dem RFC-7636-
 * unreserved-Set (43–128 Zeichen erlaubt), aus der Zufallsquelle der Plattform.
 */
export function generateCodeVerifier(): string {
  return ask<string>({ q: 'verifier' });
}

/** `code_challenge = base64url(SHA-256(code_verifier))` (method S256). */
export async function deriveCodeChallenge(verifier: string): Promise<string> {
  return ask<string>({ q: 'challenge', verifier });
}

/** Zufalls-`state` gegen CSRF beim Redirect (single-use, lokal abgeglichen). */
export function generateState(): string {
  return ask<string>({ q: 'state' });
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
  return ask<string>({ q: 'authorizeUrl', clientId: p.clientId, redirectUri: p.redirectUri, state: p.state, codeChallenge: p.codeChallenge, scope: GOOGLE_DRIVE_SCOPE });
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
// Declared here so the core's door knows the key (reach: secret).
localKey("aregoland.cloudOAuthPkce.pending.v1", {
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
  act({ op: 'remember', pending: JSON.stringify(pending) });
}

/**
 * 2949h: how long a started Google login may take. Google's authorization code
 * itself lives only minutes; a verifier older than this is a dead login that
 * would otherwise lie in storage forever (it is a secret).
 */
export const PENDING_PKCE_TTL_MS = 15 * 60 * 1000;

/** Is the pending login the one of this `state`? (Read only.) */
export function pendingPkceIs(state: string): boolean {
  return ask<boolean>({ q: 'pendingIs', state });
}

/** Drops the pending login (secret verifier included). */
export function clearPendingPkce(): void {
  act({ op: 'clear' });
}

/**
 * Takes the pending login for this `state` (single use). A wrong state leaves it
 * alone (another tab's return); an expired one is removed and not returned.
 */
export function consumePendingPkce(state: string, now: number = Date.now()): PendingPkce | null {
  const text = actCard<string | null>(CoreCard.Cloud, { pkce: { op: 'consume', state, now } });
  return text === null ? null : (JSON.parse(text) as PendingPkce);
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
  // 3642/3835i: the pending login and the new account are the core's (card 10,
  // the cards module, loaded after the first paint) — this runs at the start,
  // so it waits.
  if (!cardsReady()) await whenCards();
  if (!pendingPkceIs(state)) return { kind: 'none' };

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
  const done = act<{ index: string; events: string[] }>({
    op: 'add', uuid: crypto.randomUUID(), label: args.label, tokens: JSON.stringify(args.tokens), clientId: args.clientId, scope: GOOGLE_DRIVE_SCOPE,
  });
  // 590b: Bindet ein Kind unter FSK 16 eine eigene Google-Drive-Cloud an, bekommt
  // der Verwalter eine reine Info darüber (gegated; bei Erwachsenen/FSK 16+ no-op).
  notifyGuardiansIfChildCloudService('google-drive', args.label || 'Google Drive');
  return JSON.parse(done.index) as CloudIndexProviderAccountRecord;
}

/** Aktualisiert die Tokens eines bestehenden PKCE-Kontos (nach Refresh). */
export function updateLocalPkceTokens(
  id: string,
  patch: { access_token: string; expires_at: number; refresh_token?: string },
): void {
  act({ op: 'updateTokens', id, access: patch.access_token, expires: patch.expires_at, refresh: patch.refresh_token });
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
  const token = ask<string | null>({ q: 'refreshToken', id });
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
  return act<{ at: string; index: string | null; events: string[] }>({ op: 'markTest', id, ok }).at;
}

/**
 * 2949h: a real connection test for a Google account — the refresh token is
 * used against Google. A withdrawn or expired grant (`invalid_grant`) fails here
 * and the account shows "Verbindung fehlgeschlagen" instead of a fixed "ok".
 */
export async function testLocalPkceAccount(id: string): Promise<{ ok: boolean; detail?: string; last_test_at: string }> {
  const input = ask<{ clientId: string; refreshToken: string } | null>({ q: 'refreshInput', id });
  if (!input) {
    return { ok: false, detail: 'account_not_found', last_test_at: new Date().toISOString() };
  }
  try {
    const refreshed = await refreshGoogleAccessToken({ clientId: input.clientId, refreshToken: input.refreshToken });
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
  return JSON.parse(ask<string>({ q: 'list' })) as CloudProviderAccount[];
}

/**
 * Liefert einen gültigen access_token für ein PKCE-Konto, erneuert ihn bei
 * Bedarf (5-Min-Skew) direkt bei Google. Für den Direkt-Byte-Transfer
 * (524d/524j) gedacht.
 */
export async function getValidPkceAccessToken(id: string): Promise<string | null> {
  const t = ask<{ valid: string } | { refresh: { clientId: string; refreshToken: string } } | null>({ q: 'token', id });
  if (!t) return null;
  if ('valid' in t) return t.valid;
  let refreshed: { access_token: string; expires_at: number };
  try {
    refreshed = await refreshGoogleAccessToken({ clientId: t.refresh.clientId, refreshToken: t.refresh.refreshToken });
  } catch (err) {
    // 2949h: a withdrawn grant shows on the account, not only in a failed upload.
    if (err instanceof Error && /invalid_grant/.test(err.message)) markPkceTest(id, false);
    throw err;
  }
  updateLocalPkceTokens(id, refreshed);
  return refreshed.access_token;
}
