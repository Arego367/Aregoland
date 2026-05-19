/**
 * Aregoland — Datei-Tags-Sheet (Aufgabe 1253b, Card 10.18)
 *
 * Sheet zum Bearbeiten der freien Schlagwort-Liste pro Datei. Wird von
 * CloudScreen und SpaceCloudTab mit derselben Props-Schicht angesteuert.
 *
 * Tags sind freie Strings (kein vorgegebenes Vokabular). Server-seitig
 * werden sie normalisiert: trim, max 64 Zeichen pro Tag. Dedup macht das
 * Sheet client-seitig case-insensitiv (Server speichert Original-Case).
 *
 * Eingabe-Modus (1253b):
 * - Komma oder Enter im Eingabefeld → aktueller Draft wird als Chip
 *   übernommen.
 * - Backspace bei leerem Draft löscht den zuletzt angelegten Chip.
 * - Plus-Knopf übernimmt den Draft analog zum Enter.
 *
 * Beim Klick auf Speichern wird die Tag-Liste an den Parent übergeben;
 * der vergleicht gegen den Bestand und feuert Add/Remove-Requests (siehe
 * `setFileTags` / `setSpaceFileTags`).
 */
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import { Plus, Tag as TagIcon, X } from 'lucide-react';

const MAX_TAG_LENGTH = 64;
const MAX_TAGS_PER_FILE = 32;

export interface FileTagsSheetProps {
  open: boolean;
  fileName: string;
  /** Aktuelle Tag-Liste — wird beim Öffnen in den lokalen Edit-State kopiert. */
  initialTags: ReadonlyArray<string>;
  busy: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSave: (tags: string[]) => void;
}

function normalizeForCompare(t: string): string {
  return t.trim().toLowerCase();
}

export default function FileTagsSheet(props: FileTagsSheetProps): JSX.Element {
  const { t } = useTranslation();
  const { open, fileName, initialTags, busy, errorMessage, onClose, onSave } = props;
  const titleId = useId();
  const inputId = useId();

  const [tags, setTags] = useState<string[]>(() => [...initialTags]);
  const [draft, setDraft] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTags([...initialTags]);
      setDraft('');
      setLocalError(null);
    }
  }, [open, initialTags]);

  // Übernimmt einen einzelnen Tag-String. Wird sowohl vom Plus-Knopf als
  // auch vom Enter-/Komma-Handler aufgerufen. Liefert true bei Erfolg,
  // false wenn der Tag verworfen wurde (leer, zu lang, Duplikat, voll).
  const commitTag = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (trimmed.length > MAX_TAG_LENGTH) {
      setLocalError(t('cloud.tags.errorTooLong', { max: MAX_TAG_LENGTH }) as string);
      return false;
    }
    const knownLowerSet = new Set(tags.map(normalizeForCompare));
    if (knownLowerSet.has(normalizeForCompare(trimmed))) {
      setLocalError(t('cloud.tags.errorDuplicate') as string);
      return false;
    }
    if (tags.length >= MAX_TAGS_PER_FILE) {
      setLocalError(t('cloud.tags.errorTooMany', { max: MAX_TAGS_PER_FILE }) as string);
      return false;
    }
    setTags([...tags, trimmed]);
    setLocalError(null);
    return true;
  };

  // Plus-Knopf bzw. Enter: aktuellen Draft als Chip übernehmen.
  const addTag = (): void => {
    if (commitTag(draft)) setDraft('');
  };

  // Komma im Draft splittet sofort — alle nicht-leeren Segmente werden
  // einzeln durch `commitTag` geschickt, das letzte (oft leere) Stück
  // bleibt als neuer Draft stehen.
  const handleDraftChange = (raw: string): void => {
    setLocalError(null);
    if (!raw.includes(',')) {
      setDraft(raw);
      return;
    }
    const parts = raw.split(',');
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!part.trim()) continue;
      if (!commitTag(part)) {
        // Bei Fehler bleibt der Rest stehen, damit der Nutzer korrigieren kann.
        setDraft(parts.slice(i).join(','));
        return;
      }
    }
    setDraft(parts[parts.length - 1]);
  };

  // Backspace bei leerem Draft → letzten Chip löschen. Komfort-Pattern
  // bekannt aus Mail-Empfänger-Feldern, Github-Labels etc.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTag();
      return;
    }
    if (e.key === ',') {
      // Komma sofort als Trenner werten — `handleDraftChange` würde es
      // zwar auch sehen, aber so bleibt das Komma nie im Feld stehen.
      e.preventDefault();
      addTag();
      return;
    }
    if (e.key === 'Backspace' && draft === '' && tags.length > 0) {
      e.preventDefault();
      setTags(tags.slice(0, -1));
      setLocalError(null);
    }
  };

  const removeTag = (idx: number): void => {
    setTags(tags.filter((_, i) => i !== idx));
    setLocalError(null);
  };

  const handleSave = (): void => {
    if (busy) return;
    onSave(tags);
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 motion-safe:animate-in motion-safe:fade-in" />
        <Dialog.Content
          className="fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-zinc-900 p-6 text-white shadow-2xl ring-1 ring-white/10 motion-safe:animate-in motion-safe:slide-in-from-bottom motion-safe:duration-200 sm:inset-x-auto sm:left-1/2 sm:bottom-auto sm:top-1/2 sm:max-w-xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
          aria-labelledby={titleId}
        >
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title id={titleId} className="flex items-center gap-2 text-lg font-semibold">
              <TagIcon className="h-5 w-5 text-teal-400" aria-hidden="true" />
              {t('cloud.tags.title', { name: fileName })}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                className="flex h-11 w-11 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label={t('cloud.tags.close')}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <p className="mt-2 text-sm text-white/70">{t('cloud.tags.intro')}</p>

          {(errorMessage || localError) && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
            >
              {errorMessage || localError}
            </div>
          )}

          <div className="mt-4">
            <label htmlFor={inputId} className="block text-sm font-medium text-white/90">
              {t('cloud.tags.addLabel')}
            </label>
            <div className="mt-2 flex gap-2">
              <input
                id={inputId}
                type="text"
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                onKeyDown={handleKeyDown}
                maxLength={MAX_TAG_LENGTH}
                placeholder={t('cloud.tags.placeholder') as string}
                className="min-h-[44px] flex-1 rounded-md border border-white/15 bg-zinc-800 px-3 text-sm text-white placeholder:text-white/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label={t('cloud.tags.addLabel') as string}
              />
              <button
                type="button"
                onClick={addTag}
                disabled={!draft.trim() || busy}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-md bg-teal-600 px-3 text-sm font-medium text-white hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                aria-label={t('cloud.tags.add') as string}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t('cloud.tags.add')}</span>
              </button>
            </div>
          </div>

          <div className="mt-4">
            <div className="text-sm font-medium text-white/90">
              {t('cloud.tags.currentLabel', { count: tags.length })}
            </div>
            {tags.length === 0 ? (
              <p className="mt-2 text-sm text-white/50">{t('cloud.tags.empty')}</p>
            ) : (
              <ul
                className="mt-2 flex flex-wrap gap-2"
                aria-label={t('cloud.tags.listAria') as string}
              >
                {tags.map((tag, idx) => (
                  <li key={`${idx}-${tag}`}>
                    <span className="inline-flex items-center gap-2 rounded-full border border-teal-500/30 bg-teal-500/10 py-1 pl-3 pr-1 text-sm text-teal-100">
                      <span>{tag}</span>
                      <button
                        type="button"
                        onClick={() => removeTag(idx)}
                        disabled={busy}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-teal-100/80 hover:bg-teal-500/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
                        aria-label={t('cloud.tags.removeAria', { tag }) as string}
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
            <Dialog.Close asChild>
              <button
                type="button"
                disabled={busy}
                className="min-h-[44px] rounded-md border border-white/15 px-4 text-sm font-medium text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
              >
                {t('cloud.tags.cancel')}
              </button>
            </Dialog.Close>
            <button
              type="button"
              onClick={handleSave}
              disabled={busy}
              className="min-h-[44px] rounded-md bg-teal-600 px-4 text-sm font-medium text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? t('cloud.tags.saving') : t('cloud.tags.save')}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
