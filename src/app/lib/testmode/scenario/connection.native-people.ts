import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadContacts } from '@/app/auth/contacts';
import { deviceFacts, namesAsk, resolvePeerLabel } from '@/app/lib/app-helpers';
import { loadIdentity } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { CoreCard, queryCard } from '@/app/lib/core/app-core';

/** The name facts the Kotlin side answers otherwise (`NameFacts.fact`); the rest as the web reads them. */
function nativeFact(id: string, web: (fact: string) => unknown): (fact: string) => unknown {
  return (fact) => {
    if (fact === 'further' || fact === 'furtherNick' || fact === 'furtherAlId') return null;
    if (fact === 'givenName') return queryCard(CoreCard.People, { family: { q: 'givenName', id, aliases: '{}' } });
    return web(fact);
  };
}

/**
 * 4477ik (card 4 4.140): the native Android app builds Menschen on the core
 * and reads the same stores, but its Kotlin side answers some of the name
 * cascade's facts differently on purpose — no further identities yet, a
 * child's given name without the server's alias list. The native app has no
 * test runner of its own (parity point 15), so here the web test app asks
 * the core exactly as the Kotlin side does (`NameFacts.kt`) and holds that
 * it reads the same people and the same labels the web reads — where only
 * the named native gaps differ, the contact is counted, not compared.
 * Nothing is written.
 */
export default scenarioOf({
  id: 'connection.native-people',
  texts: {
    title: 'Native Menschen: dieselben Kontakte und Namen',
    steps: {
      contacts: 'Native liest dieselben Kontakte',
      labels: 'Native nennt jeden Kontakt wie das Web',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    const contacts = loadContacts();
    await ctx.step('contacts', async () => {
      // `NameFacts.contacts`: card 4 `contacts` `list` with the own device, without the heal write.
      const me = loadIdentity()?.deviceId ?? null;
      const raw = queryCard<{ list: string }>(CoreCard.People, { contacts: { q: 'list', me } });
      const native = (JSON.parse(raw.list) as Array<{ deviceId?: string }>).map((c) => c.deviceId ?? '').sort();
      const web = contacts.map((c) => c.deviceId).sort();
      if (native.join('|') !== web.join('|')) throw new Error(`native reads ${native.length} contacts, the web ${web.length}`);
    });
    if (contacts.length === 0) { ctx.skip('labels', 'no contact on this device'); return; }
    const unknown = i18n.t('menschen.unknownLabel');
    // The contacts the named native gaps leave out are counted, not compared.
    const compared = contacts.slice(0, 30).filter((c) => {
      const web = deviceFacts(c.deviceId);
      const same = (fact: string): boolean => JSON.stringify(nativeFact(c.deviceId, web)(fact) ?? null) === JSON.stringify(web(fact) ?? null);
      return same('further') && same('givenName');
    });
    if (compared.length === 0) { ctx.skip('labels', 'every contact stands in a named native gap (further identity, child alias)'); return; }
    await ctx.step('labels', async () => {
      for (const c of compared) {
        const a: Record<string, unknown> = { id: c.deviceId, unknown };
        if (c.displayName !== undefined) a.wire = c.displayName;
        const native = namesAsk<string>('peerLabel', a, nativeFact(c.deviceId, deviceFacts(c.deviceId)));
        const label = resolvePeerLabel(c.deviceId, c.displayName);
        if (native !== label) throw new Error(`a contact reads „${native.slice(0, 40)}" on native, „${label.slice(0, 40)}" on the web`);
      }
    });
  },
});
