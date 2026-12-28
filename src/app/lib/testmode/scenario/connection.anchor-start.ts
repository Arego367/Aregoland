import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { ensureEudiHashRegistered, EUDI_ANCHOR_CONFIRMED_KEY, getEudiHash } from '@/app/auth/identity';
import { readLocal } from '@/app/lib/local-store';

/**
 * 5600 (cards 2.7.10, 3.17): the start check of the account anchor. Once the
 * server confirmed this device's anchor, a run of app starts asks
 * `/eudi/recover` no more (diagnose #333: 13 starts in two minutes ran into the
 * per-anchor brake), and checks that overlap share one request. The requests
 * are counted from the page's own resource timing; nothing is written but the
 * device's own confirmation time.
 */
export default scenarioOf({
  id: 'connection.anchor-start',
  texts: {
    title: 'Konto-Anker beim Start nicht bei jedem Start abfragen',
    steps: {
      confirmed: 'Server bestätigt den Anker',
      quiet: 'Weitere Starts fragen nicht nach',
      shared: 'Gleichzeitige Prüfungen teilen eine Anfrage',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const hash = getEudiHash();
    if (!hash) {
      for (const s of ['confirmed', 'quiet', 'shared']) ctx.skip(s, 'dieses Gerät hat keinen Konto-Anker');
      return;
    }
    const countRecover = async (fn: () => Promise<unknown>): Promise<number | null> => {
      if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('resource')) return null;
      let seen = 0;
      const obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.name.includes('/eudi/recover')) seen++;
      });
      obs.observe({ type: 'resource', buffered: false });
      try {
        await fn();
        await new Promise((r) => setTimeout(r, 800));
        for (const e of obs.takeRecords()) if (e.name.includes('/eudi/recover')) seen++;
      } finally { obs.disconnect(); }
      return seen;
    };
    const measured = await ctx.step('confirmed', async () => {
      const asked = await countRecover(() => ensureEudiHashRegistered());
      const raw = readLocal(EUDI_ANCHOR_CONFIRMED_KEY) ?? '';
      const cut = raw.lastIndexOf('|');
      if (cut < 0 || raw.slice(0, cut) !== hash) throw new Error('der Server hat den Konto-Anker nicht bestätigt (keine Bestätigung zu diesem Anker gespeichert)');
      const age = Date.now() - Number(raw.slice(cut + 1));
      if (!(age >= 0 && age < 60_000)) throw new Error(`die gespeicherte Bestätigung ist nicht frisch (${Math.round(age / 1000)} s alt)`);
      return asked;
    });
    if (measured === null) {
      for (const s of ['quiet', 'shared']) ctx.skip(s, 'die Anfragen lassen sich auf diesem Gerät nicht zählen');
      return;
    }
    await ctx.step('quiet', async () => {
      const asked = await countRecover(async () => {
        for (let i = 0; i < 13; i++) await ensureEudiHashRegistered({ reuseRecent: true });
      });
      if (asked !== 0) throw new Error(`13 Starts nach der Bestätigung fragten den Server ${asked}× nach dem Anker`);
    });
    await ctx.step('shared', async () => {
      const asked = await countRecover(() => Promise.all([1, 2, 3].map(() => ensureEudiHashRegistered())));
      if (asked !== 1) throw new Error(`drei gleichzeitige Prüfungen schickten ${asked} Anfragen statt einer`);
    });
  },
});
