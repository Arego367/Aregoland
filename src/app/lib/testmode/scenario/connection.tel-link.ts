import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { telHref } from '@/app/lib/tel-href';
import ContactPhone from '@/app/components/ContactPhone';
import EmergencyContactCard from '@/app/components/EmergencyContactCard';
import type { EmergencyContact } from '@/app/data/emergencyContacts';

/**
 * 6188: a phone field links as `tel:` only when a dialable number is left
 * (`telHref`, at least three digits). The public page's „Kontakt" line (6.102)
 * and the emergency contacts (2.3.4) render through it: a field like
 * „a@b.de, c@d.de" stands as plain text, never as an empty `tel:` link.
 * Pure: nothing of the person's is read or written; the probe stands off-screen.
 */
export default scenarioOf({
  id: 'connection.tel-link',
  texts: {
    title: 'Telefon wird nur mit Nummer zum Link',
    steps: {
      rule: 'Nur ein Feld mit mindestens drei Ziffern wird zum Anruf-Link',
      page: 'Telefon ohne Nummer steht auf der Haus-Seite als Text',
      emergency: 'Notfall-Anlaufstelle wählt nur echte Nummern',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { root, host, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;');
    const draw = (el: ReturnType<typeof createElement>) => flushSync(() => root.render(el));
    try {
      await ctx.step('rule', async () => {
        const cases: [string, string | null][] = [
          ['a@b.de, c@d.de', null],
          ['ab 9 Uhr', null],
          ['', null],
          ['112', 'tel:112'],
          ['05661 / 91 44 08', 'tel:05661914408'],
          ['+49 5661 91 44 08', 'tel:+495661914408'],
        ];
        for (const [raw, want] of cases) {
          const got = telHref(raw);
          if (got !== want) throw new Error(`„${raw}" gibt ${got ?? 'keinen Link'} statt ${want ?? 'keinen Link'}`);
        }
      });
      await ctx.step('page', async () => {
        draw(createElement(ContactPhone, { phone: 'a@b.de, c@d.de', linkClassName: 'underline' }));
        if (host.querySelector('a')) throw new Error('ein Telefon ohne Nummer steht als Link auf der Seite');
        if (!(host.textContent ?? '').includes('a@b.de, c@d.de')) throw new Error('der Text des Feldes fehlt');
        draw(createElement(ContactPhone, { phone: '05661 / 91 44 08', linkClassName: 'underline' }));
        const a = host.querySelector('a');
        if (a?.getAttribute('href') !== 'tel:05661914408') throw new Error(`die Nummer verlinkt auf ${a?.getAttribute('href') ?? 'nichts'}`);
      });
      await ctx.step('emergency', async () => {
        draw(createElement(EmergencyContactCard, {
          contact: { id: 'probe', name: 'Probe', descriptionKey: 'help.emergencyIntro', phone: '116 111', altPhones: ['kein Anschluss'] } satisfies EmergencyContact,
        }));
        const hrefs = [...host.querySelectorAll('a')].map((x) => x.getAttribute('href'));
        if (!hrefs.includes('tel:116111')) throw new Error('die Hauptnummer ist kein tel:-Link');
        if (hrefs.some((h) => h === 'tel:' || (h?.startsWith('tel:') && h !== 'tel:116111'))) throw new Error(`ein Feld ohne Nummer wählt: ${hrefs.join(', ')}`);
      });
    } finally {
      done();
    }
  },
});
