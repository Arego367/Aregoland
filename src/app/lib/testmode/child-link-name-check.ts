/**
 * 7105 (cards 2.5.3a, 2.5.3b) — a child link request says who asks, run by
 * `family.link-name`. The other side is made up for the run and speaks over the
 * real server: once a child asks this device, once this device asks a guardian
 * while the account already has another. Nobody confirms, so nothing is linked;
 * everything laid here is taken away again at the end.
 */

import { getSigningKey, normalizeAlId, type UserIdentity } from '@/app/auth/identity';
import { deriveDeviceIdFromJwk, signData } from '@/app/auth/crypto';
import { resolveKnownContactRequestName } from '@/app/lib/app-helpers';
import { NAME_ASKS, ownLinkWho } from '@/app/lib/child-link-name';
import { childLinkConsentRequestSignedData, childLinkSignedData, clearPendingChildLink, flushChildLinkRequests, loadPendingChildLinks, savePendingChildLink } from '@/app/lib/child-link-pending';
import { loadIncomingChildLinkRequests, removeIncomingChildLinkRequest } from '@/app/lib/child-link-requests';
import { CHILD_LINK_TICKETS_KEY, issueChildLinkTicket } from '@/app/lib/child-link-tickets';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { relayToInbox } from '@/app/lib/inbox-relay';
import { LEARNED_IDENTITY_KEYS_KEY, learnIdentityKeyFromPresence } from '@/app/lib/learned-identity-keys';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { goOnline, signAs, type VirtualAccount, type VirtualLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const CHILD = { displayName: 'Testlauf Kind', al_id: 'AL-TESTLAUF-1' };
const GUARDIAN = { displayName: 'Testlauf Elternteil', al_id: 'AL-TESTLAUF-2' };
const WAIT_MS = 20_000;

type Frame = Record<string, unknown>;
type Person = VirtualAccount & { opens: JsonWebKey };
type Said = { displayName?: string; al_id?: string };

export interface LinkNameRun {
  /** A request without a name waits here, and this device asks who asks. */
  asked(): Promise<void>;
  /** The answer names the child at the waiting request. */
  named(): Promise<void>;
  /** A nameless copy of the request that comes later leaves the name. */
  kept(): Promise<void>;
  /** An answer this device cannot open: it stops asking, and the request stays without a name. */
  shut(): Promise<void>;
  /** This device's own request tells the guardian asking back its name, and nobody else. */
  told(): Promise<void>;
  /** The guardian the account already has reads who the second one is. */
  second(): Promise<void>;
  end(): void;
}

/** An account whose identity key also opens what is sealed for it, as a plain phone's does. */
async function person(): Promise<Person> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const jwk = { kty, crv, x, y } as JsonWebKey;
  return { id: await deriveDeviceIdFromJwk(jwk), jwk, priv: pair.privateKey, opens: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

export async function linkNameRun(me: UserIdentity, server: VirtualServer, signal: AbortSignal): Promise<LinkNameRun> {
  const [child, closed, guardian, existing, other] = await Promise.all([person(), person(), person(), person(), person()]);
  const people = [child, closed, guardian, existing];
  const frames = new Map<string, Frame[]>(people.map((p) => [p.id, []]));
  const lines: VirtualLine[] = [];
  const tickets: string[] = [];
  const waiting = () => loadIncomingChildLinkRequests().find((r) => r.childId === child.id);
  const got = (acc: VirtualAccount, type: string) => (frames.get(acc.id) ?? []).filter((f) => f.type === type);

  const until = async (ok: () => boolean | Promise<boolean>, ms = WAIT_MS) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (await ok()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return ok();
  };
  /** What was sealed for `acc` in this frame; null when there is nothing or it stays shut. */
  const opened = async (acc: Person, f: Frame | undefined): Promise<Said | null> => {
    if (typeof f?.sealed !== 'string') return null;
    try {
      return JSON.parse(await decryptStringFromSender(acc.opens, acc.id, f.sealed)) as Said;
    } catch { return null; }
  };
  const says = (what: string, said: Said | null, want: Said) => {
    if (!said) throw new Error(`${what}: kein Name darin, der sich öffnen lässt`);
    if ((said.displayName ?? '') !== (want.displayName ?? '') || (said.al_id ?? '') !== (want.al_id ?? '')) {
      throw new Error(`${what}: „${said.displayName ?? ''}" / „${said.al_id ?? ''}" statt „${want.displayName ?? ''}" / „${want.al_id ?? ''}"`);
    }
  };
  const own = (): Said => { const w = ownLinkWho(me); return { displayName: w.displayName, al_id: w.alId }; };

  const end = () => {
    for (const l of lines) l.ws.close();
    removeIncomingChildLinkRequest(child.id);
    removeIncomingChildLinkRequest(closed.id);
    clearPendingChildLink(guardian.id);
    // The one-time parts of this run go; the ones a person's open code holds stay.
    const issued = readLocal(CHILD_LINK_TICKETS_KEY);
    if (issued && tickets.some((x) => issued.includes(x))) writeLocal(CHILD_LINK_TICKETS_KEY, JSON.stringify((JSON.parse(issued) as { ticket: string }[]).filter((x) => !tickets.includes(x.ticket))));
    const learned = readLocal(LEARNED_IDENTITY_KEYS_KEY);
    if (learned && people.some((p) => learned.includes(p.id))) {
      const rest = JSON.parse(learned) as Record<string, unknown>;
      for (const p of people) delete rest[p.id];
      writeLocal(LEARNED_IDENTITY_KEYS_KEY, JSON.stringify(rest));
    }
  };

  /** A child's signed request to this device, with a one-time part of its own. */
  const requestOf = async (acc: Person): Promise<Frame> => {
    const issued = issueChildLinkTicket();
    if (!issued.stored) throw new Error('der Einmal-Teil ließ sich nicht ablegen (Speicher voll?)');
    tickets.push(issued.ticket);
    const timestamp = new Date().toISOString();
    return {
      type: 'child_link_request', parent_id: me.deviceId, child_id: acc.id, child_public_key_jwk: acc.jwk,
      signature: await signAs(acc, childLinkSignedData(acc.id, me.deviceId, timestamp, issued.ticket)), timestamp, link_ticket: issued.ticket,
    };
  };

  let request: Frame = {};
  try {
    for (const p of people) {
      const line = await goOnline(server, p);
      lines.push(line);
      line.ws.addEventListener('message', (ev) => {
        try { frames.get(p.id)!.push(JSON.parse(String(ev.data)) as Frame); } catch { /* no frame of ours */ }
      });
      // As the app: relayed frames reach only a line that sits in its own inbox room.
      line.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${p.id}` }));
    }
    request = await requestOf(child);
  } catch (err) {
    end();
    throw err;
  }

  return {
    end,
    async asked() {
      relayToInbox(me.deviceId, request);
      if (!await until(() => !!waiting())) throw new Error('die Bitte des Kindes kam nicht an');
      if (!await until(() => got(child, 'child_link_name_ask').length > 0)) throw new Error('dieses Gerät fragt nicht nach, wer bittet');
      const ask = got(child, 'child_link_name_ask')[0];
      if (ask.parent_id !== me.deviceId || ask.timestamp !== request.timestamp) throw new Error('die Rückfrage gehört nicht zu dieser Bitte');
      says('die Rückfrage an das Kind', await opened(child, ask), own());
    },
    async named() {
      const key = got(child, 'child_link_name_ask')[0]?.guardian_public_key_jwk as JsonWebKey;
      const cert = got(child, 'child_link_name_ask')[0]?.seal_cert as { jwk?: JsonWebKey } | undefined;
      // As the child's app: to the seal key where the guardian names one.
      const sealed = await encryptStringForRecipient(me.deviceId, cert?.jwk ?? key, JSON.stringify(CHILD));
      relayToInbox(me.deviceId, { ...request, sealed }, undefined, { once: true });
      if (!await until(() => waiting()?.childName !== undefined)) throw new Error('der Name des Kindes steht nicht an der Bitte');
      const r = waiting()!;
      const name = resolveKnownContactRequestName({ deviceId: r.childId, displayName: r.childName, alId: r.childAlId });
      if (name !== CHILD.displayName || r.childAlId !== normalizeAlId(CHILD.al_id)) throw new Error(`an der Bitte steht „${name ?? ''}" / „${r.childAlId ?? ''}"`);
    },
    async kept() {
      const before = waiting()?.receivedAt ?? 0;
      relayToInbox(me.deviceId, request, undefined, { once: true });
      if (!await until(() => (waiting()?.receivedAt ?? 0) > before)) throw new Error('die zweite Bitte ohne Namen kam nicht an');
      if (waiting()?.childName !== CHILD.displayName) throw new Error('eine Bitte ohne Namen nahm den Namen wieder weg');
    },
    async shut() {
      const plain = await requestOf(closed);
      // Sealed to a key this device does not hold, sent at once at every question — as the child's app answers.
      const answer = { ...plain, sealed: await encryptStringForRecipient(me.deviceId, other.jwk, JSON.stringify(CHILD)) };
      let answered = 0;
      relayToInbox(me.deviceId, plain, undefined, { once: true });
      let quietSince = Date.now();
      await until(() => {
        const asks = got(closed, 'child_link_name_ask').length;
        if (asks > NAME_ASKS.times) return true;
        for (; answered < asks; answered++) { relayToInbox(me.deviceId, answer, undefined, { once: true }); quietSince = Date.now(); }
        return asks > 0 && Date.now() - quietSince > 3_000;
      });
      const asks = got(closed, 'child_link_name_ask').length;
      if (!asks) throw new Error('dieses Gerät fragt nicht nach, wer bittet');
      if (asks > NAME_ASKS.times) throw new Error(`dieses Gerät fragt ohne Ende nach (${asks}-mal), obwohl es die Antwort nicht öffnen kann`);
      const r = loadIncomingChildLinkRequests().find((x) => x.childId === closed.id);
      if (!r) throw new Error('die Bitte ohne lesbaren Namen steht nicht mehr da');
      if (r.childName !== undefined) throw new Error('an der Bitte steht ein Name, der sich nicht öffnen ließ');
    },
    async told() {
      const timestamp = new Date().toISOString();
      const nonce = 'abcdef012345';
      savePendingChildLink({
        parentId: guardian.id, childId: me.deviceId, publicKeyJwk: me.publicKeyJwk, timestamp, ticket: nonce,
        signature: await signData(getSigningKey(me), childLinkSignedData(me.deviceId, guardian.id, timestamp, nonce)),
        consentRequests: [{ guardianId: existing.id, signature: await signData(getSigningKey(me), childLinkConsentRequestSignedData(me.deviceId, existing.id, guardian.id, timestamp)) }],
      });
      await learnIdentityKeyFromPresence(existing.id, existing.jwk);
      flushChildLinkRequests();
      if (!await until(() => got(guardian, 'child_link_request').length > 0)) throw new Error('die eigene Bitte kam beim Verwalter nicht an');
      if (got(guardian, 'child_link_request').some((f) => 'sealed' in f)) throw new Error('die Bitte trägt einen Namen, bevor der Schlüssel des Verwalters da ist');
      // As the guardian's app: to this device's seal key where its request names one.
      const cert = got(guardian, 'child_link_request')[0].seal_cert as { jwk?: JsonWebKey } | undefined;
      const ask = async (key: JsonWebKey) => relayToInbox(me.deviceId, {
        type: 'child_link_name_ask', parent_id: guardian.id, child_id: me.deviceId, timestamp, guardian_public_key_jwk: key,
        sealed: await encryptStringForRecipient(me.deviceId, cert?.jwk ?? me.publicKeyJwk, JSON.stringify(GUARDIAN)),
      }, undefined, { once: true });
      // A key that is not the one from the code: no answer with a name.
      await ask(other.jwk);
      await new Promise((r) => setTimeout(r, 3_000));
      if (got(guardian, 'child_link_request').some((f) => 'sealed' in f)) throw new Error('ein fremder Schlüssel bekam den Namen');
      await ask(guardian.jwk);
      if (!await until(() => got(guardian, 'child_link_request').some((f) => 'sealed' in f))) throw new Error('auf die Rückfrage kam kein Name');
      const named = got(guardian, 'child_link_request').find((f) => 'sealed' in f);
      says('die eigene Bitte', await opened(guardian, named), own());
      const name = own().displayName;
      if (name && JSON.stringify({ ...named, sealed: '' }).includes(name)) throw new Error('der Name steht auch offen in der Bitte');
    },
    async second() {
      if (!got(guardian, 'child_link_request').some((f) => f.ask_back === true)) throw new Error('die Bitte sagt nicht, dass der Name des neuen Verwalters noch fehlt');
      const kept = loadPendingChildLinks().find((e) => e.parentId === guardian.id);
      if (kept?.parentName !== GUARDIAN.displayName) throw new Error('der Name des neuen Verwalters wurde nicht behalten');
      if (!await until(() => got(existing, 'child_link_consent_request').some((f) => 'sealed' in f))) throw new Error('die Frage an den vorhandenen Verwalter nennt niemanden');
      const f = got(existing, 'child_link_consent_request').find((x) => 'sealed' in x);
      says('die Frage an den vorhandenen Verwalter', await opened(existing, f), { ...GUARDIAN, al_id: normalizeAlId(GUARDIAN.al_id) ?? undefined });
      if (got(guardian, 'child_link_request').at(-1)?.ask_back) throw new Error('die Bitte fragt weiter nach einem Namen, den sie schon hat');
      // Asked over and over, this device does not answer each time.
      const before = got(guardian, 'child_link_request').length;
      const { timestamp } = got(guardian, 'child_link_request').at(-1)!;
      for (let i = 0; i < NAME_ASKS.times + 4; i++) {
        relayToInbox(me.deviceId, { type: 'child_link_name_ask', parent_id: guardian.id, child_id: me.deviceId, timestamp, guardian_public_key_jwk: guardian.jwk }, undefined, { once: true });
      }
      await new Promise((r) => setTimeout(r, 3_000));
      const more = got(guardian, 'child_link_request').length - before;
      // The request's own copies of the first send can still fall into this span.
      if (more > NAME_ASKS.times + 2) throw new Error(`auf ${NAME_ASKS.times + 4} Rückfragen gingen ${more} Bitten hinaus`);
      if (loadPendingChildLinks().find((e) => e.parentId === guardian.id)?.parentName !== GUARDIAN.displayName) throw new Error('eine Rückfrage ohne Namen nahm den Namen des neuen Verwalters weg');
    },
  };
}
