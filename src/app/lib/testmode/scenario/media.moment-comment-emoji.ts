import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 4118: the smiley button of the moment comment line opens the chat's emoji
 * picker — the lazily loaded module has to load on this device, and the
 * button and the line need their words. Nothing is written.
 * 4462: the chunk load names itself after EMOJI_PICKER_WAIT_MS together with
 * a plain health GET — a Safari whose line to the server stood still only
 * said „timed out after 15000 ms".
 */
const EMOJI_PICKER_WAIT_MS = 10_000;

export default scenarioOf({
  id: 'media.moment-comment-emoji',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('picker', async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void httpProbe(VIRTUAL_SERVER, 3_000).then((probe) => reject(new Error(`der Emoji-Picker lud nicht (${EMOJI_PICKER_WAIT_MS / 1000} s gewartet); ${probe}`)));
        }, EMOJI_PICKER_WAIT_MS);
      });
      let picker: typeof import('@/app/components/EmojiPicker');
      try {
        picker = await Promise.race([import('@/app/components/EmojiPicker'), late]);
      } finally {
        clearTimeout(timer);
      }
      if (typeof picker.default !== 'function') throw new Error('the emoji picker did not load');
    });
    await ctx.step('words', async () => {
      for (const key of ['chat.emoji.insert', 'kreis.commentPlaceholder', 'kreis.commentSend']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
