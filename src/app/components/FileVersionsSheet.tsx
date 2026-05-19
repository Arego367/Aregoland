/**
 * Aregoland — Datei-Versionen-Sheet (Aufgabe 1243, Card 10.17)
 *
 * Zeigt pro Datei: aktuelle Version + alle archivierten Versionen, plus die
 * Aufbewahrungs-Regel (mit Hinweis, ob sie aus dem File-Override oder dem
 * Wolke-Default kommt).
 *
 * Aktionen:
 *  - Wiederherstellen einer alten Version (macht sie zur aktuellen)
 *  - Endgültiges Löschen einer einzelnen Version
 *  - Aufbewahrungs-Regel pro Datei ändern (mit Sofort-Cleanup)
 *
 * Anzeige ist read-only für Cross-Owner-Patient-Kopien (PWCv1) und für
 * Lesezeichen-Dateien — beides hat keine Versions-Mechanik im Aregoland-
 * Storage. Der Caller filtert diese Fälle vor dem Öffnen.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import { Trash2, Undo2, Upload, X } from 'lucide-react';

export type RetentionMode = 'all' | 'count' | 'days';

export interface VersionEntry {
  id: string;
  size_bytes: number;
  /** Datum, an dem diese Bytes ursprünglich hochgeladen wurden. */
  created_at: string;
  /** Datum, an dem die Version archiviert wurde (= als „alt" markiert). */
  archived_at: string;
  is_current: boolean;
}

export interface FileVersionsSheetProps {
  open: boolean;
  fileName: string;
  /** Aktuelle Version + alle archivierten — Caller normalisiert. */
  versions: VersionEntry[];
  /** Effektive Aufbewahrung (kann aus File-Override oder Default kommen). */
  retention: { mode: RetentionMode; value: number | null; source: 'file' | 'default' };
  /** Aktueller File-Override (null = ererbt). */
  fileRetentionMode: RetentionMode | null;
  fileRetentionValue: number | null;
  busy: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onRestore: (versionId: string) => void;
  onDelete: (versionId: string) => void;
  /** Neue Per-Datei-Policy setzen (null = Override zurücknehmen → Default). */
  onChangeRetention: (mode: RetentionMode | null, value: number | null) => void;
  /** Auslöser für „Neue Version hochladen" — Caller öffnet den File-Picker. */
  onUploadNewVersion: () => void;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '–';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export default function FileVersionsSheet(props: FileVersionsSheetProps): JSX.Element {
  const { t } = useTranslation();
  const {
    open, fileName, versions, retention,
    fileRetentionMode, fileRetentionValue,
    busy, errorMessage, onClose, onRestore, onDelete, onChangeRetention,
    onUploadNewVersion,
  } = props;
  const titleId = useId();

  // Lokale Form für die Retention-Auswahl. Initialwerte aus den Props.
  const [overrideEnabled, setOverrideEnabled] = useState<boolean>(fileRetentionMode != null);
  const [mode, setMode] = useState<RetentionMode>(fileRetentionMode ?? retention.mode);
  const [valueStr, setValueStr] = useState<string>(
    String(fileRetentionValue ?? retention.value ?? (retention.mode === 'days' ? 30 : 10)),
  );

  useEffect(() => {
    setOverrideEnabled(fileRetentionMode != null);
    setMode(fileRetentionMode ?? retention.mode);
    setValueStr(
      String(fileRetentionValue ?? retention.value ?? (retention.mode === 'days' ? 30 : 10)),
    );
  }, [fileRetentionMode, fileRetentionValue, retention.mode, retention.value, open]);

  const totalBytes = useMemo(
    () => versions.reduce((s, v) => s + (v.size_bytes || 0), 0),
    [versions],
  );

  const handleApplyRetention = useCallback(() => {
    if (!overrideEnabled) {
      onChangeRetention(null, null);
      return;
    }
    if (mode === 'all') {
      onChangeRetention('all', null);
      return;
    }
    const v = Number.parseInt(valueStr, 10);
    if (!Number.isFinite(v) || v < 1) return;
    onChangeRetention(mode, v);
  }, [overrideEnabled, mode, valueStr, onChangeRetention]);

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 motion-safe:animate-in motion-safe:fade-in" />
        <Dialog.Content
          className="fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-zinc-900 p-6 text-white shadow-2xl ring-1 ring-white/10 motion-safe:animate-in motion-safe:slide-in-from-bottom motion-safe:duration-200 sm:inset-x-auto sm:left-1/2 sm:bottom-auto sm:top-1/2 sm:max-w-2xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
          aria-labelledby={titleId}
        >
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title id={titleId} className="text-lg font-semibold">
              {t('cloud.versions.title', { name: fileName })}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                className="flex h-11 w-11 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label={t('cloud.versions.close')}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
            >
              {errorMessage}
            </div>
          )}

          <p className="mt-2 text-sm text-white/70">
            {t('cloud.versions.intro', {
              count: versions.length,
              total: formatBytes(totalBytes),
            })}
          </p>

          <div className="mt-3 flex justify-start">
            <button
              type="button"
              onClick={onUploadNewVersion}
              disabled={busy}
              className="flex min-h-[44px] items-center gap-2 rounded-md bg-teal-600 px-4 text-sm font-medium text-white hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{t('cloud.versions.uploadNewVersion')}</span>
            </button>
          </div>

          {/* Retention-Form */}
          <fieldset className="mt-4 rounded-lg border border-white/10 bg-white/5 p-4">
            <legend className="px-2 text-sm font-medium text-white/90">
              {t('cloud.versions.retentionLegend')}
            </legend>
            <p className="text-xs text-white/60">
              {retention.source === 'default'
                ? t('cloud.versions.retentionSourceDefault')
                : t('cloud.versions.retentionSourceFile')}
            </p>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={overrideEnabled}
                onChange={(e) => setOverrideEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-zinc-800"
                aria-describedby={`${titleId}-override-hint`}
              />
              <span>{t('cloud.versions.overrideToggle')}</span>
            </label>
            <p id={`${titleId}-override-hint`} className="ml-6 text-xs text-white/50">
              {t('cloud.versions.overrideHint')}
            </p>
            <div className={`mt-3 grid gap-3 ${overrideEnabled ? '' : 'opacity-50'}`}>
              <label className="text-sm">
                <span className="block mb-1 text-white/80">{t('cloud.versions.modeLabel')}</span>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as RetentionMode)}
                  disabled={!overrideEnabled}
                  className="w-full rounded-md border border-white/20 bg-zinc-800 px-3 py-2 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <option value="all">{t('cloud.versions.modeAll')}</option>
                  <option value="count">{t('cloud.versions.modeCount')}</option>
                  <option value="days">{t('cloud.versions.modeDays')}</option>
                </select>
              </label>
              {(mode === 'count' || mode === 'days') && (
                <label className="text-sm">
                  <span className="block mb-1 text-white/80">
                    {mode === 'count'
                      ? t('cloud.versions.valueLabelCount')
                      : t('cloud.versions.valueLabelDays')}
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={valueStr}
                    onChange={(e) => setValueStr(e.target.value)}
                    disabled={!overrideEnabled}
                    className="w-full rounded-md border border-white/20 bg-zinc-800 px-3 py-2 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  />
                </label>
              )}
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={handleApplyRetention}
                disabled={busy}
                className="min-h-[44px] rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {t('cloud.versions.applyRetention')}
              </button>
            </div>
          </fieldset>

          {/* Versions-Liste */}
          <ul className="mt-4 divide-y divide-white/10 rounded-lg border border-white/10" aria-label={t('cloud.versions.listAria')}>
            {versions.map((v) => (
              <li key={v.id} className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="truncate font-medium">
                      {v.is_current
                        ? t('cloud.versions.currentBadge')
                        : t('cloud.versions.archivedBadge')}
                    </span>
                    <span className="rounded bg-white/10 px-2 py-0.5 text-xs text-white/70">
                      {formatBytes(v.size_bytes)}
                    </span>
                  </div>
                  <div className="text-xs text-white/60">
                    {v.is_current
                      ? t('cloud.versions.createdAt', { date: formatDate(v.created_at) })
                      : t('cloud.versions.archivedAt', { date: formatDate(v.archived_at) })}
                  </div>
                </div>
                {!v.is_current && (
                  <>
                    <button
                      type="button"
                      onClick={() => onRestore(v.id)}
                      disabled={busy}
                      className="flex h-11 min-w-[44px] items-center gap-1 rounded-md bg-teal-600/20 px-3 text-sm text-teal-200 hover:bg-teal-600/30 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                      aria-label={t('cloud.versions.restoreAria', { date: formatDate(v.archived_at) })}
                    >
                      <Undo2 className="h-4 w-4" aria-hidden="true" />
                      <span className="hidden sm:inline">{t('cloud.versions.restore')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(v.id)}
                      disabled={busy}
                      className="flex h-11 min-w-[44px] items-center justify-center rounded-md bg-red-600/20 text-red-200 hover:bg-red-600/30 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                      aria-label={t('cloud.versions.deleteAria', { date: formatDate(v.archived_at) })}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
