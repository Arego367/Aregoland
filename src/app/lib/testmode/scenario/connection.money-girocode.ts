import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { buildEpcPayload, isOwnDonationIban, parseEpcPayload } from '@/app/lib/epc-code';
import { DONATION_IBAN, DONATION_RECIPIENT } from '@/app/lib/donation';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 3730d (card 9, 9.3/9.4): the Geld area's transfer code, which runs in the
 * core's cards module since 3730 — the own donation code is built to the exact
 * eleven EPC lines, reads back as our own account, a foreign code (instant
 * transfer, CRLF, an amount) reads as foreign, and a text that is no code
 * reads as none. Nothing is sent, nothing stored.
 */
export default scenarioOf({
  id: 'connection.money-girocode',
  texts: {
    title: 'Geld: Überweisungs-Code',
    steps: {
      build: 'Spenden-Code mit den elf Zeilen',
      own: 'Eigener Code wird als unser Konto erkannt',
      foreign: 'Fremder Code wird gelesen, nicht als unserer',
      none: 'Kein Code bleibt kein Code',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    // Card 9 lives in the core's cards module (card 0.134.5).
    await whenCards();
    const purpose = i18n.t('money.purposeValue');
    const code = buildEpcPayload(DONATION_RECIPIENT, DONATION_IBAN, purpose);
    await ctx.step('build', async () => {
      const want = ['BCD', '002', '1', 'SCT', '', DONATION_RECIPIENT, DONATION_IBAN.replace(/\s+/g, ''), '', '', '', purpose].join('\n');
      if (code !== want) throw new Error(`donation code: ${JSON.stringify(code)}`);
    });
    await ctx.step('own', async () => {
      const t = parseEpcPayload(code);
      if (!t || t.iban !== DONATION_IBAN.replace(/\s+/g, '') || t.recipient !== DONATION_RECIPIENT || t.purpose !== purpose) throw new Error(`read back: ${JSON.stringify(t)}`);
      if (!isOwnDonationIban(t.iban, DONATION_IBAN)) throw new Error('own donation code not recognised as ours');
    });
    await ctx.step('foreign', async () => {
      const foreign = ['bcd', '002', '1', ' inst ', 'COBADEFFXXX', ' Erika Mustermann ', 'de89 3704 0044 0532 0130 00', 'EUR12.34', '', '', 'Miete', 'Notiz'].join('\r\n');
      const t = parseEpcPayload(foreign);
      if (!t || t.iban !== 'DE89370400440532013000' || t.recipient !== 'Erika Mustermann' || t.amount !== 'EUR12.34' || t.bic !== 'COBADEFFXXX' || t.purpose !== 'Miete') throw new Error(`foreign code: ${JSON.stringify(t)}`);
      if (isOwnDonationIban(t.iban, DONATION_IBAN)) throw new Error('a foreign account counted as ours');
    });
    await ctx.step('none', async () => {
      for (const raw of ['Einkaufsliste: Brot, Milch', code.replace('SCT', 'XYZ'), code.split('\n').slice(0, 10).join('\n')]) {
        const t = parseEpcPayload(raw);
        if (t !== null) throw new Error(`no code read as one: ${JSON.stringify(raw)} → ${JSON.stringify(t)}`);
      }
    });
  },
});
