import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { healAskOutcome, isContactRequestPending, memberIdentityKey } from '@/app/lib/contact-pairing';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';
import { judgePairing, noteAskedContact, PAIRING_OFFERS_KEY } from '@/app/lib/pairing-offers';
import { clearTombstone, markTombstone } from '@/app/lib/device-sync-tombstones';
import { loadIdentity } from '@/app/auth/identity';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6513: the house member row's „Kontaktanfrage gesendet" stays after a
 * reload (4.29). The row asks `isContactRequestPending`, which reads the
 * stored asked note (and a running outbox job) — what a reloaded page reads.
 * A made-up target on this device's own core, the asked-note store put back
 * in the same turn; nothing is sent. The note says only my own act (4.30):
 * the page's ask does not count for a profile, an ask older than the
 * evidence time (8 days) is gone and „Einfügen" comes back.
 * 6795: and what the row calls sent can leave — a member without a device
 * proof still gives the key the request is sealed to, from its bundle.
 * 6853: my own ask is no yes of the person asked — a heal ask that meets it
 * stores nobody, or one side alone would have the contact (4.28).
 * And a note from before refusals were told (6660w) does not lock the button,
 * the request may never have arrived; an answer to it still connects.
 * 7075: an ask from before the contact was removed is over (the deletion note
 * says when, a sister device's too); one made after the removal reads „sent".
 */
export default scenarioOf({
  id: 'connection.sent-request-stays',
  texts: {
    title: 'Gesendete Kontaktanfrage bleibt nach Neuladen sichtbar',
    steps: {
      none: 'Ohne Anfrage steht „Einfügen“',
      asked: 'Eine gesendete Anfrage zeigt „Kontaktanfrage gesendet“, auch aus dem Speicher gelesen',
      profile: 'Die Anfrage eines anderen Profils zählt nicht für die Seite',
      aged: 'Nach 8 Tagen steht wieder „Einfügen“',
      key: 'Die Anfrage an ein Mitglied ohne Geräteliste findet dessen Schlüssel',
      counter: 'Die Gegenanfrage macht keinen einseitigen Kontakt',
      older: 'Nach einer Anfrage aus der Zeit vor der ehrlichen Absage kann man erneut anfragen',
      removed: 'Nach „Kontakt entfernen“ steht wieder „Einfügen“, eine neue Anfrage zählt',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('no identity on this device');
    const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const over = <T,>(fn: () => T): T => {
      const before = readLocal(PAIRING_OFFERS_KEY);
      try {
        return fn();
      } finally {
        if (before === null) dropLocal(PAIRING_OFFERS_KEY); else writeLocal(PAIRING_OFFERS_KEY, before);
      }
    };
    await ctx.step('none', async () => {
      if (isContactRequestPending(me, hex())) throw new Error('a person never asked reads „sent"');
    });
    await ctx.step('asked', async () => {
      const target = hex();
      const read = over(() => { noteAskedContact(target); return isContactRequestPending(me, target); });
      if (!read) throw new Error('a stored ask does not read „sent" — the row would show „Einfügen" again after a reload');
      if (isContactRequestPending(me, target)) throw new Error('the made-up ask stayed in the store');
    });
    await ctx.step('profile', async () => {
      const target = hex();
      const read = over(() => { noteAskedContact(target, Date.now(), hex()); return isContactRequestPending(me, target); });
      if (read) throw new Error('an ask made by another identity reads „sent" for the page');
    });
    await ctx.step('aged', async () => {
      const target = hex();
      const read = over(() => { noteAskedContact(target, Date.now() - 9 * 24 * 60 * 60 * 1000); return isContactRequestPending(me, target); });
      if (read) throw new Error('an ask older than 8 days still reads „sent"');
    });
    await ctx.step('key', async () => {
      const key = memberIdentityKey({ signalBundle: { publicKeyJwk: me.publicKeyJwk, bundle: {} as never } });
      if (!key || !(await isKeySelfCertifying(me.deviceId, key))) throw new Error('a member without a device proof gives no key — the request would wait in the outbox while the row says „sent"');
      if (memberIdentityKey({}) !== null) throw new Error('a member without any key gives one');
    });
    await ctx.step('counter', async () => {
      const target = hex();
      // `judgePairing` asks the core before its first await, so the note may go again at once.
      const evidence = await over(() => { noteAskedContact(target); return judgePairing(target, me.deviceId, null); });
      if (evidence !== 'asked') throw new Error(`my own ask reads as „${evidence}" — the case is not set up`);
      const met = healAskOutcome(false, evidence);
      if (met !== 'drop') throw new Error(`a heal ask that meets my own ask does „${met}" — a contact on this side only`);
      const held = healAskOutcome(true, evidence);
      if (held !== 'answer') throw new Error(`a heal ask from a contact I hold does „${held}" — a one-sided pair stays`);
      const code = healAskOutcome(false, 'code');
      if (code !== 'connect') throw new Error(`a heal ask with the proof of my code does „${code}"`);
    });
    await ctx.step('older', async () => {
      const target = hex();
      const { read, evidence } = over(() => {
        writeLocal(PAIRING_OFFERS_KEY, JSON.stringify({ issued: [], redeemed: [], asked: [{ target, at: Date.now() }] }));
        return { read: isContactRequestPending(me, target), evidence: judgePairing(target, me.deviceId, null) };
      });
      if (read) throw new Error('an ask noted before refusals were told reads „sent" — the person cannot ask again');
      if (await evidence !== 'asked') throw new Error(`the answer to such an ask counts as „${await evidence}" — it would connect nobody`);
    });
    await ctx.step('removed', async () => {
      const target = hex();
      const now = Date.now();
      try {
        const read = over(() => {
          noteAskedContact(target, now - 2_000);
          const open = isContactRequestPending(me, target);
          markTombstone('contact', target, now - 1_000);
          const after = isContactRequestPending(me, target);
          noteAskedContact(target, now);
          return { open, after, anew: isContactRequestPending(me, target) };
        });
        if (!read.open) throw new Error('an unanswered ask does not read „sent"');
        if (read.after) throw new Error('an ask from before the contact was removed still reads „sent" — the person cannot be asked again');
        if (!read.anew) throw new Error('an ask made after the removal does not read „sent"');
      } finally {
        clearTombstone('contact', target);
      }
    });
  },
});
