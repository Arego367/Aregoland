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
 *   - Sub d: custom-s3, generisches WebDAV, SFTP.
 *
 * Komponente ist „dumm" — sie kennt nur Provider-Identifier und Configs als
 * opaque Objekte. Provider-spezifische Setup-Dialoge bauen Sub c/d.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';

export interface ProviderChainEntry {
  position: number;
  provider: string;
  config: Record<string, unknown>;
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
}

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

export function ProviderChainSheet({
  open,
  folderName,
  chain,
  acceptedProviders,
  busy,
  errorMessage,
  onClose,
  onSave,
}: ProviderChainSheetProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<ProviderChainEntry[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const labelId = useId();

  // Beim Öffnen Chain kopieren — der Nutzer bearbeitet eine lokale Version.
  useEffect(() => {
    if (open && chain) {
      setEntries(chain.map((e) => ({ ...e })));
      setAddOpen(false);
    }
  }, [open, chain]);

  const move = useCallback((from: number, to: number) => {
    setEntries((prev) => {
      if (to < 0 || to >= prev.length) return prev;
      const next = prev.slice();
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      // Position-Index neu vergeben.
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
    setEntries((prev) => prev.concat([{
      position: prev.length,
      provider,
      config: {},
    }]));
    setAddOpen(false);
  }, []);

  const handleSave = useCallback(() => {
    if (entries.length === 0) return;
    onSave(entries);
  }, [entries, onSave]);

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
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
        <Dialog.Content
          aria-labelledby={labelId}
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3 mb-2">
            <Dialog.Title id={labelId} className="text-lg font-bold text-white">
              {t('cloud.providers.title')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                aria-label={t('common.close')}
                className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-gray-400 mb-4">
            {t('cloud.providers.descriptionFor', { folder: folderName })}
          </Dialog.Description>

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
            {entries.map((entry, idx) => (
              <li
                key={`${entry.provider}-${idx}`}
                draggable
                onDragStart={onDragStart(idx)}
                onDragOver={onDragOver}
                onDrop={onDrop(idx)}
                className="flex items-center gap-2 bg-gray-900 border border-gray-700 rounded-lg p-2"
              >
                <span aria-hidden="true" className="text-gray-500 text-sm tabular-nums px-1">{idx + 1}.</span>
                <span className="flex-1 text-white truncate">{providerDisplayName(entry.provider)}</span>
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
              </li>
            ))}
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
                    className="text-left px-3 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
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
            <Dialog.Close asChild>
              <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                {t('common.cancel')}
              </button>
            </Dialog.Close>
            <button
              type="button"
              onClick={handleSave}
              disabled={entries.length === 0 || busy}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            >
              {busy ? t('cloud.providers.saving') : t('common.save')}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
