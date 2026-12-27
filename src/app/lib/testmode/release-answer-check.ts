/**
 * 6682 — a contact released for a child (cards 2.5.8, 4.17, 4.26, 4.30), run by
 * `connection.release-answer` on elternteil: the guardian's app releases
 * accounts made for this run to the linked server child `skript-kind`. Its app takes
 * the release, asks the person and reports the answer back by itself; nothing
 * on the child belongs to the test. At the end every release is taken back, which
 * removes contact and chat at the child.
 *
 * 6660: `connection.release-asked` runs the other order with the same people —
 * the person asked the child first, the guardian's yes is the answer.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { InsertedAtChild } from '@/app/components/ReleaseAnswerNotice';
import { isDeviceId } from '@/app/auth/device-id';
import { getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { encodePayload } from '@/app/auth/share';
import { addContactOutbox, contactOutboxTables, getContactOutboxForTarget, removeContactOutbox, setContactOutboxDeadlines } from '@/app/lib/contact-outbox';
import { expireContactOutbox } from '@/app/lib/contact-pairing';
import { approveContactForChild, loadCallGrants, loadHeldContactRevokes, notifyContactRevoked, releaseAnswerOf, removeCallGrant, ApprovalRateLimited } from '@/app/lib/contact-grants';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { sealCertPayload } from '@/app/lib/device-seal-key';
import { contactDeliveryKey, waitingDeliveryKeys } from '@/app/lib/guardian-delivery-outbox';
import { loadLinkedChildren } from '@/app/lib/guardian-children';
import { LEARNED_IDENTITY_KEYS_KEY, learnSealCert } from '@/app/lib/learned-identity-keys';
import { loadPendingChildRequests, rejectPendingChildRequest } from '@/app/lib/parent-inbox';
import type { ReleaseAnswer } from '@/app/lib/release-answer';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { loadSharedContactProfiles } from '@/app/lib/shared-contact-profiles';
import { wireName } from '@/app/lib/shareable-name';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { brakeWaiter, ensureLevel, freshAccount, goOnline, postJson, signAs, type VirtualAccount, type VirtualLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const NAME = wireName('Testlauf Freigabe');
/** The child's device answers between two scenarios of its own round, its report leaves after a short pause. */
const WAIT_MS = 90_000;
const QUIET_MS = 5_000;

export interface ReleaseAnswerRun {
  /** Switch on: the person gets the child's request with its name, the guardian reads „waiting". */
  waiting(): Promise<void>;
  /** The person accepts: the guardian reads „accepted". */
  accepted(): Promise<void>;
  /** Switch off: no request arrives, the guardian reads „off". */
  off(): Promise<void>;
  /** Switched on, released again: the request arrives, accepting clears the refusal. */
  again(): Promise<void>;
  /** A person who blocked the child: the guardian reads „waiting", nothing of the block — and no „expired after 7 days" at once (6682q). */
  blocked(): Promise<void>;
  /** 6660: a person asks the child; the request lies with the guardian. */
  asked(): Promise<void>;
  /** Released: only the pairing reaches the person, no request; confirmed by their app it reads „accepted". */
  answered(): Promise<void>;
  /** Every release taken back, and the child said so. */
  gone(): Promise<void>;
  end(): Promise<void>;
}

interface Person extends VirtualAccount { line: VirtualLine; frames: Record<string, unknown>[]; sealPrivate: JsonWebKey }

export async function releaseAnswerRun(
  me: UserIdentity, server: VirtualServer, child: { id: string; jwk: JsonWebKey }, signal: AbortSignal,
): Promise<ReleaseAnswerRun> {
  const pastBrake = brakeWaiter(signal);
  const people: Person[] = [];
  const released = new Set<string>();
  let first: Person | null = null;
  let refusing: Person | null = null;
  let asker: Person | null = null;

  const until = async (ok: () => boolean, ms = WAIT_MS) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return ok();
  };

  const person = async (): Promise<Person> => {
    const acc = await freshAccount();
    const seal = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const [sealPublic, sealPrivate] = await Promise.all([crypto.subtle.exportKey('jwk', seal.publicKey), crypto.subtle.exportKey('jwk', seal.privateKey)]);
    const at = Date.now();
    const cert = { jwk: sealPublic, at, sig: await signAs(acc, sealCertPayload(acc.id, sealPublic, at)) };
    const line = await goOnline(server, acc, cert);
    const p: Person = { ...acc, line, frames: [], sealPrivate };
    people.push(p);
    line.ws.addEventListener('message', (ev) => {
      try { p.frames.push(JSON.parse(String(ev.data)) as Record<string, unknown>); } catch { /* no frame of ours */ }
    });
    await ensureLevel(server, acc, 18);
    // A contact of the guardian: its app knows what the person's phone opens with; the child learns it only from there.
    if (!await learnSealCert(acc.id, acc.jwk, cert)) throw new Error('die Siegel-Beglaubigung der Person wurde nicht angenommen');
    return p;
  };

  const requests = (p: Person) => p.frames.filter((f) => f.type === 'contact_request' && atob(String(f.payload)).includes(child.id));

  const release = async (p: Person) => {
    p.frames.length = 0;
    released.add(p.id);
    try {
      await approveContactForChild({
        signingKey: getSigningKey(me), guardianId: me.deviceId, childId: child.id,
        contactDeviceId: p.id, contactDisplayName: NAME, contactPublicKeyJwk: p.jwk, childPublicKeyJwk: child.jwk,
      });
    } catch (err) {
      if (err instanceof ApprovalRateLimited) throw new Error('der Server bremst Freigaben (429) — nicht geprüft');
      throw err;
    }
  };

  const reads = async (p: Person, want: ReleaseAnswer, when: string) => {
    if (await until(() => releaseAnswerOf([child.id], p.id) === want)) return;
    throw new Error(`${when}: beim Verwalter steht „${releaseAnswerOf([child.id], p.id) ?? 'nichts'}" statt „${want}"`);
  };

  /** 7076: the done page of „Beim Kind einfügen" with the answer that stands here — „as soon as they accept" only while it is open. */
  const pageSays = (p: Person, promise: boolean, refusal: boolean) => {
    const probe = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:390px');
    try {
      flushSync(() => probe.root.render(createElement(InsertedAtChild, { contact: NAME, child: 'Kind', answer: releaseAnswerOf([child.id], p.id), onDone: () => {} })));
      const text = probe.host.textContent ?? '';
      for (const [key, options, want] of [
        ['contactDetail.insertAtChildPendingHint', { contact: NAME }, promise],
        ['contactRequest.refusedLink', { name: NAME }, refusal],
      ] as const) {
        const line = i18n.t(key, options) as string;
        if (text.includes(line) !== want) throw new Error(`auf der Seite „Beim Kind einfügen" ${want ? 'fehlt' : 'steht'} „${line}"`);
      }
    } finally {
      probe.done();
    }
  };

  const mustArrive = async (p: Person, when: string) => {
    if (!await until(() => requests(p).length > 0)) throw new Error(`${when}: die Anfrage des Kindes kam nicht an`);
    const said = await decryptStringFromSender(p.sealPrivate, p.id, String(requests(p)[0].sealed ?? ''))
      .then((text) => JSON.parse(text) as { displayName?: string; al_id?: string }, () => null);
    if (!said) throw new Error(`${when}: der Name in der Anfrage lässt sich nicht öffnen, dort steht „Unbekannt"`);
    if (said.displayName) return;
    // 6682r: a child that gave itself no name sends none, only its AL-ID (the same as 6660ca).
    const alId = loadLinkedChildren().find((c) => c.childId === child.id)?.alId;
    // The profile the child sent; its contact entry may hold the AL-ID or a name from the linking.
    const own = loadSharedContactProfiles()[child.id]?.displayName?.trim();
    if (own && own !== alId && !isDeviceId(own)) throw new Error(`${when}: die Anfrage trägt keinen Namen, das Kind heißt hier „${own}"`);
    if (!said.al_id || (alId && said.al_id !== alId)) throw new Error(`${when}: das Kind hat keinen Namen, und die Anfrage nennt die AL-ID „${said.al_id ?? ''}" statt „${alId ?? ''}"`);
  };

  /**
   * 6682q: a block ends a waiting job at once. Its notice („after 7 days") comes
   * at the job's own deadline, not then — on this device's own outbox, with a
   * job to nobody that is gone again before anything is sent.
   */
  const endedByNoStaysQuiet = async () => {
    const { id } = await freshAccount();
    const queuedAt = Date.now();
    addContactOutbox({ kind: 'sym-pairing', targetDeviceId: id, queuedAt });
    try {
      setContactOutboxDeadlines(id, queuedAt);
      const said = expireContactOutbox().some((i) => i.targetDeviceId === id);
      const job = getContactOutboxForTarget(id)[0];
      if (said) throw new Error('nach einem Nein heißt es sofort „nach 7 Tagen abgelaufen"');
      if (job?.triesUntil !== queuedAt) throw new Error('ein Nein beendet das Versuchen nicht');
      if (job.noticeAt !== queuedAt + contactOutboxTables().maxAgeMs) throw new Error('nach einem Nein kommt der Hinweis nicht am Ende der sieben Tage');
    } finally {
      removeContactOutbox('sym-pairing', id);
    }
  };

  const post = (p: Person, kind: 'sym-pairing' | 'contact-request') =>
    pastBrake(() => postJson(server, `/${kind}/${encodeURIComponent(child.id)}`, async () => {
      const timestamp = Date.now();
      return {
        payload: encodePayload({ v: 1, deviceId: p.id, displayName: '', publicKeyJwk: p.jwk, exp: timestamp + 600_000, n: crypto.randomUUID() }),
        sealed: await encryptStringForRecipient(child.id, child.jwk, JSON.stringify({ displayName: NAME })),
        signature: await signAs(p, `${kind}|${p.id}|${child.id}|${timestamp}`),
        timestamp,
      };
    }), (a) => a.status === 429);

  /** „Annehmen" in the person's app: the pairing goes back. */
  const accept = async (p: Person) => {
    const r = await post(p, 'sym-pairing');
    if (r.status !== 202 && r.status !== 200) throw new Error(`das Annehmen kam beim Server nicht an (${r.status} ${String(r.json?.error ?? '')})`);
  };

  const cardsOf = (p: Person) => loadPendingChildRequests().filter((c) => c.childId === child.id && c.fromDeviceId === p.id);

  const linkSwitch = async (p: Person, on: boolean) => {
    const r = await postJson(server, '/contact-request-policy/state', async () => {
      const timestamp = Date.now();
      const link = on ? '1' : '0';
      return {
        deviceId: p.id, house: '-', link, houses: '-', timestamp, publicKeyJwk: p.jwk,
        signature: await signAs(p, `contact-request-state|${p.id}|-|${link}|-|${timestamp}`),
      };
    });
    if (r.status !== 200) throw new Error(`der Schalter der Person wurde nicht angenommen (${r.status} ${String(r.json?.error ?? '')})`);
  };

  const takeBack = async () => {
    const ids = [...released];
    released.clear();
    for (const id of ids) removeCallGrant(child.id, id);
    if (ids.length) await notifyContactRevoked(ids.map((contactId) => ({ childId: child.id, contactId })));
    return ids;
  };

  return {
    async waiting() {
      first = await person();
      await release(first);
      await mustArrive(first, 'freigegeben');
      await reads(first, 'waiting', 'Anfrage angekommen, noch nicht beantwortet');
      pageSays(first, true, false);
    },
    async accepted() {
      await accept(first!);
      await reads(first!, 'accepted', 'angenommen');
      pageSays(first!, false, false);
    },
    async off() {
      refusing = await person();
      await linkSwitch(refusing, false);
      await release(refusing);
      await reads(refusing, 'off', 'Schalter aus');
      pageSays(refusing, false, true);
      if (requests(refusing).length) throw new Error('die abgelehnte Anfrage kam trotzdem an');
    },
    async again() {
      await linkSwitch(refusing!, true);
      await release(refusing!);
      await mustArrive(refusing!, 'erneut gesendet');
      await reads(refusing!, 'waiting', 'erneut gesendet');
      await accept(refusing!);
      await reads(refusing!, 'accepted', 'nach der Absage angenommen');
    },
    async blocked() {
      await endedByNoStaysQuiet();
      const p = await person();
      const r = await postJson(server, '/contact-ban', async () => {
        const timestamp = Date.now();
        return {
          target_id: child.id, timestamp, blocker_public_key_jwk: p.jwk,
          signature: await signAs(p, `contact-ban-set|${p.id}|${child.id}|${timestamp}`),
        };
      }, { 'x-aregoland-id': p.id });
      if (r.status !== 200) throw new Error(`/contact-ban antwortete ${r.status} (${String(r.json?.error ?? '')})`);
      await release(p);
      // The release itself has to be there first, or „waiting" says nothing.
      if (!await until(() => !waitingDeliveryKeys([child.id], '').has(contactDeliveryKey(p.id)))) throw new Error('das Kind hat die Freigabe nicht bestätigt');
      await new Promise((r2) => setTimeout(r2, QUIET_MS));
      if (requests(p).length) throw new Error('die Anfrage eines blockierten Kindes kam an');
      await reads(p, 'waiting', 'das Kind ist blockiert');
      // 6682x: seven days without an answer — the same for a block; read with a clock that far ahead.
      const askedAt = loadCallGrants().find((g) => g.childId === child.id && g.contactId === p.id)?.askedAt;
      if (!askedAt) throw new Error('das Kind meldet nicht, wann es gefragt hat');
      const late = askedAt + contactOutboxTables().maxAgeMs;
      const [before, after] = [releaseAnswerOf([child.id], p.id, late - 1), releaseAnswerOf([child.id], p.id, late)];
      if (before !== 'waiting' || after !== 'silent') throw new Error(`nach sieben Tagen ohne Antwort steht „${after ?? 'nichts'}" (davor „${before ?? 'nichts'}")`);
    },
    async asked() {
      asker = await person();
      const r = await post(asker, 'contact-request');
      if (r.status !== 202 && r.status !== 200) throw new Error(`die Anfrage an das Kind kam beim Server nicht an (${r.status} ${String(r.json?.error ?? '')})`);
      if (!await until(() => cardsOf(asker!).length > 0)) throw new Error('die Anfrage der Person liegt nicht unter „Familie & Kinder"');
    },
    async answered() {
      const p = asker!;
      await release(p);
      // 6682aw: the release is the answer, wherever it was given — never asked about again.
      if (cardsOf(p).some((c) => !c.answeredAt)) throw new Error('unter „Familie & Kinder" steht die Anfrage nach der Freigabe noch mit „Annehmen"');
      if (!await until(() => p.frames.some((f) => f.type === 'sym_pairing'))) throw new Error('die Zusage des Kindes kam bei der Person nicht an');
      // A request of the child would come right behind it, and again from its resends.
      await new Promise((r) => setTimeout(r, QUIET_MS));
      if (requests(p).length) throw new Error('das Kind schickt der Person eine Kontakt-Anfrage, obwohl sie selbst gefragt hatte');
      await reads(p, 'waiting', 'zugesagt, von der App der Person noch nicht bestätigt');
      await accept(p);
      await reads(p, 'accepted', 'von der App der Person bestätigt');
      if (requests(p).length) throw new Error('das Kind schickt der Person nach der Bestätigung noch eine Kontakt-Anfrage');
    },
    async gone() {
      const ids = await takeBack();
      const held = () => loadHeldContactRevokes([child.id]).filter((h) => ids.includes(h.contactId));
      if (!await until(() => held().length === 0)) throw new Error(`das Kind hat ${held().length} von ${ids.length} Rücknahmen nicht bestätigt`);
    },
    async end() {
      const learned = readLocal(LEARNED_IDENTITY_KEYS_KEY);
      if (learned) {
        const kept = Object.entries(JSON.parse(learned) as Record<string, unknown>).filter(([id]) => !people.some((p) => p.id === id));
        writeLocal(LEARNED_IDENTITY_KEYS_KEY, JSON.stringify(Object.fromEntries(kept)));
      }
      for (const p of people) {
        p.line.ws.close();
        for (const c of cardsOf(p)) rejectPendingChildRequest(c.id);
      }
      await takeBack();
    },
  };
}
