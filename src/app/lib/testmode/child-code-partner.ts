/**
 * 7124 (cards 4.9, 4.17, 4.31): somebody redeems the code a child below 12
 * shows — the guardians are asked, the child gets no contact by itself. Both
 * halves of `family.child-code`; it runs on elternteil, its linked child below
 * 12, `skript-kind`, plays the child (partner-half.ts).
 *
 *   `[Testlauf] family.child-code <nonce>` from a guardian device → the child
 *   draws the secret a new code of its own carries and says `<nonce>c`
 *   „key <secret>". The guardian's device posts the pairing of a made-up
 *   adult who redeemed that code to the child, over the real server, and waits
 *   for the card in its own guardian inbox. Then `<nonce>q` „<id>" asks the
 *   child whether it holds that person; the child answers `<nonce>r` „none" or
 *   „contact" (and takes such a contact out again).
 *
 * The card is declined at the end on the guardian's device — the way its
 * „Ablehnen" does it —, whatever happened before.
 */

import { loadContacts, removeContact } from '@/app/auth/contacts';
import { encodePayload } from '@/app/auth/share';
import { isChildLocked, isChildStrangersOff } from '@/app/lib/child-lock';
import { encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { loadPendingChildRequests, rejectPendingChildRequest } from '@/app/lib/parent-inbox';
import { mintIssuedPairingKey, pairingProof } from '@/app/lib/pairing-offers';
import { isMyGuardianDevice } from '@/app/lib/share-consent';
import { newNonce, sendText } from '@/app/lib/testmode/peer';
import { pause, waitHeard } from '@/app/lib/testmode/post-block-partner';
import { SCRIPT_CHILD_ROLE } from '@/app/lib/testmode/script-roles';
import { testText, trailText } from '@/app/lib/testmode/test-text';
import { brakeWaiter, freshAccount, postJson, signAs, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

export const CHILD_CODE_SCENARIO = 'family.child-code';
/** How long either side waits for the other's next word; the child answers between two scenarios of its own round. */
export const CHILD_CODE_STEP_WAIT_MS = 3 * 60_000;
/** Child's inbox → sealed bridge → this device. */
const CARD_WAIT_MS = 90_000;
const NAME = 'Testlauf Code';

const childCodeNonce = {
  code: (n: string) => `${n}c`,
  ask: (n: string) => `${n}q`,
  answer: (n: string) => `${n}r`,
};

/** `family.child-code` from `peer`: the child's side. */
export async function childCodeShown(peer: string, nonce: string): Promise<void> {
  const say = (n: string, text: string) => sendText(peer, trailText(n, text));
  const code = childCodeNonce.code(nonce);
  if (!isMyGuardianDevice(peer)) return say(code, 'der Absender ist kein Verwalter-Gerät dieses Kindes');
  if (!isChildLocked()) return say(code, 'dieses Konto steht auf Stufe 12 oder höher');
  if (isChildStrangersOff()) return say(code, '„Nachrichten von Unbekannten" ist vom Verwalter ausgeschaltet, dann fragt niemand');
  await say(code, `key ${mintIssuedPairingKey()}`);
  const id = (await waitHeard(peer, childCodeNonce.ask(nonce), CHILD_CODE_STEP_WAIT_MS))?.trim();
  if (!id) return;
  const held = loadContacts().some((c) => c.deviceId === id);
  if (held) {
    removeContact(id);
    clearTombstone('contact', id);
  }
  await say(childCodeNonce.answer(nonce), held ? 'contact' : 'none');
}

export interface ChildCodeRun {
  /** The made-up adult's pairing with the proof of the child's code is taken by the server. */
  redeem(): Promise<void>;
  /** This guardian device shows the request, with the name the adult sent. */
  asked(): Promise<void>;
  /** The child holds no contact of that person. */
  kept(): Promise<void>;
  end(): void;
}

export async function childCodeRun(child: { id: string; jwk: JsonWebKey }, server: VirtualServer, signal: AbortSignal): Promise<ChildCodeRun> {
  const adult = await freshAccount();
  const nonce = newNonce();
  const card = () => loadPendingChildRequests().find((r) => r.childId === child.id && r.fromDeviceId === adult.id) ?? null;
  return {
    async redeem() {
      await sendText(child.id, testText(CHILD_CODE_SCENARIO, nonce));
      const said = await waitHeard(child.id, childCodeNonce.code(nonce), CHILD_CODE_STEP_WAIT_MS);
      const key = said?.trim().match(/^key ([0-9a-f]{64})$/)?.[1];
      if (!key) throw new Error(said ? `${SCRIPT_CHILD_ROLE}: ${said}` : `${SCRIPT_CHILD_ROLE} hat nicht geantwortet (läuft \`server-child.mjs hold\`?)`);
      const proof = await pairingProof(key, adult.id, child.id);
      const r = await brakeWaiter(signal)(() => postJson(server, `/sym-pairing/${encodeURIComponent(child.id)}`, async () => {
        const timestamp = Date.now();
        return {
          payload: encodePayload({ v: 1, deviceId: adult.id, displayName: '', publicKeyJwk: adult.jwk, exp: timestamp + 600_000, n: crypto.randomUUID() }),
          sealed: await encryptStringForRecipient(child.id, child.jwk, JSON.stringify({ displayName: NAME, pairing_proof: proof })),
          signature: await signAs(adult, `sym-pairing|${adult.id}|${child.id}|${timestamp}`),
          timestamp,
        };
      }), (a) => a.status === 429);
      if (r.status !== 202) throw new Error(`/sym-pairing antwortete ${r.status} (${String(r.json?.error ?? '')})`);
    },
    async asked() {
      for (const stop = Date.now() + CARD_WAIT_MS; !card() && Date.now() < stop && !signal.aborted;) await pause(500);
      const got = card();
      if (!got) throw new Error('beim Verwalter kam keine Anfrage an, obwohl jemand den Code des Kindes eingelöst hat');
      if (got.kind !== 'connect') throw new Error(`die Anfrage beim Verwalter ist „${got.kind}" statt einer Kontakt-Anfrage`);
      if (got.fromDisplayName !== NAME) throw new Error(`die Anfrage nennt „${got.fromDisplayName}" statt „${NAME}"`);
    },
    async kept() {
      await sendText(child.id, trailText(childCodeNonce.ask(nonce), adult.id));
      const said = (await waitHeard(child.id, childCodeNonce.answer(nonce), CHILD_CODE_STEP_WAIT_MS))?.trim();
      if (said !== 'none') throw new Error(said === 'contact' ? 'das Kind hat den Kontakt ohne den Verwalter bekommen' : `${SCRIPT_CHILD_ROLE} hat nicht gesagt, ob es den Kontakt hat`);
    },
    end() {
      const left = card();
      if (left) rejectPendingChildRequest(left.id);
    },
  };
}
