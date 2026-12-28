import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { entryMatches, registrableDomain } from '@/app/lib/passwords/domain-match';
import { rpIdAllowed } from '@/app/lib/passwords/webauthn';

/**
 * 4460aj (cards 13.7, 13.11): which vault entry belongs to a page or an app,
 * asked of this device's own core (card 13 part `domain`, 4460f) — the rule
 * 13.7 states for the autofill (the same list and cases as `AutofillMatch.kt`)
 * and the passkey site check of 13.11 (`rpIdAllowed`) built on it. Shared
 * hosts are one site per person, look-alikes and bare public suffixes get
 * nothing, an app only its own or the reversed domain. Read only: nothing is
 * stored, nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.vault-match',
  texts: {
    title: 'Tresor: passender Eintrag und Passkey-Seite',
    steps: {
      domain: 'Seite und Website gehören zur richtigen Adresse',
      match: 'Eintrag nur auf seiner Seite oder in seiner App',
      passkey: 'Passkey nur auf der eigenen Website',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('domain', async () => {
      for (const [host, want] of [['login.github.com', 'github.com'], ['x.alice.github.io', 'alice.github.io'], ['shop.example.co.uk', 'example.co.uk'], ['github.io', 'github.io']]) {
        const got = registrableDomain(host);
        if (got !== want) throw new Error(`${host} gehört zu „${got}“, erwartet „${want}“`);
      }
    });
    await ctx.step('match', async () => {
      const cases: [string, string | null, string, boolean][] = [
        ['github.com', 'login.github.com', 'com.android.chrome', true],
        ['github.com', 'github.com.evil.example', 'com.android.chrome', false],
        ['alice.github.io', 'mallory.github.io', 'com.android.chrome', false],
        ['sparkasse.de', null, 'de.sparkasse.app', true],
        ['sparkasse.de', null, 'com.fake.sparkasse', false],
      ];
      for (const [entry, page, app, want] of cases) {
        if (entryMatches(entry, page, app) !== want) throw new Error(`Eintrag ${entry} für ${page ?? app}: ${want ? 'nicht angeboten' : 'angeboten'}`);
      }
    });
    await ctx.step('passkey', async () => {
      const cases: [string, string, boolean][] = [
        ['github.com', 'login.github.com', true],
        ['co.uk', 'shop.example.co.uk', false],
        ['github.io', 'alice.github.io', false],
        ['github.com', 'github.com.evil.example', false],
      ];
      for (const [rp, host, want] of cases) {
        if (rpIdAllowed(rp, host) !== want) throw new Error(`Passkey von ${rp} auf ${host}: ${want ? 'verweigert' : 'erlaubt'}`);
      }
    });
  },
});
