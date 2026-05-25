/**
 * Aregoland — Cloud-Provider-Wallet-API (Aufgabe 1224c, Card 10.4 / 10.10)
 *
 * REST-Client für `/user-cloud-provider/*`: Liste eigener Anbieter-Accounts,
 * NextCloud-Direkt-Anlegen (URL + App-Password), OAuth-Init/Callback für
 * OneDrive und Google Drive, Verbindungstest, Account-Löschen.
 *
 * Refresh-Token verlässt den Server **nie** — die Wallet-API gibt nur
 * Metadaten zurück (id, label, provider, last_test_*). Der eigentliche
 * Storage-Roundtrip läuft über den Server-Proxy (`/user-cloud-proxy/*`).
 */
import { signData, type SigningKey } from '@/app/auth/crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export type CloudProviderId = 'onedrive' | 'google-drive' | 'nextcloud';

export interface CloudProviderAccount {
  id: string;
  provider: CloudProviderId;
  label: string;
  created_at: string;
  updated_at: string;
  last_test_at: string;
  last_test_ok: boolean;
}

export interface CloudProviderListResponse {
  owner: string;
  accounts: CloudProviderAccount[];
  known_providers: string[];
  accepted_providers: string[];
  account_based_providers: string[];
}

/** Aufgabe 1375 — OAuth-Anbieter sind nur konfiguriert, wenn der Server die
 *  passenden Client-ID/Secret-env-Variablen hat. Solange das nicht der Fall
 *  ist, blendet das UI die Knöpfe mit „Demnächst verfügbar"-Marker aus. */
export interface OAuthConfig {
  providers: {
    'onedrive': boolean;
    'google-drive': boolean;
  };
}

async function jsonOrThrow(res: Response, op: string): Promise<unknown> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`${op}: non-json response (status ${res.status}, content-type "${ct}")`);
  }
  const data = await res.json();
  if (!res.ok) throw new Error(`${op}: ${data?.error ?? res.status}`);
  return data;
}

export async function listProviderAccounts(owner: string): Promise<CloudProviderListResponse> {
  const res = await fetch(`${BASE}/user-cloud-provider`, {
    headers: { 'x-aregoland-id': owner },
  });
  return await jsonOrThrow(res, 'listProviderAccounts') as CloudProviderListResponse;
}

export async function getOAuthConfig(): Promise<OAuthConfig> {
  const res = await fetch(`${BASE}/user-cloud-provider/oauth/config`);
  return await jsonOrThrow(res, 'getOAuthConfig') as OAuthConfig;
}

export async function createNextcloudAccount(
  signingKey: SigningKey,
  owner: string,
  args: { label: string; url: string; username: string; password: string },
): Promise<CloudProviderAccount> {
  const timestamp = Date.now();
  const canonical = `cloud-provider-create|${owner}|nextcloud|${args.label}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      provider: 'nextcloud',
      label: args.label,
      config: { url: args.url, username: args.username, password: args.password },
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createNextcloudAccount') as { account: CloudProviderAccount };
  return data.account;
}

export async function startOAuthFlow(
  signingKey: SigningKey,
  owner: string,
  args: { provider: 'onedrive' | 'google-drive'; label: string; redirectUri: string },
): Promise<{ state: string; authorize_url: string }> {
  const timestamp = Date.now();
  const canonical = `cloud-provider-oauth-start|${owner}|${args.provider}|${args.label}|${args.redirectUri}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider/oauth/start`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      provider: args.provider,
      label: args.label,
      redirect_uri: args.redirectUri,
      signature,
      timestamp,
    }),
  });
  return await jsonOrThrow(res, 'startOAuthFlow') as { state: string; authorize_url: string };
}

export async function completeOAuthFlow(
  signingKey: SigningKey,
  owner: string,
  args: { state: string; code: string; redirectUri: string },
): Promise<CloudProviderAccount> {
  const timestamp = Date.now();
  const canonical = `cloud-provider-oauth-callback|${owner}|${args.state}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider/oauth/callback`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      state: args.state,
      code: args.code,
      redirect_uri: args.redirectUri,
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'completeOAuthFlow') as { account: CloudProviderAccount };
  return data.account;
}

export async function testProviderAccount(
  signingKey: SigningKey,
  owner: string,
  accountId: string,
): Promise<{ ok: boolean; detail?: string; last_test_at: string }> {
  const timestamp = Date.now();
  const canonical = `cloud-provider-test|${accountId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider/${encodeURIComponent(accountId)}/test`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  return await jsonOrThrow(res, 'testProviderAccount') as { ok: boolean; detail?: string; last_test_at: string };
}

export async function deleteProviderAccount(
  signingKey: SigningKey,
  owner: string,
  accountId: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-provider-delete|${accountId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider/${encodeURIComponent(accountId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'deleteProviderAccount');
}

// ── OAuth-State-Cache im localStorage ──────────────────────────────────────
//
// Beim OAuth-Redirect zu Microsoft/Google geben wir der SPA den `state`-Token
// mit. Nach dem Callback (Browser kommt mit `?code=...&state=...` zurück)
// müssen wir wissen, welcher Provider/Label/Owner zum State gehörte — der
// Server kennt das, aber wir brauchen den Owner-Signing-Key, der nur im
// Browser-Speicher lebt. Lösung: kleines Side-Cache pro state-Token.
const PENDING_KEY = 'aregoland.cloudOAuth.pending.v1';

export interface PendingOAuth {
  state: string;
  provider: 'onedrive' | 'google-drive';
  label: string;
  owner: string;
  redirectUri: string;
  createdAt: number;
}

export function rememberPendingOAuth(pending: PendingOAuth): void {
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
}

export function consumePendingOAuth(state: string): PendingOAuth | null {
  const raw = localStorage.getItem(PENDING_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PendingOAuth;
    if (parsed.state !== state) return null;
    localStorage.removeItem(PENDING_KEY);
    return parsed;
  } catch {
    return null;
  }
}
