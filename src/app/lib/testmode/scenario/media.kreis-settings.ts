import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { getTransferPriority } from '@/app/lib/transfer-gate';
import { loadOriginalAlways, loadTakeTags, loadKeepSmallDefault, loadGiveTags, loadSendPlaceDefault } from '@/app/lib/moment-media-receive';
import { loadMomentKeepRule, MOMENT_KEEP_AGES, MOMENT_KEEP_FREE_GB, MOMENT_KEEP_GROUP_CHOICES } from '@/app/lib/moment-keep';
import { loadOnThisDayOn, loadOnThisDayHidden } from '@/app/lib/moment-on-this-day';
import { loadMomentsHidden } from '@/app/lib/moment-hidden';
import { isChildAccount } from '@/app/lib/child-lock';

/**
 * 4949k (cards 11.8, 11.9): Einstellungen › Kreis as read on this device —
 * nothing is switched, so a real device keeps its own choices. `keep`: the
 * stored rule reads, and its mode is what the page's two switches show
 * (space = space/both, age = age/both; both off = all); `receive`, `sharing`:
 * the switches read, and a child never has „Ort mitschicken" on (3444);
 * `transfer`: the Kreis Vorrang is one of the three; `on-this-day`,
 * `hidden`: the switch and both lists read in their form; `words`: the
 * group heads and rows of Fassung 2 have their text, the dropped sentences
 * are gone.
 */
export default scenarioOf({
  id: 'media.kreis-settings',
  texts: {
    title: 'Kreis-Einstellungen lesen',
    steps: {
      keep: 'Momente aufbewahren als zwei Schalter',
      receive: 'Empfangen: Original und Stichwörter',
      sharing: 'Teilen: Bleibt klein, Ort, Stichwörter',
      transfer: 'Vorrang des Kreises beim Übertragen',
      'on-this-day': 'An diesem Tag und Nie mehr zeigen',
      hidden: 'Ausgeblendete Personen und Zeiträume',
      words: 'Texte der Gruppen',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('keep', async () => {
      const rule = loadMomentKeepRule();
      if (!['all', 'space', 'age', 'both'].includes(rule.mode)) throw new Error(`the mode reads ${rule.mode}`);
      const space = rule.mode === 'space' || rule.mode === 'both';
      const age = rule.mode === 'age' || rule.mode === 'both';
      const back = space && age ? 'both' : space ? 'space' : age ? 'age' : 'all';
      if (back !== rule.mode) throw new Error(`the two switches give ${back}, the rule says ${rule.mode}`);
      if (!(MOMENT_KEEP_FREE_GB as readonly number[]).includes(rule.freeGb)) throw new Error(`the free space reads ${rule.freeGb}`);
      if (!(MOMENT_KEEP_AGES as readonly string[]).includes(rule.age)) throw new Error(`the age reads ${rule.age}`);
      for (const [id, v] of Object.entries(rule.groups)) {
        if (!(MOMENT_KEEP_GROUP_CHOICES as readonly string[]).includes(v)) throw new Error(`group ${id} reads ${v}`);
      }
    });
    await ctx.step('receive', async () => {
      if (typeof loadOriginalAlways() !== 'boolean') throw new Error('„Original immer holen" does not read');
      if (typeof loadTakeTags() !== 'boolean') throw new Error('„Stichwörter von anderen annehmen" does not read');
    });
    await ctx.step('sharing', async () => {
      if (typeof loadKeepSmallDefault() !== 'boolean') throw new Error('„Bleibt klein" does not read');
      if (typeof loadGiveTags() !== 'boolean') throw new Error('„Meine Stichwörter mitgeben" does not read');
      const place = loadSendPlaceDefault();
      if (typeof place !== 'boolean') throw new Error('„Ort mitschicken" does not read');
      if (isChildAccount() && place) throw new Error('a child has „Ort mitschicken" on');
    });
    await ctx.step('transfer', async () => {
      const kreis = getTransferPriority('kreis');
      if (!['sofort', 'normal', 'hintergrund'].includes(kreis)) throw new Error(`the Kreis priority reads ${kreis}`);
    });
    await ctx.step('on-this-day', async () => {
      if (typeof loadOnThisDayOn() !== 'boolean') throw new Error('„An diesem Tag zeigen" does not read');
      const never = loadOnThisDayHidden();
      if (!Array.isArray(never)) throw new Error('„Nie mehr zeigen" is no list');
      const odd = never.filter((h) => !['moment', 'album', 'day'].includes(h.kind));
      if (odd.length) throw new Error(`${odd.length} entries of „Nie mehr zeigen" have no kind the page shows`);
    });
    await ctx.step('hidden', async () => {
      const list = loadMomentsHidden();
      if (!Array.isArray(list.people) || !Array.isArray(list.periods)) throw new Error('„Ausgeblendet" does not read');
      const bad = list.periods.filter((p) => !/^\d{4}-\d{2}-\d{2}$/.test(p.from) || !/^\d{4}-\d{2}-\d{2}$/.test(p.to));
      if (bad.length) throw new Error(`${bad.length} hidden periods have no date form`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'kreis.settings.keepTitle', 'kreis.settings.keepSpaceSwitch', 'kreis.settings.keepAgeSwitch',
        'kreis.settings.keepNoCloud', 'kreis.settings.groupReceive', 'kreis.settings.takeTags',
        'kreis.settings.sharingTitle', 'kreis.settings.giveTags', 'kreis.settings.groupTransfer',
        'kreis.settings.transferRow', 'kreis.settings.onThisDayTitle', 'kreis.settings.nothing',
        'kreis.settings.hiddenTitle', 'kreis.settings.hiddenPeriodAdd',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      for (const gone of ['kreis.settings.keepWithCloud', 'kreis.settings.hiddenHint', 'kreis.settings.tagsBothOff']) {
        if (i18n.exists(gone)) throw new Error(`the dropped text ${gone} is still there`);
      }
    });
  },
});
