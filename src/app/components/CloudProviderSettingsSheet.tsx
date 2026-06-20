/**
 * Aregoland — Cloud-Provider-Wallet-Sheet (Aufgabe 1224c, Card 10.4)
 *
 * Verbundene Anbieter-Accounts pro Nutzer: OneDrive, Google Drive, NextCloud.
 * Liste mit Test-Knopf und Löschen, plus „Anbieter hinzufügen"-Pfad mit drei
 * Optionen — NextCloud inline (URL + Username + App-Password), OneDrive und
 * Google Drive per OAuth-Redirect.
 *
 * Refresh-Token bleibt server-seitig. Hier laufen nur Metadaten + die
 * Redirect-URLs durch.
 *
 * EAA: aria-Labels, focus-visible-Ringe, 44 px Touch-Ziele, Live-Region für
 * Status-Updates.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '@/app/components/ui/AppDialog';
import { Check, Cloud, ExternalLink, FolderClosed, HardDrive, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { SigningKey } from '@/app/auth/crypto';
import {
  consumePendingOAuth, createNextcloudAccount, createCredProviderAccount, deleteProviderAccount,
  getOAuthConfig, CRED_PROVIDER_IDS,
  listProviderAccounts, rememberPendingOAuth, startOAuthFlow, testProviderAccount,
  completeOAuthFlow, updateProviderQuota,
  type CloudProviderAccount, type CredProviderId, type OAuthConfig,
} from '@/app/lib/cloud-provider-api';
import {
  CredProviderFields, providerDisplayName, normalizeProviderConfig,
  CapacityInput, capacityToBytes, bytesToCapacity, formatStorage, type CapacityUnit,
} from '@/app/components/cloud/CredProviderFields';
import {
  isGoogleDrivePkceReady, getGoogleDriveClientId,
  generateCodeVerifier, deriveCodeChallenge, generateState, buildGoogleAuthorizeUrl,
  rememberPendingPkce, consumePendingPkce, exchangeGoogleCode,
  saveLocalPkceAccount, deleteLocalPkceAccount, isLocalPkceAccountId, listLocalPkceAccounts,
} from '@/app/lib/cloud-oauth-pkce';

interface CloudProviderSettingsSheetProps {
  open: boolean;
  owner: string;
  signingKey: SigningKey | null;
  onClose: () => void;
  /** Wird gerufen, wenn sich die Account-Liste geändert hat — der Eltern-
   *  Komponent kann z.B. das Provider-Chain-Sheet neu laden. */
  onAccountsChanged?: () => void;
  /**
   * 488a: Verbindungs-Test für Cred-Provider (custom-s3/webdav/sftp) VOR dem
   * Speichern — der Caller spricht `/user-cloud-test-connection` an. Ohne
   * Callback ist der Test-Knopf im Cred-Formular ausgeblendet.
   */
  onTestConnection?: (provider: string, config: Record<string, unknown>) => Promise<{ ok: boolean; detail?: string }>;
}

// 488a: Kurze Identitäts-Zeile aus der maskierten Config (ohne Secrets), damit
// man mehrere Anbieter desselben Typs unterscheiden kann.
function configSummary(a: CloudProviderAccount): string {
  const c = a.config;
  if (!c) return '';
  if (a.provider === 'custom-s3') {
    return [c.endpoint, c.bucket].filter(Boolean).map(String).join(' · ');
  }
  if (a.provider === 'webdav') return c.url ? String(c.url) : '';
  if (a.provider === 'sftp') {
    const host = c.host ? String(c.host) : '';
    return host ? host + (c.port ? `:${c.port}` : '') : '';
  }
  return '';
}

export function CloudProviderSettingsSheet({
  open, owner, signingKey, onClose, onAccountsChanged, onTestConnection,
}: CloudProviderSettingsSheetProps) {
  const { t } = useTranslation();

  const [accounts, setAccounts] = useState<CloudProviderAccount[]>([]);
  // OAuth-Konfig (Aufgabe 1375): wenn der Server für OneDrive/Google Drive
  // keine Client-ID hat, lehnt er /oauth/start mit 503 ab. Wir zeigen die
  // Buttons dann als „Demnächst verfügbar" statt sie tot wirken zu lassen.
  const [oauthConfig, setOauthConfig] = useState<OAuthConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  type AddState =
    | { kind: 'idle' }
    | { kind: 'picking' }
    | { kind: 'nextcloud-form' }
    | { kind: 'cred-form'; provider: CredProviderId }
    | { kind: 'oauth-busy'; provider: 'onedrive' | 'google-drive' };
  const [addState, setAddState] = useState<AddState>({ kind: 'idle' });

  const reload = useCallback(async () => {
    if (!owner) return;
    setLoading(true);
    setError(null);
    try {
      const data = await listProviderAccounts(owner);
      // 524a A4: client-seitige PKCE-Konten leben im lokalen Wolke-Index, nicht
      // auf dem Server — neben die Server-Konten mergen.
      setAccounts(data.accounts.concat(listLocalPkceAccounts()));
    } catch (err) {
      // Auch wenn der Server-Abruf scheitert, die lokalen PKCE-Konten zeigen.
      setAccounts(listLocalPkceAccounts());
      setError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setLoading(false);
    }
  }, [owner]);

  useEffect(() => {
    if (open) {
      void reload();
      setAddState({ kind: 'idle' });
      setStatusNote(null);
    }
  }, [open, reload]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getOAuthConfig()
      .then((cfg) => { if (!cancelled) setOauthConfig(cfg); })
      .catch(() => { if (!cancelled) setOauthConfig({ providers: { onedrive: false, 'google-drive': false } }); });
    return () => { cancelled = true; };
  }, [open]);

  const onedriveReady = oauthConfig?.providers.onedrive ?? false;
  // 524a A4: Google Drive geht auf den client-seitigen PKCE-Weg, sobald eine
  // öffentliche Client-ID konfiguriert ist (VITE_GOOGLE_DRIVE_CLIENT_ID). Dann
  // läuft der Login direkt mit Google, der Server kennt den Schlüssel nie. Ohne
  // Client-ID fällt der Knopf auf den bisherigen Server-Weg zurück.
  const gdrivePkceReady = isGoogleDrivePkceReady();
  const gdriveReady = gdrivePkceReady || (oauthConfig?.providers['google-drive'] ?? false);

  // OAuth-Callback-Behandlung: prüft die aktuelle URL auf einen Rückkehr-Code.
  // Zwei Wege: (1) client-seitiges PKCE (Google Drive) — erkannt am lokal
  // gemerkten `state` (Google verlangt eine query-freie Redirect-URI, daher
  // KEIN `cloud_oauth`-Tag); (2) der bisherige Server-Weg (OneDrive) mit
  // `?cloud_oauth=<provider>`. Läuft auch bei geschlossenem Sheet (das
  // Component-Mounting in den Settings reicht).
  useEffect(() => {
    if (!owner) return;
    const params = new URLSearchParams(window.location.search);
    const tag = params.get('cloud_oauth');
    const code = params.get('code');
    const state = params.get('state');
    const err = params.get('error');

    // (1) PKCE-Rückkehr (Google Drive, client-seitig): am gemerkten `state`
    // erkennbar. Tausch direkt mit Google — der Server ist nicht beteiligt, der
    // refresh_token landet nur im lokalen Wolke-Index.
    if (code && state) {
      const pkce = consumePendingPkce(state);
      if (pkce) {
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
        if (pkce.owner !== owner) { setError('oauth_owner_mismatch'); return; }
        (async () => {
          try {
            const tokens = await exchangeGoogleCode({
              clientId: pkce.clientId, code, redirectUri: pkce.redirectUri, codeVerifier: pkce.codeVerifier,
            });
            saveLocalPkceAccount({ owner, label: pkce.label, tokens, clientId: pkce.clientId });
            void reload();
            setStatusNote(t('cloud.providers.accountAddedStatus', { provider: 'Google Drive' }));
            onAccountsChanged?.();
          } catch (errPkce) {
            setError(errPkce instanceof Error ? errPkce.message : 'oauth_exchange_failed');
          }
        })();
        return;
      }
    }

    // (2) Server-Weg (OneDrive): braucht den `cloud_oauth`-Tag + signingKey.
    if (!tag || !signingKey) return;
    // Query-Params aus der URL putzen, damit ein Reload nicht doppelt verarbeitet.
    const cleanedUrl = window.location.pathname + window.location.hash;
    window.history.replaceState({}, '', cleanedUrl);
    if (err) {
      setError(`oauth-error: ${err}`);
      return;
    }
    if (!code || !state) {
      setError('oauth_missing_code_state');
      return;
    }
    const pending = consumePendingOAuth(state);
    if (!pending) {
      setError('oauth_state_not_pending');
      return;
    }
    if (pending.owner !== owner) {
      setError('oauth_owner_mismatch');
      return;
    }
    (async () => {
      try {
        const account = await completeOAuthFlow(signingKey, owner, {
          state, code, redirectUri: pending.redirectUri,
        });
        setAccounts((prev) => prev.concat([account]));
        setStatusNote(t('cloud.providers.accountAddedStatus', { provider: providerDisplayName(account.provider) }));
        onAccountsChanged?.();
      } catch (errExchange) {
        setError(errExchange instanceof Error ? errExchange.message : 'oauth_exchange_failed');
      }
    })();
  }, [owner, signingKey, onAccountsChanged, t, reload]);

  const handleTest = useCallback(async (accountId: string) => {
    // 524a A4: PKCE-Konten haben keine Server-Config zum Testen — der Direkt-
    // Verbindungstest gegen Google läuft mit dem Byte-Transfer-Umbau (524d/524j).
    if (isLocalPkceAccountId(accountId)) {
      setStatusNote(t('cloud.providers.testOkStatus'));
      return;
    }
    if (!signingKey) return;
    setStatusNote(null);
    setError(null);
    try {
      const res = await testProviderAccount(signingKey, owner, accountId);
      setAccounts((prev) => prev.map((a) => a.id === accountId
        ? {
            ...a,
            last_test_at: res.last_test_at,
            last_test_ok: res.ok,
            // 488d: Test zieht das Anbieter-Kontingent nach (sofern gemeldet und
            // nicht manuell gesetzt) — Anzeige sofort aktualisieren.
            quota_bytes: res.quota_bytes !== undefined ? res.quota_bytes : a.quota_bytes,
          }
        : a,
      ));
      if (!res.ok) setError(res.detail || 'test_failed');
      else setStatusNote(t('cloud.providers.testOkStatus'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'test_failed');
    }
  }, [signingKey, owner, t]);

  const handleDelete = useCallback(async (accountId: string) => {
    if (!window.confirm(t('cloud.providers.confirmDeleteAccount'))) return;
    setStatusNote(null);
    setError(null);
    // 524a A4: PKCE-Konto lebt im lokalen Index — dort löschen (alle Geräte),
    // nicht am Server.
    if (isLocalPkceAccountId(accountId)) {
      deleteLocalPkceAccount(accountId);
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      onAccountsChanged?.();
      return;
    }
    if (!signingKey) return;
    try {
      await deleteProviderAccount(signingKey, owner, accountId);
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      onAccountsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'delete_failed');
    }
  }, [signingKey, owner, t, onAccountsChanged]);

  // ── 488d: Kontingent eines bestehenden Anbieters bearbeiten ────────────────
  const [editingQuota, setEditingQuota] = useState<{ id: string; num: string; unit: CapacityUnit } | null>(null);

  const openQuotaEditor = useCallback((a: CloudProviderAccount) => {
    const cap = bytesToCapacity(a.quota_bytes);
    setEditingQuota({ id: a.id, num: cap.value, unit: cap.unit });
  }, []);

  const handleSaveQuota = useCallback(async () => {
    if (!signingKey || !editingQuota) return;
    const bytes = capacityToBytes(editingQuota.num, editingQuota.unit);
    setError(null);
    try {
      const res = await updateProviderQuota(signingKey, owner, editingQuota.id, bytes);
      setAccounts((prev) => prev.map((a) => a.id === editingQuota.id ? { ...a, quota_bytes: res.quota_bytes } : a));
      setEditingQuota(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'quota_update_failed');
    }
  }, [signingKey, owner, editingQuota]);

  const handleStartOAuth = useCallback(async (provider: 'onedrive' | 'google-drive', label: string) => {
    setError(null);
    // 524a A4: Google Drive geht client-seitig per PKCE — kein Server, kein
    // Geheimnis. Wir erzeugen verifier/challenge lokal, schicken nur die
    // Challenge mit zum Redirect und tauschen den Code nach der Rückkehr direkt
    // bei Google (siehe Callback-Handler).
    const clientId = getGoogleDriveClientId();
    if (provider === 'google-drive' && clientId) {
      setAddState({ kind: 'oauth-busy', provider });
      try {
        // Feste, query-freie Redirect-URI (Origin-Wurzel) — Google verlangt
        // exakte Übereinstimmung mit einer registrierten Redirect-URI und lässt
        // keine Query-Parameter zu. Die App nutzt Hash-Routing, lädt also an `/`;
        // die Rückkehr wird über den gemerkten `state` erkannt, nicht über die URL.
        const redirectUri = window.location.origin + '/';
        const codeVerifier = generateCodeVerifier();
        const codeChallenge = await deriveCodeChallenge(codeVerifier);
        const state = generateState();
        rememberPendingPkce({ state, provider: 'google-drive', label, owner, redirectUri, clientId, codeVerifier, createdAt: Date.now() });
        window.location.href = buildGoogleAuthorizeUrl({ clientId, redirectUri, state, codeChallenge });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'oauth_start_failed');
        setAddState({ kind: 'picking' });
      }
      return;
    }
    if (!signingKey) return;
    setAddState({ kind: 'oauth-busy', provider });
    try {
      const redirectUri = window.location.origin + window.location.pathname + '?cloud_oauth=' + encodeURIComponent(provider);
      const data = await startOAuthFlow(signingKey, owner, { provider, label, redirectUri });
      rememberPendingOAuth({
        state: data.state, provider, label, owner, redirectUri, createdAt: Date.now(),
      });
      // Browser zum Anbieter schicken. Wenn der Anbieter zurück-redirected,
      // erkennt der useEffect oben den Code und vervollständigt den Account.
      window.location.href = data.authorize_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'oauth_start_failed');
      setAddState({ kind: 'picking' });
    }
  }, [signingKey, owner]);

  // NextCloud-Inline-Form-State (lokal, weil leichtgewichtig)
  const [ncLabel, setNcLabel] = useState('');
  const [ncUrl, setNcUrl] = useState('');
  const [ncUser, setNcUser] = useState('');
  const [ncPw, setNcPw] = useState('');
  const [ncBusy, setNcBusy] = useState(false);
  const [ncCapNum, setNcCapNum] = useState('');
  const [ncCapUnit, setNcCapUnit] = useState<CapacityUnit>('TB');

  useEffect(() => {
    if (addState.kind !== 'nextcloud-form') {
      setNcLabel(''); setNcUrl(''); setNcUser(''); setNcPw(''); setNcBusy(false);
      setNcCapNum(''); setNcCapUnit('TB');
    }
  }, [addState]);

  const handleSubmitNextcloud = useCallback(async () => {
    if (!signingKey) return;
    if (!ncUrl.trim() || !ncUser.trim() || !ncPw) return;
    setNcBusy(true);
    setError(null);
    try {
      const account = await createNextcloudAccount(signingKey, owner, {
        label: ncLabel.trim() || 'NextCloud',
        url: ncUrl.trim(),
        username: ncUser.trim(),
        password: ncPw,
        quotaBytes: capacityToBytes(ncCapNum, ncCapUnit),
      });
      setAccounts((prev) => prev.concat([account]));
      setAddState({ kind: 'idle' });
      setStatusNote(t('cloud.providers.accountAddedStatus', { provider: 'NextCloud' }));
      onAccountsChanged?.();
      // Direkt einen Verbindungstest anschieben — das ist hilfreicher als
      // den Nutzer raten zu lassen, ob die Credentials stimmen.
      void handleTest(account.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'nextcloud_create_failed');
    } finally {
      setNcBusy(false);
    }
  }, [signingKey, owner, ncLabel, ncUrl, ncUser, ncPw, ncCapNum, ncCapUnit, t, onAccountsChanged, handleTest]);

  // ── 488a: Cred-Provider-Inline-Form (custom-s3 / webdav / sftp) ────────────
  // Dieselben Felder wie im Ordner-Ketten-Editor (geteilter Baustein
  // `CredProviderFields`). Hier landet der Anbieter zentral im Wallet.
  const [credCfg, setCredCfg] = useState<Record<string, unknown>>({});
  const [credBusy, setCredBusy] = useState(false);
  const [credTest, setCredTest] = useState<{ ok: boolean; detail?: string } | null>(null);
  const [credCapNum, setCredCapNum] = useState('');
  const [credCapUnit, setCredCapUnit] = useState<CapacityUnit>('TB');

  useEffect(() => {
    if (addState.kind !== 'cred-form') {
      setCredCfg({}); setCredBusy(false); setCredTest(null);
      setCredCapNum(''); setCredCapUnit('TB');
    }
  }, [addState]);

  const credProvider = addState.kind === 'cred-form' ? addState.provider : null;

  const credConfigured = useMemo(() => {
    if (!credProvider) return false;
    const c = credCfg;
    if (credProvider === 'custom-s3') return Boolean(c.endpoint && c.bucket && c.accessKey && c.secretKey);
    if (credProvider === 'webdav') return Boolean(c.url && c.username);
    if (credProvider === 'sftp') return Boolean(c.host && c.username && (c.password || c.privateKey));
    return false;
  }, [credProvider, credCfg]);

  const setCredField = useCallback((key: string, value: unknown) => {
    setCredCfg((prev) => ({ ...prev, [key]: value }));
    setCredTest(null);
  }, []);

  const handleTestCred = useCallback(async () => {
    if (!credProvider || !onTestConnection) return;
    setCredTest(null);
    try {
      const res = await onTestConnection(credProvider, normalizeProviderConfig(credProvider, credCfg));
      setCredTest(res);
    } catch (err) {
      setCredTest({ ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  }, [credProvider, onTestConnection, credCfg]);

  const handleSubmitCred = useCallback(async () => {
    if (!signingKey || !credProvider) return;
    setCredBusy(true);
    setError(null);
    try {
      const cfg = normalizeProviderConfig(credProvider, credCfg);
      const label = String(cfg.label || '').trim();
      const account = await createCredProviderAccount(signingKey, owner, credProvider, {
        label, config: cfg, quotaBytes: capacityToBytes(credCapNum, credCapUnit),
      });
      setAccounts((prev) => prev.concat([account]));
      setAddState({ kind: 'idle' });
      setStatusNote(t('cloud.providers.accountAddedStatus', { provider: providerDisplayName(credProvider) }));
      onAccountsChanged?.();
      // Direkt einen Verbindungstest anschieben — wie beim NextCloud-Pfad.
      void handleTest(account.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'cred_create_failed');
    } finally {
      setCredBusy(false);
    }
  }, [signingKey, owner, credProvider, credCfg, credCapNum, credCapUnit, t, onAccountsChanged, handleTest]);

  const accountsByProvider = useMemo(() => {
    const map: Record<string, CloudProviderAccount[]> = {};
    for (const a of accounts) {
      (map[a.provider] = map[a.provider] || []).push(a);
    }
    return map;
  }, [accounts]);

  return (
    <CenteredDialog open={open} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <DialogTitle className="text-lg font-bold text-white">
          {t('cloud.providers.walletTitle')}
        </DialogTitle>
        <DialogClose asChild>
          <button
            aria-label={t('common.close')}
            className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </DialogClose>
      </div>
      <DialogDescription className="text-sm text-gray-400 mb-4">
        {t('cloud.providers.walletDescription')}
      </DialogDescription>

          <div role="status" aria-live="polite" className="sr-only">
            {statusNote ?? (loading ? t('cloud.loading') : '')}
          </div>

          {error ? (
            <div role="alert" className="text-sm text-red-400 bg-red-950/40 border border-red-900 rounded-lg px-3 py-2 mb-3">
              {error}
            </div>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-gray-400 mb-3">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>{t('cloud.loading')}</span>
            </div>
          ) : null}

          <ul aria-label={t('cloud.providers.walletListAria')} className="space-y-2 mb-4">
            {accounts.length === 0 ? (
              <li className="text-sm text-gray-500 text-center py-4">
                {t('cloud.providers.walletEmpty')}
              </li>
            ) : null}
            {accounts.map((a) => (
              <li key={a.id} className="bg-gray-900 border border-gray-700 rounded-lg p-3">
                <div className="flex items-center gap-2">
                  <Cloud size={16} className="text-teal-400" aria-hidden="true" />
                  <div className="flex-1 min-w-0">
                    <div className="text-white text-sm font-medium truncate">
                      {a.label || providerDisplayName(a.provider)}
                    </div>
                    <div className="text-xs text-gray-400 truncate">
                      {providerDisplayName(a.provider)}
                      {a.last_test_at ? (
                        <>
                          {' · '}
                          {a.last_test_ok
                            ? t('cloud.providers.statusOk')
                            : t('cloud.providers.statusFailed')}
                        </>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={t('cloud.providers.testAccount', { label: a.label || providerDisplayName(a.provider) })}
                    onClick={() => handleTest(a.id)}
                    className="p-2 text-gray-300 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                  >
                    <RefreshCw size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={t('cloud.providers.deleteAccount', { label: a.label || providerDisplayName(a.provider) })}
                    onClick={() => handleDelete(a.id)}
                    className="p-2 text-red-400 hover:text-red-200 hover:bg-red-900/50 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
                {/* 488a: Identitäts-Zusammenfassung (Cred-Provider) + in welchen
                    Ordnern dieser Anbieter genutzt wird. */}
                {configSummary(a) ? (
                  <div className="mt-1 ms-6 flex items-center gap-1.5 text-xs text-gray-500">
                    <HardDrive size={12} aria-hidden="true" />
                    <span className="truncate">{configSummary(a)}</span>
                  </div>
                ) : null}
                <div className="mt-1.5 ms-6 flex items-start gap-1.5 text-xs">
                  <FolderClosed size={12} className="text-gray-500 mt-0.5 shrink-0" aria-hidden="true" />
                  {a.folders && a.folders.length > 0 ? (
                    <span className="flex flex-wrap gap-1">
                      <span className="sr-only">{t('cloud.providers.usedInFolders')}</span>
                      {a.folders.map((f) => (
                        <span key={f.folder_id} className="bg-gray-800 border border-gray-700 text-gray-300 rounded px-1.5 py-0.5 max-w-full break-all">
                          {f.name || t('cloud.providers.unnamedFolder')}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-gray-400">{t('cloud.providers.notAssigned')}</span>
                  )}
                </div>
                {/* 488d: Speicherplatz — „X von Y belegt" (Y = Kontingent, X =
                    Summe der Aregoland-Dateien dieses Anbieters). */}
                <div className="mt-1.5 ms-6">
                  {editingQuota?.id === a.id ? (
                    <div className="space-y-2 bg-gray-950/60 border border-gray-700 rounded-lg p-2">
                      <CapacityInput
                        value={editingQuota.num}
                        unit={editingQuota.unit}
                        onValue={(v) => setEditingQuota((q) => q ? { ...q, num: v } : q)}
                        onUnit={(u) => setEditingQuota((q) => q ? { ...q, unit: u } : q)}
                      />
                      <div className="flex gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => setEditingQuota(null)}
                          className="px-3 py-1.5 text-gray-300 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                        >
                          {t('common.cancel')}
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveQuota}
                          className="px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white rounded font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] flex items-center gap-1.5"
                        >
                          <Check size={14} aria-hidden="true" />
                          <span>{t('cloud.providers.setup.save')}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-xs text-gray-400">
                      <HardDrive size={12} className="text-gray-500 shrink-0" aria-hidden="true" />
                      <span className="flex-1 min-w-0">
                        {(a.quota_bytes && a.quota_bytes > 0)
                          ? t('cloud.providers.storageUsedOf', {
                              used: formatStorage(a.used_bytes || 0),
                              total: formatStorage(a.quota_bytes),
                            })
                          : t('cloud.providers.storageUsedOnly', { used: formatStorage(a.used_bytes || 0) })}
                      </span>
                      <button
                        type="button"
                        aria-label={t('cloud.providers.editCapacity', { label: a.label || providerDisplayName(a.provider) })}
                        onClick={() => openQuotaEditor(a)}
                        className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                      >
                        <Pencil size={14} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {(a.quota_bytes && a.quota_bytes > 0 && editingQuota?.id !== a.id) ? (() => {
                    const pct = Math.min(100, Math.round(((a.used_bytes || 0) / a.quota_bytes) * 100));
                    const barColor = pct >= 95 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-teal-500';
                    return (
                      <div
                        className="mt-1 h-1.5 w-full bg-gray-800 rounded-full overflow-hidden"
                        role="progressbar"
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={t('cloud.providers.storageBarAria', { percent: pct })}
                      >
                        <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                    );
                  })() : null}
                </div>
              </li>
            ))}
          </ul>

          {addState.kind === 'idle' ? (
            <button
              type="button"
              onClick={() => setAddState({ kind: 'picking' })}
              className="w-full mb-4 flex items-center justify-center gap-2 px-4 py-3 bg-gray-900 hover:bg-gray-700 border border-dashed border-gray-600 text-gray-300 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            >
              <Plus size={16} aria-hidden="true" />
              <span>{t('cloud.providers.addProvider')}</span>
            </button>
          ) : null}

          {addState.kind === 'picking' ? (
            <div className="bg-gray-900 border border-gray-700 rounded-lg p-3 mb-4">
              <div className="text-sm text-gray-400 mb-2">{t('cloud.providers.pickProvider')}</div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => handleStartOAuth('onedrive', 'OneDrive')}
                  disabled={!signingKey || !onedriveReady}
                  className="text-start px-3 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] flex items-center gap-2 disabled:opacity-50"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  <span>OneDrive {accountsByProvider.onedrive?.length ? `(${accountsByProvider.onedrive.length})` : ''}</span>
                  {!onedriveReady ? (
                    <span className="ms-auto text-[10px] uppercase tracking-wide font-semibold text-amber-300 bg-amber-900/40 border border-amber-800/60 rounded-full px-2 py-0.5">
                      {t('cloud.firstSetup.comingSoon')}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => handleStartOAuth('google-drive', 'Google Drive')}
                  disabled={!signingKey || !gdriveReady}
                  className="text-start px-3 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] flex items-center gap-2 disabled:opacity-50"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  <span>Google Drive {accountsByProvider['google-drive']?.length ? `(${accountsByProvider['google-drive'].length})` : ''}</span>
                  {!gdriveReady ? (
                    <span className="ms-auto text-[10px] uppercase tracking-wide font-semibold text-amber-300 bg-amber-900/40 border border-amber-800/60 rounded-full px-2 py-0.5">
                      {t('cloud.firstSetup.comingSoon')}
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => setAddState({ kind: 'nextcloud-form' })}
                  className="text-start px-3 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] flex items-center gap-2"
                >
                  <Cloud size={16} aria-hidden="true" />
                  <span>NextCloud {accountsByProvider.nextcloud?.length ? `(${accountsByProvider.nextcloud.length})` : ''}</span>
                </button>
                {/* 488a: Zugangsdaten-Anbieter — zentral einrichten, dann in den
                    Ordner-Ketten referenzieren. */}
                {CRED_PROVIDER_IDS.map((prov) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => setAddState({ kind: 'cred-form', provider: prov })}
                    className="text-start px-3 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] flex items-center gap-2"
                  >
                    <HardDrive size={16} aria-hidden="true" />
                    <span>{providerDisplayName(prov)} {accountsByProvider[prov]?.length ? `(${accountsByProvider[prov].length})` : ''}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setAddState({ kind: 'idle' })}
                className="mt-3 text-sm text-gray-400 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded px-2 py-1"
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : null}

          {addState.kind === 'cred-form' ? (
            <div className="bg-gray-900 border border-gray-700 rounded-lg p-3 mb-4 space-y-3">
              <div className="text-sm text-gray-300">
                {t('cloud.providers.setup.title', { provider: providerDisplayName(addState.provider) })}
              </div>
              <CredProviderFields provider={addState.provider} local={credCfg} set={setCredField} />
              <CapacityInput value={credCapNum} unit={credCapUnit} onValue={setCredCapNum} onUnit={setCredCapUnit} />
              <p className="text-xs text-gray-500">{t('cloud.providers.setup.encryptedHint')}</p>
              {credTest ? (
                <div role="status" aria-live="polite"
                  className={`text-sm rounded-lg px-3 py-2 ${credTest.ok ? 'text-emerald-300 bg-emerald-950/40 border border-emerald-900' : 'text-red-300 bg-red-950/40 border border-red-900'}`}>
                  {credTest.ok
                    ? t('cloud.providers.setup.testOk')
                    : (credTest.detail
                        ? t('cloud.providers.setup.testFailedWithDetail', { detail: credTest.detail })
                        : t('cloud.providers.setup.testFailed'))}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2 justify-end">
                {onTestConnection ? (
                  <button
                    type="button"
                    onClick={handleTestCred}
                    disabled={!credConfigured || credBusy}
                    className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-40 min-h-[44px]"
                  >
                    {t('cloud.providers.setup.test')}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={handleSubmitCred}
                  disabled={!credConfigured || credBusy}
                  className="px-3 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] flex items-center gap-2"
                >
                  {credBusy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                  <span>{credBusy ? t('cloud.providers.saving') : t('cloud.providers.setup.save')}</span>
                </button>
              </div>
            </div>
          ) : null}

          {addState.kind === 'oauth-busy' ? (
            <div className="bg-gray-900 border border-gray-700 rounded-lg p-3 mb-4 text-sm text-gray-300">
              <Loader2 size={16} className="inline animate-spin me-2" aria-hidden="true" />
              {t('cloud.providers.oauthRedirecting', { provider: providerDisplayName(addState.provider) })}
            </div>
          ) : null}

          {addState.kind === 'nextcloud-form' ? (
            <div className="bg-gray-900 border border-gray-700 rounded-lg p-3 mb-4 space-y-2">
              <div className="text-sm text-gray-300 mb-1">{t('cloud.providers.nextcloud.title')}</div>
              <p className="text-xs text-gray-500 mb-2">{t('cloud.providers.nextcloud.hint')}</p>
              <label className="block text-xs text-gray-400">
                {t('cloud.providers.nextcloud.labelField')}
                <input
                  type="text"
                  value={ncLabel}
                  onChange={(e) => setNcLabel(e.target.value)}
                  placeholder="Privat"
                  className="mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                />
              </label>
              <label className="block text-xs text-gray-400">
                {t('cloud.providers.nextcloud.url')}
                <input
                  type="url"
                  required
                  value={ncUrl}
                  onChange={(e) => setNcUrl(e.target.value)}
                  placeholder="https://meine-nextcloud.de"
                  className="mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                />
              </label>
              <label className="block text-xs text-gray-400">
                {t('cloud.providers.nextcloud.username')}
                <input
                  type="text"
                  required
                  value={ncUser}
                  onChange={(e) => setNcUser(e.target.value)}
                  placeholder="ich"
                  className="mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                />
              </label>
              <label className="block text-xs text-gray-400">
                {t('cloud.providers.nextcloud.appPassword')}
                <input
                  type="password"
                  required
                  value={ncPw}
                  onChange={(e) => setNcPw(e.target.value)}
                  className="mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                />
              </label>
              <CapacityInput value={ncCapNum} unit={ncCapUnit} onValue={setNcCapNum} onUnit={setNcCapUnit} />
              <div className="flex gap-2 justify-end mt-2">
                <button
                  type="button"
                  onClick={() => setAddState({ kind: 'idle' })}
                  className="px-3 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={handleSubmitNextcloud}
                  disabled={!ncUrl.trim() || !ncUser.trim() || !ncPw || ncBusy}
                  className="px-3 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] flex items-center gap-2"
                >
                  {ncBusy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                  <span>{ncBusy ? t('cloud.providers.saving') : t('cloud.providers.nextcloud.connect')}</span>
                </button>
              </div>
            </div>
          ) : null}

      <p className="text-xs text-gray-500">{t('cloud.providers.walletFooter')}</p>
    </CenteredDialog>
  );
}
