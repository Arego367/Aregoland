/**
 * 7093 — an open view of the own cloud stays live.
 *
 * The own cloud's index announces every change (the core, `cards/cloud/index.rs`,
 * fires the kind's event), whoever wrote it: a house file laid into the member's
 * cloud, the photo backup, a linked device's entry. The open views never
 * listened to it — only to the separate „file added/removed" message of a linked
 * device — so an arrived file showed after leaving and reopening the folder.
 *
 * Every view that lists folders, files or accounts of the own cloud hears the
 * index here and reads it again. The reread is the caller's QUIET one: no
 * loading sign, no error taken away, the marked row kept. A sync brings many
 * records in one go, so changes within {@link GATHER_MS} are one reread.
 * The house cloud's trash and „Verschieben" hear the house index the same way
 * (its open folder: `use-space-cloud-live`).
 */
import { useEffect, useRef } from 'react';
import { CLOUD_INDEX_LIST_EVENTS } from '@/app/lib/cloud-index-sync';

const GATHER_MS = 100;

/** `events` must be a constant list (it is the effect's dependency). */
export function useCloudIndexLive(reread: () => void | Promise<void>, events: readonly string[] = CLOUD_INDEX_LIST_EVENTS): void {
  const rereadRef = useRef(reread);
  useEffect(() => { rereadRef.current = reread; }, [reread]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onChanged = () => {
      timer ??= setTimeout(() => { timer = null; void rereadRef.current(); }, GATHER_MS);
    };
    for (const ev of events) window.addEventListener(ev, onChanged);
    return () => {
      for (const ev of events) window.removeEventListener(ev, onChanged);
      if (timer) clearTimeout(timer);
    };
  }, [events]);
}
