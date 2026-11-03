/**
 * Aregoland — „An wen senden?" (cover sheet 4317; sheet
 * Handy-Galerie-Teilen-4317.html, part „Bauvorlage").
 *
 * One dialog for every way a file reaches a chat from outside it: a Wolke
 * file's menu („In Chat senden"), a phone-gallery tile, and „Teilen" →
 * „Aregoland" from another app. On top the files (with the copy's bar and one
 * error line per file when they come from a share), then the chats and
 * contacts; a tap picks the chat, the App opens it and the files go out there
 * as a normal attachment. While a share is still being copied the choices
 * wait (disabled). „In die Wolke legen" is the second way out, offered only
 * where the caller has one.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { AlertCircle, FileText, Users, User, CloudUpload } from 'lucide-react';
import { CenteredDialog, DialogTitle, DialogDescription } from '@/app/components/ui/AppDialog';
import Button from '@/app/components/Button';
import ListRow from '@/app/components/ListRow';
import ProgressBar from '@/app/components/ProgressBar';
import TextField from '@/app/components/TextField';
import { formatBytes } from '@/app/lib/storage-limit';
import { filterSendTargets, type SendTarget } from '@/app/lib/send-targets';

export interface SendFileRow {
  key: string;
  name: string;
  /** -1 / unknown: no size shown. */
  sizeBytes: number;
  /** Copying from a share: the bytes already in. */
  copiedBytes?: number;
  state: 'ready' | 'copying' | 'failed';
  /** The sentence for a failed file (German, from the caller). */
  error?: string;
}

export interface SendToChatDialogProps {
  open: boolean;
  /** Under the title: the file name, or „N Fotos" / „N Dateien". */
  subtitle: string;
  /** Shown when there is more than one, or when a share is being copied. */
  files?: SendFileRow[];
  targets: SendTarget[];
  onPick: (target: SendTarget) => void;
  /** „In die Wolke legen" — only where the caller offers it. */
  onToCloud?: () => void;
  onCancel: () => void;
  /** The chosen chat is being prepared (files read) — everything waits. */
  busy?: boolean;
}

/** More rows than this get the name search on top. */
const SEARCH_FROM = 8;

export default function SendToChatDialog({ open, subtitle, files, targets, onPick, onToCloud, onCancel, busy }: SendToChatDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterSendTargets(targets, query), [targets, query]);
  const copying = (files ?? []).some((f) => f.state === 'copying');
  const anyReady = !files || files.some((f) => f.state === 'ready');
  const waiting = copying || busy === true || !anyReady;

  return (
    <CenteredDialog open={open} onClose={onCancel} padding="compact" className="max-h-[85vh] flex flex-col">
      <DialogTitle className="text-lg font-bold text-fg">{t('cloud.sendToChat.title')}</DialogTitle>
      <DialogDescription className="text-sm text-fg-muted truncate mb-2">{subtitle}</DialogDescription>

      {files && files.length > 0 && (files.length > 1 || files.some((f) => f.state !== 'ready')) && (
        <ul className="space-y-2 mb-3" aria-label={t('cloud.sendToChat.filesAria')}>
          {files.map((f) => (
            <li key={f.key} className="rounded-lg bg-surface p-2">
              <div className="flex items-center gap-2 text-sm">
                <FileText size={16} className="shrink-0 text-fg-muted" aria-hidden="true" />
                <span className="truncate flex-1 min-w-0">{f.name}</span>
                {f.sizeBytes > 0 && f.state === 'ready' && (
                  <span className="shrink-0 text-xs text-fg-muted">{formatBytes(f.sizeBytes)}</span>
                )}
              </div>
              {f.state === 'copying' && (
                <div className="mt-2">
                  {f.sizeBytes > 0 ? (
                    <ProgressBar
                      value={Math.min(f.copiedBytes ?? 0, f.sizeBytes)}
                      max={f.sizeBytes}
                      title={t('cloud.sendToChat.copying')}
                      label={t('cloud.sendToChat.copiedOf', { done: formatBytes(f.copiedBytes ?? 0), total: formatBytes(f.sizeBytes) })}
                    />
                  ) : (
                    <ProgressBar form="indeterminate" label={t('cloud.sendToChat.copying')} />
                  )}
                </div>
              )}
              {f.state === 'failed' && (
                <p className="mt-1 flex items-start gap-1 text-xs text-danger">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{f.error ?? t('cloud.sendToChat.failedUnreadable')}</span>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {targets.length >= SEARCH_FROM && (
        <div className="mb-2">
          <TextField
            form="search"
            value={query}
            onChange={setQuery}
            placeholder={t('cloud.sendToChat.search')}
            ariaLabel={t('cloud.sendToChat.search') as string}
            size="sm"
          />
        </div>
      )}

      <div className="flex-1 overflow-y-auto -mx-1">
        {targets.length === 0 ? (
          <p className="text-center text-fg-muted py-6 text-sm">{t('cloud.sendToChat.noTargets')}</p>
        ) : shown.length === 0 ? (
          <p className="text-center text-fg-muted py-6 text-sm">{t('cloud.sendToChat.noMatch')}</p>
        ) : (
          <ul aria-label={t('cloud.sendToChat.targetsAria')}>
            {shown.map((target) => (
              <li key={target.key}>
                <ListRow
                  icon={
                    <div className="bg-surface-2 p-2 rounded-full text-fg-muted">
                      {target.isGroup ? <Users size={18} aria-hidden="true" /> : <User size={18} aria-hidden="true" />}
                    </div>
                  }
                  label={target.name}
                  sublabel={target.isGroup ? t('cloud.sendToChat.group') : undefined}
                  onClick={() => onPick(target)}
                  disabled={waiting}
                  right={null}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-line">
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        {onToCloud && (
          <Button variant="secondary" onClick={onToCloud} disabled={waiting}>
            <CloudUpload size={16} aria-hidden="true" />
            <span>{t('cloud.sendToChat.toCloud')}</span>
          </Button>
        )}
      </div>
    </CenteredDialog>
  );
}
