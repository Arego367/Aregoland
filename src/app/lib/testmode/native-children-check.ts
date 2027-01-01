/**
 * 4476ie (card 11 11.72, 11.75): child and guardian at the native app. The
 * native app has no test runner of its own, so the web test app asks the core
 * exactly as the Kotlin side does (`ChildStatus.kt`, `LinkedChildren.kt`,
 * `FamilyRounds.kt`). Run by `family.native-children` over made-up people, each
 * part in one turn; the stores lie there as before when it ends.
 */
import { IDENTITY_STORAGE_KEY } from '@/app/auth/identity';
import { CHILD_ALIAS_MEMORY_KEY } from '@/app/lib/child-device-aliases';
import { actCard, CoreCard, queryCard } from '@/app/lib/core/app-core';
import { ROUND_KEY } from '@/app/lib/family-round';
import { CHILD_PROFILES_KEY, isMyChild, LINKED_CHILDREN_KEY } from '@/app/lib/guardian-children';
import { readLocal } from '@/app/lib/local-store';
import { newId, turn } from './profile-withdrawn-check';

const account = <T>(part: string, q: Record<string, unknown>): T => queryCard<T>(CoreCard.Account, { [part]: q });
const change = <T>(card: CoreCard, part: string, a: Record<string, unknown>): T => actCard<T>(card, { [part]: a });

/** `ChildStatus.guardians`: the server names the guardians, only an anchored one is believed. */
export function signInStatus(): void {
  const [anchored, stranger] = [newId(), newId()];
  const grown = JSON.stringify({ ...(JSON.parse(readLocal(IDENTITY_STORAGE_KEY) ?? '{}') as object), is_child: false, guardians: [] });
  const says = (isChild: boolean, guardians: string[], anchors: string[]) => change<{ grandfather: string[]; lost: boolean }>(CoreCard.Account, 'identity', { op: 'serverChild', isChild, guardians, anchors });
  const held = () => (JSON.parse(account<string>('identity', { q: 'guardians' })) as string[]).join();
  turn([[IDENTITY_STORAGE_KEY, grown]], () => {
    says(true, [stranger], []);
    if (held()) throw new Error('ein Verwalter ohne Anker auf diesem Gerät wird übernommen');
    says(true, [anchored, stranger], [anchored]);
    if (held() !== anchored) throw new Error('nach der Anmeldung steht nicht genau der verankerte Verwalter da');
    const end = says(false, [], [anchored]);
    if (held() || !end.lost) throw new Error('das Ende der Verknüpfung wird nicht erkannt');
    if (end.grandfather.join() !== anchored) throw new Error('der bisherige Verwalter kommt beim Ende nicht zum Verankern zurück');
  });
}

/** `LinkedChildren.take`: the server's list becomes my children, their devices are remembered once. */
export function linkedChildren(): void {
  const [child, group] = [newId(), newId()];
  const aliases = <T>(q: Record<string, unknown>) => account<T>('childAliases', q);
  const take = (raw: unknown[]): string[] => {
    const rows = JSON.parse(aliases<string>({ q: 'rawRows', raw })) as unknown[];
    const { cleaned } = change<{ cleaned: string }>(CoreCard.People, 'family', { op: 'saveServer', raw: JSON.stringify(raw), aliases: aliases<string>({ q: 'aliasMap', rows, plain: false }), shared: '{}', me: newId() });
    return change<{ learned?: string[] }>(CoreCard.Account, 'childAliases', { op: 'remember', rows: cleaned }).learned ?? [];
  };
  turn([[LINKED_CHILDREN_KEY, '[]'], [CHILD_PROFILES_KEY, '{}'], [CHILD_ALIAS_MEMORY_KEY, null]], () => {
    const row = { child_id: child, al_id: 'AL-T-KIND', group_id: group };
    if (take([row]).join() !== child) throw new Error('das Gerät des Kindes wird nicht für die eigenen Geräte vermerkt');
    if (!isMyChild(child)) throw new Error('das Kind aus der Liste des Servers ist nicht meins');
    if (take([row]).length) throw new Error('dieselbe Liste wird noch einmal als neu gemeldet');

    // An own device knew the child under one more device: folded in, never replaced, and only once.
    const sibling = JSON.stringify({ childId: child, groups: [newId()], changedAt: new Date().toISOString() });
    const merge = () => change<{ merged: boolean; stored?: boolean }>(CoreCard.Account, 'childAliases', { op: 'merge', item: sibling });
    const first = merge();
    if (!first.merged || !first.stored) throw new Error('was ein eigenes Gerät über das Kind weiß, kommt nicht an');
    const kept = (JSON.parse(aliases<string>({ q: 'memory' })) as { childId: string; groups: string[] }[]).find((m) => m.childId === child)?.groups ?? [];
    if (kept.length !== 2 || !kept.includes(group)) throw new Error('das Wissen des eigenen Geräts ersetzt das hiesige, statt dazuzukommen');
    if (merge().merged) throw new Error('dasselbe Wissen wird noch einmal übernommen');

    take([]);
    if (isMyChild(child)) throw new Error('ein Kind, das der Server nicht mehr nennt, bleibt in der Liste');
  });
}

/** `FamilyRounds`: who guards my child, from an own device — the newest stands. */
export function familyRound(): void {
  const child = newId();
  const round = (guardian: string, at: number) => ({ childId: child, guardianIds: [guardian], sentBy: child, updatedAt: new Date(at).toISOString() });
  const offer = (r: unknown): boolean => {
    const answers: Record<string, unknown> = {};
    for (let i = 0; i < 4; i++) {
      const out = change<{ taken?: boolean; need?: { key: string; args: (string | null)[] }[] }>(CoreCard.Account, 'familyRound', { op: 'potUpsert', round: JSON.stringify(r), answers });
      if (!out.need) return !!out.taken;
      for (const n of out.need) { const ms = Date.parse(JSON.parse(n.args[0] ?? 'null') as string); answers[n.key] = Number.isNaN(ms) ? null : ms; }
    }
    throw new Error('the family round kept asking');
  };
  turn([[ROUND_KEY, '{}']], () => {
    const now = Date.now();
    const [old, fresh] = [round(newId(), now - 60_000), round(newId(), now)];
    const stands = () => (JSON.parse(account<string | null>('familyRound', { q: 'exact', child }) ?? 'null') as { guardianIds: string[] } | null)?.guardianIds.join();
    if (!offer(old) || stands() !== old.guardianIds[0]) throw new Error('die Runde eines eigenen Geräts kommt nicht an');
    if (!offer(fresh) || stands() !== fresh.guardianIds[0]) throw new Error('eine neuere Runde ersetzt die alte nicht');
    if (offer(old) || stands() !== fresh.guardianIds[0]) throw new Error('eine ältere Runde verdrängt die neuere');
    if (offer({ ...fresh, guardianIds: [''], updatedAt: new Date(now + 60_000).toISOString() })) throw new Error('eine kaputte Runde wird angenommen');
  });
}
