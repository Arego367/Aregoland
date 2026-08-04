/**
 * Aregoland — Galerie-/Video-Galerie-View pro Wolke-Ordner (Card 10.6, Aufgabe 1228a).
 *
 * Wird sowohl von `CloudScreen.tsx` (Nutzer-Wolke) als auch `SpaceCloudTab.tsx`
 * (Haus-Wolke) gerendert. Eltern-Screen reicht eine bereits-normalisierte
 * Datei-Liste plus einen `loadBlob(item)`-Callback, der den entschlüsselten
 * Klartext-Blob liefert (Cache-/Cross-Owner-/MLS-Pfad lebt im Eltern-Screen).
 *
 * Lazy-Decrypt: Thumbnails werden erst geladen, wenn die Kachel sichtbar wird
 * (IntersectionObserver). Maximal 3 parallele Decrypt-Roundtrips, damit eine
 * frische Liste nicht alle 100 Dateien gleichzeitig durch Web-Crypto schiebt.
 *
 * Datums-Cluster: heute / gestern / letzte Woche / letzter Monat / älter.
 * Reihenfolge innerhalb eines Clusters: neueste zuerst.
 *
 * Klick auf Bild: Lightbox-Overlay (klein, schließbar). Klick auf Video:
 * Video-Modal mit nativen Controls. Eltern-Mehr-Menü pro Tile öffnet das
 * gewohnte Datei-Menü (Download, Lösch-Kennzeichen, etc.).
 *
 * EAA: aria-Labels pro Tile + Modal, Fokus-Ring, Tastatur-Pfad (Tab durch
 * Tiles, Enter öffnet, Esc schließt Modal), Touch-Ziele ≥ 44 px.
 *
 * Lightbox-Container über AppDialog/CenteredDialog (Welle 4b, 1358). Vorher
 * eigenes Overlay mit `bg-black/90` und manuellem Esc-Handler; jetzt
 * zentrale Tokens (Overlay `bg-black/70 backdrop-blur-sm`) — der eigentliche
 * Card-Hintergrund ist transparent, weil der Lightbox-Inhalt ein
 * Bild/Video frei vor dem Overlay zeigt.
 *
 * Alles, was hier AUF dem Bild bzw. auf dem durchsichtigen Lightbox-Grund
 * liegt, kommt aus „Aufschrift auf Medien" (0.1.27): Video-Länge, Play-Zeichen,
 * Schliessen-Knopf, Ladezeile, Fehler und Dateiname. Die Theme-Rollen greifen
 * dort nicht — `text-fg` ist im Hell-Modus dunkel und sass damit auf dem
 * schwarzen Schleier bzw. auf einem beliebigen Foto.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, FileText, Image as ImageIcon, Loader2, Play, Tag as TagIcon, X } from 'lucide-react';
import { CenteredDialog, DialogTitle } from '@/app/components/ui/AppDialog';
import MediaPreviewTile from '@/app/components/MediaPreviewTile';
import Badge from '@/app/components/Badge';
import { MediaLabel, MEDIA_SURFACE, MEDIA_SURFACE_HOVER } from '@/app/components/MediaOverlay';

export interface GalleryFileItem {
  id: string;
  name: string;
  mime: string;
  /** ISO-String oder Unix-Millisekunden. */
  createdAt?: string | number | null;
  /** 1253b: Schlagwörter pro Datei (Card 10.18). */
  tags?: string[];
}

export type GalleryMode = 'gallery' | 'video-gallery';

export interface CloudFolderGalleryViewProps {
  files: GalleryFileItem[];
  mode: GalleryMode;
  /** Lädt den entschlüsselten Blob — Eltern verantwortet Cache, Krypto, Provider-Chain. */
  loadBlob: (item: GalleryFileItem) => Promise<Blob>;
  /**
   * 851 Stufe 2: Liefert das kleine Spiegelbild (DataURL) einer Datei ODER `null`
   * (keins vorhanden). Ist es gesetzt und liefert eine Vorschau, zeigt die Kachel
   * das Spiegelbild und lädt das Vollbild NICHT — erst „Original laden" (Antippen)
   * holt es über `loadBlob`. Fehlt der Prop, lädt die Galerie wie bisher voll.
   */
  loadPreview?: (item: GalleryFileItem) => Promise<string | null>;
  /** Rechts-oben in jeder Tile — typisch das Mehr-Menü des Eltern-Screens. */
  renderTileMenu?: (item: GalleryFileItem) => React.ReactNode;
  /** Optional: vom Eltern bereitgestellte Aktion, ersetzt das interne Lightbox-Verhalten. */
  onTileActivate?: (item: GalleryFileItem) => void;
}

type ClusterKey = 'today' | 'yesterday' | 'last7' | 'last30' | 'older';

interface Cluster {
  key: ClusterKey;
  labelKey: string;
  files: GalleryFileItem[];
}

function asTimestamp(value: string | number | null | undefined): number {
  if (value == null) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : 0;
}

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function clusterFiles(files: GalleryFileItem[]): Cluster[] {
  const now = Date.now();
  const today0 = startOfDay(now);
  const yesterday0 = today0 - 24 * 60 * 60 * 1000;
  const week0 = today0 - 7 * 24 * 60 * 60 * 1000;
  const month0 = today0 - 30 * 24 * 60 * 60 * 1000;
  const buckets: Record<ClusterKey, GalleryFileItem[]> = {
    today: [], yesterday: [], last7: [], last30: [], older: [],
  };
  for (const f of files) {
    const t = asTimestamp(f.createdAt);
    if (t >= today0) buckets.today.push(f);
    else if (t >= yesterday0) buckets.yesterday.push(f);
    else if (t >= week0) buckets.last7.push(f);
    else if (t >= month0) buckets.last30.push(f);
    else buckets.older.push(f);
  }
  for (const k of Object.keys(buckets) as ClusterKey[]) {
    buckets[k].sort((a, b) => asTimestamp(b.createdAt) - asTimestamp(a.createdAt));
  }
  const order: Array<{ key: ClusterKey; labelKey: string }> = [
    { key: 'today',     labelKey: 'cloud.gallery.clusterToday' },
    { key: 'yesterday', labelKey: 'cloud.gallery.clusterYesterday' },
    { key: 'last7',     labelKey: 'cloud.gallery.clusterLastWeek' },
    { key: 'last30',    labelKey: 'cloud.gallery.clusterLastMonth' },
    { key: 'older',     labelKey: 'cloud.gallery.clusterOlder' },
  ];
  return order
    .map(({ key, labelKey }) => ({ key, labelKey, files: buckets[key] }))
    .filter((c) => c.files.length > 0);
}

function formatDurationSec(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return `${h}:${String(rm).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Globaler Semaphor: max. 3 parallele Decrypt-Roundtrips. */
class ConcurrencyGate {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      // Auf einen frei werdenden Slot warten. Der freigebende Aufruf reicht
      // uns den Slot direkt weiter (kein Zwischen-Decrement), damit ein
      // synchron eintreffender neuer Aufruf ihn nicht wegschnappt — sonst
      // könnte `active` kurzzeitig über `max` steigen (270b, Befund 3).
      await new Promise<void>((resolve) => { this.queue.push(resolve); });
    } else {
      this.active += 1;
    }
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      // Slot an den nächsten Wartenden übergeben (active bleibt gleich) oder,
      // wenn keiner wartet, freigeben.
      if (next) next();
      else this.active -= 1;
    }
  }
}
const decryptGate = new ConcurrencyGate(3);

interface TileState {
  /** Volloriginal (Object-URL), sobald geladen. */
  url: string | null;
  /** Kleines Spiegelbild (DataURL), solange nur die Vorschau da ist. */
  previewUrl: string | null;
  duration: number | null;
  loading: boolean;
  error: string | null;
}

const EMPTY_TILE: TileState = { url: null, previewUrl: null, duration: null, loading: false, error: null };

export function CloudFolderGalleryView({
  files,
  mode,
  loadBlob,
  loadPreview,
  renderTileMenu,
  onTileActivate,
}: CloudFolderGalleryViewProps) {
  const { t } = useTranslation();
  const clusters = useMemo(() => clusterFiles(files), [files]);
  const isVideoMode = mode === 'video-gallery';

  const [tileStates, setTileStates] = useState<Record<string, TileState>>({});
  const [lightbox, setLightbox] = useState<GalleryFileItem | null>(null);

  // Object-URLs am Leben halten und beim Verlassen sauber freigeben.
  const urlsRef = useRef<Map<string, string>>(new Map());
  useEffect(() => () => {
    for (const url of urlsRef.current.values()) URL.revokeObjectURL(url);
    urlsRef.current.clear();
  }, []);

  // Beim Ordner-Wechsel: gestreute Object-URLs aus alten Listen abräumen.
  useEffect(() => {
    const liveIds = new Set(files.map((f) => f.id));
    const map = urlsRef.current;
    for (const [id, url] of Array.from(map.entries())) {
      if (!liveIds.has(id)) {
        URL.revokeObjectURL(url);
        map.delete(id);
      }
    }
    setTileStates((prev) => {
      const next: Record<string, TileState> = {};
      for (const f of files) if (prev[f.id]) next[f.id] = prev[f.id];
      return next;
    });
  }, [files]);

  // Vollbild (Original) laden — für Lightbox und „Original laden".
  const loadFull = useCallback(async (item: GalleryFileItem) => {
    if (urlsRef.current.has(item.id)) return;
    setTileStates((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] ?? EMPTY_TILE), loading: true, error: null } }));
    try {
      const blob = await decryptGate.run(() => loadBlob(item));
      const url = URL.createObjectURL(blob);
      urlsRef.current.set(item.id, url);
      let duration: number | null = null;
      if (item.mime.startsWith('video/')) {
        duration = await readVideoDuration(url).catch(() => null);
      }
      setTileStates((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] ?? EMPTY_TILE), url, duration, loading: false, error: null } }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'thumbnail_failed';
      setTileStates((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] ?? EMPTY_TILE), loading: false, error: msg } }));
    }
  }, [loadBlob]);

  // Beim Sichtbarwerden: erst das billige Spiegelbild (851 Stufe 2). Gibt es eins,
  // bleibt das Vollbild ungeladen (nur Vorschau) — „Original laden" (Antippen) holt
  // es dann über loadFull. Ohne Spiegelbild fällt die Kachel auf den Vollbild-Weg
  // zurück (wie bisher; der Download erzeugt nebenbei ein Spiegelbild fürs nächste
  // Mal, siehe CloudScreen loadFileBlob).
  const triggerLoad = useCallback(async (item: GalleryFileItem) => {
    if (urlsRef.current.has(item.id)) return;
    if (loadPreview) {
      try {
        const preview = await loadPreview(item);
        if (preview) {
          setTileStates((prev) => {
            if (prev[item.id]?.url) return prev; // Vollbild kam inzwischen
            return { ...prev, [item.id]: { ...(prev[item.id] ?? EMPTY_TILE), previewUrl: preview, loading: false, error: null } };
          });
          return;
        }
      } catch {
        /* Vorschau best effort → Vollbild-Fallback unten */
      }
    }
    await loadFull(item);
  }, [loadPreview, loadFull]);

  const handleTileActivate = useCallback((item: GalleryFileItem) => {
    if (onTileActivate) {
      onTileActivate(item);
      return;
    }
    setLightbox(item);
    // „Original laden": die Lightbox erzwingt das Vollbild (nicht nur die Vorschau).
    if (!urlsRef.current.has(item.id)) void loadFull(item);
  }, [onTileActivate, loadFull]);

  return (
    <div className="space-y-4">
      {clusters.map((cluster) => (
        <section key={cluster.key} aria-label={t(cluster.labelKey)}>
          <h4 className="text-xs uppercase tracking-wider text-fg-muted mb-2 px-1">
            {t(cluster.labelKey)}
          </h4>
          <ul
            role="list"
            aria-label={t('cloud.gallery.gridAria', { cluster: t(cluster.labelKey) })}
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2"
          >
            {cluster.files.map((file) => (
              <GalleryTile
                key={file.id}
                file={file}
                state={tileStates[file.id] ?? EMPTY_TILE}
                isVideoMode={isVideoMode}
                onIntersect={() => void triggerLoad(file)}
                onActivate={() => handleTileActivate(file)}
                renderMenu={renderTileMenu}
              />
            ))}
          </ul>
        </section>
      ))}

      {lightbox && (
        <Lightbox
          file={lightbox}
          state={tileStates[lightbox.id] ?? EMPTY_TILE}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

interface GalleryTileProps {
  file: GalleryFileItem;
  state: TileState;
  isVideoMode: boolean;
  onIntersect: () => void;
  onActivate: () => void;
  renderMenu?: (item: GalleryFileItem) => React.ReactNode;
}

function GalleryTile({ file, state, isVideoMode, onIntersect, onActivate, renderMenu }: GalleryTileProps) {
  const { t } = useTranslation();
  const tileRef = useRef<HTMLLIElement | null>(null);

  // Lazy-Trigger: sobald die Tile in den Viewport rutscht, einmal laden.
  useEffect(() => {
    const el = tileRef.current;
    if (!el || state.url || state.previewUrl || state.loading) return;
    if (typeof IntersectionObserver === 'undefined') {
      onIntersect();
      return;
    }
    const obs = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          obs.disconnect();
          onIntersect();
          return;
        }
      }
    }, { rootMargin: '120px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, [onIntersect, state.url, state.previewUrl, state.loading]);

  const isImage = file.mime.startsWith('image/');
  const isVideo = file.mime.startsWith('video/');
  const showsPreviewOnly = !state.url && !!state.previewUrl;
  const labelType = showsPreviewOnly
    ? t('cloud.gallery.loadOriginalAria', { name: file.name })
    : isVideo
      ? t('cloud.gallery.openVideo', { name: file.name })
      : t('cloud.gallery.openImage', { name: file.name });

  return (
    <li ref={tileRef} className="relative group">
      <button
        type="button"
        onClick={onActivate}
        aria-label={labelType}
        className="w-full aspect-square bg-surface rounded-lg overflow-hidden flex items-center justify-center text-fg-muted hover:ring-2 hover:ring-icon-teal focus-visible:ring-2 focus-visible:ring-accent focus:outline-none transition-shadow"
      >
        {/* 851 Stufe 2: Spiegelbild bzw. Vollbild über den EINEN Baustein. */}
        {state.url || state.previewUrl ? (
          <MediaPreviewTile
            previewUrl={state.previewUrl}
            fullUrl={state.url}
            loading={state.loading}
            alt={file.name}
            isVideo={isVideo}
            loadLabel={t('cloud.gallery.loadOriginal')}
            className="w-full h-full"
          />
        ) : state.loading ? (
          <Loader2 size={28} className="animate-spin text-fg-muted" aria-hidden="true" />
        ) : isVideo ? (
          <Play size={28} aria-hidden="true" />
        ) : isImage ? (
          <ImageIcon size={28} aria-hidden="true" />
        ) : (
          <FileText size={28} aria-hidden="true" />
        )}
        {/* Video-Längen-Overlay (auch im Galerie-Modus, falls Video-Datei im
            Bilder-Ordner liegt). */}
        {isVideo && state.duration != null && state.duration > 0 && (
          <MediaLabel className="absolute bottom-1 end-1 text-[10px] font-medium">
            {formatDurationSec(state.duration)}
          </MediaLabel>
        )}
        {/* Im Video-Galerie-Modus: Play-Icon-Overlay über jedes Tile, auch
            mit geladenem Poster. Macht „Klick = Abspielen" sichtbar. Das
            Zeichen liegt auf dem Bild, also auf der Medien-Fläche (0.1.27) —
            eine Theme-Rolle wäre über einem beliebigen Video-Bild nicht
            verlässlich lesbar. */}
        {isVideoMode && isVideo && state.url && (
          <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <span className={`rounded-full p-3 backdrop-blur-sm ${MEDIA_SURFACE}`}>
              <Play size={28} />
            </span>
          </span>
        )}
      </button>
      <div className="mt-1 px-1 flex items-start justify-between gap-1">
        <p className="text-xs text-fg-muted truncate min-w-0 flex-1" title={file.name}>
          {file.name}
        </p>
        {renderMenu && (
          <div className="shrink-0 -mt-0.5">
            {renderMenu(file)}
          </div>
        )}
      </div>
      {/* 1253b: Tag-Chips unter dem Datei-Namen, gleiches Pattern wie List-View. */}
      {file.tags && file.tags.length > 0 && (
        <div
          className="mt-1 px-1 flex flex-wrap gap-1"
          aria-label={t('cloud.tags.listAria') as string}
        >
          {/* Schildchen (0.1.39), Ton cyan — die Kennfarbe der Wolke. Hier
              ohne Kreuz: die Kachel zeigt Schlagwörter nur an, geändert werden
              sie im Schlagwort-Blatt. */}
          {file.tags.map((tag) => (
            <Badge key={tag} tone="cyan" icon={TagIcon}>
              {tag}
            </Badge>
          ))}
        </div>
      )}
      {state.error && (
        <p className="text-[10px] text-danger px-1 truncate" title={state.error}>
          {state.error}
        </p>
      )}
    </li>
  );
}

interface LightboxProps {
  file: GalleryFileItem;
  state: TileState;
  onClose: () => void;
}

function Lightbox({ file, state, onClose }: LightboxProps) {
  const { t } = useTranslation();
  const isImage = file.mime.startsWith('image/');
  const isVideo = file.mime.startsWith('video/');

  return (
    <CenteredDialog
      open
      onClose={onClose}
      padding="none"
      ariaLabel={t('cloud.gallery.previewAria', { name: file.name })}
      className="!w-[95vw] !max-w-[95vw] !bg-transparent !border-0 !shadow-none"
    >
      <DialogTitle className="sr-only">{file.name}</DialogTitle>
      <div className="relative flex flex-col items-center justify-center p-4">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className={`absolute top-2 end-2 rounded-full p-2 backdrop-blur-sm ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center`}
        >
          <X size={20} aria-hidden="true" />
        </button>
        <div className="max-w-full max-h-[80vh] flex items-center justify-center">
          {state.loading && (
            <MediaLabel className="gap-2 text-sm">
              <Loader2 size={20} className="animate-spin" aria-hidden="true" />
              <span>{t('cloud.gallery.loadingPreview')}</span>
            </MediaLabel>
          )}
          {/* Fehler auf Medien: Symbol + Text tragen die Aussage, nicht die
              Farbe — Rot reisst über hellem Bild (0.1.27). */}
          {!state.loading && state.error && (
            <MediaLabel className="gap-2 text-sm">
              <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
              <span>{state.error}</span>
            </MediaLabel>
          )}
          {!state.loading && state.url && isImage && (
            <img
              src={state.url}
              alt={file.name}
              className="max-w-full max-h-[80vh] object-contain"
            />
          )}
          {!state.loading && state.url && isVideo && (
            <video
              src={state.url}
              controls
              autoPlay
              className="max-w-full max-h-[80vh]"
            />
          )}
        </div>
        <MediaLabel className="mt-3 max-w-full text-sm font-medium">
          <span className="min-w-0 truncate" title={file.name}>{file.name}</span>
        </MediaLabel>
      </div>
    </CenteredDialog>
  );
}

function readVideoDuration(url: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const cleanup = () => {
      v.removeAttribute('src');
      v.load();
    };
    v.onloadedmetadata = () => {
      const d = v.duration;
      cleanup();
      if (Number.isFinite(d) && d > 0) resolve(d);
      else reject(new Error('unknown_duration'));
    };
    v.onerror = () => {
      cleanup();
      reject(new Error('video_load_failed'));
    };
    v.src = url;
  });
}
