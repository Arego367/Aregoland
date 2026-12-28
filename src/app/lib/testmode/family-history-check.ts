/**
 * 7099 — the change history (card 2 2.5.9), run by `family.history`: the real page
 * „Familie & Kinder", as guardian the child's „Aktivität", as child the own history.
 * Both stores are insert-only and travel to the person's other devices, so nothing is
 * recorded here: the page reads made-up entries within one synchronous turn, in which
 * the person's own come back before anything else runs.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { getVerwalter, type UserIdentity } from '@/app/auth/identity';
import FamilyTab from '@/app/components/settings/FamilyTab';
import { appLocale } from '@/app/lib/clock-format';
import {
  acceptGuardianAuditNote, CHILD_AUDIT_UPDATED_EVENT, CHILD_GUARDIAN_AUDIT_KEY, loadChildGuardianAudit, noteSignedData,
  type AuditNoteRefusal,
} from '@/app/lib/child-guardian-audit';
import { GUARDIAN_AUDIT_KEY, GUARDIAN_AUDIT_UPDATED_EVENT } from '@/app/lib/guardian-audit-local';
import { readLocal, dropLocal, writeLocal } from '@/app/lib/local-store';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { freshAccount, signAs, type VirtualAccount } from '@/app/lib/testmode/virtual-accounts';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const TOTAL = 13;
const SHOWN = 10;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, signal: AbortSignal, get: () => T | null | undefined | false): Promise<T> {
  for (const end = Date.now() + 15_000; Date.now() < end; await wait(100)) {
    signal.throwIfAborted();
    const got = get();
    if (got) return got;
  }
  const last = get();
  if (last) return last;
  throw new Error(`${what} kommt nicht`);
}

export interface FamilyHistoryRun {
  /** The newest ten stand there, newest on top, in no scroll box of their own; the guardian's list holds this child's entries only. */
  newest(): Promise<void>;
  /** The button names the rest, a tap shows all, another folds them again. */
  all(): Promise<void>;
  done(): void;
}

/** `childId`: the child whose page a guardian opens; null on a child's account, which reads its own history. */
export function familyHistoryRun(childId: string | null, signal: AbortSignal): FamilyHistoryRun {
  const probe = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto');
  // A minute each, so every row reads another time; stored in a mixed order.
  const start = Date.UTC(2026, 0, 5, 12);
  const at = (i: number) => new Date(start + i * 60_000).toISOString();
  const label = (i: number) => new Date(at(i)).toLocaleString(appLocale());
  const mixed = Array.from({ length: TOTAL }, (_, i) => (i * 5) % TOTAL);
  const entry = (i: number, child: string) => ({
    id: `testlauf-${child}-${i}`, guardianId: 'testlauf', kategorie: 'export', aktion: 'art20_export', zeitstempel: at(i),
    ...(childId ? { childId: child, detail: '' } : {}),
  });
  const labels = Array.from({ length: TOTAL + 1 }, (_, i) => label(i));
  const rows = () => [...probe.host.querySelectorAll<HTMLElement>('span')].filter((el) => labels.includes(el.textContent ?? ''));
  const button = (text: string) => [...probe.host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((b) => (b.textContent ?? '').trim() === text);
  const more = () => button(t('kreis.sendingShowMore', { count: TOTAL - SHOWN }));
  const less = () => button(t('kreis.sendingShowLess'));

  const layIn = () => {
    const key = childId ? GUARDIAN_AUDIT_KEY : CHILD_GUARDIAN_AUDIT_KEY;
    const made = mixed.map((i) => entry(i, childId ?? ''));
    // The newest of all belongs to another child and must not show.
    if (childId) made.push(entry(TOTAL, 'testlauf-anderes-kind'));
    const own = readLocal(key);
    try {
      if (!writeLocal(key, JSON.stringify(made))) throw new Error('der Speicher dieses Geräts ist voll — nicht geprüft');
      flushSync(() => { window.dispatchEvent(new CustomEvent(childId ? GUARDIAN_AUDIT_UPDATED_EVENT : CHILD_AUDIT_UPDATED_EVENT)); });
    } finally {
      if (own === null) dropLocal(key);
      else writeLocal(key, own);
    }
    if (readLocal(key) !== own) throw new Error('der eigene Verlauf dieses Geräts steht nicht wieder wie vorher');
  };

  return {
    done: () => probe.done(),
    async newest() {
      const no = () => {};
      flushSync(() => probe.root.render(createElement(FamilyTab, { onBack: no, t: i18n.t.bind(i18n) as never, onOpenProfile: no, onOpenQRCode: no, onOpenSettings: no, initialChildId: childId })));
      if (childId) {
        (await until('der Reiter „Aktivität" des Kindes', signal, () =>
          [...probe.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => (el.textContent ?? '').trim() === t('settings.childActivity')))).click();
      }
      await until('der Verlauf', signal, () => (probe.host.textContent ?? '').includes(t('settings.childAuditTitle')));
      layIn();
      const got = await until('ein Eintrag im Verlauf', signal, () => rows().length > 0 && rows());
      const said = got.map((el) => el.textContent);
      if (said.includes(label(TOTAL))) throw new Error('im Verlauf steht ein Eintrag eines anderen Kindes');
      const want = Array.from({ length: SHOWN }, (_, i) => label(TOTAL - 1 - i));
      if (said.join('|') !== want.join('|')) throw new Error(`es stehen ${said.length} Einträge da, der erste von ${said[0]}, der letzte von ${said[said.length - 1]}; erwartet ${SHOWN} von ${want[0]} bis ${want[SHOWN - 1]}`);
      const list = more()?.parentElement?.parentElement;
      if (!list?.contains(got[0])) throw new Error(`unter dem Verlauf fehlt „${t('kreis.sendingShowMore', { count: TOTAL - SHOWN })}"`);
      if (/auto|scroll/.test(getComputedStyle(list).overflowY)) throw new Error('der Verlauf rollt in einem eigenen Feld');
    },
    async all() {
      const open = more();
      if (!open) throw new Error('der Knopf für die weiteren Einträge ist weg');
      open.click();
      await until('der ganze Verlauf nach dem Tippen', signal, () => rows().length === TOTAL);
      (await until('„Weniger zeigen"', signal, less)).click();
      await until('der kurze Verlauf nach „Weniger zeigen"', signal, () => rows().length === SHOWN && more());
    },
  };
}

/**
 * A note nobody entitled signed writes nothing into this account's history: from a
 * stranger with a genuine signature of their own, for another account, with a kind
 * that has no way of its own — and, on a child, in its guardian's name.
 */
export async function forgedNotesRefused(me: UserIdentity): Promise<void> {
  const stranger = await freshAccount();
  const before = JSON.stringify(loadChildGuardianAudit());
  const note = async (by: VirtualAccount, o: Record<string, string> = {}) => {
    const timestamp = new Date().toISOString();
    const signed = noteSignedData(me.deviceId, 'art20_export', timestamp);
    if (!signed) throw new Error('für einen Daten-Export gibt es keinen signierten Text');
    return {
      child_id: me.deviceId, guardian_id: by.id, kategorie: 'export', aktion: 'art20_export', timestamp,
      signature: await signAs(by, signed), guardian_public_key_jwk: by.jwk, ...o,
    };
  };
  const refused = async (what: string, want: AuditNoteRefusal, payload: Record<string, unknown>, key: JsonWebKey) => {
    let why: AuditNoteRefusal | null = null;
    const taken = await acceptGuardianAuditNote(payload, async () => key, (r) => { why = r; });
    if (taken || why !== want) throw new Error(`${what}: ${taken ? 'angenommen' : `abgelehnt mit „${why}"`} statt „${want}"`);
  };
  await refused('Notiz eines Fremden', 'not-a-guardian', await note(stranger), stranger.jwk);
  await refused('Notiz für ein anderes Konto', 'other-child', await note(stranger, { child_id: stranger.id }), stranger.jwk);
  await refused('Notiz ohne eigenen Zustellweg', 'unknown-action', await note(stranger, { aktion: 'approve_contact' }), stranger.jwk);
  const guardian = getVerwalter()[0];
  if (guardian) {
    const real = await freshAccount();
    await refused('Notiz im Namen des Verwalters', 'bad-signature', await note(stranger, { guardian_id: guardian }), real.jwk);
  }
  if (JSON.stringify(loadChildGuardianAudit()) !== before) throw new Error('eine abgelehnte Notiz steht im Verlauf');
}
