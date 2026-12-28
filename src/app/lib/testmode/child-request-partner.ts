/**
 * 7091 (card 4.31): a contact request to a child below 12 goes to its
 * guardians, the child sees nothing of it. Both halves of
 * `family.child-request`; it runs on elternteil, its linked child below 12,
 * `skript-kind`, plays the child (partner-half.ts).
 *
 *   `[Testlauf] family.child-request <nonce>` from a guardian device → the
 *   child says `<nonce>c` „ready", or why no guardian would be asked. The
 *   guardian's device then posts the contact request of a made-up adult with
 *   two devices to the child, over the real server, first from one, then from
 *   the other, and reads its own guardian inbox. Then `<nonce>q` „<id> <id>"
 *   asks the child what it holds of that person; the child answers `<nonce>r`
 *   „none", „request" or „contact" (and takes it out again).
 *
 * The card is declined at the end on the guardian's device, the way its
 * „Ablehnen" does it, whatever happened before.
 */

import { loadContacts, removeContact } from '@/app/auth/contacts';
import { isChildLocked, isChildStrangersOff } from '@/app/lib/child-lock';
import { getContactRequest, removeContactRequest } from '@/app/lib/contact-requests';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { loadPendingChildRequests, rejectPendingChildRequest } from '@/app/lib/parent-inbox';
import { wireName } from '@/app/lib/shareable-name';
import { isMyGuardianDevice } from '@/app/lib/share-consent';
import { askAsApp } from '@/app/lib/testmode/group-contact-check';
import { newNonce, sendText } from '@/app/lib/testmode/peer';
import { pause, waitHeard } from '@/app/lib/testmode/post-block-partner';
import { SCRIPT_CHILD_ROLE } from '@/app/lib/testmode/script-roles';
import { testText, trailText } from '@/app/lib/testmode/test-text';
import { madeUpPerson } from '@/app/lib/testmode/two-device-request-check';
import { brakeWaiter, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

export const CHILD_REQUEST_SCENARIO = 'family.child-request';
/** How long either side waits for the other's next word; the child answers between two scenarios of its own round. */
export const CHILD_REQUEST_STEP_WAIT_MS = 3 * 60_000;
/** Child's inbox → sealed bridge → this device. */
const CARD_WAIT_MS = 90_000;
/** Time for a second card that must NOT come; the first one takes about a second. */
const QUIET_MS = 15_000;
const NAME = wireName('Testlauf Kind-Anfrage');

const childRequestNonce = {
  ready: (n: string) => `${n}c`,
  ask: (n: string) => `${n}q`,
  answer: (n: string) => `${n}r`,
};

/** `family.child-request` from `peer`: the child's side. */
export async function childRequestAsked(peer: string, nonce: string): Promise<void> {
  const say = (n: string, text: string) => sendText(peer, trailText(n, text));
  const ready = childRequestNonce.ready(nonce);
  if (!isMyGuardianDevice(peer)) return say(ready, 'der Absender ist kein Verwalter-Gerät dieses Kindes');
  if (!isChildLocked()) return say(ready, 'dieses Konto steht auf Stufe 12 oder höher');
  if (isChildStrangersOff()) return say(ready, '„Nachrichten von Unbekannten" ist vom Verwalter ausgeschaltet, dann fragt niemand');
  await say(ready, 'ready');
  const ids = (await waitHeard(peer, childRequestNonce.ask(nonce), CHILD_REQUEST_STEP_WAIT_MS))?.trim().split(' ').filter(Boolean);
  if (!ids?.length) return;
  const contact = ids.filter((id) => loadContacts().some((c) => c.deviceId === id));
  const request = ids.filter((id) => getContactRequest(id));
  for (const id of contact) {
    removeContact(id);
    clearTombstone('contact', id);
  }
  for (const id of request) removeContactRequest(id);
  await say(childRequestNonce.answer(nonce), contact.length ? 'contact' : request.length ? 'request' : 'none');
}

export interface ChildRequestRun {
  /** A made-up adult's request to the child stands as a card at this guardian device, with the adult's name. */
  asked(): Promise<void>;
  /** The adult's second device asks too: it stays one card. */
  once(): Promise<void>;
  /** The child shows neither a request nor a contact of that person. */
  kept(): Promise<void>;
  end(): void;
}

export async function childRequestRun(child: { id: string; jwk: JsonWebKey }, server: VirtualServer, signal: AbortSignal): Promise<ChildRequestRun> {
  const adult = await madeUpPerson();
  const [first, second] = adult.devices;
  const nonce = newNonce();
  const pastBrake = brakeWaiter(signal);
  const cards = () => loadPendingChildRequests().filter((r) => r.childId === child.id && adult.devices.some((d) => d.id === r.fromDeviceId));
  const post = (d: typeof first) => askAsApp(server, { deviceId: child.id, publicKeyJwk: child.jwk }, d, pastBrake, { displayName: NAME }, adult.anchor.get(d.id));
  return {
    async asked() {
      await sendText(child.id, testText(CHILD_REQUEST_SCENARIO, nonce));
      const said = (await waitHeard(child.id, childRequestNonce.ready(nonce), CHILD_REQUEST_STEP_WAIT_MS))?.trim();
      if (said !== 'ready') throw new Error(said ? `${SCRIPT_CHILD_ROLE}: ${said}` : `${SCRIPT_CHILD_ROLE} hat nicht geantwortet (läuft \`server-child.mjs hold\`?)`);
      await post(first);
      for (const stop = Date.now() + CARD_WAIT_MS; !cards().length && Date.now() < stop && !signal.aborted;) await pause(500);
      const [got] = cards();
      if (!got) throw new Error('beim Verwalter kam keine Anfrage an, obwohl jemand dem Kind eine geschickt hat');
      if (got.kind !== 'connect') throw new Error(`die Anfrage beim Verwalter ist „${got.kind}" statt einer Kontakt-Anfrage`);
      if (got.fromDisplayName !== NAME) throw new Error(`die Anfrage nennt „${got.fromDisplayName}" statt „${NAME}"`);
    },
    async once() {
      await post(second);
      for (const stop = Date.now() + QUIET_MS; cards().length === 1 && Date.now() < stop && !signal.aborted;) await pause(500);
      const n = cards().length;
      if (n !== 1) throw new Error(`eine Person mit zwei Geräten steht ${n}-mal beim Verwalter statt einmal`);
    },
    async kept() {
      await sendText(child.id, trailText(childRequestNonce.ask(nonce), adult.devices.map((d) => d.id).join(' ')));
      const said = (await waitHeard(child.id, childRequestNonce.answer(nonce), CHILD_REQUEST_STEP_WAIT_MS))?.trim();
      if (said === 'none') return;
      throw new Error(said === 'contact' ? 'das Kind hat den Kontakt ohne den Verwalter bekommen'
        : said === 'request' ? 'das Kind sieht die Anfrage, obwohl nur der Verwalter sie sehen soll'
          : `${SCRIPT_CHILD_ROLE} hat nicht gesagt, ob es die Anfrage sieht`);
    },
    end() {
      for (const c of cards()) rejectPendingChildRequest(c.id);
    },
  };
}
