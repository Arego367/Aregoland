/**
 * 7077 (card 5 5.62): whoever taps „Annehmen" on a household's shopping list
 * brings the entries they had before along — the joined list goes to the
 * household at once, not with the next change. The same when a guardian adds
 * their child, whose app takes the list in without a tap. A later packet of the household
 * is only taken in and sends nothing back (else an endless loop).
 *
 * A made-up profile's list, so the person's own list and household stay
 * untouched; the send is caught before the transport hears it, and everything
 * made up is gone again before the page draws.
 */
import { dropIdentityKeys, writeIdentityKeys } from '@/app/lib/identities/keys';
import { dropLocal } from '@/app/lib/local-store';
import { peopleAct } from '@/app/lib/core/people-core';
import { loadDayLayout, updateDayLayout } from '@/app/lib/day-layout';
import { acceptPendingShareResult, getPendingShare, loadPendingShares, removePendingShare, shareIdOf, type PendingShare } from '@/app/lib/share-consent';
import { syncRemoveMany } from '@/app/lib/sync-engine';
import type { ShareableName } from '@/app/lib/shareable-name';
import {
  POT_SHOPPING_ITEM_ID, POT_SHOPPING_MEMBER_ID, SHOPPING_ITEMS_ID_KEY, SHOPPING_MEMBERS_ID_KEY, SHOPPING_SEND_EVENT,
  addManualItem, applyDirectShoppingList, loadShoppingItems,
} from '@/app/lib/shopping-list';
import type { ShoppingListPayload } from '@/app/types';

interface Sent { payload: ShoppingListPayload; recipientDeviceIds: string[]; fromDeviceId?: string; silent?: boolean }

/** The tap „Annehmen" on a waiting list. */
export function joinerEntriesGoOut(nonce: string): void {
  joins(nonce, '„Annehmen"', ({ scope, host, name, payload }) => {
    const objectId = `shopping:${scope}`;
    const id = shareIdOf('shopping_list', objectId);
    const share: PendingShare = {
      id, kind: 'shopping_list', objectId, fromDeviceId: host, fromName: name, title: '', receivedAt: Date.now(),
      payload: { payload, senderDeviceId: host, scope },
    };
    try {
      peopleAct('consent', { op: 'save', list: JSON.stringify([...loadPendingShares(), share]) });
      if (!getPendingShare(id)) throw new Error('die Test-Freigabe ließ sich nicht ablegen');
      const answer = acceptPendingShareResult(id);
      if (answer !== 'accepted') throw new Error(`„Annehmen" came to ${answer}`);
    } finally {
      removePendingShare(id);
    }
  });
}

/** A guardian's list comes in without a tap. */
export function childEntriesGoOut(nonce: string): void {
  joins(nonce, 'the guardian\'s list', ({ scope, payload }) => { applyDirectShoppingList(payload, scope); });
}

interface Joining { scope: string; host: string; name: ShareableName; payload: unknown }

function joins(nonce: string, what: string, join: (j: Joining) => void): void {
  const scope = `testlauf-${nonce}`;
  const me = `testlauf-ich-${nonce}`;
  const host = `testlauf-gastgeber-${nonce}`;
  const other = `testlauf-mitglied-${nonce}`;
  const name = 'Testlauf' as ShareableName;
  const at = new Date().toISOString();
  const members = [host, other, me].map((deviceId) => ({ deviceId, name, updatedAt: at }));
  const theirs = { id: `testlauf-brot-${nonce}`, name: 'Testlauf Brot', store: '', origin: 'manual', boughtBy: [], createdAt: at, updatedAt: at };
  const payload = { items: [theirs], members };
  const chosen = loadDayLayout().shoppingList;
  const sent: Sent[] = [];
  const caught = (e: Event) => {
    const d = (e as CustomEvent<Sent>).detail;
    if (d?.fromDeviceId !== me) return;
    e.stopImmediatePropagation();
    sent.push(d);
  };
  window.addEventListener(SHOPPING_SEND_EVENT, caught, true);
  try {
    if (!writeIdentityKeys({ identityId: scope, deviceId: me, publicKeyJwk: {}, privateKeyJwk: {}, eudiHash: 'testlauf', profileRoot: 'testlauf', accountSecret: null })) {
      throw new Error('das Prüf-Profil ließ sich nicht ablegen');
    }
    const own = addManualItem({ name: 'Testlauf Seife' }, scope);
    if (!own) throw new Error('der eigene Eintrag ließ sich nicht anlegen');
    if (sent.length) throw new Error('die Liste ging schon ohne Haushalt hinaus');
    join({ scope, host, name, payload });
    const here = loadShoppingItems(scope).map((i) => i.id);
    if (!here.includes(own.id) || !here.includes(theirs.id)) throw new Error(`after ${what} the list holds ${here.length} of 2 entries`);
    if (sent.length !== 1) throw new Error(`${what} sent the list ${sent.length} times, not once — the others do not see the earlier entries`);
    const out = sent[0];
    if (!out.payload.items.some((i) => i.id === own.id)) throw new Error('the earlier entry is missing in what went to the household');
    if ([...out.recipientDeviceIds].sort().join() !== [host, other].sort().join()) throw new Error(`the list went to ${out.recipientDeviceIds.length} of 2 members`);
    if (out.silent) throw new Error('the earlier entry went out silently, nobody would be told');

    applyDirectShoppingList({ items: [{ ...theirs, id: `${theirs.id}-2` }], members }, scope);
    if (sent.length !== 1) throw new Error('a packet of the household was sent back — an endless loop');
  } finally {
    window.removeEventListener(SHOPPING_SEND_EVENT, caught, true);
    // The person's other devices take the made-up entries back out too.
    syncRemoveMany(POT_SHOPPING_ITEM_ID, loadShoppingItems(scope).map((i) => `${scope}|${i.id}`));
    syncRemoveMany(POT_SHOPPING_MEMBER_ID, members.map((m) => `${scope}|${m.deviceId}`));
    dropLocal(SHOPPING_ITEMS_ID_KEY(scope));
    dropLocal(SHOPPING_MEMBERS_ID_KEY(scope));
    dropIdentityKeys(scope);
    if (loadDayLayout().shoppingList !== chosen) updateDayLayout((l) => ({ ...l, shoppingList: chosen }));
  }
}
