/**
 * Aregoland — „Wohin in der Wolke?" (cover sheet 4317): choose the Wolke
 * folder a file is laid into — from a phone-gallery tile or from a share. The
 * shape of the Wolke's move dialog (path bar, folder rows, button at the
 * bottom); the button is „Hier ablegen" and stands only inside a folder (a
 * file needs a folder, as an upload does). Laying in goes through the one
 * upload door (lib/cloud-file-io.ts); a folder without storage answers as an
 * upload does today (`cloud.noProviderYet`).
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { ChevronRight, Folder, Loader2 } from 'lucide-react';
import { CenteredDialog, DialogTitle, DialogDescription } from '@/app/components/ui/AppDialog';
import Breadcrumb from '@/app/components/Breadcrumb';
import Button from '@/app/components/Button';
import { listFolders, type CloudFolder } from '@/app/lib/cloud-api';
import { useCloudIndexLive } from '@/app/hooks/use-cloud-index-live';
import { loadIdentity, getSigningKey } from '@/app/auth/identity';
import { uploadErrorText, uploadFileToCloudFolder } from '@/app/lib/cloud-file-io';
import InlineError from "./InlineError";

interface Crumb { id: string | null; name: string }

export interface CloudPlaceDialogProps {
  open: boolean;
  /** The files to lay in — read only when „Hier ablegen" is tapped. */
  loadFiles: () => Promise<File[]>;
  onDone: (count: number, folderName: string) => void;
  onClose: () => void;
}

export default function CloudPlaceDialog({ open, loadFiles, onDone, onClose }: CloudPlaceDialogProps) {
  const { t } = useTranslation();
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ id: null, name: t('cloud.title') }]);
  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = crumbs[crumbs.length - 1];
  const identity = loadIdentity();
  const owner = identity?.deviceId ?? '';

  useEffect(() => {
    if (!open || !owner) return;
    let cancelled = false;
    setLoading(true);
    listFolders(owner, current.id)
      .then((list) => { if (!cancelled) setFolders(list); })
      .catch(() => { if (!cancelled) setFolders([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, owner, current.id]);
  // 7093: a folder that arrives while the dialog stands open shows at once.
  useCloudIndexLive(async () => { if (open && owner) setFolders(await listFolders(owner, current.id)); });

  const handlePlace = useCallback(async () => {
    const folderId = current.id;
    const signingKey = identity ? getSigningKey(identity) : null;
    if (!folderId || !signingKey || !owner) return;
    setBusy(true);
    setError(null);
    try {
      const files = await loadFiles();
      for (const file of files) {
        await uploadFileToCloudFolder(file, folderId, { signingKey, owner });
      }
      onDone(files.length, current.name);
    } catch (err) {
      setError(uploadErrorText(err, 'upload_failed', t));
    } finally {
      setBusy(false);
    }
  }, [current, identity, owner, loadFiles, onDone, t]);

  return (
    <CenteredDialog open={open} onClose={onClose} padding="compact" layer="stacked" className="[--sheet-max:80vh] flex flex-col">
      <DialogTitle className="text-lg font-bold text-fg mb-2">{t('cloud.place.title')}</DialogTitle>
      <DialogDescription className="sr-only">{t('cloud.place.desc')}</DialogDescription>
      <Breadcrumb
        items={crumbs.map((c) => ({ id: c.id ?? 'root', label: c.name }))}
        onNavigate={(i) => setCrumbs((prev) => prev.slice(0, i + 1))}
        ariaLabel={t('cloud.breadcrumbAria')}
        className="pb-2 border-b border-line"
      />
      <div className="flex-1 overflow-y-auto py-2">
        {loading ? (
          <div className="flex items-center justify-center py-6 gap-2 text-fg-muted">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            <span>{t('cloud.loading')}</span>
          </div>
        ) : folders.length === 0 ? (
          <p className="text-center text-fg-muted py-6 text-sm">
            {current.id ? t('cloud.noSubfolders') : t('cloud.place.noFolders')}
          </p>
        ) : (
          <ul className="space-y-1">
            {folders.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => setCrumbs((prev) => [...prev, { id: f.id, name: f.name }])}
                  className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface-2 min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                  aria-label={t('cloud.openFolder', { name: f.name })}
                >
                  <Folder size={20} className="text-icon-teal" aria-hidden="true" />
                  <span className="flex-1 text-start truncate">{f.name}</span>
                  <ChevronRight size={16} className="text-fg-muted rtl-mirror" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <InlineError className="pb-2">{error || null}</InlineError>
      {!current.id && <p className="text-xs text-fg-muted pb-2">{t('cloud.uploadNeedsFolder')}</p>}
      <div className="flex justify-end gap-2 pt-3 border-t border-line">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button onClick={() => void handlePlace()} disabled={busy || !current.id}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          <span>{t('cloud.place.here')}</span>
        </Button>
      </div>
    </CenteredDialog>
  );
}
