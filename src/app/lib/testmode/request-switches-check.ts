/**
 * 6660w — the two switches for contact requests (cards 4.28, 4.29, 4.30), run
 * by `connection.request-switches`: the receiver is an account made for this
 * run, so no switch of a real person moves. It starts below 12 (a fresh
 * account stands on level 0) and then becomes an adult. This device asks it
 * out of the Testhaus with the app's own function; two more made-up accounts
 * ask from outside. What each sender reads is the raw answer of the server —
 * the refusal must be the same word for word, whoever asks and whyever.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { UserIdentity } from '@/app/auth/identity';
import { loadContacts, removeContact } from '@/app/auth/contacts';
import { createSharePayload, deriveRoomId, encodePayload, type ContactSharePayload } from '@/app/auth/share';
import { subscribeAppToast } from '@/app/lib/app-toast';
import { isContactRequestPending, observePairingPosts, onContactTargetOnline, sendContactRequest } from '@/app/lib/contact-pairing';
import { loadHouseRequestPolicy, setHouseRequestPolicy } from '@/app/lib/contact-request-policy';
import { getContactOutboxForTarget, removeContactOutbox } from '@/app/lib/contact-outbox';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { sealCertPayload } from '@/app/lib/device-seal-key';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { LEARNED_IDENTITY_KEYS_KEY } from '@/app/lib/learned-identity-keys';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import type { P2PManager } from '@/app/lib/p2p-manager';
import { wireName } from '@/app/lib/shareable-name';
import { forgetAsked } from '@/app/lib/testmode/group-contact-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { brakeWaiter, ensureLevel, freshAccount, keepOnline, postJson, signAs, type VirtualAccount, type KeptLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const NAME = wireName('Testlauf Anfragen');
const WAIT_MS = 15_000;
/** A frame the server let through stands at the receiver long before this. */
const QUIET_MS = 2_500;

type Word = '1' | '0' | '-';
interface Answer { status: number; text: string }

export interface RequestSwitchesRun {
  /** Below 12: out of a house refused, by recommendation or link the plain answer. */
  child(): Promise<void>;
  /** Who chose nothing: at 12 both ways off (6937), as an adult the same two answers as below 12, word for word. */
  untouched(): Promise<void>;
  /** All houses off, this one on: a member's request arrives, an outsider's does not. */
  houseOn(): Promise<void>;
  /** All houses on, this one off: refused. */
  houseOff(): Promise<void>;
  /** The own choice taken back: the house follows the switch for all houses. */
  follow(): Promise<void>;
  /** By recommendation or link off: refused, and a pairing is no request either. */
  linkOff(): Promise<void>;
  /** A blocked sender reads what everybody reads, with the switch on and off. */
  blocked(): Promise<void>;
  /** The one switch of an older app, switched on and off, speaks for both. */
  oldApp(): Promise<void>;
  /** The contact link's dialog says the refusal and connects nobody. */
  linkDialog(): Promise<void>;
  /** 7187: refused at a resend after „sent": nothing while the app is not seen, then the sentence once. */
  late(): Promise<void>;
  /** The own choice for one house on this device, and back to the general one. */
  ownHouse(): Promise<void>;
  end(): void;
}

async function houseKey(spaceId: string, deviceId: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`contact-request-house:v1|${spaceId}|${deviceId}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export async function requestSwitchesRun(me: UserIdentity, manager: P2PManager, server: VirtualServer, spaceId: string, signal: AbortSignal): Promise<RequestSwitchesRun> {
  const { ContactLinkDialog } = await import('@/app/components/ContactLinkDialog');
  const [target, stranger, banned] = await Promise.all([freshAccount(), freshAccount(), freshAccount()]);
  const key = await houseKey(spaceId, target.id);
  // 6660bn: the receiver opens like a phone whose identity key lies in the
  // hardware — with a seal key only, vouched for at its login. This device
  // holds nothing but the identity key and must still be read by name.
  const seal = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const [sealPublic, sealPrivate] = await Promise.all([crypto.subtle.exportKey('jwk', seal.publicKey), crypto.subtle.exportKey('jwk', seal.privateKey)]);
  const sealedAt = Date.now();
  const sealCert = { jwk: sealPublic, at: sealedAt, sig: await signAs(target, sealCertPayload(target.id, sealPublic, sealedAt)) };
  const frames: Record<string, unknown>[] = [];
  const pastBrake = brakeWaiter(signal);
  let line: KeptLine | null = null;
  let closeDialog: (() => void) | null = null;
  let refusal: Answer | null = null;

  const forgetTarget = () => {
    if (loadContacts().some((c) => c.deviceId === target.id)) removeContact(target.id);
    clearTombstone('contact', target.id);
    removeContactOutbox('contact-request', target.id);
    removeContactOutbox('sym-pairing', target.id);
    manager.disconnect(deriveRoomId(me.deviceId, target.id));
    forgetAsked([target.id]);
  };
  const end = () => {
    closeDialog?.();
    line?.close();
    forgetTarget();
    const learned = readLocal(LEARNED_IDENTITY_KEYS_KEY);
    if (learned?.includes(target.id)) {
      const { [target.id]: _gone, ...rest } = JSON.parse(learned) as Record<string, unknown>;
      writeLocal(LEARNED_IDENTITY_KEYS_KEY, JSON.stringify(rest));
    }
  };

  const until = async (ok: () => boolean, ms = WAIT_MS) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return ok();
  };
  const quiet = () => new Promise((r) => setTimeout(r, QUIET_MS));
  // 7020: always by sender — nobody answers this device's own request out of the
  // house, so the app sends it again, into any later step once the brake drew the run out.
  const from = (type: string, sender: string) => frames.filter((f) => f.type === type && atob(String(f.payload)).includes(sender));
  const requests = (sender: string) => from('contact_request', sender);

  /** One post of `acc` to the receiver, as the app sends it; the answer as it reads it. */
  const postOnce = async (acc: VirtualAccount, kind: 'contact-request' | 'sym-pairing' = 'contact-request', house?: string): Promise<Answer> => {
    const r = await postJson(server, `/${kind}/${encodeURIComponent(target.id)}`, async () => {
      const timestamp = Date.now();
      return {
        payload: encodePayload({ v: 1, deviceId: acc.id, displayName: '', publicKeyJwk: acc.jwk, exp: timestamp + 600_000, n: crypto.randomUUID() }),
        sealed: await encryptStringForRecipient(target.id, target.jwk, JSON.stringify({ displayName: NAME })),
        signature: await signAs(acc, `${kind}|${acc.id}|${target.id}|${timestamp}`),
        timestamp,
        ...(house ? { space_id: house } : {}),
      };
    });
    return { status: r.status, text: `${r.status} ${JSON.stringify(r.json)}` };
  };
  const post = (...ask: Parameters<typeof postOnce>) => pastBrake(() => postOnce(...ask), (a) => a.status === 429);

  /** What the receiver's app tells the server about its switches. */
  const say = async (house: Word, link: Word, houses: string) => {
    const r = await postJson(server, '/contact-request-policy/state', async () => {
      const timestamp = Date.now();
      return {
        deviceId: target.id, house, link, houses, timestamp, publicKeyJwk: target.jwk,
        signature: await signAs(target, `contact-request-state|${target.id}|${house}|${link}|${houses}|${timestamp}`),
      };
    });
    if (r.status !== 200) throw new Error(`die Schalter des Empfängers wurden nicht angenommen (${r.status} ${String(r.json?.error ?? '')})`);
  };

  /** The one switch of an app from before 6660w. */
  const sayOld = async (accept: boolean) => {
    const r = await postJson(server, '/contact-request-policy', async () => {
      const timestamp = Date.now();
      return {
        deviceId: target.id, accept, timestamp, publicKeyJwk: target.jwk,
        signature: await signAs(target, `contact-request-policy|${target.id}|${accept ? 1 : 0}|${timestamp}`),
      };
    });
    if (r.status !== 200) throw new Error(`/contact-request-policy antwortete ${r.status} (${String(r.json?.error ?? '')})`);
  };

  /** This device asks out of the Testhaus, with the app's own function. */
  const askFromHouse = async () => {
    frames.length = 0;
    return pastBrake(() => sendContactRequest(me, target.id, { spaceId, recipientPublicKeyJwk: target.jwk }), (a) => a.braked === true);
  };
  const mustRefuseHouse = async (when: string) => {
    const r = await askFromHouse();
    if (r.ok || r.reason !== 'requests_disabled') throw new Error(`${when}: die Anfrage aus dem Haus wurde nicht abgelehnt (${r.ok ? 'gesendet' : r.reason})`);
    await quiet();
    if (requests(me.deviceId).length) throw new Error(`${when}: die abgelehnte Anfrage kam trotzdem an`);
  };
  const mustArriveHouse = async (when: string) => {
    const r = await askFromHouse();
    if (!r.ok) throw new Error(`${when}: die Anfrage aus dem Haus ging nicht raus (${r.reason})`);
    if (!await until(() => requests(me.deviceId).length > 0)) throw new Error(`${when}: die Anfrage aus dem Haus kam nicht an`);
    const [arrived] = requests(me.deviceId);
    if (arrived.space_id !== spaceId) throw new Error(`${when}: die Anfrage nennt dem Empfänger das Haus nicht`);
    const said = await decryptStringFromSender(sealPrivate, target.id, String(arrived.sealed ?? ''))
      .then((text) => JSON.parse(text) as { displayName?: string; al_id?: string }, () => null);
    if (!said) throw new Error(`${when}: der Empfänger kann den Namen in der Anfrage nicht öffnen und liest „Unbekannt"`);
    // 6660ca: a device without a name of its own sends none, only its AL-ID.
    const own = createSharePayload(me);
    if ((said.displayName ?? '') !== own.displayName) throw new Error(`${when}: die Anfrage nennt „${said.displayName ?? ''}" statt „${own.displayName}"`);
    if (said.al_id !== own.al_id) throw new Error(`${when}: die Anfrage nennt die AL-ID „${said.al_id ?? ''}" statt „${own.al_id ?? ''}"`);
  };
  /** The one refusal: every later one must read the same. */
  const sameRefusal = (a: Answer, who: string) => {
    if (a.status !== 403) throw new Error(`${who}: ${a.text} statt der Absage`);
    refusal ??= a;
    if (a.text !== refusal.text) throw new Error(`${who} liest „${a.text}", andere lesen „${refusal.text}"`);
  };
  const plain = (a: Answer, who: string) => {
    if (a.text !== '202 {"delivered":null,"buffered":false}') throw new Error(`${who} liest „${a.text}" statt der Antwort ohne Auskunft`);
  };

  try {
    line = await keepOnline(server, target, (f) => { frames.push(f); }, { sealCert });
  } catch (err) {
    end();
    throw err;
  }

  return {
    end,
    async child() {
      await mustRefuseHouse('unter 12');
      sameRefusal(await post(stranger, 'contact-request', spaceId), 'unter 12, aus einem Haus');
      plain(await post(stranger), 'unter 12, über Empfehlung oder Link: der Absender');
    },
    async untouched() {
      // 6937: from 12 to 17 requests by recommendation or link start off, until switched on.
      await ensureLevel(server, target, 12);
      frames.length = 0;
      sameRefusal(await post(stranger), 'mit 12 ohne Wahl, über Empfehlung oder Link');
      await quiet();
      if (requests(stranger.id).length) throw new Error('mit 12 ohne Wahl kam eine Anfrage über Empfehlung oder Link an');
      await ensureLevel(server, target, 18);
      await mustRefuseHouse('nichts gewählt');
      sameRefusal(await post(stranger, 'contact-request', spaceId), 'ab 12 ohne Wahl, aus einem Haus');
      frames.length = 0;
      plain(await post(stranger), 'ab 12, über Empfehlung oder Link: der Absender');
      if (!await until(() => requests(stranger.id).length > 0)) throw new Error('über Empfehlung oder Link kam ohne eigene Wahl nichts an');
      // 6660az: an older app posts the default „off" without a tap — that is no choice.
      await sayOld(false);
      plain(await post(stranger), 'ab 12, ältere App meldet die Vorgabe „aus": der Absender');
    },
    async houseOn() {
      await say('0', '1', `${key}:1`);
      await mustArriveHouse('alle Häuser aus, dieses an');
      // The own choice must not tell somebody outside that the person is in the house.
      sameRefusal(await post(stranger, 'contact-request', spaceId), 'wer nicht im Haus ist');
    },
    async houseOff() {
      await say('1', '1', `${key}:0`);
      await mustRefuseHouse('alle Häuser an, dieses aus');
    },
    async follow() {
      await say('1', '1', '');
      await mustArriveHouse('eigene Wahl zurückgenommen, alle Häuser an');
    },
    async linkOff() {
      await say('1', '0', '');
      frames.length = 0;
      sameRefusal(await post(stranger), 'über Empfehlung oder Link, ausgeschaltet');
      const r = await post(stranger, 'sym-pairing');
      if (r.status !== 202) throw new Error(`/sym-pairing antwortete ${r.text}`);
      const pairing = () => from('sym_pairing', stranger.id)[0];
      if (!await until(() => !!pairing())) throw new Error('die Kopplung kam nicht an — ob sie als Anfrage gilt, ist nicht geprüft');
      if (pairing()?.request_allowed === true) throw new Error('eine Kopplung gilt als erlaubte Anfrage, obwohl der Schalter aus ist');
      if (requests(stranger.id).length) throw new Error('die abgelehnte Anfrage kam trotzdem an');
    },
    async blocked() {
      const r = await postJson(server, '/contact-ban', async () => {
        const timestamp = Date.now();
        return {
          target_id: banned.id, timestamp, blocker_public_key_jwk: target.jwk,
          signature: await signAs(target, `contact-ban-set|${target.id}|${banned.id}|${timestamp}`),
        };
      }, { 'x-aregoland-id': target.id });
      if (r.status !== 200) throw new Error(`/contact-ban antwortete ${r.status} (${String(r.json?.error ?? '')})`);
      sameRefusal(await post(banned), 'ein Blockierter, Schalter aus');
      await say('-', '1', '-');
      frames.length = 0;
      plain(await post(banned), 'ein Blockierter, Schalter an:');
      await quiet();
      if (requests(banned.id).length) throw new Error('die Anfrage eines Blockierten kam an');
    },
    async oldApp() {
      await sayOld(true);
      await sayOld(false);
      sameRefusal(await post(stranger), 'älterer Schalter aus, über Empfehlung oder Link');
      sameRefusal(await post(stranger, 'contact-request', spaceId), 'älterer Schalter aus, aus einem Haus');
    },
    async linkDialog() {
      await say('-', '0', '-');
      const said = i18n.t('contactRequest.refusedLink', { name: NAME });
      const dialog = () => document.querySelector('[role="alertdialog"]');
      const find = (k: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent?.trim() === i18n.t(k));
      const saved = () => loadContacts().some((c) => c.deviceId === target.id);
      const tap = async (): Promise<'refused' | 'braked' | 'saved' | 'silent'> => {
        forgetTarget();
        const payload: ContactSharePayload = {
          v: 1, deviceId: target.id, displayName: NAME, publicKeyJwk: target.jwk, exp: Date.now() + 600_000, n: crypto.randomUUID(),
        };
        const { root, done } = probeRoot(signal);
        closeDialog = () => { closeDialog = null; done(); };
        let answered = 0;
        const unobserve = observePairingPosts((a) => { if (a.kind === 'contact-request' && a.targetDeviceId === target.id) answered = a.status; });
        try {
          let added = false;
          flushSync(() => root.render(createElement(ContactLinkDialog, { payload, onClose: () => {}, onAdded: () => { added = true; } })));
          if (!await until(() => !!find('people.addContact'), 5_000)) throw new Error('der Dialog zum Kontakt-Link zeigt kein „Kontakt hinzufügen"');
          find('people.addContact')!.click();
          const went = () => added || saved() || dialog()?.textContent?.includes(i18n.t('contactRequest.sentToast')) === true;
          await until(() => went() || dialog()?.textContent?.includes(said) === true);
          // A request the brake held back reads like one sent — only the answer to this very request
          // excuses that: asked again afterwards, the brake may be gone (7021).
          if (went()) return answered === 429 ? 'braked' : 'saved';
          return dialog()?.textContent?.includes(said) ? 'refused' : 'silent';
        } finally {
          unobserve();
          closeDialog?.();
        }
      };
      const seen = await pastBrake(tap, (x) => x === 'braked');
      if (seen === 'silent') throw new Error(`der Dialog sagt nicht „${said}"`);
      if (seen === 'saved') throw new Error('trotz Absage steht „Kontaktanfrage gesendet“ oder die Person in den Kontakten');
    },
    async late() {
      forgetTarget();
      await say('-', '1', '-');
      const sent = await pastBrake(
        () => sendContactRequest(me, target.id, { recipientPublicKeyJwk: target.jwk, displayName: NAME }),
        (a) => a.braked === true,
      );
      const waits = () => getContactOutboxForTarget(target.id).some((i) => i.kind === 'contact-request');
      if (!sent.ok || !waits()) throw new Error('die Anfrage ging nicht raus oder wartet nicht auf Antwort — nicht geprüft');
      await say('-', '0', '-');

      const said = i18n.t('contactRequest.refusedLink', { name: NAME });
      const told = new Set<number>();
      const unhear = subscribeAppToast((list) => { for (const x of list) if (x.text === said) told.add(x.id); });
      let status = 0;
      const answered = () => status;
      const unobserve = observePairingPosts((a) => { if (a.kind === 'contact-request' && a.targetDeviceId === target.id) status = a.status; });
      const seen = (state: 'hidden' | 'visible') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      try {
        // The app lies in the background while the resend is refused.
        seen('hidden');
        await pastBrake(async () => { status = 0; onContactTargetOnline(me, target.id); await until(() => answered() !== 0); return answered(); }, (s) => s === 429);
        if (answered() !== 403) throw new Error(`die erneut gesendete Anfrage wurde nicht abgelehnt (${answered() || 'keine Antwort'})`);
        await quiet();
        if (told.size) throw new Error('die Absage erscheint, während niemand die App sieht');
        if (!waits()) throw new Error('die Anfrage endet ohne Bescheid, während niemand die App sieht');
        // Looked at again: asked once more, refused, told.
        seen('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        // The brake may hold this one back; the timed resend then asks again.
        if (!await until(() => told.size > 0) && !(answered() === 429 && await until(() => told.size > 0, 90_000))) throw new Error(`nach der Absage steht nirgends „${said}"`);
        if (!await until(() => !waits(), 5_000)) throw new Error('nach der Absage wird die Anfrage weiter gesendet');
        if (isContactRequestPending(me, target.id)) throw new Error('nach der Absage gilt die Anfrage weiter als gesendet');
        await quiet();
        if (told.size !== 1) throw new Error(`die Absage erscheint ${told.size}-mal`);
      } finally {
        unobserve();
        unhear();
        delete (document as { visibilityState?: unknown }).visibilityState;
      }
    },
    async ownHouse() {
      const before = loadHouseRequestPolicy(spaceId);
      const other = before.value === 'allow' ? 'block' : 'allow';
      try {
        if (!await setHouseRequestPolicy(spaceId, other)) throw new Error('der Server nahm die Wahl für das Haus nicht an');
        const now = loadHouseRequestPolicy(spaceId);
        if (now.value !== other || now.own === before.own) throw new Error(`nach dem Umschalten steht ${now.value}, eigene Wahl ${now.own ? 'ja' : 'nein'}`);
      } finally {
        await setHouseRequestPolicy(spaceId, before.value);
      }
      const after = loadHouseRequestPolicy(spaceId);
      if (after.value !== before.value || after.own !== before.own) throw new Error(`zurückgestellt steht ${after.value}, eigene Wahl ${after.own ? 'ja' : 'nein'}`);
    },
  };
}
