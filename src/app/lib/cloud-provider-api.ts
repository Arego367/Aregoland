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
import { decryptCloudName } from '@/app/lib/cloud-crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export type CloudProviderId =
  | 'onedrive' | 'google-drive' | 'nextcloud'
  | 'custom-s3' | 'webdav' | 'sftp';

/** 488a: Zugangsdaten-Anbieter, die zentral (im Wallet) eingerichtet werden —
 *  Pflichtfelder + Secret-Maskierung spiegeln den Ordner-Ketten-Editor. */
export const CRED_PROVIDER_IDS = ['custom-s3', 'webdav', 'sftp'] as const;
export type CredProviderId = (typeof CRED_PROVIDER_IDS)[number];

export interface CloudProviderFolderRef {
  folder_id: string;
  name: string;
}

export interface CloudProviderAccount {
  id: string;
  provider: CloudProviderId;
  label: string;
  /** 488a: Maskierte Config (ohne Secrets) — bei Cred-Providern z.B. endpoint/
   *  bucket/url/host, damit man Anbieter unterscheiden kann. Bei OAuth-/
   *  NextCloud-Konten leer. */
  config?: Record<string, unknown>;
  /** 488a: Ordner, in deren Anbieter-Kette dieses Konto steckt. */
  folders?: CloudProviderFolderRef[];
  /** 488d: Gesamt-Kontingent in Bytes (vom Nutzer angegeben oder vom Anbieter
   *  gemeldet). `null` = unbekannt → UI zeigt nur „belegt". */
  quota_bytes?: number | null;
  /** 488d: Belegt in Bytes — Summe aller Aregoland-Dateien dieses Anbieter-Typs
   *  über alle Ordner (`storage_provider`-Summe, verschlüsselte Blob-Größen). */
  used_bytes?: number;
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

// 492: Die „genutzt in Ordnern"-Referenzen tragen den Ordner-Namen
// verschlüsselt (`enc:wn1:…`, Server sieht nur Ciphertext). Beim Lesen den
// Klartext herstellen, sonst zeigt das Wallet-Sheet den langen Ciphertext-Blob
// (überläuft den Dialog). Schlägt die Entschlüsselung fehl (fremdes Gerät ohne
// Master-Key), bleibt ein Schloss-Symbol statt Crash — wie in cloud-api.ts.
const LOCKED_NAME = '🔒';

async function decryptFolderRefName(owner: string, stored: string): Promise<string> {
  if (!stored) return stored;
  try {
    return await decryptCloudName(owner, stored);
  } catch {
    return LOCKED_NAME;
  }
}

export async function listProviderAccounts(owner: string): Promise<CloudProviderListResponse> {
  const res = await fetch(`${BASE}/user-cloud-provider`, {
    headers: { 'x-aregoland-id': owner },
  });
  const data = await jsonOrThrow(res, 'listProviderAccounts') as CloudProviderListResponse;
  await Promise.all(data.accounts.map(async (a) => {
    if (!a.folders) return;
    a.folders = await Promise.all(a.folders.map(async (f) => ({
      ...f, name: await decryptFolderRefName(owner, f.name),
    })));
  }));
  return data;
}

export async function getOAuthConfig(): Promise<OAuthConfig> {
  const res = await fetch(`${BASE}/user-cloud-provider/oauth/config`);
  return await jsonOrThrow(res, 'getOAuthConfig') as OAuthConfig;
}

export async function createNextcloudAccount(
  signingKey: SigningKey,
  owner: string,
  args: { label: string; url: string; username: string; password: string; quotaBytes?: number | null },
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
      quota_bytes: args.quotaBytes ?? null,
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createNextcloudAccount') as { account: CloudProviderAccount };
  return data.account;
}

/**
 * 488a: Zugangsdaten-Anbieter (custom-s3 / webdav / sftp) zentral im Wallet
 * anlegen. Wie NextCloud geht die Config NICHT in den signierten Canonical —
 * sie enthält Secrets; der Identitäts-Header schützt sie. Server validiert die
 * Pflichtfelder je Provider und verschlüsselt die Config beim Speichern.
 */
export async function createCredProviderAccount(
  signingKey: SigningKey,
  owner: string,
  provider: CredProviderId,
  args: { label: string; config: Record<string, unknown>; quotaBytes?: number | null },
): Promise<CloudProviderAccount> {
  const timestamp = Date.now();
  const canonical = `cloud-provider-create|${owner}|${provider}|${args.label}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      provider,
      label: args.label,
      config: args.config,
      quota_bytes: args.quotaBytes ?? null,
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createCredProviderAccount') as { account: CloudProviderAccount };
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
): Promise<{ ok: boolean; detail?: string; last_test_at: string; quota_bytes?: number | null }> {
  const timestamp = Date.now();
  const canonical = `cloud-provider-test|${accountId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider/${encodeURIComponent(accountId)}/test`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  return await jsonOrThrow(res, 'testProviderAccount') as { ok: boolean; detail?: string; last_test_at: string; quota_bytes?: number | null };
}

/**
 * 488d: Gesamt-Kontingent eines Anbieters manuell setzen/korrigieren.
 * `quotaBytes = null` löscht den Wert (nächster Test darf ihn wieder beim
 * Anbieter abfragen). Canonical: `cloud-provider-update|<id>|<owner>|<quota ?? "">|<ts>`.
 */
export async function updateProviderQuota(
  signingKey: SigningKey,
  owner: string,
  accountId: string,
  quotaBytes: number | null,
): Promise<{ ok: boolean; quota_bytes: number | null }> {
  const timestamp = Date.now();
  const normalized = (typeof quotaBytes === 'number' && quotaBytes > 0) ? Math.round(quotaBytes) : null;
  const canonical = `cloud-provider-update|${accountId}|${owner}|${normalized ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-provider/${encodeURIComponent(accountId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, quota_bytes: normalized, signature, timestamp }),
  });
  return await jsonOrThrow(res, 'updateProviderQuota') as { ok: boolean; quota_bytes: number | null };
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
