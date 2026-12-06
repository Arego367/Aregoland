/**
 * Aregoland — the phone's own photos and videos (cover sheet 4317; sheet
 * Handy-Galerie-Teilen-4317.html, part „Bauvorlage"; card 10).
 *
 * On a child phone under Family Link the hidden app „Dateien" is held once the
 * screen time is used up, so no picker through it opens. This page reads the
 * MediaStore itself (lib/native/device-gallery-bridge.ts) and shows it in the
 * look of the Wolke gallery (CloudFolderGalleryView: date groups, tiles, big
 * view). Two modes:
 *   • browse — Wolke › „Auf diesem Handy": a tap opens the big view; each tile's
 *     menu has „In Chat senden" and „In die Wolke legen".
 *   • pick — the chat's „Fotos & Videos": a tap chooses (round mark, 0.1.27),
 *     the bar at the bottom says how many and sends; the arrow cancels.
 * Android's own photo picker stays reachable from the header menu, and as
 * „Nur einzelne Fotos auswählen" on the pages that ask for access.
 * Android app only — the callers show it nowhere else.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { ImageIcon, Images, Loader2, Send, CloudUpload, ImagePlus, Settings as SettingsIcon } from 'lucide-react';
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from '@/app/components/AppHeader';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import Breadcrumb from '@/app/components/Breadcrumb';
import Button from '@/app/components/Button';
import { CloudFolderGalleryView, type GalleryFileItem } from '@/app/components/CloudFolderGalleryView';
import {
  listDeviceMedia, deviceMediaThumbnail, deviceMediaFile, openAppSettings,
  type DeviceMediaItem,
} from '@/app/lib/native/device-gallery-bridge';
import { readMediaItemBlob, type MediaAccessMode } from '@/app/lib/native/photo-backup-bridge';
import { ensureMediaPermission, getLastMediaAccessMode, MEDIA_ACCESS_CHANGED_EVENT } from '@/app/lib/native/media-permission';
import ReadingPlaceholder from '@/app/components/ReadingPlaceholder';
import { useReadPhase } from '@/app/hooks/use-read-phase';
import { placeholderCount, rememberedRows, rememberRows } from '@/app/lib/list-shape';
import LiveRegion from './LiveRegion';

export interface PhoneGalleryHeaderNav {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

interface CommonProps {
  nav: PhoneGalleryHeaderNav;
  onBack: () => void;
}

export type PhoneGalleryViewProps = CommonProps & (
  | {
      mode: 'browse';
      /** Crumb before „Auf diesem Handy" (the Wolke's name); tapping it goes back. */
      rootLabel: string;
      /** A tile's „In Chat senden" — and what Android's picker brought here. */
      onSendToChat: (load: () => Promise<File[]>, subtitle: string) => void;
      /** A tile's „In die Wolke legen". */
      onToCloud: (load: () => Promise<File[]>) => void;
    }
  | {
      mode: 'pick';
      /** The chosen files — the chat sends them as a normal attachment. */
      onSend: (files: File[]) => void;
    }
);

/** The gallery grid's own columns and gap (CloudFolderGalleryView), for its grey tiles. */
const GALLERY_GRID = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2';

/** How many tiles fill one visible height in that grid. */
function galleryFitting(): number {
  const w = typeof window === 'undefined' ? 360 : window.innerWidth;
  const h = typeof window === 'undefined' ? 640 : window.innerHeight;
  const cols = w >= 1024 ? 5 : w >= 768 ? 4 : w >= 640 ? 3 : 2;
  return Math.ceil(h / (w / cols)) * cols;
}

/** One page of the gallery per load. */
const PAGE = 60;

type Access = 'unknown' | MediaAccessMode;

export default function PhoneGalleryView(props: PhoneGalleryViewProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<DeviceMediaItem[]>([]);
  const [next, setNext] = useState<string>('');
  const [access, setAccess] = useState<Access>('unknown');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [sending, setSending] = useState(false);
  const loadingMore = useRef(false);
  const systemInputRef = useRef<HTMLInputElement>(null);

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const loadFirst = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const page = await listDeviceMedia('', PAGE);
      setItems(page.items);
      setNext(page.next);
      setAccess(page.mode);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadFirst(); }, [loadFirst]);

  // Back from Android's settings or its selection: the access may have changed.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') void loadFirst(); };
    const changed = () => void loadFirst();
    document.addEventListener('visibilitychange', again);
    window.addEventListener(MEDIA_ACCESS_CHANGED_EVENT, changed);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener(MEDIA_ACCESS_CHANGED_EVENT, changed);
    };
  }, [loadFirst]);

  const loadMore = useCallback(async () => {
    if (!next || loadingMore.current) return;
    loadingMore.current = true;
    try {
      const page = await listDeviceMedia(next, PAGE);
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...page.items.filter((p) => !seen.has(p.id))];
      });
      setNext(page.next);
    } catch {
      /* the next scroll tries again */
    } finally {
      loadingMore.current = false;
    }
  }, [next]);

  const askAccess = useCallback(async () => {
    await ensureMediaPermission();
    await loadFirst();
  }, [loadFirst]);

  const galleryItems = useMemo<GalleryFileItem[]>(() => items.map((i) => ({
    id: i.id,
    name: i.name || (i.kind === 'video' ? t('cloud.phoneGallery.unnamedVideo') : t('cloud.phoneGallery.unnamedPhoto')),
    mime: i.mime,
    createdAt: i.addedAt,
    sizeBytes: i.sizeBytes,
    contentKey: i.uri,
  })), [items, t]);

  const failedText = t('cloud.phoneGallery.previewFailed');
  const loadBlob = useCallback(async (g: GalleryFileItem): Promise<Blob> => {
    const item = byId.get(g.id);
    const blob = item ? await readMediaItemBlob(item.uri, item.mime) : null;
    if (!blob) throw new Error(failedText);
    return blob;
  }, [byId, failedText]);
  const loadPreview = useCallback(async (g: GalleryFileItem): Promise<string | null> => {
    const item = byId.get(g.id);
    return item ? deviceMediaThumbnail(item.uri, 256) : null;
  }, [byId]);
  const durationSecOf = useCallback((g: GalleryFileItem): number | null => {
    const item = byId.get(g.id);
    return item && item.durationMs > 0 ? item.durationMs / 1000 : null;
  }, [byId]);

  const filesOf = useCallback(async (ids: string[]): Promise<File[]> => {
    const out: File[] = [];
    for (const id of ids) {
      const item = byId.get(id);
      if (!item) continue;
      const file = await deviceMediaFile(item);
      if (file) out.push(file);
    }
    if (out.length === 0) throw new Error(failedText);
    return out;
  }, [byId, failedText]);

  const toggle = useCallback((g: GalleryFileItem) => {
    setSelected((prev) => {
      const nextSet = new Set(prev);
      if (nextSet.has(g.id)) nextSet.delete(g.id); else nextSet.add(g.id);
      return nextSet;
    });
  }, []);

  // Android's own photo picker: a hidden picture/video input — the app's
  // chrome client opens the system photo picker for it (4317b), never „Dateien".
  const openSystemPicker = useCallback(() => systemInputRef.current?.click(), []);
  const onSystemPicked = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    if (props.mode === 'pick') props.onSend(picked);
    else props.onSendToChat(async () => picked, picked.length === 1 ? picked[0].name : t('cloud.sendToChat.countItems', { count: picked.length }));
  }, [props, t]);

  const sendSelected = useCallback(async () => {
    if (props.mode !== 'pick' || selected.size === 0) return;
    setSending(true);
    try {
      const ids = galleryItems.filter((g) => selected.has(g.id)).map((g) => g.id);
      props.onSend(await filesOf(ids));
    } catch {
      setLoadError(true);
    } finally {
      setSending(false);
    }
  }, [props, selected, galleryItems, filesOf]);

  const remembered = getLastMediaAccessMode();
  const state: 'loading' | 'never' | 'denied' | 'empty' | 'list' =
    loading && items.length === 0 ? 'loading'
      : access === 'none' ? (remembered === 'none' ? 'denied' : 'never')
        : items.length === 0 ? 'empty' : 'list';

  const readPhase = useReadPhase(state === 'loading');
  useEffect(() => {
    if (!loading && !loadError && access !== 'none') rememberRows('phone-gallery', items.length);
  }, [loading, loadError, access, items.length]);
  const placeholderTiles = placeholderCount(rememberedRows('phone-gallery'), galleryFitting());

  const headerActions = [
    { id: 'system-picker', label: t('cloud.phoneGallery.systemPicker'), icon: Images, onClick: openSystemPicker },
    ...(access === 'partial'
      ? [{ id: 'pick-more', label: t('cloud.phoneGallery.pickMore'), icon: ImagePlus, onClick: () => void askAccess() }]
      : []),
  ];

  const title = t('cloud.phoneGallery.title');
  const pickTitle = t('chat.attach.photos');

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        onBack={props.onBack}
        {...props.nav}
        {...(props.mode === 'browse'
          ? {
              srTitle: `${props.rootLabel} / ${title}`,
              leadingContent: (
                <Breadcrumb
                  items={[{ id: 'root', label: props.rootLabel }, { id: 'phone', label: title }]}
                  onNavigate={(i) => { if (i === 0) props.onBack(); }}
                  ariaLabel={t('cloud.breadcrumbAria')}
                  currentAs="h1"
                  className="flex-1"
                />
              ),
            }
          : { title: pickTitle })}
        actions={headerActions}
      />
      <input
        ref={systemInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={onSystemPicked}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        {access === 'partial' && state === 'list' && (
          <div className="mb-3 rounded-lg bg-surface p-3 text-sm flex flex-wrap items-center gap-2">
            <span className="flex-1 min-w-[12rem] text-fg-muted">{t('cloud.phoneGallery.partialHint')}</span>
            <Button variant="secondary" size="sm" onClick={() => void askAccess()}>{t('cloud.phoneGallery.pickMore')}</Button>
          </div>
        )}

        {/* 4433ae (0.1.116): the phone's own photos are read — nothing for 150 ms, then grey tiles, after 10 s the notice. */}
        {/* live-region-ok: the placeholder enters grey and silent; its late notice comes later inside its own standing root (ReadingPlaceholder, 5969). */}
        {state === 'loading' && readPhase !== 'idle' && (
          <ReadingPlaceholder phase={readPhase} shape="tiles" count={placeholderTiles} gridClassName={GALLERY_GRID} />
        )}

        {(state === 'never' || state === 'denied') && (
          <div className="flex flex-col items-center justify-center py-12 text-center space-y-4">
            <div className="w-20 h-20 bg-surface rounded-full flex items-center justify-center text-icon-teal">
              <ImageIcon size={40} aria-hidden="true" />
            </div>
            <h2 className="text-xl font-semibold text-fg">
              {state === 'never' ? t('cloud.phoneGallery.askTitle') : t('cloud.phoneGallery.deniedTitle')}
            </h2>
            <p className="text-fg-muted max-w-xs text-sm leading-relaxed">
              {state === 'never' ? t('cloud.phoneGallery.askText') : t('cloud.phoneGallery.deniedText')}
            </p>
            {state === 'never' ? (
              <Button onClick={() => void askAccess()}>{t('cloud.phoneGallery.askButton')}</Button>
            ) : (
              <Button onClick={() => void openAppSettings()}>
                <SettingsIcon size={16} aria-hidden="true" />
                <span>{t('cloud.phoneGallery.openSettings')}</span>
              </Button>
            )}
            <Button variant="ghost" onClick={openSystemPicker}>{t('cloud.phoneGallery.singlePhotos')}</Button>
          </div>
        )}

        {state === 'empty' && (
          <p className="text-center text-fg-muted py-12 text-sm">{t('cloud.phoneGallery.empty')}</p>
        )}

        <LiveRegion tone="assertive">
          {loadError && state !== 'loading' && (
            <p className="text-sm text-danger py-2">{failedText}</p>
          )}
        </LiveRegion>

        {state === 'list' && (
          <CloudFolderGalleryView
            files={galleryItems}
            mode="gallery"
            loadBlob={loadBlob}
            loadPreview={loadPreview}
            durationSecOf={durationSecOf}
            onReachEnd={next ? () => void loadMore() : undefined}
            failedLabel={failedText}
            selection={props.mode === 'pick' ? { selected, onToggle: toggle } : undefined}
            renderTileMenu={props.mode === 'browse'
              ? (g) => {
                  const browse = props;
                  return (
                    <AppMenu
                      trigger={<AppMenuDotsButton label={t('cloud.entryMenu', { name: g.name })} />}
                      actions={[
                        { id: 'send', label: t('cloud.sendToChat.menu'), icon: Send, onClick: () => browse.onSendToChat(() => filesOf([g.id]), g.name) },
                        { id: 'cloud', label: t('cloud.sendToChat.toCloud'), icon: CloudUpload, onClick: () => browse.onToCloud(() => filesOf([g.id])) },
                      ]}
                    />
                  );
                }
              : undefined}
          />
        )}
      </div>

      {props.mode === 'pick' && (
        <div className="border-t border-line bg-background px-4 py-3 flex items-center gap-3">
          <span className="flex-1 text-sm text-fg-muted" aria-live="polite">
            {selected.size === 0 ? t('cloud.phoneGallery.pickHint') : t('cloud.phoneGallery.selectedCount', { count: selected.size })}
          </span>
          <Button onClick={() => void sendSelected()} disabled={selected.size === 0 || sending}>
            {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
            <span>{t('cloud.phoneGallery.send')}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
