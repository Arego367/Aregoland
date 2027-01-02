/**
 * 5729 — an open house-cloud view stays live.
 *
 * Two gaps let an open folder list stand still until it was left and opened
 * again (card 6, house cloud):
 *  - A change of a kind the view never listened to — a delete request
 *    („Adressat fragt Löschung an“), a version, a setting, a download — was
 *    stored and announced, but the view read nothing. Now the view hears every
 *    kind of the house index ({@link SPACE_INDEX_CHANGE_EVENTS}), so a kind
 *    added later is heard without touching the view.
 *  - Back on the network, a device asked the other members for their index
 *    only when the house cloud was opened. A folder another member kept and
 *    signed anew (10.16, a deletion made offline) waited for that. Now the open
 *    view asks again when the browser is back online (once at once, once after
 *    the line has had time to stand), when the house line comes open and when
 *    the page comes to the front — at most once per {@link ASK_GAP_MS}.
 *
 * 7092: the folder keys are asked for on the same occasions. A key is pushed only
 * once, when it is set; asked for on opening alone, a file set down while this
 * device was offline showed up without its key and could not be downloaded.
 *
 * What arrives is merged by the house sync, which fires the index events; the
 * reload then reads the local index. No server read.
 */
import { useEffect, useRef } from 'react';
import { SPACE_INDEX_CHANGE_EVENTS, requestSpaceCloudIndex } from '@/app/lib/space-cloud-index-sync';
import { requestSpaceCloudFolderKeys } from '@/app/lib/space-cloud-folder-key-sync';
import { onHouseLineOpen } from '@/app/lib/house-line';

/** Two asks closer than this are one (a reconnect fires several occasions). */
const ASK_GAP_MS = 10_000;
/** The second ask after `online`: the signaling line needs a moment to stand again. */
const ONLINE_SECOND_ASK_MS = 20_000;

export function useSpaceCloudLive(spaceId: string | null | undefined, reload: () => void | Promise<void>, canAsk: boolean): void {
  const reloadRef = useRef(reload);
  useEffect(() => { reloadRef.current = reload; }, [reload]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => { void reloadRef.current(); };
    for (const ev of SPACE_INDEX_CHANGE_EVENTS) window.addEventListener(ev, onChanged);
    return () => { for (const ev of SPACE_INDEX_CHANGE_EVENTS) window.removeEventListener(ev, onChanged); };
  }, []);

  useEffect(() => {
    if (!spaceId || !canAsk || typeof window === 'undefined') return;
    let lastAsk = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = (force = false) => {
      const now = Date.now();
      if (!force && now - lastAsk < ASK_GAP_MS) return;
      lastAsk = now;
      // 7168: the opening asked and woke whoever was away; these repeats wake nobody.
      // A member who comes back later opens the house line, and that asks again.
      try { requestSpaceCloudIndex(spaceId, { still: true }); } catch { /* offline again */ }
      void requestSpaceCloudFolderKeys(spaceId, [], { still: true }).catch(() => {});
      void reloadRef.current();
    };
    const onOnline = () => {
      ask(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; ask(true); }, ONLINE_SECOND_ASK_MS);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') ask(); };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const offLine = onHouseLineOpen((lineSpace) => { if (lineSpace === spaceId) ask(); });
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      offLine();
      if (timer) clearTimeout(timer);
    };
  }, [spaceId, canAsk]);
}
