/**
 * 6931e (card 2 2.7.11): „Sperre nachholen" on the note of a removed device.
 * The real notes are drawn for a made-up device id with a made-up signer and a
 * door that gives each of the five answers — no fingerprint is asked, nothing
 * is sent. The made-up note is taken away again at the end.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { LockFiling } from '@/app/auth/device-revocation';
import RemovedDeviceNotes from '@/app/components/settings/RemovedDeviceNotes';
import { dismissRemovedDeviceNote, getRemovedDeviceNotes, noteDeviceRemoved, type LockSigner } from '@/app/lib/removed-devices';
import { lookFor } from '@/app/lib/testmode/cloud-trash-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { newNonce } from '@/app/lib/testmode/test-text';

const TOUCH: LockSigner = { trusted: true, touch: true };
const NAME = '[Testlauf] Sperre';

export async function checkLockButton(signal: AbortSignal): Promise<void> {
  const t = (key: string) => i18n.t(`settings.${key}`);
  // 6931h: what an answer changes is drawn in a task of React's own, and WebKit
  // may run a timer before it — so each look waits for the drawn state.
  const until = lookFor(signal);
  const running = (p: { add: () => HTMLButtonElement | null; away: () => HTMLButtonElement | null }) =>
    until('während der Anfrage lassen sich die Knöpfe drücken', () => !!p.add()?.disabled && !!p.away()?.disabled);
  // Shown note, buttons and error for one made-up device; `answer` ends the running filing.
  const open = async (signer: LockSigner, lock: boolean | undefined, act: (p: {
    said: () => string; add: () => HTMLButtonElement | null; away: () => HTMLButtonElement | null;
    calls: () => number; answer: (a: LockFiling) => void; id: string;
  }) => Promise<void>) => {
    const id = `testlauf-sperre-${newNonce()}`;
    const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px;');
    let calls = 0;
    let end: ((a: LockFiling) => void) | null = null;
    const file = () => { calls++; return new Promise<LockFiling>((r) => { end = r; }); };
    const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) ?? null;
    try {
      noteDeviceRemoved(id, NAME, lock);
      flushSync(() => root.render(createElement(RemovedDeviceNotes, { only: id, signer, file })));
      await act({
        said: () => host.textContent ?? '', id,
        add: () => button(t('deviceLockAdd')), away: () => button(t('deviceRemovedNoteDismiss')),
        calls: () => calls,
        answer: (a) => { if (!end) throw new Error('der Knopf hat nichts abgeschickt'); end(a); end = null; },
      });
    } finally {
      done();
      dismissRemovedDeviceNote(id);
    }
  };
  const need = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
  const noteOf = (id: string) => getRemovedDeviceNotes().find((n) => n.id === id);

  // Who gets the button.
  await open({ trusted: true, touch: false }, false, async (p) => need(!p.add() && !p.away() && p.said().includes(t('deviceRemovedNoteLockPending')), 'ein Gerät, das von selbst nachholt, zeigt den Knopf'));
  await open({ trusted: false, touch: true }, false, async (p) => need(!p.add() && !!p.away() && p.said().includes(t('deviceRemovedNoteLockMissing')), 'ein nicht bestätigtes Gerät zeigt den Knopf'));
  await open(TOUCH, undefined, async (p) => need(!p.add() && p.said().includes(t('deviceRemovedNoteNoLock')), 'der Hinweis zu einem Nest zeigt den Knopf'));

  // What each answer does.
  await open(TOUCH, false, async (p) => {
    need(p.said().includes(t('deviceRemovedNoteLockTouch')), 'der Satz zum Fingerabdruck fehlt');
    for (const [answer, error] of [['offline', 'deviceLockAddOffline'], ['unsigned', 'deviceLockAddUnsigned']] as const) {
      const before = p.calls();
      p.add()?.click();
      p.add()?.click();
      await running(p);
      need(p.calls() === before + 1, `ein Tipp fragt ${p.calls() - before}-mal`);
      need(!p.said().includes(t('deviceLockAddOffline')), 'der alte Fehler steht während der neuen Anfrage noch da');
      p.answer(answer);
      await until(`nach „${answer}" fehlt der Fehler oder der Knopf`, () => p.add()?.disabled === false && p.said().includes(t(error)));
    }
    p.add()?.click();
    await running(p);
    p.answer('stored');
    await until('nach dem Nachholen steht nicht „sperrt sich" da', () => !p.add() && p.said().includes(t('deviceRemovedNoteDesc')) && !p.said().includes(t('deviceLockAddUnsigned')));
    need(noteOf(p.id)?.lockSignalSent === true, 'die nachgeholte Sperre steht nicht in der Notiz');
  });
  await open(TOUCH, false, async (p) => {
    p.add()?.click();
    await running(p);
    p.answer('foreign');
    await until('kennt der Server das Gerät nicht, fehlt der Satz ohne Sperre', () => !p.add() && p.said().includes(t('deviceRemovedNoteNoLock')));
  });
  await open(TOUCH, false, async (p) => {
    p.add()?.click();
    await running(p);
    p.answer('refused');
    await until('nach der Ablehnung fehlt der Grund, oder der Knopf steht noch', () => !p.add() && p.said().includes(t('deviceRemovedNoteLockMissing')) && p.said().includes(t('deviceLockAddRefused')));
  });
  // Dismissed on another own device while the answer is on its way.
  await open(TOUCH, false, async (p) => {
    p.add()?.click();
    await running(p);
    dismissRemovedDeviceNote(p.id);
    p.answer('stored');
    await new Promise<void>((r) => setTimeout(r, 0)); // the late answer is through: it only awaits promises
    need(!noteOf(p.id), 'eine weggelegte Notiz kommt durch die späte Antwort zurück');
  });
}
