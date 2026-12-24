/**
 * 6582 (card 2.8.2, 2.8.3) — the app lock's brake says how long it lasts: the
 * seconds count down, a lock screen opened again within the wait goes on where
 * the brake is, and the line goes with the wait. Drawn off-screen is only the
 * line of the lock screen. NO LOCK IS SWITCHED ON: a run that broke off would
 * leave the device behind a PIN. What is stored is the failure counter alone,
 * and it is cleared at the end; on a device with a lock it is not touched.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { clearUnlockFailures, isAppLockActive, recordUnlockFailure, unlockWaitMs, FREE_UNLOCK_ATTEMPTS } from '@/app/auth/app-lock';
import InlineError from '@/app/components/InlineError';
import UnlockWaitLine, { useUnlockWait } from '@/app/components/UnlockWaitLine';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const OFF_SCREEN = 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden';
/** The first wait of the brake (2.8.2). */
const FIRST_WAIT_S = 30;
const LOOK_MS = 2_600;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Probe() {
  const seconds = useUnlockWait(0);
  return createElement(InlineError, null, seconds > 0 && createElement(UnlockWaitLine, { seconds, tries: 0 }));
}

function open(signal: AbortSignal) {
  const { host, root, done } = probeRoot(signal, OFF_SCREEN);
  flushSync(() => root.render(createElement(Probe)));
  const line = () => host.querySelector<HTMLElement>('[data-unlock-wait]');
  return {
    done,
    seconds: () => { const el = line(); return el ? Number(el.dataset.unlockWait) : null; },
    text: () => line()?.textContent ?? '',
    spoken: () => host.querySelector('.sr-only')?.textContent ?? '',
  };
}

export type UnlockWaitStep = 'count' | 'reopen' | 'gone';

export async function checkUnlockWait(signal: AbortSignal, step: (name: UnlockWaitStep, run: () => Promise<void>) => Promise<void>): Promise<void> {
  if (isAppLockActive()) throw new Error('on this device a real app lock is switched on, its brake is left alone');
  clearUnlockFailures();
  let view: ReturnType<typeof open> | null = null;
  try {
    let last = 0;
    await step('count', async () => {
      for (let n = 0; n < FREE_UNLOCK_ATTEMPTS; n++) {
        if (recordUnlockFailure() !== 0) throw new Error(`failure ${n + 1} already waits`);
      }
      recordUnlockFailure();
      view = open(signal);
      const first = view.seconds();
      const spoken = view.spoken();
      if (first === null) throw new Error('no line says the wait');
      if (first > FIRST_WAIT_S || first < FIRST_WAIT_S - 2) throw new Error(`the line starts at ${first} s instead of ${FIRST_WAIT_S}`);
      await pause(LOOK_MS);
      last = view.seconds() ?? 0;
      if (last >= first || last <= 0) throw new Error(`after ${LOOK_MS} ms the line says ${last} s, before ${first} s`);
      if (!view.text().includes(String(last))) throw new Error(`the sentence reads „${view.text()}“ at ${last} s`);
      if (view.spoken() !== spoken) throw new Error('the spoken sentence changes with every second');
    });
    await step('reopen', async () => {
      view?.done();
      view = open(signal);
      const again = view.seconds();
      if (again === null) throw new Error('opened again within the wait, no line stands');
      if (again > last || again <= 0) throw new Error(`opened again it says ${again} s, before ${last} s`);
    });
    await step('gone', async () => {
      clearUnlockFailures();
      if (unlockWaitMs() !== 0) throw new Error('the brake still waits after it was cleared');
      await pause(LOOK_MS);
      if (view?.seconds() !== null) throw new Error(`the line still says ${view?.seconds()} s without a wait`);
    });
  } finally {
    (view as ReturnType<typeof open> | null)?.done();
    clearUnlockFailures();
  }
}
