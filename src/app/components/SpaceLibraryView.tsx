/**
 * Aregoland — die Bibliothek (Card 6.96, Aufgabe 1081c).
 *
 * Das Regal: alle gebundenen Inhalte, für die MEIN Konto eine Berechtigung des
 * Hauses hält — über alle Häuser hinweg, nach Haus gruppiert. Aras' Bild:
 * „Lade ich meine App anderswo auf dem neuen Gerät, installiere ich es dort."
 *
 * WAS DER KNOPF TUT UND WAS NICHT. Er heißt „Öffnen", nicht „Spielen". Ein
 * gebundener Inhalt bleibt in der App (**S16**) — ihn dem Betriebssystem zum
 * Starten zu übergeben hieße, ihn genau dorthin zu geben, wo er nie hinsoll.
 * Bild, Ton, Film und Text zeigt die App selbst; alles andere sagt ehrlich, dass
 * sie es nicht kann, statt einen Knopf hinzustellen, hinter dem nichts passiert
 * (**S7**). Der Weg zum Klartext ist derselbe wie im Download-Bereich
 * (`space-download-open.ts`) — es gibt nur diesen einen.
 *
 * DREI ZUSTÄNDE, die eine Zeile haben kann, und alle drei stehen sichtbar dran
 * (**S6**):
 *  - **Auf diesem Gerät** — der Geheimtext liegt hier, es geht ohne Netz.
 *  - **Noch nicht geladen** — beim ersten Öffnen wird er aus dem Haus geholt.
 *  - **Angaben kommen noch** — die Berechtigung ist da, der Datensatz des Hauses
 *    noch nicht. Genau der Zustand kurz nach einem Geräte-Wechsel; ihn zu
 *    verschweigen sähe aus, als wäre der Inhalt weg.
 *  Dazu **abgelaufen**, wenn das Haus eine Frist gesetzt hatte.
 *
 * Bausteine ausschließlich aus `0 App Module.md` (**P3**): Button, Badge,
 * NoticeBox, AppMenu, FullScreenDialog (über den Betrachter). EAA: aria-Label an
 * jedem Bedien-Element, 44-px-Tap-Ziele, dekorative Symbole `aria-hidden`.
 * Texte nur `de`.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import {
  Eye, Loader2, Library, Smartphone, CloudDownload, Clock, HelpCircle,
  HardDriveDownload,
} from 'lucide-react';
import Button from '@/app/components/Button';
import Badge from '@/app/components/Badge';
import NoticeBox from '@/app/components/NoticeBox';
import LiveRegion from '@/app/components/LiveRegion';
import AppMenu, { AppMenuDotsButton, type AppMenuAction } from './AppMenu';
import BoundDownloadViewer from '@/app/components/BoundDownloadViewer';
import { APP_LOCK_STATE_EVENT, isAppLockedNow } from '@/app/auth/app-lock';
import {
  listLibraryItems, refreshLibrary, type LibraryItem,
} from '@/app/lib/space-library';
import {
  openBoundDownload, AppLockedError, NoEntitlementError, BoundContentUnreachableError,
  ContentTooLargeError,
  type OpenBoundContent,
} from '@/app/lib/space-download-open';
import {
  dropVaultEntry, VAULT_CHANGED_EVENT,
} from '@/app/lib/space-download-vault';
import { ENTITLEMENTS_CHANGED_EVENT } from '@/app/lib/space-download-entitlements';
import { storageMayBeEvicted } from '@/app/lib/storage-persist';

const DOWNLOADS_CHANGED = 'aregoland-space-index-downloads-changed';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function SpaceLibraryView() {
  const { t } = useTranslation();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ content: OpenBoundContent; title: string } | null>(null);
  const [version, setVersion] = useState(0);

  // Beim Öffnen einmal bei allen Häusern nachfragen — Berechtigungen UND die
  // Angaben zu den Einträgen. Das ist der Griff hinter „neues Gerät, Bibliothek
  // ist wieder da": auf einem frischen Gerät holt erst diese Anfrage das Regal
  // zurück.
  useEffect(() => { refreshLibrary(); }, []);

  useEffect(() => {
    let alive = true;
    void listLibraryItems()
      .then((list) => { if (alive) setItems(list); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [version]);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(ENTITLEMENTS_CHANGED_EVENT, bump);
    window.addEventListener(DOWNLOADS_CHANGED, bump);
    window.addEventListener(VAULT_CHANGED_EVENT, bump);
    return () => {
      window.removeEventListener(ENTITLEMENTS_CHANGED_EVENT, bump);
      window.removeEventListener(DOWNLOADS_CHANGED, bump);
      window.removeEventListener(VAULT_CHANGED_EVENT, bump);
    };
  }, []);

  // Der Klartext hängt an einer Objekt-Adresse: zurück, sobald der Betrachter
  // zugeht oder das Regal verlassen wird.
  useEffect(() => () => { viewing?.content.release(); }, [viewing]);

  // Geht die App zu, nimmt `space-download-open` die Adresse zurück — dann muss
  // auch das Fenster weg, sonst stünde nach dem Entsperren eine leere Hülle da.
  useEffect(() => {
    const onLockState = () => { if (isAppLockedNow()) setViewing(null); };
    window.addEventListener(APP_LOCK_STATE_EVENT, onLockState);
    return () => window.removeEventListener(APP_LOCK_STATE_EVENT, onLockState);
  }, []);

  const explain = useCallback((err: unknown): string => {
    if (err instanceof AppLockedError) return t('spaceLibrary.errAppLocked');
    if (err instanceof NoEntitlementError) return t('spaceLibrary.errNoEntitlement');
    if (err instanceof ContentTooLargeError) {
      return t('spaceLibrary.errTooLarge', {
        size: formatBytes(err.sizeBytes), limit: formatBytes(err.limitBytes),
      });
    }
    if (err instanceof BoundContentUnreachableError) {
      // Geräumt ist etwas anderes als nie da gewesen (1215c).
      return err.wasEvicted ? t('spaceLibrary.errEvicted') : t('spaceLibrary.errUnreachable');
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'space_download_hash_mismatch') return t('spaceLibrary.errHashMismatch');
    return t('spaceLibrary.errGeneric');
  }, [t]);

  const handleOpen = useCallback(async (item: LibraryItem) => {
    if (!item.entry) return;
    setBusy(item.entryId);
    setError(null);
    try {
      const content = await openBoundDownload(item.entry);
      setViewing({ content, title: item.entry.title });
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(null);
    }
  }, [explain]);

  const handleDropFromDevice = useCallback(async (item: LibraryItem) => {
    setBusy(item.entryId);
    setError(null);
    try {
      await dropVaultEntry(item.spaceId, item.entryId);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(null);
    }
  }, [explain]);

  /** Nach Haus gruppiert — die Reihenfolge der Häuser folgt dem neuesten Zugang. */
  const groups = useMemo(() => {
    const out: { spaceId: string; spaceName: string; items: LibraryItem[] }[] = [];
    for (const item of items ?? []) {
      const hit = out.find((g) => g.spaceId === item.spaceId);
      if (hit) hit.items.push(item);
      else out.push({ spaceId: item.spaceId, spaceName: item.spaceName, items: [item] });
    }
    return out;
  }, [items]);

  const menuFor = useCallback((item: LibraryItem): AppMenuAction[] => {
    if (!item.onDevice) return [];
    return [{
      id: 'drop-local',
      label: t('spaceLibrary.dropFromDevice'),
      icon: HardDriveDownload,
      onClick: () => void handleDropFromDevice(item),
    }];
  }, [t, handleDropFromDevice]);

  if (items === null) {
    return (
      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="flex items-center justify-center gap-2 text-sm text-fg-muted py-10">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {t('spaceLibrary.loading')}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-3">
      <div className="space-y-3">
        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
        <LiveRegion tone="assertive">
          {error && <NoticeBox tone="danger">{error}</NoticeBox>}
        </LiveRegion>

        {items.length === 0 && (
          <div className="text-center py-10 text-fg-muted">
            <Library size={24} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
            <p className="text-sm font-medium text-fg">{t('spaceLibrary.emptyTitle')}</p>
            <p className="text-xs mt-1 max-w-sm mx-auto leading-relaxed">
              {t('spaceLibrary.emptyDesc')}
            </p>
          </div>
        )}

        {/* Was der Schutz hält und wo er aufhört — hier, wo der Mensch seine
            Inhalte sieht, nicht in einer Hilfe-Seite (**S7**). */}
        {items.length > 0 && (
          <>
            <NoticeBox tone="info">{t('spaceLibrary.intro')}</NoticeBox>
            <NoticeBox tone="info">{t('spaceLibrary.protectionNote')}</NoticeBox>
          </>
        )}

        {groups.map((group) => (
          <div key={group.spaceId} className="space-y-2">
            <h3 className="text-xs font-semibold text-fg-muted px-1">
              {group.spaceName || t('spaceLibrary.unknownSpace')}
            </h3>

            {group.items.map((item) => {
              const actions = menuFor(item);
              const known = item.entry != null;
              return (
                <div
                  key={`${item.spaceId}/${item.entryId}`}
                  className="p-3 bg-surface rounded-xl border border-line"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-fg truncate">
                          {known ? item.entry!.title : t('spaceLibrary.pendingTitle')}
                        </span>
                        {known && item.entry!.version && (
                          <Badge tone="neutral">{item.entry!.version}</Badge>
                        )}
                      </div>

                      {known && item.entry!.description && (
                        <p className="text-xs text-fg-muted mt-0.5">{item.entry!.description}</p>
                      )}

                      {known && (
                        <div className="text-xs text-fg-muted mt-1 truncate">
                          {item.entry!.fileName} · {formatBytes(item.entry!.sizeBytes)}
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                        {!known && (
                          <Badge tone="neutral" icon={HelpCircle}>
                            {t('spaceLibrary.pendingBadge')}
                          </Badge>
                        )}
                        {known && (
                          <Badge
                            tone="neutral"
                            icon={item.onDevice ? Smartphone : CloudDownload}
                          >
                            {item.onDevice
                              ? t('spaceLibrary.onDeviceBadge')
                              : t('spaceLibrary.notYetBadge')}
                          </Badge>
                        )}
                        {item.expired && (
                          <Badge tone="warning" icon={Clock}>
                            {t('spaceLibrary.expiredBadge')}
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {/* `icon` statt `sm`: ein Knopf, der NUR ein Symbol trägt,
                          misst mit `sm` 40 px breit (44 hoch, aber `px-3` um ein
                          16-px-Symbol) und reißt damit das Antipp-Ziel (**R5**).
                          `icon` ist der runde 44 × 44 (0.1.7). */}
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => void handleOpen(item)}
                        disabled={!known || item.expired || busy === item.entryId}
                        aria-label={t('spaceLibrary.openAria', {
                          title: known ? item.entry!.title : t('spaceLibrary.pendingTitle'),
                        })}
                      >
                        {busy === item.entryId
                          ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                          : <Eye size={16} aria-hidden="true" />}
                      </Button>
                      {actions.length > 0 && (
                        <AppMenu
                          actions={actions}
                          trigger={
                            <AppMenuDotsButton
                              aria-label={t('spaceLibrary.menuAria', {
                                title: known ? item.entry!.title : t('spaceLibrary.pendingTitle'),
                              })}
                            />
                          }
                        />
                      )}
                    </div>
                  </div>

                  {!known && (
                    <p className="text-xs text-fg-muted mt-2">{t('spaceLibrary.pendingHint')}</p>
                  )}
                  {item.expired && (
                    <p className="text-xs text-fg-muted mt-2">{t('spaceLibrary.expiredHint')}</p>
                  )}
                </div>
              );
            })}
          </div>
        ))}

        {items.length > 0 && (
          <p className="text-xs text-fg-muted px-1 pt-1 leading-relaxed">
            {t('spaceLibrary.deviceNote')}
          </p>
        )}

        {/* „Auf diesem Gerät" verspricht mehr, als wir halten können, solange
            der Browser die Dauerhaft-Zusage nicht gegeben hat — dann steht die
            Wahrheit dazu (**S7**, **S15**). Nur wenn wirklich etwas hier liegt. */}
        {items.some((i) => i.onDevice) && storageMayBeEvicted() && (
          <p className="text-xs text-fg-muted px-1 leading-relaxed">
            {t('spaceLibrary.mayEvictNote')}
          </p>
        )}
      </div>

      <BoundDownloadViewer
        content={viewing?.content ?? null}
        title={viewing?.title ?? ''}
        onClose={() => setViewing(null)}
      />
    </div>
  );
}
