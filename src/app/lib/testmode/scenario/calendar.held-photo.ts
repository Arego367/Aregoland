import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 7128 (card 4 4.81, card 5 5.39): what comes while a shared task still waits
 * for „Annehmen" (held-photo-check.ts). `photo` — its photo is taken in and
 * stands on the task right after the yes, no other photo is; `list` — the same
 * on an entry of a waiting list; `answers` — another member's „done" counts
 * right after the yes; `declined` — with a no the photo goes; `foreign` — a
 * share under the id of a group or of a house task's photos takes none of
 * theirs with it, withdrawn or declined; `full` — the eleventh waiting share of
 * one person is kept by its sender, not lost.
 * Made-up people, nothing is sent, all of it goes again.
 */
export default scenarioOf({
  id: 'calendar.held-photo',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const check = new (await import('@/app/lib/testmode/held-photo-check')).HeldPhotoCheck(newNonce());
    const step = (name: string, run: () => Promise<void>) => ctx.step(name, async () => { if (!isChildLocked()) await run(); });
    try {
      await step('photo', () => check.photo());
      await step('list', () => check.list());
      await step('answers', () => check.answers());
      await step('declined', () => check.declined());
      await step('foreign', () => check.foreign());
      await step('full', () => check.full());
    } finally {
      await check.clean();
    }
  },
});
