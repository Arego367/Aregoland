/**
 * Aregoland — Provider-Chain-Sheet (Aufgabe 1224b, Card 10.2)
 *
 * Pro Top-Ebene-Ordner eine geordnete Provider-Liste — Beim Schreiben einer
 * Datei läuft Aregoland die Liste durch (erst Provider 1, bei Voll-Fehler →
 * Provider 2, …). Pattern wie Disk-Pooling.
 *
 * Dieses Sheet ist die UI-Schicht für Hinzufügen / Entfernen / Umsortieren
 * (Drag und Tastatur-Pfeile). Auswahl-Optionen kommen sukzessive frei:
 *
 *   - Sub b (jetzt): Aregoland-Hetzner. Drei verschiedene UI-Pfade —
 *     Sortieren, Entfernen, Aregoland-Hetzner doppelt eintragen (redundant,
 *     aber das ist die Chain-Foundation).
 *   - Sub c: OneDrive, Google Drive, NextCloud (OAuth-/WebDAV-Adapter).
 *   - Sub d (jetzt): custom-s3, generisches WebDAV, SFTP — inkl. Provider-
 *     spezifischer Config-Editor und Verbindungs-Test-Knopf.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '@/app/components/ui/AppDialog';
import { ArrowDown, ArrowUp, Plus, Settings2, Trash2, X } from 'lucide-react';

export interface ProviderChainEntry {
  position: number;
  provider: string;
  config: Record<string, unknown>;
}

export interface TestConnectionResult {
  ok: boolean;
  detail?: string;
}

export interface WalletAccountSummary {
  id: string;
  provider: string;
  label: string;
  last_test_ok?: boolean;
}

interface ProviderChainSheetProps {
  open: boolean;
  /** Top-Ordner-Name (für die Sheet-Überschrift). */
  folderName: string;
  /** Aktuelle Chain — wird beim Öffnen kopiert; Speichern triggert `onSave`. */
  chain: ProviderChainEntry[] | null;
  /** Vom Server für Auswahl angebotene Provider-Identifier. */
  acceptedProviders: string[];
  busy: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSave: (next: ProviderChainEntry[]) => void;
  /**
   * 1224d: Verbindungs-Test-Callback. Sheet ruft das mit (provider, config)
   * auf; der Caller spricht die Test-Connection-API an und gibt das Ergebnis
   * zurück. Wenn nicht gesetzt, ist der Test-Knopf ausgeblendet.
   */
  onTestConnection?: (provider: string, config: Record<string, unknown>) => Promise<TestConnectionResult>;
  /**
   * 1224c: Liste der eigenen Wallet-Accounts. Wird bei Account-basierten
   * Providern (onedrive/google-drive/nextcloud) als Picker eingeblendet.
   */
  walletAccounts?: WalletAccountSummary[];
  /**
   * 1224c: Callback wenn der Nutzer „Anbieter verwalten" anklickt — öffnet
   * den Wallet-Sheet (CloudProviderSettingsSheet). Wenn nicht gesetzt, wird
   * der Knopf ausgeblendet.
   */
  onManageWallet?: () => void;
}

const CRED_PROVIDERS = new Set(['custom-s3', 'webdav', 'sftp']);
const ACCOUNT_PROVIDERS = new Set(['onedrive', 'google-drive', 'nextcloud']);

// Übersetzung Provider-Identifier → Anzeigename. Sub c/d ergänzen die Liste.
function providerDisplayName(provider: string): string {
  switch (provider) {
    case 'aregoland-hetzner':
      return 'Aregoland-Hetzner';
    case 'custom-s3':
      return 'Eigener S3-Server';
    case 'onedrive':
      return 'OneDrive';
    case 'google-drive':
      return 'Google Drive';
    case 'nextcloud':
      return 'NextCloud';
    case 'webdav':
      return 'WebDAV';
    case 'sftp':
      return 'SFTP';
    default:
      return provider;
  }
}

// Ergänzt ein fehlendes Protokoll in einer Endpoint-/WebDAV-URL:
// `nbg1.your-objectstorage.com` → `https://nbg1.your-objectstorage.com`.
// Ein bereits gesetztes Schema (http://, https://, …) bleibt unangetastet,
// damit z.B. lokale http-Server weiter funktionieren.
function ensureUrlScheme(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

// Normalisiert die URL-Felder einer Cred-Provider-Config vor Test/Speichern:
// custom-s3 → endpoint, webdav → url. Alle anderen Felder bleiben unverändert.
function normalizeProviderConfig(provider: string, config: Record<string, unknown>): Record<string, unknown> {
  if (provider === 'custom-s3' && typeof config.endpoint === 'string') {
    return { ...config, endpoint: ensureUrlScheme(config.endpoint) };
  }
  if (provider === 'webdav' && typeof config.url === 'string') {
    return { ...config, url: ensureUrlScheme(config.url) };
  }
  return config;
}

// Hat ein Entry genug Config für die Adapter-Factory? Wird genutzt, um den
// Test-Knopf zu aktivieren bzw. die Pille „nicht konfiguriert" zu zeigen.
function isEntryConfigured(entry: ProviderChainEntry): boolean {
  if (ACCOUNT_PROVIDERS.has(entry.provider)) {
    return Boolean(entry.config && (entry.config as { account_id?: string }).account_id);
  }
  if (!CRED_PROVIDERS.has(entry.provider)) return true;
  const cfg = entry.config || {};
  if (entry.provider === 'custom-s3') {
    return Boolean(cfg.endpoint && cfg.bucket && cfg.accessKey && cfg.secretKey);
  }
  if (entry.provider === 'webdav') {
    return Boolean(cfg.url && cfg.username);
  }
  if (entry.provider === 'sftp') {
    return Boolean(cfg.host && cfg.username && (cfg.password || cfg.privateKey));
  }
  return false;
}

export function ProviderChainSheet({
  open,
  folderName,
  chain,
  acceptedProviders,
  busy,
  errorMessage,
  onClose,
  onSave,
  onTestConnection,
  walletAccounts,
  onManageWallet,
}: ProviderChainSheetProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<ProviderChainEntry[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);

  // Beim Öffnen Chain kopieren — der Nutzer bearbeitet eine lokale Version.
  useEffect(() => {
    if (open && chain) {
      setEntries(chain.map((e) => ({ ...e, config: { ...(e.config || {}) } })));
      setAddOpen(false);
      setEditingIdx(null);
    }
  }, [open, chain]);

  const move = useCallback((from: number, to: number) => {
    setEntries((prev) => {
      if (to < 0 || to >= prev.length) return prev;
      const next = prev.slice();
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next.map((e, idx) => ({ ...e, position: idx }));
    });
  }, []);

  const removeAt = useCallback((idx: number) => {
    setEntries((prev) => prev
      .filter((_, i) => i !== idx)
      .map((e, i) => ({ ...e, position: i })),
    );
  }, []);

  const addEntry = useCallback((provider: string) => {
    setEntries((prev) => prev.concat([{ position: prev.length, provider, config: {} }]));
    setAddOpen(false);
    // Wenn der neue Provider Credentials oder einen Account-Picker braucht,
    // direkt den Editor aufmachen.
    if (CRED_PROVIDERS.has(provider) || ACCOUNT_PROVIDERS.has(provider)) {
      setEditingIdx(entries.length);
    }
  }, [entries.length]);

  const handleSave = useCallback(() => {
    if (entries.length === 0) return;
    onSave(entries);
  }, [entries, onSave]);

  const updateEntryConfig = useCallback((idx: number, config: Record<string, unknown>) => {
    setEntries((prev) => prev.map((e, i) => i === idx ? { ...e, config } : e));
  }, []);

  // Drag-and-Drop (HTML5) — leichter Eigenbau, sodass kein zusätzlicher
  // Bibliotheks-Footprint nötig ist.
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const onDragStart = useCallback((idx: number) => (e: React.DragEvent) => {
    setDragIdx(idx);
    e.dataTransfer.effectAllowed = 'move';
  }, []);
  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);
  const onDrop = useCallback((idx: number) => () => {
    if (dragIdx === null || dragIdx === idx) return;
    move(dragIdx, idx);
    setDragIdx(null);
  }, [dragIdx, move]);

  const addOptions = useMemo(() => acceptedProviders, [acceptedProviders]);

  return (
    <CenteredDialog open={open} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <DialogTitle className="text-lg font-bold text-white">
          {t('cloud.providers.title')}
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
        {t('cloud.providers.descriptionFor', { folder: folderName })}
      </DialogDescription>

          {errorMessage ? (
            <div role="alert" className="text-sm text-red-400 bg-red-950/40 border border-red-900 rounded-lg px-3 py-2 mb-3">
              {errorMessage}
            </div>
          ) : null}

          <ul aria-label={t('cloud.providers.listAria')} className="space-y-2 mb-4">
            {entries.length === 0 ? (
              <li className="text-sm text-gray-500 text-center py-4">
                {t('cloud.providers.empty')}
              </li>
            ) : null}
            {entries.map((entry, idx) => {
              const needsCreds = CRED_PROVIDERS.has(entry.provider);
              const needsAccount = ACCOUNT_PROVIDERS.has(entry.provider);
              const needsEditor = needsCreds || needsAccount;
              const configured = isEntryConfigured(entry);
              const isEditing = editingIdx === idx;
              return (
                <li
                  key={`${entry.provider}-${idx}`}
                  className="bg-gray-900 border border-gray-700 rounded-lg"
                >
                  <div
                    draggable
                    onDragStart={onDragStart(idx)}
                    onDragOver={onDragOver}
                    onDrop={onDrop(idx)}
                    className="flex items-center gap-2 p-2"
                  >
                    <span aria-hidden="true" className="text-gray-500 text-sm tabular-nums px-1">{idx + 1}.</span>
                    <span className="flex-1 text-white truncate">
                      {providerDisplayName(entry.provider)}
                      {needsEditor && !configured ? (
                        <span className="ms-2 text-xs text-amber-400 align-middle">
                          {needsAccount
                            ? t('cloud.providers.account.pickHint')
                            : t('cloud.providers.setup.edit')}
                        </span>
                      ) : null}
                      {needsAccount && configured ? (() => {
                        const accId = (entry.config as { account_id?: string }).account_id;
                        const acc = walletAccounts?.find((a) => a.id === accId);
                        return acc ? (
                          <span className="ms-2 text-xs text-teal-400 align-middle">
                            {acc.label || ''}
                          </span>
                        ) : null;
                      })() : null}
                      {needsCreds && (entry.config as { label?: string }).label ? (
                        <span className="ms-2 text-xs text-teal-400 align-middle">
                          {String((entry.config as { label?: string }).label)}
                        </span>
                      ) : null}
                    </span>
                    {needsEditor ? (
                      <button
                        type="button"
                        aria-label={t('cloud.providers.setup.title', { provider: providerDisplayName(entry.provider) })}
                        disabled={busy}
                        onClick={() => setEditingIdx(isEditing ? null : idx)}
                        className="p-2 text-gray-300 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-30 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] flex items-center justify-center"
                      >
                        <Settings2 size={16} aria-hidden="true" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-label={t('cloud.providers.moveUp', { position: idx + 1 })}
                      disabled={idx === 0 || busy}
                      onClick={() => move(idx, idx - 1)}
                      className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-30 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] flex items-center justify-center"
                    >
                      <ArrowUp size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('cloud.providers.moveDown', { position: idx + 1 })}
                      disabled={idx === entries.length - 1 || busy}
                      onClick={() => move(idx, idx + 1)}
                      className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-30 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] flex items-center justify-center"
                    >
                      <ArrowDown size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('cloud.providers.remove', { provider: providerDisplayName(entry.provider) })}
                      disabled={entries.length <= 1 || busy}
                      onClick={() => removeAt(idx)}
                      className="p-2 text-red-400 hover:text-red-200 hover:bg-red-900/50 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-30 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] flex items-center justify-center"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                  {isEditing && needsCreds ? (
                    <ProviderConfigEditor
                      provider={entry.provider}
                      config={entry.config}
                      onChange={(cfg) => updateEntryConfig(idx, cfg)}
                      onClose={() => setEditingIdx(null)}
                      onTestConnection={onTestConnection}
                    />
                  ) : null}
                  {isEditing && needsAccount ? (
                    <AccountPicker
                      provider={entry.provider}
                      currentAccountId={(entry.config as { account_id?: string }).account_id ?? null}
                      accounts={(walletAccounts || []).filter((a) => a.provider === entry.provider)}
                      onPick={(accountId) => {
                        updateEntryConfig(idx, { account_id: accountId });
                        setEditingIdx(null);
                      }}
                      onClose={() => setEditingIdx(null)}
                      onManageWallet={onManageWallet}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>

          {addOpen ? (
            <div className="bg-gray-900 border border-gray-700 rounded-lg p-3 mb-4">
              <div className="text-sm text-gray-400 mb-2">{t('cloud.providers.pickProvider')}</div>
              <div className="flex flex-col gap-2">
                {addOptions.map((prov) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => addEntry(prov)}
                    className="text-start px-3 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                  >
                    {providerDisplayName(prov)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="mt-3 text-sm text-gray-400 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded"
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              disabled={busy}
              className="w-full mb-4 flex items-center justify-center gap-2 px-4 py-3 bg-gray-900 hover:bg-gray-700 border border-dashed border-gray-600 text-gray-300 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-40 min-h-[44px]"
            >
              <Plus size={16} aria-hidden="true" />
              <span>{t('cloud.providers.add')}</span>
            </button>
          )}

          <p className="text-xs text-gray-500 mb-4">{t('cloud.providers.comingSoonHint')}</p>

          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                {t('common.cancel')}
              </button>
            </DialogClose>
            <button
              type="button"
              onClick={handleSave}
              disabled={entries.length === 0 || busy}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            >
          {busy ? t('cloud.providers.saving') : t('common.save')}
        </button>
      </div>
    </CenteredDialog>
  );
}

// ── Provider-spezifische Config-Editoren (Aufgabe 1224d) ─────────────────
//
// custom-s3, webdav und sftp brauchen Anbieter-spezifische Felder. Statt
// pro Provider eine eigene Komponente bauen wir hier eine kleine Switch-
// Komponente, die die richtigen Felder einblendet. Felder bleiben generic
// (Text-Inputs); Validierung lebt auf der Save-Seite (Server schickt 400
// bei unvollständigen Configs zurück).

interface ProviderConfigEditorProps {
  provider: string;
  config: Record<string, unknown>;
  onChange: (cfg: Record<string, unknown>) => void;
  onClose: () => void;
  onTestConnection?: (provider: string, config: Record<string, unknown>) => Promise<TestConnectionResult>;
}

function ProviderConfigEditor({ provider, config, onChange, onClose, onTestConnection }: ProviderConfigEditorProps) {
  const { t } = useTranslation();
  const [local, setLocal] = useState<Record<string, unknown>>(config || {});
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);

  useEffect(() => { setLocal(config || {}); }, [config]);

  const set = (key: string, value: unknown) => {
    setLocal((prev) => ({ ...prev, [key]: value }));
    setTestResult(null);
  };

  const handleTest = useCallback(async () => {
    if (!onTestConnection) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await onTestConnection(provider, normalizeProviderConfig(provider, local));
      setTestResult(res);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      setTestResult({ ok: false, detail });
    } finally {
      setTesting(false);
    }
  }, [onTestConnection, provider, local]);

  const handleApply = () => {
    onChange(normalizeProviderConfig(provider, local));
    onClose();
  };

  // SFTP: zusätzlich Mode-Toggle (Password vs. Public-Key)
  const sftpMode = (local.privateKey && !local.password) ? 'key' : 'password';

  return (
    <div className="px-3 pb-3 border-t border-gray-700 space-y-3">
      <h3 className="text-sm font-medium text-white pt-3">
        {t('cloud.providers.setup.title', { provider: providerDisplayName(provider) })}
      </h3>

      <Field label={t('cloud.providers.setup.label')} help={t('cloud.providers.setup.labelHelp')}>
        <input type="text" value={String(local.label || '')} onChange={(e) => set('label', e.target.value)}
          placeholder={t('cloud.providers.setup.labelPlaceholder')} className={INPUT_CLASS} />
      </Field>

      {provider === 'custom-s3' ? (
        <>
          <Field label={t('cloud.providers.setup.s3.endpoint')} help={t('cloud.providers.setup.s3.endpointHelp')}>
            <input type="url" value={String(local.endpoint || '')} onChange={(e) => set('endpoint', e.target.value)}
              onBlur={(e) => set('endpoint', ensureUrlScheme(e.target.value))}
              placeholder={t('cloud.providers.setup.s3.endpointPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.region')}>
            <input type="text" value={String(local.region || '')} onChange={(e) => set('region', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.regionPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.bucket')}>
            <input type="text" value={String(local.bucket || '')} onChange={(e) => set('bucket', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.bucketPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.accessKey')}>
            <input type="text" value={String(local.accessKey || '')} onChange={(e) => set('accessKey', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.accessKeyPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.s3.secretKey')}>
            <input type="password" value={String(local.secretKey || '')} onChange={(e) => set('secretKey', e.target.value)}
              placeholder={t('cloud.providers.setup.s3.secretKeyPlaceholder')} className={INPUT_CLASS} />
          </Field>
        </>
      ) : null}

      {provider === 'webdav' ? (
        <>
          <Field label={t('cloud.providers.setup.webdav.url')} help={t('cloud.providers.setup.webdav.urlHelp')}>
            <input type="url" value={String(local.url || '')} onChange={(e) => set('url', e.target.value)}
              onBlur={(e) => set('url', ensureUrlScheme(e.target.value))}
              placeholder={t('cloud.providers.setup.webdav.urlPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.webdav.username')}>
            <input type="text" value={String(local.username || '')} onChange={(e) => set('username', e.target.value)}
              placeholder={t('cloud.providers.setup.webdav.usernamePlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.webdav.password')}>
            <input type="password" value={String(local.password || '')} onChange={(e) => set('password', e.target.value)}
              placeholder={t('cloud.providers.setup.webdav.passwordPlaceholder')} className={INPUT_CLASS} />
          </Field>
        </>
      ) : null}

      {provider === 'sftp' ? (
        <>
          <Field label={t('cloud.providers.setup.sftp.host')}>
            <input type="text" value={String(local.host || '')} onChange={(e) => set('host', e.target.value)}
              placeholder={t('cloud.providers.setup.sftp.hostPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.sftp.port')}>
            <input type="number" min={1} max={65535} value={String(local.port || '')} onChange={(e) => set('port', e.target.value ? Number(e.target.value) : '')}
              placeholder={t('cloud.providers.setup.sftp.portPlaceholder')} className={INPUT_CLASS} />
          </Field>
          <Field label={t('cloud.providers.setup.sftp.username')}>
            <input type="text" value={String(local.username || '')} onChange={(e) => set('username', e.target.value)}
              placeholder={t('cloud.providers.setup.sftp.usernamePlaceholder')} className={INPUT_CLASS} />
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-xs text-gray-400">{t('cloud.providers.setup.sftp.authMode')}</legend>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="radio" name="sftp-auth" checked={sftpMode === 'password'}
                onChange={() => { set('privateKey', ''); set('passphrase', ''); }} />
              {t('cloud.providers.setup.sftp.authModePassword')}
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="radio" name="sftp-auth" checked={sftpMode === 'key'}
                onChange={() => { set('password', ''); }} />
              {t('cloud.providers.setup.sftp.authModeKey')}
            </label>
          </fieldset>
          {sftpMode === 'password' ? (
            <Field label={t('cloud.providers.setup.sftp.password')}>
              <input type="password" value={String(local.password || '')} onChange={(e) => set('password', e.target.value)}
                placeholder={t('cloud.providers.setup.sftp.passwordPlaceholder')} className={INPUT_CLASS} />
            </Field>
          ) : (
            <>
              <Field label={t('cloud.providers.setup.sftp.privateKey')} help={t('cloud.providers.setup.sftp.privateKeyHelp')}>
                <textarea value={String(local.privateKey || '')} onChange={(e) => set('privateKey', e.target.value)}
                  placeholder={t('cloud.providers.setup.sftp.privateKeyPlaceholder')}
                  rows={5} className={`${INPUT_CLASS} font-mono text-xs`} />
              </Field>
              <Field label={t('cloud.providers.setup.sftp.passphrase')}>
                <input type="password" value={String(local.passphrase || '')} onChange={(e) => set('passphrase', e.target.value)}
                  placeholder={t('cloud.providers.setup.sftp.passphrasePlaceholder')} className={INPUT_CLASS} />
              </Field>
            </>
          )}
          <Field label={t('cloud.providers.setup.sftp.basePath')} help={t('cloud.providers.setup.sftp.basePathHelp')}>
            <input type="text" value={String(local.basePath || '')} onChange={(e) => set('basePath', e.target.value)}
              placeholder={t('cloud.providers.setup.sftp.basePathPlaceholder')} className={INPUT_CLASS} />
          </Field>
        </>
      ) : null}

      <p className="text-xs text-gray-500">{t('cloud.providers.setup.encryptedHint')}</p>

      {testResult ? (
        <div role="status" aria-live="polite"
          className={`text-sm rounded-lg px-3 py-2 ${testResult.ok ? 'text-emerald-300 bg-emerald-950/40 border border-emerald-900' : 'text-red-300 bg-red-950/40 border border-red-900'}`}>
          {testResult.ok
            ? t('cloud.providers.setup.testOk')
            : (testResult.detail
                ? t('cloud.providers.setup.testFailedWithDetail', { detail: testResult.detail })
                : t('cloud.providers.setup.testFailed'))}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2 justify-end">
        {onTestConnection ? (
          <button type="button" onClick={handleTest} disabled={testing}
            className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none disabled:opacity-40 min-h-[44px]">
            {testing ? t('cloud.providers.setup.testing') : t('cloud.providers.setup.test')}
          </button>
        ) : null}
        <button type="button" onClick={handleApply}
          className="px-3 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
          {t('cloud.providers.setup.save')}
        </button>
      </div>
    </div>
  );
}

// ── Account-Picker für OAuth-/NextCloud-Provider (Aufgabe 1224c) ────────────
//
// Inline-Picker, der die eigenen Wallet-Accounts pro Provider zeigt. Wenn der
// Nutzer keinen passenden Account hat, gibt's einen Knopf „Anbieter
// verwalten" der das Wallet-Sheet öffnet — kein nahtloser Setup-Flow innerhalb
// der Chain-Bearbeitung (NextCloud-Setup würde die Chain-Bearbeitung
// unterbrechen, OAuth würde die ganze Seite reloaden).
interface AccountPickerProps {
  provider: string;
  currentAccountId: string | null;
  accounts: WalletAccountSummary[];
  onPick: (accountId: string) => void;
  onClose: () => void;
  onManageWallet?: () => void;
}

function AccountPicker({ provider, currentAccountId, accounts, onPick, onClose, onManageWallet }: AccountPickerProps) {
  const { t } = useTranslation();
  return (
    <div className="bg-gray-950/60 border-t border-gray-700 px-3 py-3 space-y-2">
      <div className="text-sm text-gray-300">
        {t('cloud.providers.account.pick', { provider: providerDisplayName(provider) })}
      </div>
      {accounts.length === 0 ? (
        <p className="text-xs text-gray-500">
          {t('cloud.providers.account.empty', { provider: providerDisplayName(provider) })}
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        {accounts.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => onPick(a.id)}
            aria-pressed={a.id === currentAccountId}
            className={`text-start px-3 py-2 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] ${
              a.id === currentAccountId
                ? 'bg-teal-700/40 border border-teal-600 text-white'
                : 'bg-gray-800 hover:bg-gray-700 text-gray-100 border border-gray-700'
            }`}
          >
            <div className="text-sm font-medium">{a.label || providerDisplayName(provider)}</div>
            <div className="text-xs text-gray-400">
              {a.last_test_ok === undefined
                ? t('cloud.providers.statusUnknown')
                : a.last_test_ok
                  ? t('cloud.providers.statusOk')
                  : t('cloud.providers.statusFailed')}
            </div>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 justify-end pt-1">
        {onManageWallet ? (
          <button
            type="button"
            onClick={onManageWallet}
            className="px-3 py-2 text-sm text-teal-300 hover:text-teal-100 hover:bg-teal-900/30 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
          >
            {t('cloud.providers.account.manage')}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-2 text-sm text-gray-300 hover:text-white hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
        >
          {t('common.close')}
        </button>
      </div>
    </div>
  );
}

const INPUT_CLASS = 'w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded text-white placeholder-gray-500 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none';

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-gray-300">{label}</span>
      {children}
      {help ? <span className="block text-xs text-gray-500">{help}</span> : null}
    </label>
  );
}
