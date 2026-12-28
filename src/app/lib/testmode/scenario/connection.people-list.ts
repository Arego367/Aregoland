import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { lockedChildTakesPairingFrom } from '@/app/lib/contact-pairing';
import { isGuardianAnchored } from '@/app/lib/guardian-anchors';
import { getVerwalter } from '@/app/auth/identity';
import { loadFskLevel, isChildLocked, isInPersonContactOnly, isChildAccount } from '@/app/lib/child-lock';
import { loadMenschenEntries } from '@/app/lib/menschen';
import { DEFAULT_TAB_ID, emptyFilter, entryMatchesFilter, loadActiveTabId, loadTabs, sortByMode } from '@/app/lib/menschen-tabs';
import { searchMenschen } from '@/app/lib/menschen-search';
import { NEW_CONTACT_CATEGORIES, PROFILE_VIS_FIELDS, isFieldVisibleTo, loadPrivacyVisibility } from '@/app/lib/privacy-visibility';
import { whenCards } from '@/app/lib/core/app-core';
import { fetchChildDeviceHolds, childDeviceHoldListAsks } from '@/app/lib/device-hold';

/**
 * 4936af (cards 4.3, 4.4, 4.5, 4.16, 2.4): the Menschen list and its settings
 * on this device's own data — the tabs read back with „Aktivität" first and
 * the open tab among them; the fixed tab shows every row and the sort modes
 * keep every row in the right order; the search finds a person by name and
 * nothing for a word nobody has; the add-contact rules follow the age level
 * (short code only from 16, a locked child account adds nobody itself); each
 * profile field's visibility answers as its level says. Read only: nothing is
 * set, nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.people-list',
  texts: {
    title: 'Menschen: Liste und Einstellungen',
    steps: {
      tabs: 'Reiter, „Aktivität“ vorn',
      sort: 'Sortierung behält alle Einträge',
      search: 'Suche findet eine Person, sonst nichts',
      add: 'Kontakt hinzufügen folgt der Altersstufe',
      pairing: 'Gesperrtes Kind nimmt Kopplung nur vom Verwalter oder Freigegebenen',
      holds: 'Geräte-Liste der Kinder nur als Verwalter ab Stufe 18 erfragt',
      visibility: 'Profil-Sichtbarkeit folgt der Stufe',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const entries = loadMenschenEntries();
    await ctx.step('tabs', async () => {
      const tabs = loadTabs();
      if (tabs[0]?.id !== DEFAULT_TAB_ID || !tabs[0].isDefault) throw new Error(`the first tab is ${tabs[0]?.id ?? 'missing'}, not „Aktivität"`);
      const ids = tabs.map((t) => t.id);
      if (new Set(ids).size !== ids.length) throw new Error(`two tabs share an id (${ids.join(',')})`);
      const active = loadActiveTabId();
      if (active !== DEFAULT_TAB_ID && !ids.includes(active)) throw new Error(`the open tab ${active} is none of ${ids.join(',')}`);
    });
    await ctx.step('sort', async () => {
      const all = entries.filter((e) => entryMatchesFilter(e, emptyFilter()));
      if (all.length !== entries.length) throw new Error(`„Aktivität" shows ${all.length} of ${entries.length} rows`);
      for (const mode of ['activity', 'calls', 'az', 'za'] as const) {
        const sorted = sortByMode(entries, mode);
        if (sorted.length !== entries.length) throw new Error(`sorting „${mode}" kept ${sorted.length} of ${entries.length} rows`);
      }
      const az = sortByMode(entries, 'az').map((e) => e.name);
      for (let i = 1; i < az.length; i++) {
        if (az[i - 1].localeCompare(az[i]) > 0) throw new Error(`A–Z puts „${az[i - 1]}" before „${az[i]}"`);
      }
    });
    await ctx.step('search', async () => {
      const person = entries.find((e) => e.kind === 'person' && e.name.trim().length >= 2);
      if (person) {
        const hits = searchMenschen(person.name, entries);
        if (!hits.people.some((p) => p.id === person.id)) throw new Error(`searching „${person.name}" does not find that person`);
      }
      const nobody = `zq${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36)).join('')}`;
      const none = searchMenschen(nobody, entries);
      const n = none.people.length + none.rooms.length + none.messages.length + none.calls.length;
      if (n > 0) throw new Error(`a word nobody wrote („${nobody}") found ${n} hits`);
    });
    await ctx.step('add', async () => {
      const level = loadFskLevel();
      if (isInPersonContactOnly() !== level < 16) throw new Error(`at level ${level} the short code is ${isInPersonContactOnly() ? 'off' : 'on'}`);
      if (isChildLocked() && level !== 0 && level !== 6) throw new Error(`adding a contact is locked at level ${level}`);
    });
    // 5734 (card 4.9): a pairing connects a locked child only with its guardian
    // or a person the guardian approved; anyone else's goes to the guardians
    // (7124, `family.child-code`). Not locked:
    // everyone's pairing goes on to the evidence check.
    await ctx.step('pairing', async () => {
      const locked = isChildLocked();
      const nobody = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (lockedChildTakesPairingFrom(nobody) === locked) {
        throw new Error(locked ? 'a locked child takes a stranger\'s pairing' : 'an account that is not locked refuses a pairing');
      }
      // An anchored guardian (the anchor is what makes it this child's guardian, 834).
      for (const guardian of locked ? getVerwalter().filter((g) => isGuardianAnchored(g)) : []) {
        if (!lockedChildTakesPairingFrom(guardian)) throw new Error(`a locked child refuses its guardian's pairing (${guardian.slice(0, 6)})`);
      }
    });
    // 5734x (card 11.47): the list of the children's new devices is asked only
    // by a possible guardian (level 18, no child account) — anyone else gets
    // an empty list and the server is never asked (else 403 guardian_not_confirmed).
    await ctx.step('holds', async () => {
      const gated = isChildAccount() || loadFskLevel() < 18;
      const before = childDeviceHoldListAsks();
      const list = await fetchChildDeviceHolds();
      const asked = childDeviceHoldListAsks() > before;
      if (gated && asked) throw new Error(`at level ${loadFskLevel()}${isChildAccount() ? ' (child account)' : ''} the guardian-only device list was asked at the server`);
      if (gated && (!list || list.length)) throw new Error('below level 18 the device list is not empty');
      if (!gated && !asked) throw new Error('a level-18 account did not ask for its children\'s new devices');
    });
    await ctx.step('visibility', async () => {
      const vis = loadPrivacyVisibility();
      for (const field of PROFILE_VIS_FIELDS) {
        const level = vis[field];
        if (level !== 'all' && level !== 'custom' && level !== 'none') throw new Error(`${field} reads level ${String(level)}`);
        const seen = isFieldVisibleTo(field, NEW_CONTACT_CATEGORIES, vis);
        const cats = (vis[`${field}Cats` as const] ?? []) as string[];
        const want = level === 'all' || (level === 'custom' && NEW_CONTACT_CATEGORIES.some((c) => cats.includes(c)));
        if (seen !== want) throw new Error(`${field} at „${level}" is ${seen ? 'shown' : 'hidden'} to a new contact`);
      }
    });
  },
});
