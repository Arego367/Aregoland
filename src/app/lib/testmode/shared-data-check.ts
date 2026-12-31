/**
 * 4476fe — run by `connection.shared-data`: the shared data distributor (card 2
 * 2.7.12) and the place where the choice made on reconnecting stands (card 0
 * 0.1.72), in this device's own bundle.
 *
 * The entry is a made-up read mark of a chat that does not exist, so no row and
 * no notice changes. The choice is made up as well: it is laid down, drawn and
 * taken back in ONE go, and no listener hears of it — the distributor never
 * sees it, so nothing an own device sends meanwhile is held back by it.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import HeldBackCard from '@/app/components/settings/HeldBackCard';
import { readMarkOf } from '@/app/lib/chat-read-sync';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { dropLocal, movedLocalKey, readLocal, writeLocal } from '@/app/lib/local-store';
import {
  RESTORE_CHANGED_EVENT, RESTORE_STORAGE_KEYS, beginRestoreChoice, completeRestore, heldBackRows, saveRestoreChoice, selectableGroupIds, widenRestoreChoice,
} from '@/app/lib/restore-choice';
import { applySyncState } from '@/app/lib/sync-engine';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const POT = 'chat_read';
const MARKS = 'aregoland_chat_read';
const CHAT = 'testlauf-verteiler';
const MINUTE = 60_000;

function must(ok: boolean, what: string): void { if (!ok) throw new Error(what); }

const iso = (at: number): string => new Date(at).toISOString();

/** An own device's answer with one read mark of the made-up chat. */
const mark = (upTo: number, at: number): Promise<void> => applySyncState({
  type: 'sync_state', full: false, maxSeq: 0, ts: iso(Date.now()),
  pots: { [POT]: [{ id: CHAT, roomId: CHAT, ids: [], upTo, updatedAt: iso(at) }] },
});

const held = (): number | undefined => readMarkOf(CHAT)?.upTo;

/** Nothing of the made-up mark is left. */
export function markTidy(): void {
  const all = JSON.parse(readLocal(MARKS) ?? '[]') as Array<{ id?: string }>;
  if (all.some((m) => m?.id === CHAT)) writeLocal(movedLocalKey(MARKS), JSON.stringify(all.filter((m) => m?.id !== CHAT)));
  clearTombstone(POT, CHAT);
}

export async function newerWins(): Promise<void> {
  markTidy();
  const now = Date.now();
  await mark(1, now - 3 * MINUTE);
  must(held() === 1, 'was ein anderes eigenes Gerät schickt, kam nicht an');
  await mark(2, now - 2 * MINUTE);
  must(held() === 2, 'der neuere Stand wurde abgewiesen');
  await mark(3, now - 4 * MINUTE);
  must(held() === 2, 'ein älterer Stand hat den neueren überschrieben');
}

export async function deletedStaysGone(): Promise<void> {
  const now = Date.now();
  await mark(4, now - 2 * MINUTE);
  await applySyncState({
    type: 'sync_state', full: false, maxSeq: 0, ts: iso(now), pots: {},
    removes: { [POT]: [{ id: CHAT, at: now - MINUTE }] },
  });
  must(held() === undefined, 'was auf dem anderen Gerät gelöscht wurde, steht hier noch');
  await mark(4, now - 2 * MINUTE);
  must(held() === undefined, 'ein alter Stand hat das Gelöschte zurückgebracht');
}

/** Runs `job` on a made-up choice and puts this device's own back, in one go and unheard. */
function withChoice(job: (left: string, taken: string) => void): void {
  const before = RESTORE_STORAGE_KEYS.map((key) => [key, readLocal(key)] as const);
  const real = window.dispatchEvent;
  window.dispatchEvent = (e: Event) => (e.type === RESTORE_CHANGED_EVENT ? true : real.call(window, e));
  try {
    const [left, ...taken] = selectableGroupIds();
    must(!!left && taken.length > 0, 'die Frage beim Verbinden hat keine Zeilen zum Wählen');
    beginRestoreChoice();
    must(saveRestoreChoice(taken, null), 'die Wahl ließ sich nicht ablegen');
    completeRestore();
    job(left, taken[0]);
  } finally {
    for (const [key, value] of before) {
      if (value === null) dropLocal(key); else writeLocal(movedLocalKey(key), value);
    }
    window.dispatchEvent = real;
  }
}

/** The card's words as it stands now; empty when there is no card. */
function cardWords(signal: AbortSignal): string {
  const probe = probeRoot(signal, 'position:absolute;left:-9999px;top:0;width:360px', { 'aria-hidden': 'true' });
  try {
    flushSync(() => probe.root.render(createElement(HeldBackCard, { t: i18n.t.bind(i18n), siblingsOnline: [] })));
    return probe.host.textContent ?? '';
  } finally {
    probe.done();
  }
}

const name = (group: string): string => i18n.t(`restore.group.${group}`);

export function choiceStands(signal: AbortSignal): void {
  withChoice((left, taken) => {
    const words = cardWords(signal);
    must(words.includes(name(left)) && words.includes(i18n.t('restore.heldBack.whole')), 'das Zurückgelassene steht nicht in der Karte');
    must(!words.includes(name(taken)), 'die Karte nennt etwas, das mitgekommen ist');
    must(words.includes(i18n.t('restore.heldBack.actionButton')), 'die Karte bietet das Holen nicht an');
  });
}

export function choiceWidens(signal: AbortSignal): void {
  withChoice((left) => {
    must(widenRestoreChoice([left], null), 'das Holen ließ sich nicht ablegen');
    must(heldBackRows().some((r) => r.id === left && r.state === 'fetching'), 'das Geholte steht nicht als unterwegs da');
    must(cardWords(signal).includes(i18n.t('restore.heldBack.fetching')), 'die Karte sagt nicht, dass es unterwegs ist');
    completeRestore();
    must(cardWords(signal) === '', 'die Karte steht noch da, obwohl nichts mehr zurückgelassen ist');
  });
}
