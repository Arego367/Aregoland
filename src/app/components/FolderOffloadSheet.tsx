/**
 * Aregoland — Auslagern-Sheet pro Ordner (Aufgabe 577d, Card 10.20)
 *
 * Stellt für einen Top-Ordner den Auslagern-Filter ein: welche Datei-Arten in die
 * Wolke ausgelagert + bereinigt werden. Drei Vorlagen (Fotos/Videos/Dokumente)
 * plus eigene Datei-Endungen. WO ausgelagert wird, regelt die Provider-Kette des
 * Ordners (eigenes Menü „Anbieter") — hier nur WAS.
 *
 * Leerer Filter (keine Vorlage, keine Endung) → Auslagern für den Ordner aus
 * (onSave(null)). Der Bereinigen-Loop (cloud-offload-engine) läuft nur über
 * Ordner mit gesetztem Filter.
 */
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdaptiveSheet, DialogTitle, DialogClose } from '@/app/components/ui/AppDialog';
import { Plus, PackageOpen, X, Check } from 'lucide-react';
import {
  type OffloadFilter,
  type OffloadKind,
  OFFLOAD_KINDS,
  normalizeExtension,
} from '@/app/lib/cloud-offload';

const MAX_EXT_LENGTH = 16;
const MAX_EXTENSIONS = 32;

export interface FolderOffloadSheetProps {
  open: boolean;
  folderName: string;
  /** Bestehender Filter (oder null) — beim Öffnen in den Edit-State kopiert. */
  initialFilter: OffloadFilter | null;
  /** Hat der Ordner überhaupt schon einen Anbieter? Sonst Hinweis. */
  hasProvider: boolean;
  busy: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSave: (filter: OffloadFilter | null) => void;
}

export default function FolderOffloadSheet(props: FolderOffloadSheetProps): JSX.Element {
  const { t } = useTranslation();
  const { open, folderName, initialFilter, hasProvider, busy, errorMessage, onClose, onSave } = props;
  const inputId = useId();

  const [kinds, setKinds] = useState<OffloadKind[]>(() => [...(initialFilter?.kinds ?? [])]);
  const [extensions, setExtensions] = useState<string[]>(() => [...(initialFilter?.extensions ?? [])]);
  const [draft, setDraft] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setKinds([...(initialFilter?.kinds ?? [])]);
      setExtensions([...(initialFilter?.extensions ?? [])]);
      setDraft('');
      setLocalError(null);
    }
  }, [open, initialFilter]);

  const toggleKind = (k: OffloadKind): void => {
    setKinds((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
    setLocalError(null);
  };

  const addExtension = (): void => {
    const ext = normalizeExtension(draft);
    if (!ext) { setDraft(''); return; }
    if (ext.length > MAX_EXT_LENGTH) { setLocalError(t('cloud.offload.extTooLong') as string); return; }
    if (extensions.includes(ext)) { setDraft(''); return; }
    if (extensions.length >= MAX_EXTENSIONS) { setLocalError(t('cloud.offload.extTooMany') as string); return; }
    setExtensions([...extensions, ext]);
    setDraft('');
    setLocalError(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
      e.preventDefault();
      addExtension();
      return;
    }
    if (e.key === 'Backspace' && draft === '' && extensions.length > 0) {
      e.preventDefault();
      setExtensions(extensions.slice(0, -1));
      setLocalError(null);
    }
  };

  const removeExtension = (idx: number): void => {
    setExtensions(extensions.filter((_, i) => i !== idx));
    setLocalError(null);
  };

  const handleSave = (): void => {
    if (busy) return;
    const empty = kinds.length === 0 && extensions.length === 0;
    onSave(empty ? null : { kinds, extensions });
  };

  const kindLabel = (k: OffloadKind): string =>
    t(k === 'photos' ? 'cloud.offload.kindPhotos' : k === 'videos' ? 'cloud.offload.kindVideos' : 'cloud.offload.kindDocuments') as string;

  return (
    <AdaptiveSheet open={open} onClose={onClose} size="xl" ariaLabel={t('cloud.offload.title', { name: folderName }) as string}>
      <div className="flex items-start justify-between gap-4">
        <DialogTitle className="flex items-center gap-2 text-lg font-semibold">
          <PackageOpen className="h-5 w-5 text-icon-teal" aria-hidden="true" />
          {t('cloud.offload.title', { name: folderName })}
        </DialogTitle>
        <DialogClose asChild>
          <button
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-md text-fg-muted hover:bg-fg/10 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={t('cloud.offload.close') as string}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </DialogClose>
      </div>

      <p className="mt-2 text-sm text-fg-muted">{t('cloud.offload.intro')}</p>

      {!hasProvider && (
        <div role="note" className="mt-3 rounded-md border border-warning/30 bg-warning-soft p-3 text-sm text-warning">
          {t('cloud.offload.noProviderHint')}
        </div>
      )}

      {(errorMessage || localError) && (
        <div role="alert" className="mt-3 rounded-md border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          {errorMessage || localError}
        </div>
      )}

      {/* Vorlagen — Datei-Arten */}
      <div className="mt-4">
        <div className="text-sm font-medium text-fg">{t('cloud.offload.kindsLabel')}</div>
        <ul className="mt-2 flex flex-wrap gap-2" aria-label={t('cloud.offload.kindsLabel') as string}>
          {OFFLOAD_KINDS.map((k) => {
            const active = kinds.includes(k);
            return (
              <li key={k}>
                <button
                  type="button"
                  onClick={() => toggleKind(k)}
                  disabled={busy}
                  aria-pressed={active}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-icon-teal disabled:opacity-50 ${
                    active
                      ? 'border-icon-teal/30 bg-icon-teal-soft text-icon-teal'
                      : 'border-line bg-surface text-fg hover:bg-fg/10'
                  }`}
                >
                  {active && <Check className="h-4 w-4" aria-hidden="true" />}
                  {kindLabel(k)}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Eigene Datei-Endungen */}
      <div className="mt-4">
        <label htmlFor={inputId} className="block text-sm font-medium text-fg">
          {t('cloud.offload.extLabel')}
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            maxLength={MAX_EXT_LENGTH + 1}
            placeholder={t('cloud.offload.extPlaceholder') as string}
            className="min-h-[44px] flex-1 rounded-md border border-line bg-surface px-3 text-sm text-fg placeholder:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={t('cloud.offload.extLabel') as string}
          />
          <button
            type="button"
            onClick={addExtension}
            disabled={!draft.trim() || busy}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-md bg-icon-teal-solid px-3 text-sm font-medium text-white hover:bg-icon-teal-solid disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-icon-teal"
            aria-label={t('cloud.offload.extAdd') as string}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t('cloud.offload.extAdd')}</span>
          </button>
        </div>
        {extensions.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2" aria-label={t('cloud.offload.extListAria') as string}>
            {extensions.map((ext, idx) => (
              <li key={`${idx}-${ext}`}>
                <span className="inline-flex items-center gap-2 rounded-full border border-icon-teal/30 bg-icon-teal-soft py-1 ps-3 pe-1 text-sm text-icon-teal">
                  <span>.{ext}</span>
                  <button
                    type="button"
                    onClick={() => removeExtension(idx)}
                    disabled={busy}
                    className="flex h-7 w-7 items-center justify-center rounded-full text-icon-teal hover:bg-icon-teal-soft hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-icon-teal disabled:opacity-50"
                    aria-label={t('cloud.offload.extRemoveAria', { ext }) as string}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="min-h-[44px] rounded-md border border-line px-4 text-sm font-medium text-fg hover:bg-fg/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {t('cloud.offload.cancel')}
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={busy}
          className="min-h-[44px] rounded-md bg-icon-teal-solid px-4 text-sm font-semibold text-white hover:bg-icon-teal-solid disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-icon-teal"
        >
          {t('cloud.offload.save')}
        </button>
      </div>
    </AdaptiveSheet>
  );
}
