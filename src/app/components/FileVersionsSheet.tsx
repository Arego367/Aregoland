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
import { appLocale } from "@/app/lib/clock-format";
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle, DialogClose, ConfirmDialog } from '@/app/components/ui/AppDialog';
import { Trash2, Undo2, Upload, X } from 'lucide-react';
import SelectField from '@/app/components/SelectField';
import NumberField from '@/app/components/NumberField';
import Button from '@/app/components/Button';
import LiveRegion from '@/app/components/LiveRegion';
import SettingRow from '@/app/components/SettingRow';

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
  /** Called only after the user confirmed in the sheet's own dialog. */
  onRestore: (versionId: string) => void;
  /** Called only after the user confirmed in the sheet's own dialog. */
  onDelete: (versionId: string) => void;
  /** 7106: may this version be deleted? Without it every one may. */
  mayDelete?: (versionId: string) => boolean;
  /** Neue Per-Datei-Policy setzen (null = Override zurücknehmen → Default). */
  onChangeRetention: (mode: RetentionMode | null, value: number | null) => void;
  /** Auslöser für „Neue Version hochladen" — Caller öffnet den File-Picker. */
  onUploadNewVersion: () => void;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString(appLocale(), {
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
    busy, errorMessage, onClose, onRestore, onDelete, mayDelete, onChangeRetention,
    onUploadNewVersion,
  } = props;
  const titleId = useId();
  // The open "really?" question for one version; the callers' handlers run
  // only once it is confirmed here.
  const [ask, setAsk] = useState<{ kind: 'restore' | 'delete'; version: VersionEntry } | null>(null);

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
    <>
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      size="xl"
      className="sm:max-w-2xl"
      ariaLabel={t('cloud.versions.title', { name: fileName }) as string}
    >
      <div className="flex items-start justify-between gap-4">
        <DialogTitle className="text-lg font-semibold">
          {t('cloud.versions.title', { name: fileName })}
        </DialogTitle>
        <DialogClose asChild>
              <button
                type="button"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-fg/10 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-label={t('cloud.versions.close')}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </DialogClose>
          </div>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {errorMessage && (
              <div className="mt-3 rounded-md border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
                {errorMessage}
              </div>
            )}
          </LiveRegion>

          <p className="mt-2 text-sm text-fg-muted">
            {t('cloud.versions.intro', {
              count: versions.length,
              total: formatBytes(totalBytes),
            })}
          </p>

          <div className="mt-3 flex justify-start">
            <Button size="sm" onClick={onUploadNewVersion} disabled={busy}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{t('cloud.versions.uploadNewVersion')}</span>
            </Button>
          </div>

          {/* Retention-Form */}
          <fieldset className="mt-4 rounded-lg border border-line bg-fg/5 p-4">
            <legend className="px-2 text-sm font-medium text-fg">
              {t('cloud.versions.retentionLegend')}
            </legend>
            <p className="text-xs text-fg-muted">
              {retention.source === 'default'
                ? t('cloud.versions.retentionSourceDefault')
                : t('cloud.versions.retentionSourceFile')}
            </p>
            {/* An/aus für EINE Sache mit Erklärzeile → Schalter-Zeile (0.1.17)
                auf dem Toggle (0.1.4), nicht ein rohes Kästchen in eigener
                Grösse (16 px, weit unter dem Tap-Ziel). */}
            <SettingRow
              className="mt-3"
              title={t('cloud.versions.overrideToggle')}
              description={t('cloud.versions.overrideHint')}
              checked={overrideEnabled}
              onChange={setOverrideEnabled}
            />
            <div className={`mt-3 grid gap-3 ${overrideEnabled ? '' : 'opacity-50'}`}>
              <div className="text-sm">
                <label htmlFor={`${titleId}-mode`} className="block mb-1 text-fg">
                  {t('cloud.versions.modeLabel')}
                </label>
                <SelectField<RetentionMode>
                  id={`${titleId}-mode`}
                  value={mode}
                  onChange={setMode}
                  disabled={!overrideEnabled}
                  options={[
                    { value: 'all', label: t('cloud.versions.modeAll') },
                    { value: 'count', label: t('cloud.versions.modeCount') },
                    { value: 'days', label: t('cloud.versions.modeDays') },
                  ]}
                />
              </div>
              {(mode === 'count' || mode === 'days') && (() => {
                // Getippte Zahl → Zahlen-Feld (0.1.31), die dokumentierte
                // Abgrenzung des Eingabefelds (0.1.37).
                const valueLabel = mode === 'count'
                  ? t('cloud.versions.valueLabelCount')
                  : t('cloud.versions.valueLabelDays');
                const num = Number(valueStr.trim());
                return (
                  <div className="text-sm">
                    <label htmlFor={`${titleId}-value`} className="block mb-1 text-fg">
                      {valueLabel}
                    </label>
                    <NumberField
                      id={`${titleId}-value`}
                      value={valueStr.trim() === '' || !Number.isFinite(num) ? null : num}
                      onChange={(v) => setValueStr(v === null ? '' : String(v))}
                      ariaLabel={valueLabel}
                      min={1}
                      disabled={!overrideEnabled}
                    />
                  </div>
                );
              })()}
            </div>
            <div className="mt-3 flex justify-end">
              <Button size="sm" onClick={handleApplyRetention} disabled={busy}>
                {t('cloud.versions.applyRetention')}
              </Button>
            </div>
          </fieldset>

          {/* Versions-Liste */}
          <ul className="mt-4 divide-y divide-line rounded-lg border border-line" aria-label={t('cloud.versions.listAria')}>
            {versions.map((v) => (
              <li key={v.id} className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="truncate font-medium">
                      {v.is_current
                        ? t('cloud.versions.currentBadge')
                        : t('cloud.versions.archivedBadge')}
                    </span>
                    <span className="rounded bg-fg/10 px-2 py-0.5 text-xs text-fg-muted">
                      {formatBytes(v.size_bytes)}
                    </span>
                  </div>
                  <div className="text-xs text-fg-muted">
                    {v.is_current
                      ? t('cloud.versions.createdAt', { date: formatDate(v.created_at) })
                      : t('cloud.versions.archivedAt', { date: formatDate(v.archived_at) })}
                  </div>
                </div>
                {!v.is_current && (
                  <>
                    {/* Zwei Neben-Aktionen am Listen-Eintrag, beide weich
                        (0.1.7): Wiederherstellen im Akzent, Löschen in Gefahr.
                        Die Palette-Tönung des Wiederherstellen-Knopfes fällt
                        damit weg — ein Knopf trägt keine Kennfarbe. */}
                    <Button
                      variant="soft"
                      size="sm"
                      onClick={() => setAsk({ kind: 'restore', version: v })}
                      disabled={busy}
                      className="min-w-[44px]"
                      aria-label={t('cloud.versions.restoreAria', { date: formatDate(v.archived_at) })}
                    >
                      <Undo2 className="h-4 w-4" aria-hidden="true" />
                      <span className="hidden sm:inline">{t('cloud.versions.restore')}</span>
                    </Button>
                    {(mayDelete?.(v.id) ?? true) && (
                      <Button
                        variant="soft"
                        tone="danger"
                        size="icon"
                        onClick={() => setAsk({ kind: 'delete', version: v })}
                        disabled={busy}
                        aria-label={t('cloud.versions.deleteAria', { date: formatDate(v.archived_at) })}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
    </AdaptiveSheet>

      {/* Zurückholen / endgültig löschen — die Rückfrage, über dem Blatt. */}
      <ConfirmDialog
        open={ask !== null}
        onOpenChange={(o) => { if (!o) setAsk(null); }}
        layer="stacked"
        title={ask?.kind === 'restore'
          ? t('cloud.versions.restoreAria', { date: formatDate(ask.version.archived_at) })
          : ask ? t('cloud.versions.deleteAria', { date: formatDate(ask.version.archived_at) }) : ''}
        description={ask?.kind === 'restore' ? t('cloud.versions.confirmRestore') : t('cloud.versions.confirmDelete')}
        confirmLabel={ask?.kind === 'restore' ? t('cloud.versions.restore') : t('cloud.delete')}
        cancelLabel={t('common.cancel')}
        variant={ask?.kind === 'restore' ? 'default' : 'delete'}
        onConfirm={() => {
          const a = ask;
          setAsk(null);
          if (a?.kind === 'restore') onRestore(a.version.id);
          else if (a?.kind === 'delete') onDelete(a.version.id);
        }}
      />
    </>
  );
}
