/**
 * 6660 — a contact out of a shared group (cards 4.9, 4.15, 4.28, 4.29, 4.30),
 * run by `connection.group-contact`: a made-up group of this device whose
 * other members are accounts made for this run. They post what the app posts
 * (a contact request and the heal ask beside it), signed, over the real
 * server; both switches for contact requests stand off on this device meanwhile
 * (6660w; its row at the server keeps what the person set).
 * Everything made here is taken away again at the end.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { UserIdentity } from '@/app/auth/identity';
import { blockContact, loadContacts, removeContact, saveContact, unblockContact } from '@/app/auth/contacts';
import { createSharePayload, deriveRoomId, encodePayload, type ContactSharePayload } from '@/app/auth/share';
import { removePersistedChat } from '@/app/lib/chats';
import { getContactRequest, removeContactRequest } from '@/app/lib/contact-requests';
import { answerContactRequest } from '@/app/lib/contact-request-notice';
import { CONTACT_LINK_POLICY_KEY, CONTACT_REQUEST_POLICY_KEY, internalApplyContactRequestPolicy } from '@/app/lib/contact-request-policy';
import { isContactRequestPending, observePairingPosts } from '@/app/lib/contact-pairing';
import { removeContactOutbox } from '@/app/lib/contact-outbox';
import { askInbox } from '@/app/lib/core/parent-inbox-core';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { getOwnSealCert, sealCertPayload } from '@/app/lib/device-seal-key';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { LEARNED_IDENTITY_KEYS_KEY, learnIdentityKeyFromPresence } from '@/app/lib/learned-identity-keys';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { deleteGroupMembers, saveGroupMembers, type GroupMember } from '@/app/lib/menschen-group-members';
import { noteAskedContact, PAIRING_OFFERS_KEY } from '@/app/lib/pairing-offers';
import type { P2PManager } from '@/app/lib/p2p-manager';
import { wireName, type ShareableName } from '@/app/lib/shareable-name';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { brakeWaiter, freshAccount, goOnline, postJson, signAs, type VirtualAccount, type VirtualLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const NAME = wireName('Testlauf Gruppe');
const WAIT_MS = 25_000;
/** What was sent before the co-member's request and is still not here this long after it was dropped. */
const DROP_WAIT_MS = 4_000;
/**
 * 7008: all test devices share one home address and its 60 pairing posts a
 * minute. When the server holds back (429) what this device sends the member,
 * the app sends it again on its timed resend, the first after 24 to 36 s — later
 * than `WAIT_MS`. Only a brake seen on the last post is waited out, this long.
 */
const BRAKE_WAIT_MS = 100_000;
/** What the server said of a pairing it took (`delivered`; null: it keeps it to itself). */
const HANDED: Record<string, string> = { true: 'zugestellt', false: 'nicht zugestellt', null: 'ohne Auskunft' };

export interface GroupContactRun {
  /** The co-member's request stands under Menschen although the switches are off. */
  arrives(): Promise<void>;
  /** From 12 on nobody hands it to the guardians too (4.31). */
  guardiansSilent(): Promise<void>;
  /** A stranger without a shared group, sent before it, was dropped. */
  strangerDropped(): Promise<void>;
  /** So was a blocked member of the group. */
  blockedDropped(): Promise<void>;
  /** „Annehmen" makes the contact here and answers the other side with a pairing. */
  accept(): Promise<void>;
  /** A contact's member window offers the chat and no „Einfügen". */
  contactWindow(): Promise<void>;
  /** „Einfügen" in the member window sends the request to the member. */
  ask(): Promise<void>;
  /** The window opened anew still says „gesendet", its button off. */
  sent(): Promise<void>;
  /** 7075: asked, connected, removed — the window offers „Einfügen" again at once, and a new ask reads „gesendet". */
  again(): Promise<void>;
  end(): void;
}

export async function groupContactRun(me: UserIdentity, manager: P2PManager, server: VirtualServer, signal: AbortSignal): Promise<GroupContactRun> {
  const { default: GroupMemberSheet } = await import('@/app/components/GroupMemberSheet');
  const [member, blocked, stranger] = await Promise.all([freshAccount(), freshAccount(), freshAccount()]);
  const made = [member, blocked, stranger];
  // 6805: the member opens like a phone whose identity key lies in the hardware
  // — with a seal key only. Its login names none, so this device can know it
  // from nowhere but the request.
  const seal = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const [sealPublic, sealPrivate] = await Promise.all([crypto.subtle.exportKey('jwk', seal.publicKey), crypto.subtle.exportKey('jwk', seal.privateKey)]);
  const sealedAt = Date.now();
  const sealCert = { jwk: sealPublic, at: sealedAt, sig: await signAs(member, sealCertPayload(member.id, sealPublic, sealedAt)) };
  const groupId = `testlauf-gruppe-${crypto.randomUUID()}`;
  const switchesBefore = [CONTACT_REQUEST_POLICY_KEY, CONTACT_LINK_POLICY_KEY].map((key) => [key, readLocal(key)] as const);
  const row = (id: string, role: GroupMember['role'], displayName: ShareableName): GroupMember => ({ deviceId: id, displayName, role });
  const frames: Record<string, unknown>[] = [];
  const pastBrake = brakeWaiter(signal, 60_000);
  /** The server's answers to this device's own posts to the member, since the step began. */
  const answers: { kind: string; status: number; delivered: boolean | null; at: number }[] = [];
  const unobserve = observePairingPosts(({ kind, targetDeviceId, status, delivered }) => { if (targetDeviceId === member.id) answers.push({ kind, status, delivered, at: Date.now() }); });
  let line: VirtualLine | null = null;
  let closeWindow: (() => void) | null = null;

  const end = () => {
    unobserve();
    closeWindow?.();
    line?.ws.close();
    deleteGroupMembers(groupId);
    for (const [key, before] of switchesBefore) { if (before === null) dropLocal(key); else writeLocal(key, before); }
    unblockContact(blocked.id);
    clearTombstone('blocked', blocked.id);
    for (const { id } of made) {
      removeContactRequest(id);
      if (loadContacts().some((c) => c.deviceId === id)) removeContact(id);
      clearTombstone('contact', id);
      removeContactOutbox('contact-request', id);
      removeContactOutbox('sym-pairing', id);
      removePersistedChat(id);
      manager.disconnect(deriveRoomId(me.deviceId, id));
    }
    forgetAsked(made.map((a) => a.id));
    const learned = readLocal(LEARNED_IDENTITY_KEYS_KEY);
    if (learned?.includes(member.id)) {
      const { [member.id]: _gone, ...rest } = JSON.parse(learned) as Record<string, unknown>;
      writeLocal(LEARNED_IDENTITY_KEYS_KEY, JSON.stringify(rest));
    }
  };

  const until = async (ok: () => boolean, ms = WAIT_MS) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return ok();
  };

  /** Both posts of a contact request as the app sends them, from `acc` to this device. */
  const request = (acc: VirtualAccount) => askAsApp(server, me, acc, pastBrake, { displayName: NAME, ...(acc === member ? { seal_cert: sealCert } : {}) });

  /** The member window as the group chat opens it; `buttons` reads the labels it shows. */
  const openWindow = async () => {
    closeWindow?.();
    const { root, done } = probeRoot(signal);
    closeWindow = () => { closeWindow = null; done(); };
    flushSync(() => root.render(createElement(GroupMemberSheet, {
      groupId, member: row(member.id, 'member', NAME), onClose: () => {}, onOpenChat: () => {},
    })));
    const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')];
    const find = (key: string) => buttons().find((b) => b.textContent?.trim() === i18n.t(key));
    if (!await until(() => !!find('groupProfile.openChatBtn'), 5_000)) throw new Error('das Mitglieder-Fenster ging nicht auf');
    return find;
  };
  const got = (type: string) => frames.some((f) => f.type === type);
  /** The app's own post reached the member; a red names what the server answered and whether the member's line still stood. */
  const reached = async (kinds: ('contact-request' | 'sym-pairing')[], missing: () => string) => {
    const since = Date.now();
    const here = () => kinds.every((k) => got(k.replace('-', '_')));
    const braked = () => kinds.some((k) => !got(k.replace('-', '_')) && answers.filter((a) => a.kind === k).at(-1)?.status === 429);
    if (await until(here)) return;
    for (const stop = Date.now() + BRAKE_WAIT_MS; braked() && Date.now() < stop && !signal.aborted;) {
      // A resend the server took is given its moment on the member's line.
      if (await until(() => here() || !braked(), stop - Date.now()) && await until(here, 5_000)) return;
    }
    if (braked()) throw new Error('der Server bremst Kontakt-Anfragen von dieser Adresse (429, alle Geräte dahinter zusammen, 60 pro Minute) — nicht geprüft');
    const said = answers.map((a) => `${a.kind} ${a.status || 'ohne Antwort'}${a.status === 202 ? ` ${HANDED[String(a.delivered)]}` : ''} ${(Math.max(0, a.at - since) / 1000).toFixed(1)} s`).join(', ') || 'nichts gesendet';
    // The line first: a red is cut to what the trail behind it leaves (`withTrail`).
    throw new Error(`${missing()} (${await memberLine()}; Server: ${said})`);
  };
  /**
   * 7157: the server took the pairing (202) and the member's line, open as this
   * page sees it, never brought it. The red says where it was lost: what the
   * line did bring, whether the server still answers on it, and whether a
   * pairing of another account gets through to the member.
   */
  const memberLine = async (): Promise<string> => {
    const ws = line?.ws;
    if (ws?.readyState !== WebSocket.OPEN) return 'Leitung des Mitglieds zu';
    const brought = frames.map((f) => String(f.type)).join(', ') || 'nichts';
    const echo = async () => {
      const seen = frames.filter((f) => f.type === 'auth_challenge').length;
      const t = Date.now();
      ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
      return await until(() => frames.filter((f) => f.type === 'auth_challenge').length > seen, 5_000) ? `Echo ${Date.now() - t} ms` : 'kein Echo in 5 s';
    };
    const answered = await echo();
    const mine = frames.filter((f) => f.type === 'sym_pairing').length;
    const other = await askAsApp(server, { ...me, deviceId: member.id, publicKeyJwk: member.jwk }, stranger, pastBrake, { displayName: NAME })
      .then(async () => (await until(() => frames.filter((f) => f.type === 'sym_pairing').length > mine, 5_000) ? 'kam an' : 'kam nicht an'), (e: unknown) => `ging nicht hinaus: ${(e as Error).message}`);
    return `Leitung des Mitglieds offen, brachte ${brought}, ${answered}, Kopplung eines anderen Kontos ${other}`;
  };
  /** What this device sealed for the member, opened as a phone with a seal key only; null when it stays shut. */
  const opened = (type: string) => decryptStringFromSender(sealPrivate, member.id, String(frames.find((f) => f.type === type)?.sealed ?? ''))
    .then((text) => JSON.parse(text) as { displayName?: string; al_id?: string; seal_cert?: { sig?: string } }, () => null);
  const isContact = () => loadContacts().some((c) => c.deviceId === member.id);

  try {
    saveGroupMembers(groupId, [row(me.deviceId, 'owner', wireName(me.displayName)), row(member.id, 'member', NAME), row(blocked.id, 'member', NAME)]);
    blockContact(blocked.id);
    internalApplyContactRequestPolicy('block');
    internalApplyContactRequestPolicy('block', 'link');
    line = await goOnline(server, member);
    line.ws.addEventListener('message', (ev) => {
      try { frames.push(JSON.parse(String(ev.data)) as Record<string, unknown>); } catch { /* no frame of ours */ }
    });
  } catch (err) {
    end();
    throw err;
  }

  return {
    end,
    async arrives() {
      await request(stranger);
      await request(blocked);
      await request(member);
      if (!await until(() => !!getContactRequest(member.id))) throw new Error('die Anfrage eines Mitglieds kam bei ausgeschaltetem Schalter nicht an');
      await new Promise((r) => setTimeout(r, DROP_WAIT_MS));
    },
    async guardiansSilent() {
      // The day mark of a request handed to the guardians: free = none was handed on.
      const mark = { from: member.id, kind: 'connect' };
      const now = Date.now();
      if (!askInbox<{ go: boolean }>(true, { op: 'mark', ...mark, now }).go) throw new Error('ab 12 ging die Anfrage auch an die Verwalter');
      askInbox(true, { op: 'forget', ...mark, at: now });
    },
    async strangerDropped() {
      if (getContactRequest(stranger.id)) throw new Error('die Anfrage eines Fremden ohne gemeinsame Gruppe steht unter Menschen, obwohl der Schalter aus ist');
    },
    async blockedDropped() {
      if (getContactRequest(blocked.id)) throw new Error('die Anfrage eines blockierten Mitglieds steht unter Menschen');
    },
    async accept() {
      frames.length = 0;
      answers.length = 0;
      answerContactRequest(member.id, 'accept');
      if (!await until(isContact)) throw new Error('nach „Annehmen" steht das Mitglied nicht in den Kontakten');
      await reached(['sym-pairing'], () => 'das Mitglied bekam nach „Annehmen" keine Kopplung zurück');
      const said = await opened('sym_pairing');
      if (!said) throw new Error('das Mitglied kann den Namen in der Antwort nicht öffnen und liest „Du bist jetzt mit Unbekannt verbunden"');
      const own = createSharePayload(me);
      if ((said.displayName ?? '') !== own.displayName || said.al_id !== own.al_id) throw new Error(`die Antwort nennt „${said.displayName ?? ''}" / „${said.al_id ?? ''}" statt „${own.displayName}" / „${own.al_id ?? ''}"`);
    },
    async contactWindow() {
      const find = await openWindow();
      if (find('spaces.insertContact') || find('contactRequest.sentToast')) throw new Error('das Fenster eines Kontakts bietet „Einfügen" an');
      closeWindow?.();
    },
    async ask() {
      removeContact(member.id);
      removeContactOutbox('sym-pairing', member.id);
      forgetAsked([member.id]);
      if (!await learnIdentityKeyFromPresence(member.id, member.jwk)) throw new Error('der Schlüssel des Mitglieds wurde nicht gelernt');
      frames.length = 0;
      answers.length = 0;
      const find = await openWindow();
      const button = find('spaces.insertContact');
      if (!button) throw new Error('das Fenster eines Nicht-Kontakts zeigt kein „Einfügen"');
      if (button.getBoundingClientRect().height < 44) throw new Error(`„Einfügen" ist nur ${Math.round(button.getBoundingClientRect().height)} px hoch`);
      button.click();
      await reached(['contact-request', 'sym-pairing'], () => `beim Mitglied kam an: ${frames.map((f) => String(f.type)).join(', ') || 'nichts'}`);
      // 6805: a device that opens with a seal key names it in both posts.
      const cert = getOwnSealCert();
      for (const type of ['contact_request', 'sym_pairing']) {
        const said = await opened(type);
        if (!said) throw new Error(`das Mitglied kann den Namen in ${type} nicht öffnen und liest „Unbekannt"`);
        if ((said.seal_cert?.sig ?? null) !== (cert?.sig ?? null)) throw new Error(`${type} ${cert ? 'nennt den Siegel-Schlüssel dieses Geräts nicht, die Antwort bliebe hier „Unbekannt"' : 'nennt einen Siegel-Schlüssel, den dieses Gerät nicht hat'}`);
      }
      if (!await until(() => !!find('contactRequest.sentToast'), 10_000)) throw new Error('nach dem Tippen steht nicht „Kontaktanfrage gesendet"');
    },
    async sent() {
      if (!isContactRequestPending(me, member.id)) throw new Error('die gesendete Anfrage steht nicht im Speicher');
      const find = await openWindow();
      const button = find('contactRequest.sentToast');
      if (!button) throw new Error('neu geöffnet zeigt das Fenster nicht mehr „Kontaktanfrage gesendet"');
      if (!button.disabled) throw new Error('„Kontaktanfrage gesendet" lässt sich noch einmal antippen');
      closeWindow?.();
    },
    async again() {
      const find = await openWindow();
      saveContact({ deviceId: member.id, displayName: '', publicKeyJwk: member.jwk, addedAt: new Date().toISOString() });
      if (!await until(() => !find('contactRequest.sentToast') && !find('spaces.insertContact'), 5_000)) throw new Error('das Fenster bietet einem Kontakt noch eine Anfrage an');
      removeContact(member.id);
      if (!await until(() => !!find('spaces.insertContact'), 5_000)) throw new Error('nach „Kontakt entfernen" steht nicht wieder „Einfügen"');
      if (find('spaces.insertContact')!.disabled) throw new Error('„Einfügen" lässt sich nach dem Entfernen nicht antippen');
      // The next moment: an ask counts from after the removal.
      await new Promise((r) => setTimeout(r, 50));
      noteAskedContact(member.id);
      if (!isContactRequestPending(me, member.id)) throw new Error('die neue Anfrage nach dem Entfernen zählt nicht als gesendet');
      closeWindow?.();
    },
  };
}

/**
 * Both posts of a contact request as the app sends them, from `acc` to this
 * device: `said` is the sealed part, `anchor` what the open payload carries
 * besides (the account key's proofs).
 */
export async function askAsApp(server: VirtualServer, me: Pick<UserIdentity, 'deviceId' | 'publicKeyJwk'>, acc: VirtualAccount, pastBrake: ReturnType<typeof brakeWaiter>, said: Record<string, unknown>, anchor: Partial<ContactSharePayload> = {}): Promise<void> {
  for (const kind of ['contact-request', 'sym-pairing'] as const) {
    const r = await pastBrake(() => postJson(server, `/${kind}/${encodeURIComponent(me.deviceId)}`, async () => {
      const timestamp = Date.now();
      return {
        payload: encodePayload({ v: 1, deviceId: acc.id, displayName: '', publicKeyJwk: acc.jwk, exp: timestamp + 600_000, n: crypto.randomUUID(), ...anchor }),
        sealed: await encryptStringForRecipient(me.deviceId, me.publicKeyJwk, JSON.stringify({ ...said, ...(kind === 'sym-pairing' ? { heal_ask: true } : {}) })),
        signature: await signAs(acc, `${kind}|${acc.id}|${me.deviceId}|${timestamp}`),
        timestamp,
      };
    }), (a) => a.status === 429);
    // 6660w: with the person's own switch off the request is refused; a
    // co-member's heal ask, the second post, arrives all the same.
    const refused = kind === 'contact-request' && r.status === 403 && r.json?.error === 'requests_disabled';
    if (r.status !== 202 && !refused) throw new Error(`/${kind} antwortete ${r.status} (${String(r.json?.error ?? '')})`);
  }
}

/** Takes the asked notes for `ids` out of the store, every other note stays. */
export function forgetAsked(ids: string[]): void {
  const raw = readLocal(PAIRING_OFFERS_KEY);
  if (raw === null) return;
  const store = JSON.parse(raw) as { asked?: { target?: string }[] };
  if (!Array.isArray(store.asked)) return;
  writeLocal(PAIRING_OFFERS_KEY, JSON.stringify({ ...store, asked: store.asked.filter((a) => !ids.includes(a.target ?? '')) }));
}

/**
 * The guardian's card for a child's ask out of a group: from what the child's
 * device sends to what the card draws, on a narrow column. Not in it: the
 * sealed way between the two devices (by hand, P428).
 */
export async function guardianCard(signal: AbortSignal): Promise<void> {
  const [{ default: ParentInboxReason }, { askedFromGroup, contactApprovalPayload }] = await Promise.all([
    import('@/app/components/settings/ParentInboxReason'), import('@/app/lib/parent-inbox-forwarding'),
  ]);
  const ask = { fromDeviceId: 'testlauf', fromDisplayName: NAME, fromGroup: true };
  const said = i18n.t('settings.parentInboxFromGroup', { name: 'Mia' });
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:0;top:0;width:240px;visibility:hidden');
  try {
    const draw = (req: Record<string, unknown>) => {
      flushSync(() => root.render(createElement(ParentInboxReason, { req: { kind: 'connect', initiatedByChild: true, ...req }, childName: 'Mia' })));
      return host.textContent ?? '';
    };
    const named = draw(askedFromGroup(contactApprovalPayload({ ...ask, groupName: 'Klettern am Dienstag' })));
    const group = i18n.t('settings.calendarInviteRequestGroup', { group: 'Klettern am Dienstag' });
    if (named !== said + group) throw new Error(`die Karte sagt „${named}" statt „${said}" und „${group}"`);
    const line = host.querySelector('span');
    if (host.scrollWidth > 241) throw new Error(`der Satz läuft über den Rand (${host.scrollWidth} px in 240)`);
    if (!line || line.getBoundingClientRect().height < 24) throw new Error('der Satz bricht auf schmaler Breite nicht um');
    const nameless = draw(askedFromGroup(contactApprovalPayload({ ...ask, groupName: '' })));
    if (nameless !== said) throw new Error(`ohne Gruppennamen sagt die Karte „${nameless}"`);
    const scanned = draw(askedFromGroup(contactApprovalPayload({ ...ask, fromGroup: false })));
    if (scanned !== i18n.t('settings.parentInboxScanned', { name: 'Mia' })) throw new Error(`nach einem Scan sagt die Karte „${scanned}"`);
  } finally {
    done();
  }
}
