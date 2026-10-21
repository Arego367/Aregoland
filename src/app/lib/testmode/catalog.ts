/**
 * The scenarios themselves (3461e). One list for every device; what a device
 * runs of it decides `runnableScenarios` (scenarios.ts). A new function adds
 * its scenario here (plan 3461a point 6).
 */

import type { Scenario } from '@/app/lib/testmode/scenarios';
import { apiUrl, serverHttpBase } from '@/app/lib/server-base';
import { sealMessage, solveWork } from '@/app/lib/support-outside';
import { fetchOutsideChallenge, sendOutsideMessage } from '@/app/lib/support-outside-net';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { sendContactRequest } from '@/app/lib/contact-pairing';
import { isAccountUnverified } from '@/app/lib/child-lock';
import { loadContacts } from '@/app/auth/contacts';
import { getContactOutboxForTarget } from '@/app/lib/contact-outbox';
import { loadContactRequests } from '@/app/lib/contact-requests';
import { loadCalendarEvents, saveCalendarEvents } from '@/app/lib/calendar-events-store';
import type { CalendarEvent } from '@/app/types';
import type { ShareableName } from '@/app/lib/shareable-name';
import { loadCallLog } from '@/app/lib/calls';
import { callDiagnosticsTrail, trailTail } from '@/app/lib/call-diagnostics';
import { ERROR_MAX } from '@/app/lib/testmode/runner';
import { armedForIncomingCall, busyNonce, pageHidden, setOwnCall } from '@/app/lib/testmode/partner-half';
import { isTauri } from '@/app/lib/tauri-bridge';
import { getShellInfo, hasNativeHardwareKeyApi, nativeDeleteHardwareKey, nativeGenerateHardwareKey, nativeSignWithHardwareKey } from '@/app/lib/native/bridge';
import { signData, verifyAnyIdentitySignature } from '@/app/auth/crypto';
import { getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { proofHeaders } from '@/app/lib/proof-headers';
import { fetchChildAccountAnchor } from '@/app/lib/child-account-anchor';
import { SELF_DETERMINATION_FSK } from '@/app/lib/child-lock';
import { hasPrivacyConsent } from '@/app/lib/privacy-consent';
import { askAccountTruth, askChildStillLinked } from '@/app/lib/account-truth';
import { cancelReminder, scheduleReminder } from '@/app/lib/reminder-scheduler';
import { readAllReminders } from '@/app/lib/reminder-store';
import { extractSlug } from '@/public-root';
import i18n, { knowsLanguage } from '@/i18n/i18n';
import { loadLocale, loadLocaleFromBundle } from '@/i18n/locale-loader';
import { CHAT_EVENTS, hasReceipt, isContact, newNonce, partnerContact, partners, sendTestPicture, sendText, testFileName, testText, waitFor } from '@/app/lib/testmode/peer';

const serverVersion: Scenario = {
  id: 'connection.server-version',
  category: 'connection',
  needs: [],
  sections: ['0.130'],
  steps: ['request', 'answer'],
  timeoutMs: 20_000,
  async run(ctx) {
    const res = await ctx.step('request', () =>
      fetch(apiUrl('/version'), { cache: 'no-store', signal: ctx.signal }),
    );
    await ctx.step('answer', async () => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { buildCommit?: unknown };
      if (typeof body.buildCommit !== 'string' || !body.buildCommit) throw new Error('no buildCommit in the answer');
    });
  },
};

/**
 * 3479: a partner is asked at most once in this time — the request's own
 * resend carries it on, and every round asking anew filled the target's
 * hourly pot on the server until the request itself came back refused.
 */
export const CONTACT_ASK_GAP_MS = 10 * 60_000;
const askedAt = new Map<string, number>();

/**
 * 3461g: the test devices know each other — every partner role's account is a
 * contact. Sends a request where one is missing; the partner's device accepts
 * it by itself (partner-half.ts).
 */
const contacts: Scenario = {
  id: 'connection.contacts',
  category: 'connection',
  needs: ['partner'],
  sections: ['4.28'],
  steps: ['partners', 'request', 'mutual'],
  timeoutMs: 120_000,
  async run(ctx) {
    const list = await ctx.step('partners', () => partners());
    const missing = list.filter((p) => !isContact(p.deviceId));
    await ctx.step('request', async () => {
      // 3461ec: a level-0 account asks nobody (441i) — say so instead of a bare „failed".
      if (missing.length && isAccountUnverified()) {
        throw new Error('das Testkonto steht auf Stufe 0 und darf niemanden um Kontakt bitten (Einstellungen → FSK-Stufe → Deine Stufe)');
      }
      const { identity } = getTestBridge();
      const now = Date.now();
      for (const p of missing) {
        if (now - (askedAt.get(p.deviceId) ?? 0) < CONTACT_ASK_GAP_MS) continue;
        const r = await sendContactRequest(identity, p.deviceId);
        if (!r.ok) throw new Error(`Anfrage an ${p.role}: ${r.reason ?? 'failed'}`);
        askedAt.set(p.deviceId, now);
      }
    });
    await ctx.step('mutual', async () => {
      try {
        await waitFor(
          () => list.every((p) => isContact(p.deviceId)),
          ['aregoland-contacts-changed', ...CHAT_EVENTS],
          90_000,
          ctx.signal,
          'kein Kontakt',
        );
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        // 3461eu: which half of each pair is missing, read when the wait ends.
        const open = list.filter((p) => !loadContacts().some((c) => c.deviceId === p.deviceId));
        throw new Error(`kein Kontakt mit ${open.map((p) => `${p.role} (${pairHalf(p.deviceId)})`).join(', ')} (90 s gewartet)`);
      }
    });
  },
};

/**
 * 3461eu: where a pair stands that did not become a contact — the request
 * still lies in this device's outbox (no key learned, or not delivered), the
 * partner's own request lies here unanswered, or it went out and nothing came back.
 */
export function pairHalf(deviceId: string): string {
  if (getContactOutboxForTarget(deviceId).some((i) => i.kind === 'contact-request')) {
    return 'Anfrage liegt noch im eigenen Ausgang: kein Schlüssel gelernt oder nicht zugestellt';
  }
  if (loadContactRequests().some((r) => r.deviceId === deviceId)) {
    return 'seine Anfrage liegt hier unbeantwortet';
  }
  return 'Anfrage zugestellt, keine Antwort';
}

/** 3461g: a text to a partner device, which answers it — sent and arrived. */
const chatText: Scenario = {
  id: 'chat.text',
  category: 'chat',
  needs: ['partner'],
  sections: ['4.41', '4.42'],
  steps: ['partner', 'send', 'receipt'],
  timeoutMs: 120_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    await ctx.step('send', () => sendText(p.deviceId, testText('chat.text', nonce)));
    await ctx.step('receipt', () =>
      waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat nicht geantwortet`));
  },
};

/** 3461bl: a picture to a partner device, which answers it — sent, carried, arrived. */
const picture: Scenario = {
  id: 'media.picture',
  category: 'media',
  needs: ['partner'],
  sections: ['4.72'],
  steps: ['partner', 'send', 'receipt'],
  timeoutMs: 150_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    await ctx.step('send', () => sendTestPicture(p.deviceId, testFileName('media.picture', nonce)));
    await ctx.step('receipt', () =>
      waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 120_000, ctx.signal, `${p.role} hat das Bild nicht bestätigt`));
  },
};

/**
 * 3461bm: an appointment with the partner as invitee — the partner's device
 * accepts it, then it is called off and the partner confirms the cancel came.
 * The own test appointment is gone again at the end.
 */
const calendarInvite: Scenario = {
  id: 'calendar.invite',
  category: 'calendar',
  needs: ['partner'],
  sections: ['5.6'],
  steps: ['partner', 'invite', 'accepted', 'cancel', 'cancelSeen'],
  timeoutMs: 240_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    const nonce = newNonce();
    const id = `testlauf-${nonce}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const ev: CalendarEvent = {
      id,
      title: testText('calendar.invite', nonce),
      date: tomorrow,
      startTime: '12:00',
      duration: '30min',
      reminder: 'none',
      reminders: [],
      color: 'blue',
      organizerDeviceId: identity.deviceId,
      invitees: [{ deviceId: p.deviceId, displayName: p.role as ShareableName, status: 'pending' }],
      updatedAt: new Date().toISOString(),
    } as CalendarEvent;
    const removeOwn = () => saveCalendarEvents(loadCalendarEvents().filter((e) => e.id !== id));
    try {
      await ctx.step('invite', async () => {
        saveCalendarEvents([...loadCalendarEvents(), ev]);
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite', { detail: { event: ev, inviteeDeviceIds: [p.deviceId] } }));
      });
      await ctx.step('accepted', () =>
        waitFor(
          () => loadCalendarEvents().find((e) => e.id === id)?.invitees?.[0]?.status === 'accepted',
          ['aregoland-calendar-events-changed'],
          90_000,
          ctx.signal,
          `${p.role} hat den Termin nicht angenommen`,
        ));
      await ctx.step('cancel', async () => {
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
          detail: { eventId: id, inviteeDeviceIds: [p.deviceId], origin: 'deleted', senderDeviceId: identity.deviceId, deletedAt: new Date().toISOString() },
        }));
        removeOwn();
      });
      await ctx.step('cancelSeen', () =>
        waitFor(() => hasReceipt(p.deviceId, `${nonce}c`), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat die Absage nicht bestätigt`));
    } finally {
      removeOwn();
    }
  },
};

/**
 * 3461bn: a call to a partner, announced by a test text that says the wanted
 * answer. `accept`: the partner takes it and hangs up after 8 s — the caller's
 * call log shows an outgoing call that was talked. `reject`: the partner
 * declines — the caller hears it as `aregoland-call-rejected-by-peer`.
 */
/**
 * 3483: a red call names how far it got — the caller's own call steps since it
 * dialled (call-diagnostics.ts), e.g. whether the other end confirmed ringing.
 * Without that „hat nicht angenommen“ could be a call that never arrived, one
 * not taken, or one taken whose line never came up.
 */
async function withCallTrail(since: number, wait: Promise<void>): Promise<void> {
  try {
    await wait;
  } catch (e) {
    const head = `${e instanceof Error ? e.message : String(e)} — Anrufer: `;
    const trail = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
    throw new Error(head + trailTail(trail, ERROR_MAX - head.length));
  }
}

function callScenario(answer: 'accept' | 'reject', type: 'audio' | 'video'): Scenario {
  const id = type === 'video' ? `calls.video-${answer}` : `calls.${answer}`;
  return {
    id,
    category: 'calls',
    needs: type === 'video' ? ['calls', 'camera', 'partner'] : ['calls', 'partner'],
    steps: ['partner', 'announce', 'call', answer === 'accept' ? 'talked' : 'declined'],
    sections: answer === 'accept' ? ['4.90', '4.39'] : ['4.39'],
    timeoutMs: 360_000,
    async run(ctx) {
      const p = await ctx.step('partner', () => partnerContact());
      const { calls } = getTestBridge();
      // The partner arms itself when it reads this (partner-half.ts); its receipt says it is armed.
      // 3483: a partner busy with a call of its own says so (`<nonce>b`), and so does
      // this device while another partner's call is due here — then it asks again later.
      try {
        await ctx.step('announce', async () => {
          const giveUp = Date.now() + CALL_BUSY_WAIT_MS;
          for (;;) {
            // 3483bt: nor while a call still runs here (a partner's, being talked or hung up).
            // 3489: nor while the app is in the background — no microphone there on iOS.
            if (!armedForIncomingCall() && !calls.inCall() && !pageHidden()) {
              const nonce = newNonce();
              setOwnCall('announcing', p.deviceId);
              await sendText(p.deviceId, testText(answer === 'accept' ? 'calls.accept' : 'calls.reject', nonce));
              await waitFor(() => hasReceipt(p.deviceId, nonce) || hasReceipt(p.deviceId, busyNonce(nonce)),
                CHAT_EVENTS, 60_000, ctx.signal, `${p.role} hat den Anruf-Hinweis nicht bestätigt`);
              // Took the partner's call meanwhile (it announced to us first): ours waits.
              if (hasReceipt(p.deviceId, nonce) && !armedForIncomingCall()) return;
              setOwnCall(null);
            }
            if (Date.now() > giveUp) throw new Error(`${p.role} oder dieses Gerät war ${Math.round(CALL_BUSY_WAIT_MS / 60_000)} min lang selbst im Anruf oder im Hintergrund`);
            await pause(15_000 + Math.random() * 30_000, ctx.signal);
          }
        });
        setOwnCall('calling', p.deviceId);
        const since = Date.now();
        let rejected = false;
        const onRejected = () => { rejected = true; };
        window.addEventListener('aregoland-call-rejected-by-peer', onRejected);
        try {
          await ctx.step('call', async () => {
            calls.leave();
            await new Promise((r) => setTimeout(r, 500));
            if (!calls.start(p.deviceId, type)) throw new Error(`${p.role} ist kein Kontakt`);
          });
          if (answer === 'accept') {
            await ctx.step('talked', () => withCallTrail(since,
              waitFor(
                () => loadCallLog().some((c) => c.contactId === p.deviceId && c.direction === 'outgoing' && c.timestamp >= since - 5_000 && (c.durationSeconds ?? 0) > 0),
                ['aregoland-call-logged'],
                90_000,
                ctx.signal,
                `${p.role} hat nicht angenommen oder das Gespräch kam nicht zustande`,
              )));
          } else {
            await ctx.step('declined', () => withCallTrail(since,
              waitFor(() => rejected, ['aregoland-call-rejected-by-peer'], 60_000, ctx.signal, `${p.role} hat nicht abgelehnt`)));
          }
        } finally {
          window.removeEventListener('aregoland-call-rejected-by-peer', onRejected);
          try { calls.hangup(); } catch { /* nothing runs */ }
          calls.leave();
        }
      } finally {
        setOwnCall(null);
      }
    },
  };
}

/** 3483: how long a caller asks again while the partner (or this device) is busy with another call. */
const CALL_BUSY_WAIT_MS = 200_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); signal.removeEventListener('abort', done); resolve(); }
    signal.addEventListener('abort', done);
  });
}

/**
 * 3412 (card 3.1): the account on this device stands — the privacy consent of
 * the current version is stored (the start waits on it before the identity
 * goes into the app), the identity is in the app, and the server knows the
 * account (`/whoami` with the owner's proof answers `ok`).
 */
const account: Scenario = {
  id: 'connection.account',
  category: 'connection',
  needs: [],
  sections: ['3.1'],
  steps: ['consent', 'identity', 'whoami'],
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('consent', async () => {
      if (!hasPrivacyConsent()) throw new Error('keine Datenschutz-Zustimmung zur aktuellen Fassung gespeichert');
    });
    const identity = await ctx.step('identity', async () => getTestBridge().identity);
    await ctx.step('whoami', async () => {
      const t = await askAccountTruth(identity);
      if (t.status !== 'ok') throw new Error(`der Server kennt das Konto nicht (${t.status})`);
    });
  },
};

/**
 * 3412 (card 5.7): a reminder is planned on the device — a test appointment
 * tomorrow with a 10-minute reminder lands in the plan store, and cancelling
 * it takes it out again. The appointment itself is never saved; the
 * notification permission is not asked here (that is the person's tap, P23).
 */
const reminder: Scenario = {
  id: 'calendar.reminder',
  category: 'calendar',
  needs: [],
  sections: ['5.7'],
  steps: ['plan', 'stored', 'cancel', 'gone'],
  timeoutMs: 30_000,
  async run(ctx) {
    const nonce = newNonce();
    const id = `testlauf-erinnerung-${nonce}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const ev = {
      id,
      title: testText('calendar.reminder', nonce),
      date: tomorrow,
      startTime: '12:00',
      duration: '30min',
      reminder: '10min',
      reminders: [{ preset: '10min' }],
      color: 'blue',
      updatedAt: new Date().toISOString(),
    } as CalendarEvent;
    const planned = async () => (await readAllReminders()).filter((r) => r.eventId === id || r.eventId.startsWith(`${id}:`));
    try {
      await ctx.step('plan', () => scheduleReminder(ev));
      await ctx.step('stored', async () => {
        const got = await planned();
        if (got.length !== 1) throw new Error(`${got.length} Erinnerungen im Plan statt einer`);
        const due = new Date(`${tomorrow}T11:50:00`).getTime();
        if (Math.abs(got[0].fireAt - due) > 60_000) throw new Error(`falsche Zeit: ${new Date(got[0].fireAt).toISOString()}`);
      });
      await ctx.step('cancel', () => cancelReminder(id));
      await ctx.step('gone', async () => {
        const got = await planned();
        if (got.length) throw new Error(`${got.length} Erinnerungen nach dem Absagen noch im Plan`);
      });
    } finally {
      await cancelReminder(id).catch(() => {});
    }
  },
};

/**
 * 3461cq: in an app shell, the test world's page reaches the shell's own app
 * store (the IPC through the test-world capability). Reports the boot
 * restore's failure text and the command's own error, so a refusal is read
 * in the KZ, not guessed. In the browser there is no shell store: green.
 */
const nativeStore: Scenario = {
  id: 'connection.native-store',
  category: 'connection',
  needs: [],
  sections: ['0.130'],
  steps: ['boot', 'list', 'write', 'read'],
  timeoutMs: 30_000,
  async run(ctx) {
    if (!isTauri()) return;
    await ctx.step('boot', async () => {
      const w = window as unknown as { __aregolandRestoreFailed?: boolean; __aregolandRestoreError?: string };
      if (w.__aregolandRestoreFailed) throw new Error(`Rückholung beim Start: ${w.__aregolandRestoreError ?? 'ohne Text'}`);
    });
    const { invoke } = await import('@tauri-apps/api/core');
    await ctx.step('list', () => invoke('app_storage_list', { prefix: '' }));
    const probe = `testlauf/probe-${Date.now()}`;
    await ctx.step('write', () => invoke('app_storage_write', { storageKey: probe, dataB64: btoa('ok'), append: false }));
    await ctx.step('read', async () => {
      const got = await invoke<string | null>('app_storage_read', { storageKey: probe, offset: 0, maxLen: 16 });
      await invoke('app_storage_delete', { storageKey: probe }).catch(() => {});
      if (got !== btoa('ok')) throw new Error(`gelesen: ${String(got)}`);
    });
  },
};

/**
 * 2952mh (0.130): the test world's own Keystore namespace works — on a shell
 * that scopes the Keystore per world (Kotlin shell), the page takes it, and a
 * probe key is made, signs, verifies and is deleted again. A shell without
 * the namespace (browser, desktop, Tauri-Android) has nothing to check here.
 */
const hardwareKey: Scenario = {
  id: 'connection.hardware-key',
  category: 'connection',
  needs: [],
  sections: ['0.130'],
  steps: ['offered', 'make', 'sign'],
  timeoutMs: 30_000,
  async run(ctx) {
    if (getShellInfo()?.keystoreWorldScoped !== true) return;
    await ctx.step('offered', async () => {
      if (!hasNativeHardwareKeyApi()) throw new Error('die Hülle hat einen eigenen Keystore-Bereich, die Seite nimmt ihn aber nicht');
    });
    const alias = `aregoland-testlauf-probe-${Date.now()}`;
    const made = await ctx.step('make', () => nativeGenerateHardwareKey(alias, crypto.getRandomValues(new Uint8Array(16))));
    try {
      await ctx.step('sign', async () => {
        const data = `testlauf ${alias}`;
        const sig = await nativeSignWithHardwareKey(alias, new TextEncoder().encode(data));
        if (!(await verifyAnyIdentitySignature(made.publicKeyJwk, sig, data))) throw new Error('die Unterschrift passt nicht zum Schlüssel');
      });
    } finally {
      nativeDeleteHardwareKey(alias);
    }
  },
};

/** 2952mz: the account level as the server holds it (the gates below read that one, not the device's). */
async function serverFsk(identity: UserIdentity): Promise<number> {
  const t = await askAccountTruth(identity);
  if (t.status !== 'ok') throw new Error(`der Server nennt die Stufe nicht (${t.status})`);
  return t.fsk;
}

/**
 * 2952mz (card 2.4.6): there is no public people directory — the server
 * answers `/directory` with 404, for a search as for the bare address.
 */
const noDirectory: Scenario = {
  id: 'connection.no-directory',
  category: 'connection',
  needs: [],
  sections: ['2.4.6'],
  steps: ['bare', 'search'],
  timeoutMs: 30_000,
  async run(ctx) {
    for (const [step, path] of [['bare', '/directory'], ['search', '/directory/search?q=a']] as const) {
      await ctx.step(step, async () => {
        const res = await fetch(apiUrl(path), { cache: 'no-store', signal: ctx.signal });
        if (res.status !== 404) throw new Error(`${path} antwortet HTTP ${res.status} statt 404`);
      });
    }
  },
};

/**
 * 2952mz (card 4.30): the switch „Anfragen erlauben" lives on the server. It
 * reads back; below 12 the server refuses to switch it on (`fsk_zu_niedrig`),
 * from 12 it takes the value it already holds — the switch is never changed.
 */
const requestSwitch: Scenario = {
  id: 'connection.request-switch',
  category: 'connection',
  needs: [],
  sections: ['4.30'],
  steps: ['read', 'gate'],
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const accept = await ctx.step('read', async () => {
      const timestamp = Date.now();
      const signature = await signData(getSigningKey(identity), `contact-request-policy|${identity.deviceId}|${timestamp}`);
      const res = await fetch(apiUrl(`/contact-request-policy/${encodeURIComponent(identity.deviceId)}`), {
        headers: proofHeaders({ signature, timestamp, publicKeyJwk: identity.publicKeyJwk }),
        cache: 'no-store',
        signal: ctx.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { accept?: unknown };
      if (typeof data.accept !== 'boolean') throw new Error(`keine Schalterstellung in der Antwort (${JSON.stringify(data.accept ?? null)})`);
      return data.accept;
    });
    await ctx.step('gate', async () => {
      const young = (await serverFsk(identity)) < SELF_DETERMINATION_FSK;
      // below 12 the switch is off, and „on" is what the server must refuse
      const send = young ? true : accept;
      const timestamp = Date.now();
      const signature = await signData(getSigningKey(identity), `contact-request-policy|${identity.deviceId}|${send ? 1 : 0}|${timestamp}`);
      const res = await fetch(apiUrl('/contact-request-policy'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: identity.deviceId, accept: send, signature, timestamp, publicKeyJwk: identity.publicKeyJwk ?? null }),
        signal: ctx.signal,
      });
      const error = ((await res.json().catch(() => ({}))) as { error?: unknown }).error;
      if (young) {
        if (res.ok) throw new Error('unter 12 nahm der Server „Anfragen erlauben: an" an');
        if (error !== 'fsk_zu_niedrig') throw new Error(`unter 12 abgelehnt, aber mit ${String(error ?? res.status)} statt fsk_zu_niedrig`);
      } else if (!res.ok) {
        throw new Error(`die eigene Stellung wurde nicht angenommen (${String(error ?? res.status)})`);
      }
    });
  },
};

/**
 * 2952mz (card 2.5.20): the child's account anchor — the key to replacing a
 * child's phone — opens only for its guardian. Asked for every partner that is
 * not this account's child, the server refuses; a partner that is this
 * account's child is not asked (a read would stand in the child's history).
 */
const childAnchorGate: Scenario = {
  id: 'connection.child-anchor-gate',
  category: 'connection',
  needs: ['partner'],
  sections: ['2.5.20'],
  steps: ['partners', 'refused'],
  timeoutMs: 60_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const strangers = await ctx.step('partners', async () => {
      const out: string[] = [];
      for (const p of await partners()) {
        const mine = await askChildStillLinked(identity, p.deviceId);
        if (mine === null) throw new Error('der Server sagt nicht, welche Kinder dieses Konto hat');
        if (!mine) out.push(p.deviceId);
      }
      return out;
    });
    await ctx.step('refused', async () => {
      for (const id of strangers) {
        const r = await fetchChildAccountAnchor(id);
        if (r.ok) throw new Error('der Kontoschlüssel eines fremden Kontos wurde herausgegeben');
        if (r.errorCode === 'network' || r.errorCode === 'no_identity') throw new Error(`keine Antwort (${r.errorCode})`);
      }
    });
  },
};

/**
 * 2952mz (card 6.91): below 12 there is no own way into a house — the server
 * refuses the join request itself (`join_needs_guardian` with a confirmed
 * guardian, else `join_no_guardian`), and nothing is laid. Asked for a house
 * the server never heard of, so no founder is woken. From 12 there is nothing
 * to check here (the request would be a real one).
 */
const youngJoin: Scenario = {
  id: 'connection.young-join',
  category: 'connection',
  needs: [],
  sections: ['6.91'],
  steps: ['level', 'refused'],
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const fsk = await ctx.step('level', () => serverFsk(identity));
    if (fsk >= SELF_DETERMINATION_FSK) return;
    await ctx.step('refused', async () => {
      const spaceId = `testlauf-${newNonce()}`;
      const timestamp = Date.now();
      const signature = await signData(getSigningKey(identity), `join-request|${identity.deviceId}|${spaceId}|${identity.deviceId}|${timestamp}`);
      const res = await fetch(apiUrl('/join-request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: identity.deviceId, space_id: spaceId, gruender_id: identity.deviceId, user_name: '', signature, timestamp, user_public_key_jwk: identity.publicKeyJwk }),
        signal: ctx.signal,
      });
      const error = ((await res.json().catch(() => ({}))) as { error?: unknown }).error;
      if (res.ok) throw new Error(`unter 12 (Stufe ${fsk}) nahm der Server eine eigene Beitrittsanfrage an`);
      if (error !== 'join_needs_guardian' && error !== 'join_no_guardian') throw new Error(`abgelehnt, aber mit ${String(error ?? res.status)}`);
    });
  },
};

/**
 * 3304: the EUDI round trip against the federal sandbox runs on dev (card
 * 2.4.13c). The test world is dev, so its server must say the lever is on and
 * ready (its key still fits the access certificate), and must make the
 * registrar's request with its verifier key — that is what can
 * break without anyone holding a wallet. The round trip itself needs the
 * sandbox wallet and stays a human point (2 Account card, P107).
 */
const eudiSandbox: Scenario = {
  id: 'connection.eudi-sandbox',
  category: 'connection',
  needs: [],
  sections: ['2.4.13c'],
  steps: ['info', 'csr'],
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('info', async () => {
      const res = await fetch(apiUrl('/eudi/sandbox/info'), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { enabled?: unknown; ready?: unknown };
      if (body.enabled !== true) throw new Error('the sandbox lever is off on the test server');
      // 3304j: the access certificate is in the code; ready false now means the
      // test server's verifier key is no longer the one it was issued for.
      if (body.ready !== true) throw new Error('the access certificate does not fit the test server\'s key');
    });
    await ctx.step('csr', async () => {
      const res = await fetch(apiUrl('/eudi/sandbox/csr'), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text.startsWith('-----BEGIN CERTIFICATE REQUEST-----')) throw new Error('no certificate request in the answer');
    });
  },
};

/**
 * 3480 (card 2.3.10): „Schreib uns“ without the app — the whole way of the
 * public form from this device: the task and key, sealed in this WebView,
 * the work solved, sent. Sent WITH the trap field filled: the server checks
 * the task, the proof and the envelope exactly as for a person and then drops
 * it (support-outside.js) — so a round, on dev or live, never lays a message
 * in front of Aras. Holding and fetching are the smoke's
 * (signaling-server/support-outside.smoke.mjs).
 */
const supportOutside: Scenario = {
  id: 'connection.support-outside',
  category: 'connection',
  needs: [],
  sections: ['2.3.10'],
  steps: ['challenge', 'seal', 'work', 'send'],
  timeoutMs: 90_000,
  // 3483: the server gives one address 20 tasks an hour (support-outside.js
  // LIMITS.challengePerSender) — and the test devices share one. Every round
  // on every device ran into 429; once an hour each stays well below.
  everyMs: 60 * 60_000,
  async run(ctx) {
    const base = serverHttpBase();
    const c = await ctx.step('challenge', async () => {
      const r = await fetchOutsideChallenge(base);
      if (typeof r === 'number') throw new Error(r ? `HTTP ${r}` : 'no answer');
      return r;
    });
    const sealed = await ctx.step('seal', () => sealMessage(c.key, { text: `Testlauf ${new Date().toISOString()}`, reply: '' }));
    const nonce = await ctx.step('work', () => solveWork(c.challenge, sealed, c.bits, { signal: ctx.signal }));
    await ctx.step('send', async () => {
      const r = await sendOutsideMessage(base, { challenge: c.challenge, nonce, sealed, website: 'testlauf' });
      if (r.status !== 202) throw new Error(`HTTP ${r.status}${r.error ? ` ${r.error}` : ''}`);
    });
  },
};

/**
 * 3480 (card 6.106): the house on the root — what aregoland.eu shows a
 * visitor, asked the way `rootSpaceSlug` asks it: the slug the nginx line
 * names, then whether that house still carries its page. A dormant page or a
 * vanished house sends the root into the app with nothing turning red
 * elsewhere (6.106 „two halves"). Read from the live root: the playground has
 * no root house, and both answers are public.
 */
export const ROOT_SITE = 'https://aregoland.eu';
const rootHouse: Scenario = {
  id: 'connection.root-house',
  category: 'connection',
  needs: [],
  sections: ['6.106'],
  steps: ['root', 'house'],
  timeoutMs: 30_000,
  async run(ctx) {
    const slug = await ctx.step('root', async () => {
      const res = await fetch(`${ROOT_SITE}/public-root`, { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { slug?: unknown };
      const s = typeof body.slug === 'string' ? extractSlug(body.slug) : null;
      if (!s) throw new Error(`no house on the root (slug ${JSON.stringify(body.slug ?? null)})`);
      return s;
    });
    await ctx.step('house', async () => {
      const res = await fetch(`${ROOT_SITE}/public-space/${encodeURIComponent(slug)}`, { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${slug}`);
      const body = (await res.json()) as { space?: unknown; dormant?: unknown };
      if (body.dormant === true) throw new Error(`the page of ${slug} is dormant`);
      if (!body.space) throw new Error(`no house behind ${slug}`);
    });
  },
};

/**
 * 3482 (card 2.3.7): the privacy policy, both versions. In the app: the
 * device's own language carries every privacy paragraph German has (what P17
 * checks by hand in one language). Public: the page of this device's server
 * world carries the §11 paragraphs word for word as German says them — the
 * two copies are kept by hand (2.3.7), and a paragraph like „Schreib uns“
 * (S11P4f, 3482b) that reached only one of them is the drift this catches.
 * Read as `datenschutz.html` from the test world's own origin (dev), so no
 * CORS is needed; the root domains' clean `/datenschutz` answers with an open
 * CORS header too (nginx, as /public-root).
 */
export const PRIVACY_PAGE_KEYS = ['officialPrivacyS11P4', 'officialPrivacyS11P4c', 'officialPrivacyS11P4f'] as const;
const privacyPage: Scenario = {
  id: 'connection.privacy-page',
  category: 'connection',
  needs: [],
  sections: ['2.3.7'],
  steps: ['app', 'page', 'wording'],
  timeoutMs: 30_000,
  async run(ctx) {
    const de = await ctx.step('app', async () => {
      const deSpaces = ((await loadLocaleFromBundle('de')).spaces ?? {}) as Record<string, unknown>;
      const keys = Object.keys(deSpaces).filter((k) => k.startsWith('officialPrivacy'));
      const lang = knowsLanguage(i18n.language) ? i18n.language : 'de';
      const own = lang === 'de' ? deSpaces : (((await loadLocale(lang)).data.spaces ?? {}) as Record<string, unknown>);
      const missing = keys.filter((k) => typeof own[k] !== 'string' || !(own[k] as string).trim());
      if (missing.length) throw new Error(`${lang} lacks ${missing.join(', ')}`);
      return deSpaces;
    });
    const html = await ctx.step('page', async () => {
      // 3483: the file, not the clean path — `/datenschutz` is an nginx line of
      // the root domains only; app. and dev. serve the page as datenschutz.html
      // (dev answered 404 on every test device).
      const res = await fetch(`${serverHttpBase()}/datenschutz.html`, { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.text()).replace(/\s+/g, ' ');
    });
    await ctx.step('wording', async () => {
      const off = PRIVACY_PAGE_KEYS.filter((k) => typeof de[k] !== 'string' || !html.includes(de[k] as string));
      if (off.length) throw new Error(`the page does not carry ${off.join(', ')} word for word`);
    });
  },
};

export const SCENARIO_CATALOG: readonly Scenario[] = [
  serverVersion,
  account,
  supportOutside,
  privacyPage,
  rootHouse,
  nativeStore,
  hardwareKey,
  noDirectory,
  requestSwitch,
  childAnchorGate,
  youngJoin,
  eudiSandbox,
  contacts,
  chatText,
  picture,
  calendarInvite,
  reminder,
  callScenario('accept', 'audio'),
  callScenario('reject', 'audio'),
  callScenario('accept', 'video'),
];
