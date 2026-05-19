/**
 * Aregoland — Direkt-Download-Link-Sheet pro Wolke-Datei (Aufgabe 1254b, Card 10.x).
 *
 * Zwei Funktionen in einem Sheet:
 *  1. Bestehende Links zur Datei anzeigen: Ablauf, Status, Widerrufen-Knopf.
 *  2. Neuen Link erzeugen mit Ablauf-Auswahl (1 Tag / 7 Tage / 30 Tage /
 *     Eigener Wert in Tagen). Der eigentliche Datei-Stream läuft P2P-WebRTC
 *     vom Sender-Tab; das hier macht nur das Verwalten der Tokens.
 *
 * Der Link-Schlüssel `K_link` wird lokal generiert (`generateLinkKeyBytes`),
 * der Server kriegt nur das Token, nicht den Schlüssel — siehe
 * `cloud-share-crypto.ts`. Beim Erzeugen landet er in IndexedDB
 * (`cloud-share-store`), damit der Host-Hook (`cloud-share-host`) den Stream
 * auch nach Tab-Refresh noch bedienen kann.
 *
 * Empfänger ohne K_link in der IDB (z. B. wenn der Sender den Token auf
 * einem anderen Gerät erzeugt hat) sehen den Link nicht als kopierbar — wir
 * können ihn ohne den lokalen Schlüssel nicht rekonstruieren. Widerrufen
 * geht trotzdem, das läuft über die Server-Signatur.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import { Copy, Link2, Trash2, X } from 'lucide-react';

import {
  createShareToken,
  listShareTokens,
  revokeShareToken,
  type CloudShareToken,
  type CloudFile,
} from '@/app/lib/cloud-api';
import {
  buildShareUrl,
  bytesToBase64Url,
  generateLinkKeyBytes,
} from '@/app/lib/cloud-share-crypto';
import {
  deleteShareKey,
  getShareKey,
  putShareKey,
} from '@/app/lib/cloud-share-store';
import { notifyShareTokensChanged } from '@/app/lib/cloud-share-host';
import type { SigningKey } from '@/app/auth/crypto';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const PRESETS: Array<{ id: '1d' | '7d' | '30d'; days: number }> = [
  { id: '1d', days: 1 },
  { id: '7d', days: 7 },
  { id: '30d', days: 30 },
];
const MIN_CUSTOM_DAYS = 1;
const MAX_CUSTOM_DAYS = 365;

export interface FileShareLinksSheetProps {
  open: boolean;
  file: CloudFile;
  owner: string;
  signingKey: SigningKey;
  onClose: () => void;
}

interface TokenRow {
  token: CloudShareToken;
  url: string | null;
  status: 'active' | 'revoked' | 'expired';
  expiresAtMs: number;
}

export default function FileShareLinksSheet(props: FileShareLinksSheetProps): JSX.Element {
  const { open, file, owner, signingKey, onClose } = props;
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const customId = useId();

  const [rows, setRows] = useState<TokenRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState<'1d' | '7d' | '30d' | 'custom'>('7d');
  const [customDays, setCustomDays] = useState<string>('7');
  const [busy, setBusy] = useState(false);
  const [createdNotice, setCreatedNotice] = useState<{ url: string; expiresAt: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(i18n.language || 'de', { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const tokens = await listShareTokens(owner, file.id);
      const now = Date.now();
      const enriched: TokenRow[] = [];
      for (const token of tokens) {
        const expiresAtMs = Date.parse(token.expires_at);
        let status: TokenRow['status'] = 'active';
        if (token.revoked_at) status = 'revoked';
        else if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) status = 'expired';
        let url: string | null = null;
        if (status === 'active') {
          const entry = await getShareKey(token.token);
          if (entry) {
            url = buildShareUrl(window.location.origin, token.token, entry.linkKey);
          }
        }
        enriched.push({ token, url, status, expiresAtMs });
      }
      setRows(enriched);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [owner, file.id]);

  useEffect(() => {
    if (!open) return;
    setCreatedNotice(null);
    setRevokeTarget(null);
    setPreset('7d');
    setCustomDays('7');
    void reload();
  }, [open, reload]);

  const handleCreate = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCreatedNotice(null);
    try {
      let days: number;
      if (preset === 'custom') {
        const parsed = Number.parseInt(customDays, 10);
        if (!Number.isFinite(parsed) || parsed < MIN_CUSTOM_DAYS || parsed > MAX_CUSTOM_DAYS) {
          setError(t('cloud.share.errorCustomRange', { min: MIN_CUSTOM_DAYS, max: MAX_CUSTOM_DAYS }) as string);
          setBusy(false);
          return;
        }
        days = parsed;
      } else {
        days = PRESETS.find((p) => p.id === preset)?.days ?? 7;
      }
      const ttlMs = days * MS_PER_DAY;

      const linkKeyBytes = generateLinkKeyBytes();
      // Token erst beim Server erzeugen — wenn Server scheitert, leben wir
      // mit keinem zurückgelassenen IDB-Eintrag (saubere Reihenfolge).
      const token = await createShareToken(signingKey, owner, file.id, ttlMs);
      await putShareKey({
        token: token.token,
        fileId: file.id,
        ownerAregolandId: owner,
        linkKey: linkKeyBytes,
        expiresAt: token.expires_at,
        createdAt: token.created_at,
        fileName: file.name,
        fileMimeType: file.mime_type,
        fileSizeBytes: file.size_bytes,
      });
      const url = buildShareUrl(window.location.origin, token.token, linkKeyBytes);

      // Clipboard — best effort, manche Kontexte (kein User-Gesture-Pfad)
      // dürfen das nicht. Bei Fehler fällt das Sheet auf „bitte selber kopieren".
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          copied = true;
        }
      } catch {
        copied = false;
      }
      setCreatedNotice({ url, expiresAt: token.expires_at });
      if (!copied) setError(t('cloud.share.clipboardFailed') as string);
      notifyShareTokensChanged();
      // K_link sicher aus dem Heap nehmen, damit der RAM-Snapshot ihn nicht ewig hält.
      linkKeyBytes.fill(0);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [busy, preset, customDays, signingKey, owner, file, reload, t]);

  const handleRevoke = useCallback(async (token: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await revokeShareToken(signingKey, owner, token);
      await deleteShareKey(token);
      notifyShareTokensChanged();
      setRevokeTarget(null);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [busy, signingKey, owner, reload]);

  const handleCopy = useCallback(async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setError(t('cloud.share.clipboardFailed') as string);
    }
  }, [t]);

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 motion-safe:animate-in motion-safe:fade-in" />
        <Dialog.Content
          className="fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-zinc-900 p-6 text-white shadow-2xl ring-1 ring-white/10 motion-safe:animate-in motion-safe:slide-in-from-bottom motion-safe:duration-200 sm:inset-x-auto sm:left-1/2 sm:bottom-auto sm:top-1/2 sm:max-w-xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
          aria-labelledby={titleId}
        >
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title id={titleId} className="flex items-center gap-2 text-lg font-semibold">
              <Link2 className="h-5 w-5 text-teal-400" aria-hidden="true" />
              {t('cloud.share.title', { name: file.name })}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                className="flex h-11 w-11 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label={t('cloud.share.close') as string}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <p className="mt-2 text-sm text-white/70">{t('cloud.share.intro')}</p>

          {error && (
            <div role="alert" className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
              {error}
            </div>
          )}

          {createdNotice && (
            <div role="status" className="mt-3 rounded-md border border-teal-500/40 bg-teal-500/10 p-3 text-sm text-teal-100">
              <div className="font-medium">{t('cloud.share.createdHeading')}</div>
              <div className="mt-1 break-all text-teal-50">{createdNotice.url}</div>
              <div className="mt-1 text-xs text-teal-200/80">
                {t('cloud.share.expiresOn', { date: dateFmt.format(new Date(createdNotice.expiresAt)) })}
              </div>
              <button
                type="button"
                onClick={() => void handleCopy(createdNotice.url)}
                className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-md border border-teal-400/40 px-3 text-sm font-medium text-teal-100 hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                {t('cloud.share.copy')}
              </button>
            </div>
          )}

          <fieldset className="mt-5">
            <legend className="text-sm font-medium text-white/90">{t('cloud.share.expiryLegend')}</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <label
                  key={p.id}
                  className={`min-h-[44px] cursor-pointer rounded-md border px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-teal-500 ${
                    preset === p.id
                      ? 'border-teal-500 bg-teal-600/20 text-white'
                      : 'border-white/15 text-white/80 hover:bg-white/5'
                  }`}
                >
                  <input
                    type="radio"
                    name="cloud-share-preset"
                    value={p.id}
                    checked={preset === p.id}
                    onChange={() => setPreset(p.id)}
                    className="sr-only"
                  />
                  {t(`cloud.share.preset.${p.id}`)}
                </label>
              ))}
              <label
                className={`min-h-[44px] cursor-pointer rounded-md border px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-teal-500 ${
                  preset === 'custom'
                    ? 'border-teal-500 bg-teal-600/20 text-white'
                    : 'border-white/15 text-white/80 hover:bg-white/5'
                }`}
              >
                <input
                  type="radio"
                  name="cloud-share-preset"
                  value="custom"
                  checked={preset === 'custom'}
                  onChange={() => setPreset('custom')}
                  className="sr-only"
                />
                {t('cloud.share.preset.custom')}
              </label>
            </div>
            {preset === 'custom' && (
              <div className="mt-2 flex items-center gap-2">
                <label htmlFor={customId} className="text-sm text-white/80">
                  {t('cloud.share.customLabel')}
                </label>
                <input
                  id={customId}
                  type="number"
                  min={MIN_CUSTOM_DAYS}
                  max={MAX_CUSTOM_DAYS}
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                  className="min-h-[44px] w-24 rounded-md border border-white/15 bg-zinc-800 px-3 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  aria-describedby={`${customId}-hint`}
                />
                <span id={`${customId}-hint`} className="text-xs text-white/50">
                  {t('cloud.share.customRange', { min: MIN_CUSTOM_DAYS, max: MAX_CUSTOM_DAYS })}
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleCreate()}
              disabled={busy}
              className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-md bg-teal-600 px-4 text-sm font-medium text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Link2 className="h-4 w-4" aria-hidden="true" />
              {busy ? t('cloud.share.creating') : t('cloud.share.create')}
            </button>
          </fieldset>

          <div className="mt-6">
            <h3 className="text-sm font-medium text-white/90">{t('cloud.share.listHeading')}</h3>
            {loading ? (
              <p className="mt-2 text-sm text-white/50">{t('cloud.share.loading')}</p>
            ) : rows.length === 0 ? (
              <p className="mt-2 text-sm text-white/50">{t('cloud.share.empty')}</p>
            ) : (
              <ul className="mt-2 space-y-2" aria-label={t('cloud.share.listAria') as string}>
                {rows.map((row) => {
                  const isRevokeOpen = revokeTarget === row.token.token;
                  return (
                    <li
                      key={row.token.token}
                      className={`rounded-md border p-3 ${
                        row.status === 'active'
                          ? 'border-white/15 bg-white/5'
                          : 'border-white/10 bg-white/5 opacity-60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm">
                          <div className="text-white/90">
                            {row.status === 'active'
                              ? t('cloud.share.activeUntil', { date: dateFmt.format(new Date(row.expiresAtMs)) })
                              : row.status === 'revoked'
                                ? t('cloud.share.revokedBadge')
                                : t('cloud.share.expiredBadge')}
                          </div>
                          <div className="text-xs text-white/50">
                            {t('cloud.share.createdOn', { date: dateFmt.format(new Date(row.token.created_at)) })}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {row.url && (
                            <button
                              type="button"
                              onClick={() => void handleCopy(row.url!)}
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-white/15 px-3 text-sm text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                              aria-label={t('cloud.share.copyAria', { date: dateFmt.format(new Date(row.expiresAtMs)) }) as string}
                            >
                              <Copy className="h-4 w-4" aria-hidden="true" />
                              {t('cloud.share.copy')}
                            </button>
                          )}
                          {row.status === 'active' && (
                            <button
                              type="button"
                              onClick={() => setRevokeTarget(row.token.token)}
                              disabled={busy}
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-red-500/40 px-3 text-sm text-red-200 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 disabled:opacity-50"
                              aria-label={t('cloud.share.revokeAria', { date: dateFmt.format(new Date(row.expiresAtMs)) }) as string}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                              {t('cloud.share.revoke')}
                            </button>
                          )}
                        </div>
                      </div>
                      {!row.url && row.status === 'active' && (
                        <p className="mt-2 text-xs text-amber-200/80">
                          {t('cloud.share.otherDeviceHint')}
                        </p>
                      )}
                      {isRevokeOpen && (
                        <div className="mt-3 rounded-md border border-red-500/40 bg-red-500/5 p-3">
                          <p className="text-sm text-red-100">{t('cloud.share.revokeConfirm')}</p>
                          <div className="mt-2 flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setRevokeTarget(null)}
                              disabled={busy}
                              className="min-h-[44px] rounded-md border border-white/15 px-3 text-sm text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
                            >
                              {t('cloud.share.cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRevoke(row.token.token)}
                              disabled={busy}
                              className="min-h-[44px] rounded-md bg-red-600 px-3 text-sm font-medium text-white hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {busy ? t('cloud.share.revoking') : t('cloud.share.revokeConfirmAction')}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
