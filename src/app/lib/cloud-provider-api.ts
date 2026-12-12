/**
 * Aregoland — Cloud-Provider-Wallet (548g, client-direkt; früher Card 10.4 / 10.10)
 *
 * Die zentralen Anbieter-Konten der NUTZER-Wolke (NextCloud, custom-s3, webdav)
 * leben seit A6b (524cs) rein client-seitig: non-secret Config als
 * `providerAccountRef`-Record im lokalen Wolke-Index (`cloud-index-sync.ts`,
 * id-Namensraum `account:<uuid>`), das Geheimnis (App-Passwort / secretKey) im
 * Geheimnis-Store (`cloud-folder-secret-sync.ts`). Beide syncen NUR P2P E2E
 * zwischen den eigenen verknüpften Geräten — NIE über den Server (eiserne Regel).
 *
 * Mit A6b sind die früheren Server-Endpunkte `/user-cloud-provider*` gedroppt
 * (524cs); dieses Modul ruft sie NICHT mehr (Migration 548g) — alles läuft gegen
 * den lokalen Index. Der Verbindungstest geht client-direkt gegen den Speicher
 * (Eigenbau-Adapter, kein Server-Proxy).
 *
 * Abgrenzung:
 *  - Google Drive läuft über den client-seitigen PKCE-Login (`cloud-oauth-pkce.ts`)
 *    und hält seine Tokens selbst in `providerAccountRef.config` — unberührt. Die
 *    Wallet-UI merged jene Konten getrennt (`listLocalPkceAccounts`).
 *  - OneDrive ist zurückgezogen (kein MS-Entwickler-Konto, kein Direkt-Weg —
 *    akzeptierter Verlust 524bk); kein Knopf, kein „kommt später" (Aras 524bq).
 *
 * Since 3835h (card 10) the wallet's rules run in the core (`core/src/cards/
 * cloud/wallet.rs`, cards module): which accounts there are, their folders and
 * used bytes, the records of create/edit/test/quota/delete. This file is the
 * adapter: it hands the URL's parse to the core, the records to the sync
 * engine, runs the connection test over the network and tells a child's
 * guardians (590b).
 */
import type { SigningKey } from '@/app/auth/crypto';
import { broadcastIndexRecord, broadcastIndexRemoval } from '@/app/lib/cloud-index-sync';
import { broadcastSecretRecord, broadcastSecretRemoval } from '@/app/lib/cloud-folder-secret-sync';
import { resolveStorageAdapter } from '@/app/lib/cloud-storage-adapter';
import { notifyGuardiansIfChildCloudService } from '@/app/lib/parent-inbox';
import { providerConfigUrlParts } from '@/app/lib/cloud-provider-url';
import { actCard, queryCard, CoreCard } from '@/app/lib/core/app-core';

export type CloudProviderId =
  | 'google-drive' | 'nextcloud'
  | 'custom-s3' | 'webdav';

/** 488a: Zugangsdaten-Anbieter, die zentral (im Wallet) eingerichtet werden —
 *  Pflichtfelder + Secret-Maskierung spiegeln den Ordner-Ketten-Editor. */
export const CRED_PROVIDER_IDS = ['custom-s3', 'webdav'] as const;
export type CredProviderId = (typeof CRED_PROVIDER_IDS)[number];

export interface CloudProviderFolderRef {
  folder_id: string;
  name: string;
}

export interface CloudProviderAccount {
  id: string;
  provider: CloudProviderId;
  label: string;
  /** Maskierte Config (ohne Secrets) — bei Cred-Providern z.B. endpoint/bucket/
   *  url/host, damit man Anbieter unterscheiden kann. */
  config?: Record<string, unknown>;
  /** Ordner, in deren Anbieter-Kette dieses Konto per `account_id` steckt. */
  folders?: CloudProviderFolderRef[];
  /** Gesamt-Kontingent in Bytes (vom Nutzer angegeben). `null` = unbekannt. */
  quota_bytes?: number | null;
  /** Belegt in Bytes — Summe der Dateien in den Ordnern, die dieses Konto nutzen. */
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

interface WalletDone {
  problem?: string;
  account?: string;
  index?: string | null;
  secret?: string | null;
  events?: string[];
}

function core<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
}

const ask = <T>(q: Record<string, unknown>): T => core(() => queryCard<T>(CoreCard.Cloud, { wallet: q }));

/** One wallet action: its events fired, its records handed to the sync engine; a refusal thrown. */
function act(a: Record<string, unknown>): WalletDone {
  const done = core(() => actCard<WalletDone>(CoreCard.Cloud, { wallet: a }));
  if (done.problem) throw new Error(done.problem);
  if (typeof window !== 'undefined') for (const name of done.events ?? []) window.dispatchEvent(new Event(name));
  if (done.index) broadcastIndexRecord('providerAccountRef', done.index);
  broadcastSecretRecord(done.secret ?? null);
  return done;
}

/**
 * 2941j: Liegen auf diesem Gerät Zugangsdaten eines eigenen Cloud-Anbieters?
 * Sie reisen zwischen den eigenen Geräten mit — ein entferntes Gerät behält sie,
 * und die Entfernen-Bestätigung sagt das dann dazu.
 */
export function hasProviderAccounts(): boolean {
  return ask<boolean>({ q: 'any' });
}

export async function listProviderAccounts(owner: string): Promise<CloudProviderListResponse> {
  return JSON.parse(ask<string>({ q: 'list', owner })) as CloudProviderListResponse;
}

// ── Anlegen ───────────────────────────────────────────────────────────────────

/**
 * 2949h: why the wallet refuses to make an account of this config (a URL of
 * another scheme, a password over plain http to the internet), or null. The
 * create path asks it before the id is drawn; the scenario
 * `connection.cloud-address` (6251aw, card 10 P14/P18) asks the same.
 */
export function walletCreateProblem(provider: CloudProviderId, config: Record<string, unknown>): string | null {
  return ask<string | null>({ q: 'createProblem', provider, config: JSON.stringify(config), parts: providerConfigUrlParts(provider, config) });
}

function createWalletAccount(
  provider: CloudProviderId,
  label: string,
  config: Record<string, unknown>,
  quotaBytes: number | null,
): CloudProviderAccount {
  // 2949h: a refused URL (other scheme, password over plain http to the
  // internet) never becomes an account — checked before the id is drawn.
  const parts = providerConfigUrlParts(provider, config);
  const configText = JSON.stringify(config);
  const problem = walletCreateProblem(provider, config);
  if (problem) throw new Error(problem);
  const done = act({ op: 'create', uuid: crypto.randomUUID(), provider, label, config: configText, quotaBytes: quotaBytes ?? null, parts });
  // 590b: Bindet ein Kind unter FSK 16 eine eigene externe Cloud an, bekommt der
  // Verwalter eine reine Info darüber (gegated; bei Erwachsenen/FSK 16+ no-op).
  notifyGuardiansIfChildCloudService(provider, label || (provider === 'nextcloud' ? 'NextCloud' : provider));
  return JSON.parse(done.account!) as CloudProviderAccount;
}

export async function createNextcloudAccount(
  _signingKey: SigningKey,
  _owner: string,
  args: { label: string; url: string; username: string; password: string; quotaBytes?: number | null },
): Promise<CloudProviderAccount> {
  void _signingKey; void _owner;
  return createWalletAccount('nextcloud', args.label, {
    url: args.url, username: args.username, password: args.password,
  }, args.quotaBytes ?? null);
}

export async function createCredProviderAccount(
  _signingKey: SigningKey,
  _owner: string,
  provider: CredProviderId,
  args: { label: string; config: Record<string, unknown>; quotaBytes?: number | null },
): Promise<CloudProviderAccount> {
  void _signingKey; void _owner;
  return createWalletAccount(provider, args.label, { ...args.config }, args.quotaBytes ?? null);
}

// ── Bearbeiten (2949h) ────────────────────────────────────────────────────────
//
// Editing keeps the id, so a changed app password or a moved server takes
// effect in all folders that point at the account at once.

/** Full config of a wallet account (non-secret part + secret) for an edit form. */
export function getWalletAccountForEdit(accountId: string): {
  provider: CloudProviderId; label: string; config: Record<string, unknown>; quotaBytes: number | null;
} | null {
  const text = ask<string | null>({ q: 'edit', id: accountId });
  return text === null ? null : JSON.parse(text);
}

/**
 * Replaces label, config and secret of an existing wallet account (same rules
 * as creating it). The last test result is reset — the new data is untested.
 */
export async function updateWalletAccount(
  _signingKey: SigningKey,
  _owner: string,
  accountId: string,
  args: { label: string; config: Record<string, unknown>; quotaBytes?: number | null },
): Promise<CloudProviderAccount> {
  void _signingKey;
  const edit = getWalletAccountForEdit(accountId);
  const parts = edit ? providerConfigUrlParts(edit.provider, args.config) : null;
  const done = act({
    op: 'update', owner: _owner, id: accountId, label: args.label, config: JSON.stringify(args.config),
    quotaBytes: args.quotaBytes, parts,
  });
  return JSON.parse(done.account!) as CloudProviderAccount;
}

// ── Verbindungstest (client-direkt gegen den Speicher) ────────────────────────

export async function testProviderAccount(
  _signingKey: SigningKey,
  _owner: string,
  accountId: string,
): Promise<{ ok: boolean; detail?: string; last_test_at: string; quota_bytes?: number | null }> {
  void _signingKey; void _owner;
  const start = ask<{ record: string | null; config: string; at: string }>({ q: 'testStart', id: accountId });
  const lastTestAt = start.at;
  if (start.record === null) return { ok: false, detail: 'account_not_found', last_test_at: lastTestAt };
  const rec = JSON.parse(start.record) as { provider: string; quotaBytes?: number | null };

  const config = JSON.parse(start.config) as Record<string, unknown>;
  let ok = false;
  let detail: string | undefined;
  const adapter = resolveStorageAdapter(rec.provider, config);
  if (!adapter) {
    detail = 'provider_not_directly_testable';
  } else {
    const testKey = `aregoland-conntest/${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      await adapter.putWhole(testKey, new Uint8Array([1]), 'application/octet-stream');
      await adapter.delete(testKey);
      ok = true;
    } catch (err) {
      detail = err instanceof Error ? err.message : String(err);
    }
  }
  act({ op: 'tested', record: start.record, at: lastTestAt, ok });
  return { ok, detail, last_test_at: lastTestAt, quota_bytes: rec.quotaBytes ?? null };
}

// ── Kontingent setzen / Konto löschen ─────────────────────────────────────────

export async function updateProviderQuota(
  _signingKey: SigningKey,
  _owner: string,
  accountId: string,
  quotaBytes: number | null,
): Promise<{ ok: boolean; quota_bytes: number | null }> {
  void _signingKey; void _owner;
  const done = act({ op: 'quota', id: accountId, quotaBytes }) as WalletDone & { found: boolean; quota_bytes?: number | null };
  if (!done.found) return { ok: false, quota_bytes: null };
  return { ok: true, quota_bytes: done.quota_bytes ?? null };
}

export async function deleteProviderAccount(
  _signingKey: SigningKey,
  _owner: string,
  accountId: string,
): Promise<void> {
  void _signingKey; void _owner;
  act({ op: 'delete', id: accountId });
  broadcastIndexRemoval('providerAccountRef', accountId);
  broadcastSecretRemoval(accountId);
}
