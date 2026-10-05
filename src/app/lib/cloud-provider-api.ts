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
 */
import type { SigningKey } from '@/app/auth/crypto';
import {
  readRecords,
  readRecord,
  saveAndBroadcastRecord,
  removeAndBroadcastRecord,
  stampUpdatedAt,
  type CloudIndexProviderAccountRecord,
  type CloudIndexFolderRecord,
  type CloudIndexFileRecord,
} from '@/app/lib/cloud-index-sync';
import {
  setWalletAccountSecret,
  getWalletAccountSecret,
  removeWalletAccountSecret,
  stripProviderSecretFields,
} from '@/app/lib/cloud-folder-secret-sync';
import { resolveStorageAdapter } from '@/app/lib/cloud-storage-adapter';
import { notifyGuardiansIfChildCloudService } from '@/app/lib/parent-inbox';
import {
  ensureUrlScheme, normalizeNextcloudUrl, providerConfigUrlProblem,
} from '@/app/lib/cloud-provider-url';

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

// Zentrale Wallet-Konten leben im `account:`-Namensraum des providerAccountRef-
// Index — denselben, in dem auch die PKCE-Google-Konten liegen. Unterschieden
// werden sie am `config.pkce`-Marker (PKCE) bzw. am Provider.
const ACCOUNT_PREFIX = 'account:';
const ACCOUNT_PROVIDERS: readonly string[] = ['nextcloud', 'custom-s3', 'webdav'];

function nowIso(): string { return new Date().toISOString(); }

function isWalletAccountId(id: string): boolean {
  return id.startsWith(ACCOUNT_PREFIX);
}

/** True für ein zentrales Cred/NextCloud-Wallet-Konto (kein PKCE-Konto). */
function isCredWalletRecord(rec: CloudIndexProviderAccountRecord): boolean {
  if (!isWalletAccountId(rec.id)) return false;
  const cfg = rec.config as { pkce?: unknown } | undefined;
  if (cfg?.pkce) return false;
  return ACCOUNT_PROVIDERS.includes(rec.provider);
}

// ── „Genutzt in Ordnern" + Belegt-Berechnung (client-seitig) ──────────────────
//
// Eine Ordner-Ketten-Position (`folderId:pos`) referenziert ein Wallet-Konto über
// `config.account_id`. Daraus bauen wir pro Konto: die Ordner-Liste (Anzeige) und
// die belegte Größe (Summe der Datei-Größen in diesen Ordnern + ihren Unterordnern;
// die Kette wird am Top-Ordner konfiguriert und vererbt sich nach unten).

function accountFolderUsage(): Map<string, Set<string>> {
  // accountId → Set<folderId> der Ketten-Eigner, die das Konto referenzieren.
  const byAccount = new Map<string, Set<string>>();
  for (const r of readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')) {
    if (isWalletAccountId(r.id)) continue; // nur Ketten-Positionen (folderId:pos)
    const colon = r.id.lastIndexOf(':');
    if (colon <= 0) continue;
    const folderId = r.id.slice(0, colon);
    const accId = (r.config as { account_id?: unknown } | undefined)?.account_id;
    if (typeof accId !== 'string') continue;
    if (!byAccount.has(accId)) byAccount.set(accId, new Set());
    byAccount.get(accId)!.add(folderId);
  }
  return byAccount;
}

/** Alle Nachkommen-Ordner (inkl. der Wurzeln selbst) über die parentFolderId-Kante. */
function expandWithDescendants(roots: Set<string>, folders: CloudIndexFolderRecord[]): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const f of folders) {
    const p = f.parentFolderId;
    if (p) {
      if (!childrenOf.has(p)) childrenOf.set(p, []);
      childrenOf.get(p)!.push(f.id);
    }
  }
  const out = new Set<string>(roots);
  const stack = [...roots];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const child of childrenOf.get(cur) ?? []) {
      if (!out.has(child)) { out.add(child); stack.push(child); }
    }
  }
  return out;
}

function usedBytesForFolders(folderIds: Set<string>, files: CloudIndexFileRecord[]): number {
  let sum = 0;
  for (const f of files) {
    if (f.deletedAt) continue;
    if (folderIds.has(f.folderId)) sum += (typeof f.sizeBytes === 'number' ? f.sizeBytes : 0);
  }
  return sum;
}

function toAccount(
  rec: CloudIndexProviderAccountRecord,
  folderRefs: CloudProviderFolderRef[],
  usedBytes: number,
): CloudProviderAccount {
  return {
    id: rec.id,
    provider: rec.provider as CloudProviderId,
    label: rec.label || rec.provider,
    config: { ...(rec.config || {}) },
    folders: folderRefs,
    quota_bytes: rec.quotaBytes ?? null,
    used_bytes: usedBytes,
    created_at: rec.createdAt ? new Date(rec.createdAt).toISOString() : rec.updatedAt,
    updated_at: rec.updatedAt,
    last_test_at: rec.lastTestAt || '',
    last_test_ok: Boolean(rec.lastTestOk),
  };
}

/**
 * 2941j: Liegen auf diesem Gerät Zugangsdaten eines eigenen Cloud-Anbieters?
 * Sie reisen zwischen den eigenen Geräten mit — ein entferntes Gerät behält sie,
 * und die Entfernen-Bestätigung sagt das dann dazu.
 */
export function hasProviderAccounts(): boolean {
  return readRecords<CloudIndexProviderAccountRecord>('providerAccountRef').some(isCredWalletRecord);
}

export async function listProviderAccounts(owner: string): Promise<CloudProviderListResponse> {
  const records = readRecords<CloudIndexProviderAccountRecord>('providerAccountRef').filter(isCredWalletRecord);
  const usage = accountFolderUsage();
  const folders = readRecords<CloudIndexFolderRecord>('folder');
  const files = readRecords<CloudIndexFileRecord>('file');
  const folderName = new Map(folders.map((f) => [f.id, f.name]));

  const accounts = records.map((rec) => {
    const owners = usage.get(rec.id) ?? new Set<string>();
    const folderRefs: CloudProviderFolderRef[] = [...owners].map((fid) => ({
      folder_id: fid, name: folderName.get(fid) || '',
    }));
    const scope = expandWithDescendants(owners, folders);
    return toAccount(rec, folderRefs, usedBytesForFolders(scope, files));
  });

  return {
    owner,
    accounts,
    known_providers: [...ACCOUNT_PROVIDERS],
    accepted_providers: [...ACCOUNT_PROVIDERS],
    account_based_providers: [...ACCOUNT_PROVIDERS],
  };
}

// ── Anlegen ───────────────────────────────────────────────────────────────────

function createWalletAccount(
  provider: CloudProviderId,
  label: string,
  fullConfig: Record<string, unknown>,
  quotaBytes: number | null,
): CloudProviderAccount {
  // 2949h: a refused URL (other scheme, password over plain http to the
  // internet) never becomes an account.
  const urlProblem = providerConfigUrlProblem(provider, fullConfig);
  if (urlProblem) throw new Error(urlProblem);
  const id = `${ACCOUNT_PREFIX}${crypto.randomUUID()}`;
  const config = stripProviderSecretFields(provider, fullConfig);
  const rec = stampUpdatedAt<CloudIndexProviderAccountRecord>({
    id,
    updatedAt: '',
    provider,
    label,
    config,
    quotaBytes: quotaBytes ?? null,
    lastTestAt: '',
    lastTestOk: false,
    createdAt: Date.now(),
  });
  // Non-secret Config in den P2P-Index, Geheimnis getrennt in den Geheimnis-Store —
  // beides nur zwischen den eigenen Geräten, nie zum Server.
  saveAndBroadcastRecord('providerAccountRef', rec, 'add');
  setWalletAccountSecret(id, provider, fullConfig);
  // 590b: Bindet ein Kind unter FSK 16 eine eigene externe Cloud an, bekommt der
  // Verwalter eine reine Info darüber (gegated; bei Erwachsenen/FSK 16+ no-op).
  notifyGuardiansIfChildCloudService(provider, label || provider);
  return toAccount(rec, [], 0);
}

export async function createNextcloudAccount(
  _signingKey: SigningKey,
  _owner: string,
  args: { label: string; url: string; username: string; password: string; quotaBytes?: number | null },
): Promise<CloudProviderAccount> {
  void _signingKey; void _owner;
  return createWalletAccount('nextcloud', args.label || 'NextCloud', {
    url: normalizeNextcloudUrl(args.url), username: args.username.trim(), password: args.password,
  }, args.quotaBytes ?? null);
}

export async function createCredProviderAccount(
  _signingKey: SigningKey,
  _owner: string,
  provider: CredProviderId,
  args: { label: string; config: Record<string, unknown>; quotaBytes?: number | null },
): Promise<CloudProviderAccount> {
  void _signingKey; void _owner;
  const config = { ...args.config };
  const urlField = provider === 'custom-s3' ? 'endpoint' : 'url';
  if (typeof config[urlField] === 'string') config[urlField] = ensureUrlScheme(config[urlField] as string);
  return createWalletAccount(provider, args.label, config, args.quotaBytes ?? null);
}

// ── Bearbeiten (2949h) ────────────────────────────────────────────────────────
//
// A wallet account could only be removed and re-added, which cut every folder
// chain that points at it by `account_id`. Editing keeps the id, so a changed
// app password or a moved server takes effect in all folders at once.

/** Full config of a wallet account (non-secret part + secret) for an edit form. */
export function getWalletAccountForEdit(accountId: string): {
  provider: CloudProviderId; label: string; config: Record<string, unknown>; quotaBytes: number | null;
} | null {
  const rec = readRecord<CloudIndexProviderAccountRecord>('providerAccountRef', accountId);
  if (!rec || !isCredWalletRecord(rec)) return null;
  return {
    provider: rec.provider as CloudProviderId,
    label: rec.label || '',
    config: { ...(rec.config || {}), ...(getWalletAccountSecret(accountId) ?? {}) },
    quotaBytes: rec.quotaBytes ?? null,
  };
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
  void _signingKey; void _owner;
  const rec = readRecord<CloudIndexProviderAccountRecord>('providerAccountRef', accountId);
  if (!rec || !isCredWalletRecord(rec)) throw new Error('account_not_found');
  const provider = rec.provider as CloudProviderId;
  const fullConfig = { ...args.config };
  if (provider === 'nextcloud') {
    if (typeof fullConfig.url === 'string') fullConfig.url = normalizeNextcloudUrl(fullConfig.url);
    if (typeof fullConfig.username === 'string') fullConfig.username = fullConfig.username.trim();
  } else {
    const urlField = provider === 'custom-s3' ? 'endpoint' : 'url';
    if (typeof fullConfig[urlField] === 'string') fullConfig[urlField] = ensureUrlScheme(fullConfig[urlField] as string);
  }
  const urlProblem = providerConfigUrlProblem(provider, fullConfig);
  if (urlProblem) throw new Error(urlProblem);
  const quotaBytes = args.quotaBytes === undefined ? (rec.quotaBytes ?? null) : args.quotaBytes;
  const next = stampUpdatedAt<CloudIndexProviderAccountRecord>({
    ...rec,
    label: args.label || rec.label,
    config: stripProviderSecretFields(provider, fullConfig),
    quotaBytes: (typeof quotaBytes === 'number' && quotaBytes > 0) ? Math.round(quotaBytes) : null,
    lastTestAt: '',
    lastTestOk: false,
  });
  saveAndBroadcastRecord('providerAccountRef', next);
  setWalletAccountSecret(accountId, provider, fullConfig);
  const listed = (await listProviderAccounts(_owner)).accounts.find((a) => a.id === accountId);
  return listed ?? toAccount(next, [], 0);
}

// ── Verbindungstest (client-direkt gegen den Speicher) ────────────────────────

export async function testProviderAccount(
  _signingKey: SigningKey,
  _owner: string,
  accountId: string,
): Promise<{ ok: boolean; detail?: string; last_test_at: string; quota_bytes?: number | null }> {
  void _signingKey; void _owner;
  const rec = readRecord<CloudIndexProviderAccountRecord>('providerAccountRef', accountId);
  const lastTestAt = nowIso();
  if (!rec) return { ok: false, detail: 'account_not_found', last_test_at: lastTestAt };

  const config = { ...(rec.config || {}), ...(getWalletAccountSecret(accountId) ?? {}) };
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
  saveAndBroadcastRecord('providerAccountRef', stampUpdatedAt({
    ...rec, lastTestAt, lastTestOk: ok,
  }));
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
  const rec = readRecord<CloudIndexProviderAccountRecord>('providerAccountRef', accountId);
  if (!rec) return { ok: false, quota_bytes: null };
  const normalized = (typeof quotaBytes === 'number' && quotaBytes > 0) ? Math.round(quotaBytes) : null;
  saveAndBroadcastRecord('providerAccountRef', stampUpdatedAt({ ...rec, quotaBytes: normalized }));
  return { ok: true, quota_bytes: normalized };
}

export async function deleteProviderAccount(
  _signingKey: SigningKey,
  _owner: string,
  accountId: string,
): Promise<void> {
  void _signingKey; void _owner;
  removeAndBroadcastRecord('providerAccountRef', accountId);
  removeWalletAccountSecret(accountId);
}
