import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { PRIVACY_VISIBILITY_KEY, VISIBILITY_FIELDS_SENT, loadPrivacyVisibility } from '@/app/lib/privacy-visibility';
import { SHARED_KEY as SHARED_PROFILES_KEY, buildMyProfileShare, getSharedContactProfile, saveSharedContactProfile } from '@/app/lib/shared-contact-profiles';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import type { LocalKey } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { CONTACT_CARD_SCENARIO_MS, loadContactCard } from '@/app/lib/testmode/scenario-shared';

/**
 * 6053 (cards 4.21, 4.22, 4.23, 2.4.7): the contact page's card „Über
 * <Vorname>" and what fills it. Own profile and visibility are made up on this
 * device for one synchronous turn and put back before anything else runs; the
 * shared profile is built, never sent. `build`: phone, e-mail and address go
 * by their own visibility row — a closed „Telefon, E-Mail, Fax" keeps phone and
 * e-mail back, the address still goes; a closed „Name, Spitzname, Status" still
 * carries them; fax and social links never. `receive`: what comes in is text,
 * trimmed and bounded. `rows`: the settings show the address and contact rows.
 * `card`: the page fills the card from the contact, marks only a field I
 * changed, and „Zurücksetzen" drops my entry.
 */
export default scenarioOf({
  id: 'connection.about-card',
  texts: {
    title: 'Karte „Über …“ auf der Kontakt-Seite',
    steps: {
      build: 'Telefon, E-Mail und Adresse gehen nur nach ihrer eigenen Sichtbarkeit',
      receive: 'Angaben vom Kontakt kommen nur als gekürzter Text an',
      rows: 'Einstellungen zeigen die Zeilen „Adressen“ und „Telefon, E-Mail, Fax“',
      card: 'Karte füllt sich vom Kontakt, eigene Angabe bleibt bis „Zurücksetzen“',
    },
  },
  timeoutMs: CONTACT_CARD_SCENARIO_MS,
  async run(ctx) {
    await whenCards();
    const { PROFILE_KEY: OWN_PROFILE_KEY } = await import('@/app/lib/own-profile-sync');
    const n = newNonce();
    const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const who = hex();
    /** Runs `fn` over made-up stores; the stored ones come back before anything else runs. */
    const over = <T,>(values: [LocalKey, string][], fn: () => T): T => {
      const before = values.map(([k]) => readLocal(k));
      try {
        for (const [k, v] of values) writeLocal(k, v);
        return fn();
      } finally {
        values.forEach(([k], i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
      }
    };
    const profile = JSON.stringify({
      firstName: 'Prüf', lastName: `Lauf ${n}`, nickname: 'Kari', status: '',
      contactEntries: [
        { type: 'fax', label: 'Arbeit', value: '+49 30 999' },
        { type: 'mobile', label: 'Privat', value: ' 0176 1111111 ' },
        { type: 'phone', label: 'Arbeit', value: '030 2222222' },
        { type: 'email', label: 'Privat', value: 'b@example.com' },
      ],
      addresses: [{ label: 'Zuhause', street: 'Teststraße', houseNumber: '12', zipCode: '12345', city: 'Berlin', country: 'Deutschland' }],
      socialLinks: [{ platform: 'instagram', username: 'kari' }],
    });
    const vis = (contact: string, personal = 'all') => JSON.stringify({ personal, address: 'all', contact, social: 'all' });
    const build = (v: string) => over([[OWN_PROFILE_KEY, profile], [PRIVACY_VISIBILITY_KEY, v]], () => {
      const read = loadPrivacyVisibility();
      return { read, share: buildMyProfileShare({ kind: 'new' }) };
    });
    const address = 'Teststraße 12, 12345 Berlin, Deutschland';
    await ctx.step('build', async () => {
      const open = build(vis('all'));
      if (open.read.contact !== 'all') throw new Error(`the made-up visibility reads contact „${open.read.contact}"`);
      const s = open.share;
      if (s.phone !== '0176 1111111') throw new Error(`the phone sent is „${String(s.phone)}", not the first phone/mobile entry`);
      if (s.email !== 'b@example.com') throw new Error(`the e-mail sent is „${String(s.email)}"`);
      if (s.address !== address) throw new Error(`the address sent is „${String(s.address)}"`);
      if ('socialLinks' in s || JSON.stringify(s).includes('+49 30 999')) throw new Error('fax or social links left the device');
      const closed = build(vis('none')).share;
      if (closed.phone !== undefined || closed.email !== undefined) throw new Error('phone or e-mail went although „Telefon, E-Mail, Fax" is „Niemand"');
      if (closed.address !== address) throw new Error('the address did not go although „Adressen" is open');
      const nameless = build(vis('all', 'none')).share;
      if (!nameless.withheld?.includes('personal') || nameless.displayName !== undefined) throw new Error('a closed „Name, Spitzname, Status" still carries the name');
      if (nameless.phone !== '0176 1111111' || nameless.address !== address) throw new Error('phone or address fell away with the name');
    });
    await ctx.step('receive', async () => {
      const id = `c6053${n}`;
      const got = over([[SHARED_PROFILES_KEY, readLocal(SHARED_PROFILES_KEY) ?? '{}']], () => {
        saveSharedContactProfile(id, { phone: '  0176 5  ', email: 42 as unknown as string, address: 'x'.repeat(500) }, new Date().toISOString());
        return getSharedContactProfile(id);
      });
      if (!got) throw new Error('the incoming profile was not kept');
      if (got.phone !== '0176 5') throw new Error(`the phone was kept as „${String(got.phone)}"`);
      if ('email' in got) throw new Error('a non-text e-mail was kept');
      if ((got.address ?? '').length !== 200) throw new Error(`an overlong address was kept with ${(got.address ?? '').length} characters`);
      // 6251k (P313, P58): a later share with phone, e-mail and name withheld
      // replaces the earlier one — nothing of what was closed stays stored here.
      const later = over([[SHARED_PROFILES_KEY, readLocal(SHARED_PROFILES_KEY) ?? '{}']], () => {
        const t0 = Date.now();
        saveSharedContactProfile(id, { displayName: 'Karin Test', firstName: 'Karin', phone: '0176 1111111', email: 'b@example.com', address }, new Date(t0).toISOString());
        saveSharedContactProfile(id, { address, withheld: ['personal', 'contact'] }, new Date(t0 + 1000).toISOString());
        return getSharedContactProfile(id);
      });
      if (!later) throw new Error('the later profile was not kept');
      if (later.phone !== undefined || later.email !== undefined) throw new Error('phone or e-mail stayed stored after the contact closed „Telefon, E-Mail, Fax"');
      if (later.displayName !== undefined || later.firstName !== undefined) throw new Error('the name stayed stored after the contact closed „Name, Spitzname, Status"');
      if (later.address !== address) throw new Error('the address fell away although it still came');
    });
    await ctx.step('rows', async () => {
      for (const f of ['personal', 'address', 'contact'] as const) if (!VISIBILITY_FIELDS_SENT.includes(f)) throw new Error(`the row „${f}" is not shown`);
      if (VISIBILITY_FIELDS_SENT.includes('social')) throw new Error('the social row shows though social links are never sent');
    });
    await ctx.step('card', async () => {
      const { ContactDetailModal } = await loadContactCard();
      const noop = () => {};
      const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
      const shared = JSON.stringify({ [who]: { firstName: 'Karin', displayName: 'Karin Test', nickname: 'Kari', phone: '0176 1111111', email: 'b@example.com', address, updatedAt: new Date().toISOString() } });
      /**
       * The card reads the contact's shared profile in an effect, which lands a
       * tick after the render — so the made-up store stays in place across
       * awaited ticks until the card shows the contact's values (6159: read at
       * once, it showed the page name and empty fields), and only then is it
       * read and the store given back.
       */
      const open = async (own: string) => {
        const updates: { phone?: string }[] = [];
        const { host, root, done } = probeRoot(ctx.signal, css);
        const keys: [LocalKey, string][] = [[SHARED_PROFILES_KEY, shared]];
        const before = keys.map(([k]) => readLocal(k));
        try {
          for (const [k, v] of keys) writeLocal(k, v);
          const el = () => createElement(ContactDetailModal, { contact: { id: who, name: 'Karin Test', type: 'individual' as const, categories: [], avatar: '', phone: own }, inFrame: true, onClose: noop, onUpdateContact: (c: { phone?: string }) => updates.push(c), onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop });
          flushSync(() => root.render(el()));
          const inputs = () => [...host.querySelectorAll<HTMLInputElement>('input')].map((i) => i.value);
          for (let i = 0; i < 40 && !inputs().includes('b@example.com'); i++) {
            await new Promise((r) => setTimeout(r, 25));
            flushSync(() => root.render(el()));
          }
          const text = host.textContent ?? '';
          const title = [...host.querySelectorAll('h3')].map((h) => (h.textContent ?? '').trim());
          const values = inputs();
          const reset = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('contactDetail.resetField'));
          if (reset) flushSync(() => reset.click());
          return { text, title, values, reset: !!reset, updates };
        } finally {
          keys.forEach(([k], i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
          done();
        }
      };
      const plain = await open('');
      if (!plain.title.includes(i18n.t('contactDetail.aboutTitle', { name: 'Karin' }))) throw new Error(`the card is called „${plain.title.join(' / ')}", not „Über Karin"`);
      if (!plain.text.includes(i18n.t('contactDetail.aboutIntro', { name: 'Karin' }))) throw new Error('the sentence at the top of the card is missing');
      for (const v of ['Kari', '0176 1111111', 'b@example.com', address]) if (!plain.values.includes(v)) throw new Error(`the card does not show the contact's „${v}"`);
      if (plain.text.includes(i18n.t('contactDetail.changedByYou')) || plain.reset) throw new Error('a field nobody changed is marked „von dir geändert"');
      const mine = await open('030 2222222');
      if (!mine.values.includes('030 2222222') || mine.values.includes('0176 1111111')) throw new Error('my own phone entry does not win over the contact\'s');
      if (!mine.text.includes(i18n.t('contactDetail.changedByYou')) || !mine.reset) throw new Error('my changed phone carries no „von dir geändert · Zurücksetzen"');
      if (mine.updates.at(-1)?.phone !== '') throw new Error('„Zurücksetzen" did not drop my own entry');
    });
  },
});
