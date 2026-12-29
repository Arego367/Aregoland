import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { serverHttpBase } from '@/app/lib/server-base';
import i18n, { knowsLanguage } from '@/i18n/i18n';
import { loadLocale, loadLocaleFromBundle } from '@/i18n/locale-loader';
import { fetchUntilAnswered } from '@/app/lib/testmode/scenario-shared';

/**
 * 3482 (card 2.3.7): the privacy policy, both versions. In the app: the
 * device's own language carries every privacy paragraph German has (what P17
 * checks by hand in one language). Public: the page of this device's server
 * world carries the §11 paragraphs word for word as German says them — the
 * two copies are kept by hand (2.3.7), and a paragraph like „Schreib uns“
 * (S11P4f, 3482b) that reached only one of them is the drift this catches.
 * Read as `datenschutz.html` from the test world's own origin (dev), so no
 * CORS is needed; the root domains' clean `/datenschutz` answers with an open
 * CORS header too (nginx, as /public-root).
 *
 * 3801: the page comes in some 50 ms; one that hangs names itself together
 * with a plain health GET, so a red tells a page fault from a device whose
 * whole HTTP line stood still. 3917: a hung ask is asked again, as the root
 * reads are — the iPhone's line stood still for one ask on 26.10 and was
 * green on the next loop.
 */
export const PRIVACY_PAGE_KEYS = ['officialPrivacyS11P4', 'officialPrivacyS11P4c', 'officialPrivacyS11P4f', 'officialPrivacyS11P4g', 'officialPrivacyS11P4h'] as const;

export default scenarioOf({
  id: 'connection.privacy-page',
  texts: {
    title: 'Datenschutzerklärung in App und Seite',
    steps: {
      app: 'Alle Absätze in der Gerätesprache',
      page: 'Öffentliche Seite holen',
      wording: '§ 11 wortgleich auf der Seite',
    },
  },
  // 3917: three asks of the page, the pauses and the stall probe.
  timeoutMs: 45_000,
  async run(ctx) {
    const de = await ctx.step('app', async () => {
      const deSpaces = ((await loadLocaleFromBundle('de')).spaces ?? {}) as Record<string, unknown>;
      const keys = Object.keys(deSpaces).filter((k) => k.startsWith('officialPrivacy'));
      const lang = knowsLanguage(i18n.language) ? i18n.language : 'de';
      const own = lang === 'de' ? deSpaces : (((await loadLocale(lang)).data.spaces ?? {}) as Record<string, unknown>);
      const missing = keys.filter((k) => typeof own[k] !== 'string' || !(own[k] as string).trim());
      if (missing.length) throw new Error(`${lang} lacks ${missing.join(', ')}`);
      return deSpaces;
    });
    const html = await ctx.step('page', async () => {
      // 3483: the file, not the clean path — `/datenschutz` is an nginx line of
      // the root domains only; app. and dev. serve the page as datenschutz.html
      // (dev answered 404 on every test device).
      const res = await fetchUntilAnswered(`${serverHttpBase()}/datenschutz.html`, 'datenschutz.html', { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.text()).replace(/\s+/g, ' ');
    });
    await ctx.step('wording', async () => {
      const off = PRIVACY_PAGE_KEYS.filter((k) => typeof de[k] !== 'string' || !html.includes(de[k] as string));
      if (off.length) throw new Error(`the page does not carry ${off.join(', ')} word for word`);
    });
  },
});
