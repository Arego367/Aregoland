/**
 * 7091 (card 4 4.28) — a person with two devices asks once and stands once,
 * run by `connection.two-device-request`. Made for the run: two people with
 * two devices each, every device proving the person's account key as the app's
 * share does. They post what the app posts, over the real server, as members
 * of a made-up group, so the switches for requests do not decide (6660).
 * Everything made here is taken away again at the end.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { loadContacts, removeContact } from '@/app/auth/contacts';
import { deriveRoomId, type ContactSharePayload } from '@/app/auth/share';
import { accountDeviceBindingPayload, accountKeyCertPayload } from '@/app/lib/account-key-cert';
import { removePersistedChat } from '@/app/lib/chats';
import { removeContactOutbox } from '@/app/lib/contact-outbox';
import { answerContactRequest } from '@/app/lib/contact-request-notice';
import { addContactRequest, DECLINED_KEY, getContactRequest, loadContactRequests, removeContactRequest } from '@/app/lib/contact-requests';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { buildMenschenEntries, buildMenschenFrom, contactSharePreview, gatherMenschen, type MenschenEntry } from '@/app/lib/menschen';
import { deleteGroupMembers, saveGroupMembers, type GroupMember } from '@/app/lib/menschen-group-members';
import type { P2PManager } from '@/app/lib/p2p-manager';
import { wireName } from '@/app/lib/shareable-name';
import { askAsApp, forgetAsked } from '@/app/lib/testmode/group-contact-check';
import { brakeWaiter, freshAccount, keepOnline, signAs, type VirtualAccount, type KeptLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const NAME = wireName('Testlauf Zwei Geräte');
const WAIT_MS = 25_000;
const DEAD_LINE_WAIT_MS = 100_000;
/** Time for a copy that must NOT show: the ones that did show took under a second. */
const QUIET_MS = 4_000;

export interface TwoDeviceRun {
  /** Both devices of a person ask: one request, one row. */
  once(): Promise<void>;
  /** „Annehmen" leaves no request row; the other device asking again gets the answer, not a row. */
  accept(): Promise<void>;
  /** A row left from before, of a contact's other device, goes by itself. */
  leftover(): Promise<void>;
  /** A row folded over a contact still names the request its tap opens. */
  opens(): Promise<void>;
  /** „Ablehnen" holds for the person's other device too. */
  decline(): Promise<void>;
  end(): void;
}

type Anchor = Pick<ContactSharePayload, 'accountKeyJwk' | 'accountKeyCert' | 'accountKeySignature'>;

/** One person: two devices, one account key. */
export async function madeUpPerson(): Promise<{ devices: VirtualAccount[]; anchor: Map<string, Anchor> }> {
  const [devices, account] = await Promise.all([Promise.all([freshAccount(), freshAccount()]), freshAccount()]);
  const anchor = new Map<string, Anchor>();
  for (const d of devices) {
    anchor.set(d.id, {
      accountKeyJwk: account.jwk,
      accountKeyCert: await signAs(d, accountKeyCertPayload(account.jwk)),
      accountKeySignature: await signAs(account, accountDeviceBindingPayload(d.id)),
    });
  }
  return { devices, anchor };
}

export async function twoDeviceRun(me: UserIdentity, manager: P2PManager, server: VirtualServer, signal: AbortSignal): Promise<TwoDeviceRun> {
  const [yes, no] = await Promise.all([madeUpPerson(), madeUpPerson()]);
  const made = [...yes.devices, ...no.devices];
  const [first, second] = yes.devices;
  const groupId = `testlauf-zwei-geraete-${crypto.randomUUID()}`;
  const declinedBefore = readLocal(DECLINED_KEY);
  const pastBrake = brakeWaiter(signal, 60_000);
  const frames: string[] = [];
  let line: KeptLine | null = null;

  const end = () => {
    line?.close();
    deleteGroupMembers(groupId);
    for (const { id } of made) {
      removeContactRequest(id);
      if (loadContacts().some((c) => c.deviceId === id)) removeContact(id);
      clearTombstone('contact', id);
      removeContactOutbox('sym-pairing', id);
      removePersistedChat(id);
      manager.disconnect(deriveRoomId(me.deviceId, id));
    }
    forgetAsked(made.map((a) => a.id));
    if (declinedBefore === null) dropLocal(DECLINED_KEY); else writeLocal(DECLINED_KEY, declinedBefore);
  };
  const until = async (ok: () => boolean, ms = WAIT_MS) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return ok();
  };
  const quiet = () => new Promise((r) => setTimeout(r, QUIET_MS));
  const ask = (p: typeof yes, d: VirtualAccount) => askAsApp(server, me, d, pastBrake, { displayName: NAME }, p.anchor.get(d.id));
  const stored = (p: typeof yes) => loadContactRequests().filter((r) => p.devices.some((d) => d.id === r.deviceId)).length;
  const rows = (p: typeof yes): MenschenEntry[] => buildMenschenEntries().filter((e) => p.devices.some((d) => d.id === e.id));

  try {
    const row = (id: string, role: GroupMember['role']): GroupMember => ({ deviceId: id, displayName: id === me.deviceId ? wireName(me.displayName) : NAME, role });
    saveGroupMembers(groupId, [row(me.deviceId, 'owner'), ...made.map((d) => row(d.id, 'member'))]);
    line = await keepOnline(server, second, (f) => { frames.push(String(f.type)); });
  } catch (err) {
    end();
    throw err;
  }

  return {
    end,
    async once() {
      // Together, as the person's devices send it.
      await Promise.all(yes.devices.map((d) => ask(yes, d)));
      if (!await until(() => stored(yes) > 0)) throw new Error('die Anfrage kam nicht an');
      await quiet();
      if (stored(yes) !== 1) throw new Error(`eine Person mit zwei Geräten hat ${stored(yes)} Anfragen statt einer`);
      const shown = rows(yes);
      if (shown.length !== 1 || !shown[0].contactRequest) throw new Error(`unter Menschen stehen ${shown.length} Zeilen der Person statt einer Anfrage`);
    },
    async accept() {
      const asked = yes.devices.find((d) => getContactRequest(d.id));
      if (!asked) throw new Error('es steht keine Anfrage zum Annehmen da');
      answerContactRequest(asked.id, 'accept');
      if (!await until(() => loadContacts().some((c) => c.deviceId === asked.id))) throw new Error('nach „Annehmen" steht die Person nicht in den Kontakten');
      frames.length = 0;
      const lostBefore = line!.lost;
      const answered = async (ms?: number) => { await ask(yes, second); return await until(() => frames.includes('sym_pairing'), ms); };
      // 7157: an answer into a line that died is gone; the person's device asks again, as its app does.
      // This device may have spent its four posts of the minute into the dead line by then.
      if (!await answered() && !(line!.lost > lostBefore && await answered(DEAD_LINE_WAIT_MS))) throw new Error('das zweite Gerät der Person bekam auf seine Anfrage keine Antwort');
      await quiet();
      if (stored(yes) || rows(yes).some((e) => e.contactRequest)) throw new Error('nach „Annehmen" steht noch eine Anfrage der Person da');
    },
    async leftover() {
      const contact = yes.devices.find((d) => loadContacts().some((c) => c.deviceId === d.id))!;
      const other = contact === first ? second : first;
      addContactRequest({ deviceId: other.id, displayName: NAME, publicKeyJwk: other.jwk, receivedAt: Date.now(), ...yes.anchor.get(other.id) });
      if (!await until(() => !getContactRequest(other.id), 5_000)) throw new Error('eine liegengebliebene Anfrage eines Kontakts verschwindet nicht von selbst');
    },
    async opens() {
      const contact = yes.devices.find((d) => loadContacts().some((c) => c.deviceId === d.id))!;
      const other = contact === first ? second : first;
      // Without the key's proofs only the folded list knows the two are one person.
      addContactRequest({ deviceId: other.id, displayName: NAME, publicKeyJwk: other.jwk, receivedAt: Date.now() });
      const g = gatherMenschen();
      const list = buildMenschenFrom({ ...g, persons: { ...g.persons, pairs: [...g.persons.pairs, [contact.id, other.id]] } }, {
        name: () => NAME, requestName: () => NAME, sharePreview: contactSharePreview, hidden: () => false,
      }).filter((e) => e.id === contact.id || e.id === other.id);
      if (list.length !== 1 || !list[0].contactRequest) throw new Error(`gefaltet stehen ${list.length} Zeilen da statt einer Anfrage`);
      if (getContactRequest(list[0].requestId ?? '')?.deviceId !== other.id) throw new Error('die Zeile nennt nicht die Anfrage, die ihr Tippen öffnen soll');
      removeContactRequest(other.id);
    },
    async decline() {
      const [asks, later] = no.devices;
      await ask(no, asks);
      if (!await until(() => !!getContactRequest(asks.id))) throw new Error('die Anfrage der zweiten Person kam nicht an');
      answerContactRequest(asks.id, 'reject');
      if (!await until(() => !getContactRequest(asks.id), 5_000)) throw new Error('„Ablehnen" nahm die Anfrage nicht weg');
      await ask(no, later);
      await quiet();
      if (stored(no)) throw new Error('nach „Ablehnen" kommt dieselbe Anfrage vom anderen Gerät der Person wieder');
    },
  };
}
