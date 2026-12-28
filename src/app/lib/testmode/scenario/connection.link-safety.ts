import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { createLinkListBuilder, getLinkSafetyStatus, hostOfUrl, indexHasHost, isLinkListed, linkSafetyAgeDays, normalizeHost, parseHostLine } from '@/app/lib/link-safety-lists';

/**
 * 3825k: link safety (card 2 2.4.47; its core part is card 7's `links`, 3825)
 * on this device's core — the browser's URL parse handed to the core's host
 * rule, the list-line reader, a small table built, finished and asked, and the
 * device's own overview read. Everything stays on the device: the switch is
 * not touched, nothing is downloaded or sent, the table is this run's own.
 */
export default scenarioOf({
  id: 'connection.link-safety',
  texts: {
    title: 'Link-Prüfung: Adresse, Liste, Bestand',
    steps: {
      host: 'Adresse und Listen-Zeile werden zum richtigen Host',
      table: 'Eigene kleine Liste bauen und darin suchen',
      status: 'Bestand dieses Geräts lesen, eigener Host steht nicht drin',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce().toLowerCase();
    const bad = `boese-${nonce}.example`;
    const mal = `mal-${nonce}.example`;
    await ctx.step('host', async () => {
      const host = hostOfUrl(`https://WWW.${bad.toUpperCase()}:8443/pfad?x=1`);
      if (host !== bad) throw new Error(`the address reads as host ${JSON.stringify(host)}, not ${bad}`);
      if (hostOfUrl('mailto:jemand@example.org') !== null) throw new Error('a mail address gives a host');
      if (parseHostLine(`  WWW.${bad.toUpperCase()}  `) !== bad) throw new Error(`a list line reads as ${JSON.stringify(parseHostLine(`WWW.${bad}`))}`);
      for (const line of ['', '# Kopfzeile', '! Hinweis', 'localhost', `a b.example`]) {
        if (parseHostLine(line) !== null) throw new Error(`the line ${JSON.stringify(line)} counts as a host`);
      }
    });
    await ctx.step('table', async () => {
      const builder = createLinkListBuilder();
      const taken = builder.addLines([bad, '# Kopfzeile', `www.${mal}`, bad]);
      if (taken !== 3) throw new Error(`the builder took ${taken} of 3 host lines`);
      const index = builder.finish();
      if (index.count !== 2) throw new Error(`the table counts ${index.count} hosts, not 2`);
      if (!indexHasHost(index, normalizeHost(`www.${bad}`))) throw new Error(`${bad} is not found in the table`);
      if (!indexHasHost(index, normalizeHost(mal))) throw new Error(`${mal} is not found in the table`);
      if (indexHasHost(index, normalizeHost(`gut-${nonce}.example`))) throw new Error('a host not in the table is found');
    });
    await ctx.step('status', async () => {
      const status = getLinkSafetyStatus();
      const age = linkSafetyAgeDays();
      if (status.loaded !== (age !== null)) throw new Error(`the overview says loaded=${status.loaded}, the age reads ${age}`);
      if (age !== null && !(age >= 0)) throw new Error(`the lists are ${age} days old`);
      if (isLinkListed(`https://${bad}/`)) throw new Error(`the device's lists name the run's own host ${bad}`);
    });
  },
});
