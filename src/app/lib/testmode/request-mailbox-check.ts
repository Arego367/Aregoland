/**
 * 6682bj, 6682bp — a contact request out of a house and its answer on the relay
 * mailbox (card 4 4.132), run by `connection.request-mailbox` against the real server and the
 * real relay. The house stands only on this device, everybody else is an
 * account made for the run; what was laid and shown is taken away at the end.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { loadContacts, removeContact } from '@/app/auth/contacts';
import { decodePayload, deriveRoomId, encodePayload } from '@/app/auth/share';
import { removePersistedChat } from '@/app/lib/chats';
import { answerContactRequest } from '@/app/lib/contact-request-notice';
import { getContactRequest, removeContactRequest } from '@/app/lib/contact-requests';
import { loadHouseRequestPolicy, setHouseRequestPolicy } from '@/app/lib/contact-request-policy';
import { removeContactOutbox } from '@/app/lib/contact-outbox';
import { sendContactRequest, sendSymPairing } from '@/app/lib/contact-pairing';
import { MAILED_ANSWER_TAG, MAILED_REQUEST_TAG } from '@/app/lib/contact-request-sinks';
import { decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { getOwnSealingKey, sealCertPayload } from '@/app/lib/device-seal-key';
import { LEARNED_IDENTITY_KEYS_KEY, learnSealCert } from '@/app/lib/learned-identity-keys';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { nestMailSignedData } from '@/app/lib/nest/nest-mail-send';
import { nestMailItemHolds, type NestMailItem } from '@/app/lib/nest/nest-mail-take';
import { RELAY_MAILBOX_URL, depositRelayMail, relayBoxOf, relayOpenProof, relayParcelIdOf, takeRelayMail } from '@/app/lib/relay-mailbox';
import { noteAskedContact } from '@/app/lib/pairing-offers';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { forgetAsked } from '@/app/lib/testmode/group-contact-check';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { newNonce } from '@/app/lib/testmode/peer';
import { brakeWaiter, ensureLevel, freshAccount, goOnline, postJson, signAs, type VirtualAccount, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const HOUSE = 'testlauf-anfrage-postfach';
const NAME = 'Testlauf Postfach';
const DAY_MS = 86_400_000;
const WAIT_MS = 20_000;

export interface RequestMailboxRun {
  laid(): Promise<void>;
  once(): Promise<void>;
  refused(): Promise<void>;
  shown(): Promise<void>;
  outsider(): Promise<void>;
  answer(): Promise<void>;
  answered(): Promise<void>;
  end(): Promise<void>;
}

/** Somebody of the run who opens with a key of their own, like a phone whose identity key lies in the hardware. */
interface Person { acc: VirtualAccount; seal: JsonWebKey; sealPriv: JsonWebKey; cert: { jwk: JsonWebKey; at: number; sig: string } }

async function person(): Promise<Person> {
  const acc = await freshAccount();
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const [seal, sealPriv] = await Promise.all([crypto.subtle.exportKey('jwk', pair.publicKey), crypto.subtle.exportKey('jwk', pair.privateKey)]);
  const at = Date.now();
  return { acc, seal, sealPriv, cert: { jwk: seal, at, sig: await signAs(acc, sealCertPayload(acc.id, seal, at)) } };
}

async function sha256hex(text: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function requestMailboxRun(me: UserIdentity, server: VirtualServer, signal: AbortSignal): Promise<RequestMailboxRun> {
  const people = await Promise.all([person(), person(), person(), person(), person()]);
  const [away, closed, member, outsider, unasked] = people;
  const pastBrake = brakeWaiter(signal);
  const mySeal = await getOwnSealingKey(me);
  if (!mySeal) throw new Error('dieses Gerät hat keinen Siegel-Schlüssel');
  const before = loadHouseRequestPolicy(HOUSE);
  layMadeUpHouse({ id: HOUSE, me: me.deviceId, role: 'member', others: [away, closed, member].map((p) => p.acc.id) });

  const until = async (ok: () => boolean | Promise<boolean>, ms = WAIT_MS) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (await ok()) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return ok();
  };

  /** What lies in this person's mailbox. */
  const boxOf = async (p: Person): Promise<{ auth: Record<string, string>; ids: string[] }> => {
    const [box, at] = [await relayBoxOf(p.seal), Date.now()];
    const r = await fetch(`${RELAY_MAILBOX_URL}/open`, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ box, key: { x: p.seal.x, y: p.seal.y }, at, proof: await relayOpenProof(p.sealPriv, box, at) }),
    });
    if (!r.ok) throw new Error(`das Postfach auf dem Relais-Server öffnete sich nicht (${r.status})`);
    const j = (await r.json()) as { token: string; parcels: { id: string }[] };
    return { auth: { Authorization: `Bearer ${j.token}` }, ids: j.parcels.map((x) => x.id) };
  };
  const empty = async (p: Person) => {
    const { auth, ids } = await boxOf(p);
    for (const id of ids) await fetch(`${RELAY_MAILBOX_URL}/parcel/${id}`, { method: 'DELETE', headers: auth, cache: 'no-store' }).catch(() => null);
  };

  /** A grown-up whose app was open once and is closed now; `takes` = the switch for requests out of houses. */
  const readyAndGone = async (p: Person, takes: boolean) => {
    const line = await goOnline(server, p.acc, p.cert);
    try {
      await ensureLevel(server, p.acc, 18);
      if (takes) {
        const r = await postJson(server, '/contact-request-policy/state', async () => {
          const timestamp = Date.now();
          return {
            deviceId: p.acc.id, house: '1', link: '1', houses: '', timestamp, publicKeyJwk: p.acc.jwk,
            signature: await signAs(p.acc, `contact-request-state|${p.acc.id}|1|1||${timestamp}`),
          };
        });
        if (r.status !== 200) throw new Error(`der Schalter der Person wurde nicht angenommen (${r.status})`);
      }
    } finally {
      line.ws.close();
    }
    await learnSealCert(p.acc.id, p.acc.jwk, p.cert);
  };
  const ask = (p: Person) => pastBrake(() => sendContactRequest(me, p.acc.id, { spaceId: HOUSE, recipientPublicKeyJwk: p.acc.jwk }), (a) => a.braked === true);

  /** The only parcel in `p`'s mailbox, opened as their app opens it. */
  const openOnly = async (p: Person): Promise<{ tag: string; payload: string }> => {
    const { auth, ids } = await boxOf(p);
    if (ids.length !== 1) throw new Error(`im Postfach liegen ${ids.length} Sendungen statt einer`);
    const sealed = await (await fetch(`${RELAY_MAILBOX_URL}/parcel/${ids[0]}`, { headers: auth, cache: 'no-store' })).blob();
    if ((await sealed.text()).includes(me.deviceId)) throw new Error('auf dem Relais-Server steht lesbar, von wem die Sendung ist');
    const item = JSON.parse(new TextDecoder().decode(await decryptFromSender(p.sealPriv, p.acc.id, sealed))) as NestMailItem;
    if (!await nestMailItemHolds({ ...item, seq: 0 }, p.acc.id)) throw new Error('die Unterschrift der abgelegten Sendung hält nicht');
    return JSON.parse(item.inner) as { tag: string; payload: string };
  };
  const isContact = (p: Person) => loadContacts().find((c) => c.deviceId === p.acc.id);

  /** `p`'s app lays a request for this device, or the answer to one of its requests, as the app does. */
  const layFor = async (p: Person, tag: typeof MAILED_REQUEST_TAG | typeof MAILED_ANSWER_TAG = MAILED_REQUEST_TAG): Promise<string> => {
    const id = `testlauf-${newNonce()}`;
    const share = { v: 1 as const, deviceId: p.acc.id, displayName: NAME, publicKeyJwk: p.acc.jwk, exp: Date.now() + 7 * DAY_MS, n: crypto.randomUUID() };
    const inner = JSON.stringify({ tag, payload: JSON.stringify({ payload: encodePayload(share as never), ...(tag === MAILED_REQUEST_TAG ? { space_id: HOUSE } : {}), seal_cert: p.cert }) });
    const sig = await signAs(p.acc, nestMailSignedData(me.deviceId, p.acc.id, id, await sha256hex(inner)));
    const r = await depositRelayMail({
      peerId: me.deviceId, peerJwk: mySeal, mailId: id,
      item: { id, from: p.acc.id, jwk: p.acc.jwk, inner, sig, to: me.deviceId, kind: tag, at: new Date().toISOString() },
    });
    if (r.result !== 'stored') throw new Error(`der Relais-Server nahm die Anfrage nicht an (${r.result} ${r.why})`);
    return `${RELAY_MAILBOX_URL}/box/${await relayBoxOf(mySeal)}/${await relayParcelIdOf(id)}`;
  };
  const lies = async (url: string) => (await fetch(url, { method: 'HEAD', cache: 'no-store' })).status === 200;

  return {
    async laid() {
      await readyAndGone(away, true);
      const r = await ask(away);
      if (!r.ok) throw new Error(`die Anfrage ging nicht raus (${r.reason})`);
      if (!await until(async () => (await boxOf(away)).ids.length > 0)) throw new Error('die Anfrage liegt nicht auf dem Relais-Server');
      const packet = await openOnly(away);
      const frame = JSON.parse(packet.payload) as { payload: string; space_id: string };
      const share = decodePayload(frame.payload);
      if (packet.tag !== MAILED_REQUEST_TAG || share?.deviceId !== me.deviceId || frame.space_id !== HOUSE) throw new Error('die abgelegte Anfrage nennt nicht dieses Gerät und das Haus');
      if (!(share.displayName || share.al_id)) throw new Error('die abgelegte Anfrage nennt weder Namen noch AL-ID');
    },
    async once() {
      await ask(away);
      await new Promise((r) => setTimeout(r, 4_000));
      const n = (await boxOf(away)).ids.length;
      if (n !== 1) throw new Error(`nach der zweiten Anfrage liegen ${n} statt einer`);
    },
    async refused() {
      await readyAndGone(closed, false);
      const r = await ask(closed);
      if (r.ok || r.reason !== 'requests_disabled') throw new Error(`die Anfrage wurde nicht abgelehnt (${r.ok ? 'gesendet' : r.reason})`);
      await new Promise((done) => setTimeout(done, 4_000));
      if ((await boxOf(closed)).ids.length) throw new Error('trotz der Absage liegt eine Anfrage auf dem Relais-Server');
    },
    async shown() {
      await setHouseRequestPolicy(HOUSE, 'allow');
      const url = await layFor(member);
      if (!await until(async () => { await takeRelayMail('test'); return !!getContactRequest(member.acc.id); })) {
        throw new Error('die wartende Anfrage erscheint nicht');
      }
      if (getContactRequest(member.acc.id)?.displayName !== NAME) throw new Error('die Anfrage steht ohne den Namen da');
      if (!await until(async () => !await lies(url), 10_000)) throw new Error('die abgeholte Anfrage liegt noch auf dem Relais-Server');
    },
    async outsider() {
      await setHouseRequestPolicy(HOUSE, 'allow');
      const url = await layFor(outsider);
      await takeRelayMail('test');
      await takeRelayMail('test'); // a round that ran already may have missed it
      if (getContactRequest(outsider.acc.id)) throw new Error('die Anfrage von jemandem außerhalb des Hauses erscheint');
      if (!await lies(url)) throw new Error('die Anfrage wurde verworfen, statt auf einen neueren Stand des Hauses zu warten');
      // In the house now, as after a newer state of it: the same request is shown.
      layMadeUpHouse({ id: HOUSE, me: me.deviceId, role: 'member', others: [member.acc.id, outsider.acc.id] });
      if (!await until(async () => { await takeRelayMail('test'); return !!getContactRequest(outsider.acc.id); })) {
        throw new Error('nach dem Beitritt der Person erscheint ihre wartende Anfrage nicht');
      }
    },
    async answer() {
      // The request `shown` left stands under the requests; the member's app is closed.
      await readyAndGone(member, true);
      answerContactRequest(member.acc.id, 'accept');
      if (!await until(() => !!isContact(member))) throw new Error('nach „Annehmen" steht die Person nicht in den Kontakten');
      if (!await until(async () => (await boxOf(member)).ids.length > 0)) throw new Error('die Zusage liegt nicht auf dem Relais-Server');
      const packet = await openOnly(member);
      const share = decodePayload((JSON.parse(packet.payload) as { payload: string }).payload);
      if (packet.tag !== MAILED_ANSWER_TAG || share?.deviceId !== me.deviceId) throw new Error('die abgelegte Sendung ist keine Zusage dieses Geräts');
      if (packet.payload.includes(HOUSE)) throw new Error('die Zusage nennt das Haus');
      // A resend says it again; there is still one.
      await pastBrake(() => sendSymPairing(me, member.acc.id, member.acc.jwk, false).then((ok) => ({ braked: !ok })), (a) => a.braked);
      await new Promise((r) => setTimeout(r, 4_000));
      await openOnly(member);
    },
    async answered() {
      noteAskedContact(away.acc.id);
      const url = await layFor(away, MAILED_ANSWER_TAG);
      if (!await until(async () => { await takeRelayMail('test'); return !!isContact(away); })) throw new Error('nach der wartenden Zusage steht die Person nicht in den Kontakten');
      if (isContact(away)?.displayName !== NAME) throw new Error('der neue Kontakt steht ohne den Namen da');
      if (!await until(async () => !await lies(url), 10_000)) throw new Error('die abgeholte Zusage liegt noch auf dem Relais-Server');
      // Nobody asked this one: it is dropped, neither a contact nor a request.
      const unbidden = await layFor(unasked, MAILED_ANSWER_TAG);
      if (!await until(async () => { await takeRelayMail('test'); return !await lies(unbidden); })) throw new Error('eine Zusage ohne Anfrage bleibt auf dem Relais-Server liegen');
      if (isContact(unasked) || getContactRequest(unasked.acc.id)) throw new Error('eine Zusage ohne Anfrage verbindet oder erscheint');
      // Removed after I asked: an answer from before does not bring the person back.
      removeContact(away.acc.id);
      const late = await layFor(away, MAILED_ANSWER_TAG);
      if (!await until(async () => { await takeRelayMail('test'); return !await lies(late); })) throw new Error('die Zusage eines gelöschten Kontakts bleibt auf dem Relais-Server liegen');
      if (isContact(away)) throw new Error('eine Zusage bringt einen gelöschten Kontakt zurück');
    },
    async end() {
      for (const p of people) {
        removeContactOutbox('contact-request', p.acc.id);
        removeContactRequest(p.acc.id);
      }
      forgetAsked(people.map((p) => p.acc.id));
      await setHouseRequestPolicy(HOUSE, before.value).catch(() => false);
      // What was laid for this device and not taken is taken now; the house still names both.
      await takeRelayMail('test');
      for (const { acc: { id } } of people) {
        removeContactRequest(id);
        if (loadContacts().some((c) => c.deviceId === id)) removeContact(id);
        clearTombstone('contact', id);
        removeContactOutbox('sym-pairing', id);
        removePersistedChat(id);
        try { getTestBridge().manager.disconnect(deriveRoomId(me.deviceId, id)); } catch { /* no page behind the check */ }
      }
      dropMadeUpHouse(HOUSE);
      await Promise.all([away, closed, member].map((p) => empty(p).catch(() => undefined)));
      const learned = readLocal(LEARNED_IDENTITY_KEYS_KEY);
      if (learned && people.some((p) => learned.includes(p.acc.id))) {
        writeLocal(LEARNED_IDENTITY_KEYS_KEY, JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(learned) as Record<string, unknown>).filter(([k]) => !people.some((p) => p.acc.id === k)))));
      }
    },
  };
}
