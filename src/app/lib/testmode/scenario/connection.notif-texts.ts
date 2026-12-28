import { NOTIF_TEXT_DEFAULTS, NOTIF_TEXT_TABLE, type NotifTextKey } from '@/app/lib/notif-text-table';
import { computeNotifTexts, mergeNotifTexts, notifTextMax } from '@/app/lib/notif-texts';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';

/**
 * 3202br (2.4.53): the texts the page hands the closed-app paths (service
 * worker, Android shell) — every row has its German, what the page would push
 * now passes the receivers' own guard word for word, and that guard keeps its
 * German for what it must not take. A text the guard refused would leave that
 * notification German without a word anywhere. 6785: `greek` — every text the
 * phone shows for the app (and the day widget's labels) is there in Greek.
 */
export default scenarioOf({
  id: 'connection.notif-texts',
  texts: {
    title: 'Benachrichtigungs-Texte bei geschlossener App',
    steps: {
      table: 'Jeder Text hat sein Deutsch',
      current: 'Texte der Sprache nimmt der Empfänger an',
      merge: 'Falsche Texte bleiben Deutsch',
      greek: 'Auf Griechisch steht kein deutsches Wort',
    },
  },
  async run(ctx) {
    const keys = Object.keys(NOTIF_TEXT_TABLE) as NotifTextKey[];
    await ctx.step('table', async () => {
      if (keys.length === 0) throw new Error('Tabelle leer');
      for (const k of keys) {
        const de = NOTIF_TEXT_DEFAULTS[k];
        if (!de?.trim()) throw new Error(`${k}: kein deutscher Text`);
        if (de.length > notifTextMax()) throw new Error(`${k}: deutscher Text länger als ${notifTextMax()}`);
      }
    });
    await ctx.step('current', async () => {
      const pushed = computeNotifTexts();
      const merged = mergeNotifTexts(pushed);
      const refused = (Object.keys(pushed) as NotifTextKey[]).filter((k) => merged[k] !== pushed[k]);
      if (refused.length) throw new Error(`Empfänger nähme nicht: ${refused.join(', ')} (Sprache ${i18n.language})`);
      if (i18n.language === 'de') {
        const missing = keys.filter((k) => !(k in pushed));
        if (missing.length) throw new Error(`auf Deutsch ohne Text: ${missing.join(', ')}`);
      }
    });
    await ctx.step('merge', async () => {
      const withArg = keys.find((k) => NOTIF_TEXT_DEFAULTS[k].includes('%1$s'));
      const plain = keys.find((k) => !NOTIF_TEXT_DEFAULTS[k].includes('%1$s'));
      if (!withArg || !plain) throw new Error('Tabelle ohne Text mit und ohne Platzhalter');
      const merged = mergeNotifTexts({
        [plain]: 'x'.repeat(notifTextMax() + 1),
        [withArg]: 'ohne Platzhalter',
        unknown_key: 'fremd',
      });
      if (merged[plain] !== NOTIF_TEXT_DEFAULTS[plain]) throw new Error('zu langer Text angenommen');
      if (merged[withArg] !== NOTIF_TEXT_DEFAULTS[withArg]) throw new Error('Text ohne %1$s angenommen');
      if ('unknown_key' in merged) throw new Error('unbekannter Schlüssel angenommen');
      const taken = mergeNotifTexts({ [plain]: 'Probe', [withArg]: 'Probe %1$s' });
      if (taken[plain] !== 'Probe' || taken[withArg] !== 'Probe %1$s') throw new Error('gültiger Text nicht angenommen');
    });
    await ctx.step('greek', async () => {
      const { checkPhoneWords } = await import('@/app/lib/testmode/phone-words-check');
      await checkPhoneWords(ctx.signal);
    });
  },
});
