/**
 * Aregoland — the chat's „Aus der Wolke" (cover sheet 4317; sheet
 * Handy-Galerie-Teilen-4317.html, part „Bauvorlage").
 *
 * Choose one or several Wolke files and send them into the open chat as a
 * normal attachment. The path starts at „Aus der Wolke"; folders open, files
 * carry a check on the right. On top a quiet line says how a new file gets in
 * (sharing it from the app it lies in) — that is the hint for a child, whose
 * „Dokument" may open nothing once the screen time is used up. Bookmarks
 * (a link, no bytes) are not offered. Files are read through the one read door
 * (lib/cloud-file-io.ts) only when „Senden" is tapped.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { Check, ChevronRight, Circle, FileText, Folder, Loader2, Send } from 'lucide-react';
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from '@/app/components/AppHeader';
import Breadcrumb from '@/app/components/Breadcrumb';
import Button from '@/app/components/Button';
import { listFiles, listFolders, type CloudFile, type CloudFolder } from '@/app/lib/cloud-api';
import { useCloudIndexLive } from '@/app/hooks/use-cloud-index-live';
import { loadIdentity } from '@/app/auth/identity';
import { loadCloudFileBlob } from '@/app/lib/cloud-file-io';
import { formatBytes } from '@/app/lib/storage-limit';
import type { PhoneGalleryHeaderNav } from '@/app/components/PhoneGalleryView';
import InlineError from "./InlineError";

interface Crumb { id: string | null; name: string }

export interface CloudPickerPageProps {
  nav: PhoneGalleryHeaderNav;
  onSend: (files: File[]) => void;
  onCancel: () => void;
}

export default function CloudPickerPage({ nav, onSend, onCancel }: CloudPickerPageProps) {
  const { t } = useTranslation();
  const identity = useMemo(() => loadIdentity(), []);
  const owner = identity?.deviceId ?? '';
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ id: null, name: t('cloud.picker.root') }]);
  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [files, setFiles] = useState<CloudFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Chosen files across folders, kept with their record (the read needs it).
  const [chosen, setChosen] = useState<Map<string, CloudFile>>(() => new Map());
  const current = crumbs[crumbs.length - 1];

  const read = useCallback(async (): Promise<[CloudFolder[], CloudFile[]]> => {
    const [fo, fi] = await Promise.all([
      listFolders(owner, current.id),
      current.id ? listFiles(owner, current.id) : Promise.resolve<CloudFile[]>([]),
    ]);
    return [fo, fi.filter((f) => !f.external_url)];
  }, [owner, current.id]);

  useEffect(() => {
    if (!owner) return;
    let cancelled = false;
    setLoading(true);
    read()
      .then(([fo, fi]) => {
        if (cancelled) return;
        setFolders(fo);
        setFiles(fi);
      })
      .catch(() => { if (!cancelled) { setFolders([]); setFiles([]); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [owner, read]);
  // 7093: what arrives while this page stands open shows at once.
  useCloudIndexLive(async () => {
    if (!owner) return;
    const [fo, fi] = await read();
    setFolders(fo);
    setFiles(fi);
  });

  const toggle = useCallback((f: CloudFile) => {
    setChosen((prev) => {
      const next = new Map(prev);
      if (next.has(f.id)) next.delete(f.id); else next.set(f.id, f);
      return next;
    });
  }, []);

  const send = useCallback(async () => {
    if (chosen.size === 0) return;
    setSending(true);
    setError(null);
    try {
      const out: File[] = [];
      for (const f of chosen.values()) {
        const blob = await loadCloudFileBlob(f, { owner, identity, t });
        out.push(new File([blob], f.name, { type: f.mime_type || blob.type || 'application/octet-stream' }));
      }
      onSend(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('cloud.picker.readFailed'));
    } finally {
      setSending(false);
    }
  }, [chosen, owner, identity, t, onSend]);

  const hint = chosen.size > 0
    ? t('cloud.phoneGallery.selectedCount', { count: chosen.size })
    : current.id ? t('cloud.picker.tapFile') : t('cloud.picker.chooseFolder');

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        onBack={onCancel}
        {...nav}
        srTitle={crumbs.map((c) => c.name).join(' / ')}
        leadingContent={
          <Breadcrumb
            items={crumbs.map((c) => ({ id: c.id ?? 'root', label: c.name }))}
            onNavigate={(i) => setCrumbs((prev) => prev.slice(0, i + 1))}
            ariaLabel={t('cloud.breadcrumbAria')}
            currentAs="h1"
            className="flex-1"
          />
        }
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <p className="text-sm text-fg-muted mb-3">{t('cloud.picker.shareHint')}</p>
        {/* live-region-ok: the loading line takes the place of the whole folder view when a folder opens; it is no notice added to a standing page. */}
        {loading ? (
          <div className="flex items-center justify-center py-8 gap-2 text-fg-muted" role="status">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            <span>{t('cloud.loading')}</span>
          </div>
        ) : folders.length === 0 && files.length === 0 ? (
          <p className="text-center text-fg-muted py-8 text-sm">
            {current.id ? t('cloud.picker.emptyFolder') : t('cloud.place.noFolders')}
          </p>
        ) : (
          <ul className="space-y-1">
            {folders.map((f) => (
              <li key={`d:${f.id}`}>
                <button
                  type="button"
                  onClick={() => setCrumbs((prev) => [...prev, { id: f.id, name: f.name }])}
                  className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface min-h-[56px] focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                  aria-label={t('cloud.openFolder', { name: f.name })}
                >
                  <Folder size={22} className="text-icon-teal shrink-0" aria-hidden="true" />
                  <span className="flex-1 text-start truncate">{f.name}</span>
                  <ChevronRight size={18} className="text-fg-muted rtl-mirror shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))}
            {files.map((f) => {
              const on = chosen.has(f.id);
              return (
                <li key={`f:${f.id}`}>
                  <button
                    type="button"
                    onClick={() => toggle(f)}
                    aria-pressed={on}
                    className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface min-h-[56px] focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                  >
                    {/* A toggle names itself by content (0.3): the visible name is the name. */}
                    <FileText size={22} className="text-fg-muted shrink-0" aria-hidden="true" />
                    <span className="flex-1 min-w-0 text-start">
                      <span className="block truncate">{f.name}</span>
                      {f.size_bytes > 0 && <span className="block text-xs text-fg-muted">{formatBytes(f.size_bytes)}</span>}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${on ? 'bg-accent text-accent-fg' : 'border border-line text-fg-muted'}`}
                    >
                      {on ? <Check size={16} strokeWidth={3} /> : <Circle size={16} className="opacity-0" />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <InlineError className="py-2">{error || null}</InlineError>
      </div>
      <div className="border-t border-line bg-background px-4 py-3 flex items-center gap-3">
        <span className="flex-1 text-sm text-fg-muted" aria-live="polite">{hint}</span>
        <Button onClick={() => void send()} disabled={chosen.size === 0 || sending}>
          {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
          <span>{t('cloud.phoneGallery.send')}</span>
        </Button>
      </div>
    </div>
  );
}
