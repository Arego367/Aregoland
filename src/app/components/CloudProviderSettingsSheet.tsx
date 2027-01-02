/**
 * Aregoland — Cloud-Provider-Wallet-Sheet (Card 10.4; client-direkt seit 548g)
 *
 * Verbundene Anbieter-Konten pro Nutzer: Google Drive, NextCloud, custom-s3,
 * webdav. Liste mit Test-Knopf, Kontingent-Editor und Löschen, plus „Anbieter
 * hinzufügen"-Pfad — NextCloud + Cred inline, Google Drive per client-seitigem
 * PKCE-Login (`cloud-oauth-pkce.ts`). OneDrive ist zurückgezogen (kein MS-Konto,
 * 524bk/524bq) — kein Knopf, kein „kommt später".
 *
 * Nichts läuft über den Server: Konten leben im lokalen Wolke-Index (non-secret)
 * + Wallet-Konten-Geheimnis (P2P), der Verbindungstest geht client-direkt gegen
 * den Speicher (`cloud-provider-api.ts`). Google-PKCE hält seine Tokens lokal.
 *
 * EAA: aria-Labels, focus-visible-Ringe, 44 px Touch-Ziele, Live-Region für
 * Status-Updates.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from "@/i18n/react";
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
  ConfirmDialog,
} from '@/app/components/ui/AppDialog';
import { Check, Cloud, ExternalLink, FolderClosed, HardDrive, Loader2, Pencil, RefreshCw, Trash2, X } from 'lucide-react';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import Button from '@/app/components/Button';
import AddEntryButton from '@/app/components/AddEntryButton';
import ProgressBar from '@/app/components/ProgressBar';
import TextField from '@/app/components/TextField';
import LiveRegion from '@/app/components/LiveRegion';
import type { SigningKey } from '@/app/auth/crypto';
import {
  createNextcloudAccount, createCredProviderAccount, deleteProviderAccount,
  getWalletAccountForEdit, updateWalletAccount,
  CRED_PROVIDER_IDS,
  listProviderAccounts, testProviderAccount, updateProviderQuota,
  type CloudProviderAccount, type CredProviderId,
} from '@/app/lib/cloud-provider-api';
import { CLOUD_INDEX_ACCOUNT_EVENTS } from '@/app/lib/cloud-index-sync';
import { useCloudIndexLive } from '@/app/hooks/use-cloud-index-live';
import {
  CredProviderFields, InstalledAppNotice, OutsideEuBadge, OutsideEuNotice, providerDisplayName, normalizeProviderConfig, providerConfigProblem, providerIncompleteCode, providerTestFailedText,
  CapacityInput, capacityToBytes, bytesToCapacity, type CapacityUnit,
  providerUrlProblem, providerUrlProblemText, normalizeNextcloudUrl,
} from '@/app/components/cloud/CredProviderFields';
import { providerConfigUrlProblem, URL_BAD_SCHEME, URL_INSECURE_HTTP } from '@/app/lib/cloud-provider-url';
import type { TFunction } from '@/i18n/lookup';
import {
  isGoogleDrivePkceReady, getGoogleDriveClientId,
  generateCodeVerifier, deriveCodeChallenge, generateState, buildGoogleAuthorizeUrl, leaveForGoogleAuthorize,
  rememberPendingPkce, handleGoogleOAuthReturn, takeGoogleOAuthReturn, GOOGLE_OAUTH_RETURN_EVENT,
  type GoogleOAuthReturnResult,
  revokeAndDeleteLocalPkceAccount, testLocalPkceAccount, isLocalPkceAccountId, listLocalPkceAccounts,
} from '@/app/lib/cloud-oauth-pkce';
import { formatStorage } from '@/app/lib/storage-limit';

interface CloudProviderSettingsSheetProps {
  open: boolean;
  owner: string;
  signingKey: SigningKey | null;
  onClose: () => void;
  /** Wird gerufen, wenn sich die Account-Liste geändert hat — der Eltern-
   *  Komponent kann z.B. das Provider-Chain-Sheet neu laden. */
  onAccountsChanged?: () => void;
  /**
   * 488a: Verbindungs-Test für Cred-Provider (custom-s3/webdav) VOR dem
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
  // 2996l: two NextCloud accounts on one server differ only by the user name.
  if (a.provider === 'nextcloud') return [c.url, c.username].filter(Boolean).map(String).join(' · ');
  return '';
}

/**
 * 2949h: what the person reads when something fails — never the internal code
 * (`nextcloud_create_failed`, `google_token_exchange_failed: …`).
 */
function walletErrorText(t: TFunction, err: unknown, fallbackKey: string): string {
  const code = err instanceof Error ? err.message : String(err ?? '');
  if (code === URL_INSECURE_HTTP || code === URL_BAD_SCHEME) return providerUrlProblemText(t, code);
  return t(fallbackKey);
}

function oauthReturnErrorText(t: TFunction, result: GoogleOAuthReturnResult): string | null {
  if (result.kind !== 'failed') return null;
  if (result.reason === 'cancelled') return t('cloud.providers.oauthCancelled');
  if (result.reason === 'expired') return t('cloud.providers.oauthExpired');
  // owner_mismatch / exchange_failed: one plain sentence.
  return t('cloud.providers.oauthFailed');
}

export function CloudProviderSettingsSheet({
  open, owner, signingKey, onClose, onAccountsChanged, onTestConnection,
}: CloudProviderSettingsSheetProps) {
  const { t } = useTranslation();

  const [accounts, setAccounts] = useState<CloudProviderAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  type AddState =
    | { kind: 'idle' }
    | { kind: 'picking' }
    // `editId`: the form edits this existing wallet account instead of adding one (2949h).
    | { kind: 'nextcloud-form'; editId?: string }
    | { kind: 'cred-form'; provider: CredProviderId; editId?: string }
    | { kind: 'oauth-busy'; provider: 'google-drive' };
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
      void err;
      setError(t('cloud.providers.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [owner, t]);

  // 7093: an account a linked device added or removed, without a loading sign.
  useCloudIndexLive(async () => {
    if (!open || !owner) return;
    const data = await listProviderAccounts(owner);
    setAccounts(data.accounts.concat(listLocalPkceAccounts()));
  }, CLOUD_INDEX_ACCOUNT_EVENTS);

  useEffect(() => {
    if (open) {
      void reload();
      setAddState({ kind: 'idle' });
      setStatusNote(null);
    }
  }, [open, reload]);

  // 524a A4: Google Drive geht auf den client-seitigen PKCE-Weg, sobald eine
  // öffentliche Client-ID konfiguriert ist (VITE_GOOGLE_DRIVE_CLIENT_ID). Dann
  // läuft der Login direkt mit Google, der Server kennt den Schlüssel nie. Fehlt
  // die Client-ID, ist der Google-Knopf inaktiv (kein toter Server-Weg).
  const gdriveReady = isGoogleDrivePkceReady();

  // OAuth-Rückkehr (nur client-seitiges PKCE für Google Drive). Seit 2949h
  // app-weit in `handleGoogleOAuthReturn` (die App startet nach dem Redirect auf
  // der Startseite, nicht hier); diese Liste ruft sie zusätzlich auf, nimmt ein
  // schon gelaufenes Ergebnis ab und hört auf das Ereignis.
  useEffect(() => {
    if (!owner) return;
    const apply = (result: GoogleOAuthReturnResult) => {
      if (result.kind === 'added') {
        void reload();
        setStatusNote(t('cloud.providers.accountAddedStatus', { provider: 'Google Drive' }));
        onAccountsChanged?.();
      } else {
        const text = oauthReturnErrorText(t, result);
        if (text) setError(text);
      }
    };
    const early = takeGoogleOAuthReturn();
    if (early) apply(early);
    const onReturn = () => { const r = takeGoogleOAuthReturn(); if (r) apply(r); };
    window.addEventListener(GOOGLE_OAUTH_RETURN_EVENT, onReturn);
    void handleGoogleOAuthReturn(owner);
    return () => window.removeEventListener(GOOGLE_OAUTH_RETURN_EVENT, onReturn);
  }, [owner, onAccountsChanged, t, reload]);

  const handleTest = useCallback(async (accountId: string) => {
    setStatusNote(null);
    setError(null);
    // 2949h: Google accounts get a real test — the refresh token against
    // Google (before: a fixed "ok" without asking anyone).
    const isPkce = accounts.some((a) => a.id === accountId && a.provider === 'google-drive')
      && isLocalPkceAccountId(accountId);
    if (isPkce) {
      const res = await testLocalPkceAccount(accountId);
      setAccounts((prev) => prev.map((a) => a.id === accountId
        ? { ...a, last_test_at: res.last_test_at, last_test_ok: res.ok }
        : a));
      if (res.ok) setStatusNote(t('cloud.providers.testOkStatus'));
      else setError(/invalid_grant/.test(res.detail ?? '')
        ? t('cloud.providers.googleGrantRevoked')
        : t('cloud.providers.setup.testFailed'));
      return;
    }
    if (!signingKey) return;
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
      if (!res.ok) setError(providerTestFailedText(t, res.detail));
      else setStatusNote(t('cloud.providers.testOkStatus'));
    } catch {
      setError(t('cloud.providers.setup.testFailed'));
    }
  }, [signingKey, owner, t, accounts]);

  // The account whose removal waits for the "really?" answer; handleDelete
  // runs for real only with `confirmed`, which only the dialog passes.
  const [deleteAskId, setDeleteAskId] = useState<string | null>(null);
  // 2949h: folders whose chain points at this account are named — after the
  // removal their entry shows "removed" and the chain skips it.
  const deleteQuestion = useMemo(() => {
    if (!deleteAskId) return null;
    const inUse = accounts.find((a) => a.id === deleteAskId)?.folders ?? [];
    return inUse.length > 0
      ? t('cloud.providers.confirmDeleteAccountInUse', {
        folders: inUse.map((f) => f.name || t('cloud.providers.unnamedFolder')).join(', '),
      })
      : t('cloud.providers.confirmDeleteAccount');
  }, [deleteAskId, accounts, t]);

  const handleDelete = useCallback(async (accountId: string, confirmed = false) => {
    if (!confirmed) { setDeleteAskId(accountId); return; }
    setStatusNote(null);
    setError(null);
    // 524a A4: PKCE-Konto lebt im lokalen Index — dort löschen (alle Geräte),
    // nicht am Server. 2949h: vorher den Zugang bei Google zurückziehen.
    const isPkce = accounts.some((a) => a.id === accountId && a.provider === 'google-drive')
      && isLocalPkceAccountId(accountId);
    if (isPkce) {
      const { revoked } = await revokeAndDeleteLocalPkceAccount(accountId);
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      // Offline: removed here, but Google still lists the access — say so.
      if (!revoked) setStatusNote(t('cloud.providers.googleRevokeFailed'));
      onAccountsChanged?.();
      return;
    }
    if (!signingKey) return;
    try {
      await deleteProviderAccount(signingKey, owner, accountId);
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      onAccountsChanged?.();
    } catch {
      setError(t('cloud.providers.deleteFailed'));
    }
  }, [signingKey, owner, t, onAccountsChanged, accounts]);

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
    } catch {
      setError(t('cloud.providers.saveFailed'));
    }
  }, [signingKey, owner, editingQuota, t]);

  const handleStartGoogleDrive = useCallback(async (label: string) => {
    setError(null);
    // 524a A4: Google Drive geht client-seitig per PKCE — kein Server, kein
    // Geheimnis. Wir erzeugen verifier/challenge lokal, schicken nur die
    // Challenge mit zum Redirect und tauschen den Code nach der Rückkehr direkt
    // bei Google (siehe Callback-Handler).
    const clientId = getGoogleDriveClientId();
    if (!clientId) return;
    setAddState({ kind: 'oauth-busy', provider: 'google-drive' });
    try {
      // Feste, query-freie Redirect-URI (Origin-Wurzel) — Google verlangt exakte
      // Übereinstimmung mit einer registrierten Redirect-URI und lässt keine
      // Query-Parameter zu. Die App nutzt Hash-Routing, lädt also an `/`; die
      // Rückkehr wird über den gemerkten `state` erkannt, nicht über die URL.
      const redirectUri = window.location.origin + '/';
      const codeVerifier = generateCodeVerifier();
      const codeChallenge = await deriveCodeChallenge(codeVerifier);
      const state = generateState();
      rememberPendingPkce({ state, provider: 'google-drive', label, owner, redirectUri, clientId, codeVerifier, createdAt: Date.now() });
      leaveForGoogleAuthorize(buildGoogleAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }));
    } catch {
      setError(t('cloud.firstSetup.oauthStartFailed'));
      setAddState({ kind: 'picking' });
    }
  }, [owner, t]);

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

  // 2949h: the NextCloud address is checked like the WebDAV one — the app
  // password must not go over plain http to the internet.
  const ncUrlProblem = providerUrlProblem('nextcloud', ncUrl);

  const ncEditId = addState.kind === 'nextcloud-form' ? addState.editId : undefined;

  const handleSubmitNextcloud = useCallback(async () => {
    if (!signingKey) return;
    if (!ncUrl.trim() || !ncUser.trim() || !ncPw || ncUrlProblem) return;
    setNcBusy(true);
    setError(null);
    try {
      if (ncEditId) {
        const updated = await updateWalletAccount(signingKey, owner, ncEditId, {
          label: ncLabel.trim() || 'NextCloud',
          config: { url: ncUrl, username: ncUser, password: ncPw },
          quotaBytes: capacityToBytes(ncCapNum, ncCapUnit),
        });
        setAccounts((prev) => prev.map((a) => a.id === ncEditId ? updated : a));
        setAddState({ kind: 'idle' });
        onAccountsChanged?.();
        void handleTest(ncEditId);
        return;
      }
      const account = await createNextcloudAccount(signingKey, owner, {
        label: ncLabel.trim() || 'NextCloud',
        url: normalizeNextcloudUrl(ncUrl),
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
      setError(walletErrorText(t, err, 'cloud.providers.saveFailed'));
    } finally {
      setNcBusy(false);
    }
  }, [signingKey, owner, ncEditId, ncLabel, ncUrl, ncUser, ncPw, ncUrlProblem, ncCapNum, ncCapUnit, t, onAccountsChanged, handleTest]);

  // ── 488a: Cred-Provider-Inline-Form (custom-s3 / webdav) ───────────────────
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
  const credEditId = addState.kind === 'cred-form' ? addState.editId : undefined;

  const credConfigured = useMemo(() => {
    if (!credProvider) return false;
    // 2949h: a refused URL (other scheme, password over plain http) is not
    // "configured" — the field shows why, save and test stay off.
    if (providerConfigUrlProblem(credProvider, credCfg)) return false;
    // 5798: one rule for "filled" — the same the connection test names.
    if (credProvider !== 'custom-s3' && credProvider !== 'webdav') return false;
    return providerIncompleteCode(credProvider, credCfg) === null;
  }, [credProvider, credCfg]);

  const setCredField = useCallback((key: string, value: unknown) => {
    setCredCfg((prev) => ({ ...prev, [key]: value }));
    setCredTest(null);
    // A refusal from the last „Übernehmen“ speaks about the old value; once a
    // field changes it would claim the new one is refused too.
    setError(null);
  }, []);

  const handleTestCred = useCallback(async () => {
    if (!credProvider || !onTestConnection) return;
    setCredTest(null);
    const problem = providerConfigProblem(credProvider, credCfg);
    if (problem) { setCredTest({ ok: false, detail: t(problem) }); return; }
    // 5798: an empty required field is named here, before any request.
    const incomplete = providerIncompleteCode(credProvider, credCfg);
    if (incomplete) { setCredTest({ ok: false, detail: incomplete }); return; }
    try {
      const res = await onTestConnection(credProvider, normalizeProviderConfig(credProvider, credCfg));
      setCredTest(res);
    } catch (err) {
      setCredTest({ ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  }, [credProvider, onTestConnection, credCfg, t]);

  const handleSubmitCred = useCallback(async () => {
    if (!signingKey || !credProvider) return;
    const problem = providerConfigProblem(credProvider, credCfg);
    if (problem) { setError(t(problem)); return; }
    setCredBusy(true);
    setError(null);
    try {
      const cfg = normalizeProviderConfig(credProvider, credCfg);
      const label = String(cfg.label || '').trim();
      if (credEditId) {
        const updated = await updateWalletAccount(signingKey, owner, credEditId, {
          label, config: cfg, quotaBytes: capacityToBytes(credCapNum, credCapUnit),
        });
        setAccounts((prev) => prev.map((a) => a.id === credEditId ? updated : a));
        setAddState({ kind: 'idle' });
        onAccountsChanged?.();
        void handleTest(credEditId);
        return;
      }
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
      setError(walletErrorText(t, err, 'cloud.providers.saveFailed'));
    } finally {
      setCredBusy(false);
    }
  }, [signingKey, owner, credProvider, credEditId, credCfg, credCapNum, credCapUnit, t, onAccountsChanged, handleTest]);

  // 2949h: open the add form pre-filled with an existing wallet account.
  const openEditAccount = useCallback((accountId: string) => {
    const data = getWalletAccountForEdit(accountId);
    if (!data) return;
    setStatusNote(null);
    setError(null);
    const cap = bytesToCapacity(data.quotaBytes);
    if (data.provider === 'nextcloud') {
      setAddState({ kind: 'nextcloud-form', editId: accountId });
      setNcLabel(data.label);
      setNcUrl(String(data.config.url || ''));
      setNcUser(String(data.config.username || ''));
      setNcPw(String(data.config.password || ''));
      setNcCapNum(cap.value); setNcCapUnit(cap.unit);
      return;
    }
    if (data.provider === 'custom-s3' || data.provider === 'webdav') {
      setAddState({ kind: 'cred-form', provider: data.provider, editId: accountId });
      setCredCfg({ ...data.config, label: data.label });
      setCredTest(null);
      setCredCapNum(cap.value); setCredCapUnit(cap.unit);
    }
  }, []);

  const accountsByProvider = useMemo(() => {
    const map: Record<string, CloudProviderAccount[]> = {};
    for (const a of accounts) {
      (map[a.provider] = map[a.provider] || []).push(a);
    }
    return map;
  }, [accounts]);

  return (
    <>
    <CenteredDialog open={open} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <DialogTitle className="text-lg font-bold text-fg">
          {t('cloud.providers.walletTitle')}
        </DialogTitle>
        <DialogClose asChild>
          <button
            aria-label={t('common.close')}
            className="p-2 text-fg-muted hover:text-fg hover:bg-fg/10 rounded-full focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </DialogClose>
      </div>
      <DialogDescription className="text-sm text-fg-muted mb-4">
        {t('cloud.providers.walletDescription')}
      </DialogDescription>

          <div role="status" aria-live="polite" className="sr-only">
            {statusNote ?? (loading ? t('cloud.loading') : '')}
          </div>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {error ? (
              <div className="text-sm text-danger bg-danger-soft border border-danger/30 rounded-lg px-3 py-2 mb-3">
                {error}
              </div>
            ) : null}
          </LiveRegion>

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-fg-muted mb-3">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>{t('cloud.loading')}</span>
            </div>
          ) : null}

          <ul aria-label={t('cloud.providers.walletListAria')} className="space-y-2 mb-4">
            {accounts.length === 0 ? (
              <li className="text-sm text-fg-muted text-center py-4">
                {t('cloud.providers.walletEmpty')}
              </li>
            ) : null}
            {accounts.map((a) => (
              <li key={a.id} className="bg-background border border-line rounded-lg p-3">
                <div className="flex items-center gap-2">
                  <Cloud size={16} className="text-icon-teal" aria-hidden="true" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-fg text-sm font-medium truncate">
                        {a.label || providerDisplayName(a.provider)}
                      </span>
                      <OutsideEuBadge provider={a.provider} className="shrink-0" />
                    </div>
                    <div className="text-xs text-fg-muted truncate">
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
                  {/* Punkt-Menü am einzelnen Eintrag (0.1.33) statt zweier loser
                      Icon-Knöpfe mit eigenen Klassen — gleicher Menü-Look wie
                      überall sonst, und die Aktionen tragen sichtbaren Text. */}
                  <AppMenu
                    trigger={
                      <AppMenuDotsButton
                        size={16}
                        label={t('cloud.providers.accountMenu', { label: a.label || providerDisplayName(a.provider) })}
                      />
                    }
                    actions={[
                      {
                        id: 'test',
                        label: t('cloud.providers.testAccountAction'),
                        icon: RefreshCw,
                        onClick: () => handleTest(a.id),
                      },
                      // 2949h: wallet accounts (not Google) can be edited in place.
                      ...(a.provider === 'nextcloud' || a.provider === 'custom-s3' || a.provider === 'webdav' ? [{
                        id: 'edit',
                        label: t('cloud.providers.setup.edit'),
                        icon: Pencil,
                        onClick: () => openEditAccount(a.id),
                      }] : []),
                      {
                        id: 'delete',
                        label: t('cloud.providers.deleteAccountAction'),
                        icon: Trash2,
                        danger: true,
                        separatorBefore: true,
                        onClick: () => handleDelete(a.id),
                      },
                    ]}
                  />
                </div>
                {/* 488a: Identitäts-Zusammenfassung (Cred-Provider) + in welchen
                    Ordnern dieser Anbieter genutzt wird. */}
                {configSummary(a) ? (
                  <div className="mt-1 ms-6 flex items-center gap-1.5 text-xs text-fg-muted">
                    <HardDrive size={12} aria-hidden="true" />
                    <span className="truncate">{configSummary(a)}</span>
                  </div>
                ) : null}
                <div className="mt-1.5 ms-6 flex items-start gap-1.5 text-xs">
                  <FolderClosed size={12} className="text-fg-muted mt-0.5 shrink-0" aria-hidden="true" />
                  {a.folders && a.folders.length > 0 ? (
                    <span className="flex flex-wrap gap-1">
                      <span className="sr-only">{t('cloud.providers.usedInFolders')}</span>
                      {a.folders.map((f) => (
                        <span key={f.folder_id} className="bg-surface border border-line text-fg-muted rounded px-1.5 py-0.5 max-w-full break-all">
                          {f.name || t('cloud.providers.unnamedFolder')}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-fg-muted">{t('cloud.providers.notAssigned')}</span>
                  )}
                </div>
                {/* 488d: Speicherplatz — „X von Y belegt" (Y = Kontingent, X =
                    Summe der Aregoland-Dateien dieses Anbieters). */}
                <div className="mt-1.5 ms-6">
                  {editingQuota?.id === a.id ? (
                    <div className="space-y-2 bg-background border border-line rounded-lg p-2">
                      <CapacityInput
                        value={editingQuota.num}
                        unit={editingQuota.unit}
                        onValue={(v) => setEditingQuota((q) => q ? { ...q, num: v } : q)}
                        onUnit={(u) => setEditingQuota((q) => q ? { ...q, unit: u } : q)}
                      />
                      <div className="flex gap-2 justify-end">
                        <Button variant="ghost" size="sm" onClick={() => setEditingQuota(null)}>
                          {t('common.cancel')}
                        </Button>
                        <Button size="sm" onClick={handleSaveQuota}>
                          <Check size={14} aria-hidden="true" />
                          <span>{t('cloud.providers.setup.save')}</span>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                      <HardDrive size={12} className="text-fg-muted shrink-0" aria-hidden="true" />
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
                        className="p-2 text-fg-muted hover:text-fg hover:bg-fg/10 rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                      >
                        <Pencil size={14} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {/* Belegung des Anbieters — Fortschrittsbalken (0.1.41). Die
                      Schwellen setzt diese Seite: ab 80 % knapp, ab 95 % voll.
                      Der Stand steht als Prozent daneben; die ausführliche
                      Angabe („2,1 GB von 10 GB belegt") steht in der Zeile
                      darüber, wo auch der Ändern-Knopf sitzt. */}
                  {(a.quota_bytes && a.quota_bytes > 0 && editingQuota?.id !== a.id) ? (() => {
                    const pct = Math.min(100, Math.round(((a.used_bytes || 0) / a.quota_bytes) * 100));
                    return (
                      <ProgressBar
                        className="mt-1"
                        value={pct}
                        warnAt={80}
                        dangerAt={95}
                        tone="teal"
                        label={t('cloud.providers.storagePercent', { percent: pct })}
                        ariaLabel={t('cloud.providers.storageBarAria', { percent: pct })}
                      />
                    );
                  })() : null}
                </div>
              </li>
            ))}
          </ul>

          {/*
            2949p: Anbieter anzubinden hat KEINE Altersstufe (Aras): ein kleines
            Kind richtet das nicht selbst ein, das tun die Eltern; das Konto beim
            Dritten regelt dessen eigene Altersgrenze. Bei einem Kind unter 16
            erfahren die Verwalter davon (`notifyGuardiansIfChildCloudService`).
          */}
          {addState.kind === 'idle' ? (
            <AddEntryButton
              className="mb-4"
              label={t('cloud.providers.addProvider')}
              onClick={() => setAddState({ kind: 'picking' })}
            />
          ) : null}

          {addState.kind === 'picking' ? (
            <div className="bg-background border border-line rounded-lg p-3 mb-4">
              <div className="text-sm text-fg-muted mb-2">{t('cloud.providers.pickProvider')}</div>
              <div className="flex flex-col gap-2">
                {gdriveReady ? (
                  <button
                    type="button"
                    onClick={() => handleStartGoogleDrive('Google Drive')}
                    className="text-start px-3 py-3 bg-surface hover:bg-surface-2 text-fg rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px] flex items-center gap-2"
                  >
                    <ExternalLink size={16} aria-hidden="true" />
                    <span>Google Drive {accountsByProvider['google-drive']?.length ? `(${accountsByProvider['google-drive'].length})` : ''}</span>
                    <OutsideEuBadge provider="google-drive" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setAddState({ kind: 'nextcloud-form' })}
                  className="text-start px-3 py-3 bg-surface hover:bg-surface-2 text-fg rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px] flex items-center gap-2"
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
                    className="text-start px-3 py-3 bg-surface hover:bg-surface-2 text-fg rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px] flex items-center gap-2"
                  >
                    <HardDrive size={16} aria-hidden="true" />
                    <span>{providerDisplayName(prov)} {accountsByProvider[prov]?.length ? `(${accountsByProvider[prov].length})` : ''}</span>
                  </button>
                ))}
              </div>
              {gdriveReady ? <OutsideEuNotice className="mt-3" /> : null}
              <button
                type="button"
                onClick={() => setAddState({ kind: 'idle' })}
                className="mt-3 text-sm text-fg-muted hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded px-2 py-1"
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : null}

          {addState.kind === 'cred-form' ? (
            <div className="bg-background border border-line rounded-lg p-3 mb-4 space-y-3">
              <div className="text-sm text-fg-muted">
                {t('cloud.providers.setup.title', { provider: providerDisplayName(addState.provider) })}
              </div>
              <CredProviderFields provider={addState.provider} local={credCfg} set={setCredField} />
              <CapacityInput value={credCapNum} unit={credCapUnit} onValue={setCredCapNum} onUnit={setCredCapUnit} />
              <p className="text-xs text-fg-muted">{t('cloud.providers.setup.encryptedHint')}</p>
              {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
              <LiveRegion tone="polite">
                {credTest ? (
                  <div
                    className={`text-sm rounded-lg px-3 py-2 ${credTest.ok ? 'text-accent bg-accent-soft border border-accent/30' : 'text-danger bg-danger-soft border border-danger/30'}`}>
                    {credTest.ok
                      ? t('cloud.providers.setup.testOk')
                      : providerTestFailedText(t, credTest.detail, credProvider ?? undefined, credCfg)}
                  </div>
                ) : null}
              </LiveRegion>
              <div className="flex flex-wrap gap-2 justify-end">
                <Button variant="ghost" size="sm" onClick={() => setAddState({ kind: 'idle' })}>
                  {t('common.cancel')}
                </Button>
                {onTestConnection ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleTestCred}
                    disabled={!credConfigured || credBusy}
                  >
                    {t('cloud.providers.setup.test')}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  onClick={handleSubmitCred}
                  disabled={!credConfigured || credBusy}
                >
                  {credBusy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                  <span>{credBusy ? t('cloud.providers.saving') : t('cloud.providers.setup.save')}</span>
                </Button>
              </div>
            </div>
          ) : null}

          {addState.kind === 'oauth-busy' ? (
            <div className="bg-background border border-line rounded-lg p-3 mb-4 text-sm text-fg-muted">
              <Loader2 size={16} className="inline animate-spin me-2" aria-hidden="true" />
              {t('cloud.providers.oauthRedirecting', { provider: providerDisplayName(addState.provider) })}
            </div>
          ) : null}

          {addState.kind === 'nextcloud-form' ? (
            <div className="bg-background border border-line rounded-lg p-3 mb-4 space-y-2">
              <div className="text-sm text-fg-muted mb-1">
                {addState.editId
                  ? t('cloud.providers.setup.title', { provider: 'NextCloud' })
                  : t('cloud.providers.nextcloud.title')}
              </div>
              <p className="text-xs text-fg-muted mb-2">{t('cloud.providers.nextcloud.hint')}</p>
              <InstalledAppNotice provider="nextcloud" />
              {/* Eingabefeld-Baustein (0.1.37): Beschriftung, Hülle und
                  Fokus-Mechanik gehören ihm; das App-Passwort läuft über die
                  Passwort-Form mit Augen-Schalter. */}
              <TextField
                label={t('cloud.providers.nextcloud.labelField')}
                value={ncLabel}
                onChange={setNcLabel}
                placeholder={t('cloud.providers.nextcloud.labelExample')}
              />
              <TextField
                label={t('cloud.providers.nextcloud.url')}
                value={ncUrl}
                onChange={setNcUrl}
                placeholder="https://cloud.example.com"
                error={ncUrlProblem ? providerUrlProblemText(t, ncUrlProblem) : undefined}
                required
                inputMode="url"
                autoComplete="url"
                spellCheck={false}
              />
              <TextField
                label={t('cloud.providers.nextcloud.username')}
                value={ncUser}
                onChange={setNcUser}
                placeholder={t('cloud.providers.nextcloud.usernameExample')}
                required
                autoComplete="username"
                spellCheck={false}
              />
              <TextField
                form="password"
                label={t('cloud.providers.nextcloud.appPassword')}
                value={ncPw}
                onChange={setNcPw}
                required
                autoComplete="current-password"
              />
              <CapacityInput value={ncCapNum} unit={ncCapUnit} onValue={setNcCapNum} onUnit={setNcCapUnit} />
              <div className="flex gap-2 justify-end mt-2">
                <Button variant="ghost" size="sm" onClick={() => setAddState({ kind: 'idle' })}>
                  {t('common.cancel')}
                </Button>
                <Button
                  size="sm"
                  onClick={handleSubmitNextcloud}
                  disabled={!ncUrl.trim() || !ncUser.trim() || !ncPw || Boolean(ncUrlProblem) || ncBusy}
                >
                  {ncBusy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                  <span>{ncBusy ? t('cloud.providers.saving') : (addState.editId ? t('cloud.providers.setup.save') : t('cloud.providers.nextcloud.connect'))}</span>
                </Button>
              </div>
            </div>
          ) : null}

      {/* 2996j: the open setup form carries the same sentence (encryptedHint) — not twice. */}
      {addState.kind !== 'cred-form' ? (
        <p className="text-xs text-fg-muted">{t('cloud.providers.walletFooter')}</p>
      ) : null}
    </CenteredDialog>

    {/* Anbieter entfernen — die Rückfrage, über dem Fenster. */}
    <ConfirmDialog
      open={deleteAskId !== null}
      onOpenChange={(o) => { if (!o) setDeleteAskId(null); }}
      layer="stacked"
      title={t('cloud.providers.deleteAccountAction')}
      description={deleteQuestion}
      confirmLabel={t('cloud.providers.deleteAccountAction')}
      cancelLabel={t('common.cancel')}
      variant="delete"
      onConfirm={() => {
        const id = deleteAskId;
        setDeleteAskId(null);
        if (id) void handleDelete(id, true);
      }}
    />
    </>
  );
}
