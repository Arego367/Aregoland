/**
 * Test helper for `space-wishes-tab.spec.ts` (2702). Lies under tests/, is
 * served and transformed by the Vite dev server (bare imports resolve like in
 * the app). Mounts the REAL Wünsche tab over a house with seeded records.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import WishesTab from '@/app/components/spaces/WishesTab';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const SPACE = 'space-wishes-ui';
let root: Root | null = null;

export interface Seed {
  /** Lock the own member for 7 days. */
  locked?: boolean;
  /** The own device is the house's founder (moderator view), with an open report. */
  founder?: boolean;
}

export async function mountWishesTab(seed: Seed = {}): Promise<string> {
  await i18n.changeLanguage('de');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const me = await deriveDeviceIdFromJwk(publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: me, displayName: 'Ich', publicKeyJwk, privateKeyJwk, keyType: 'jwk', keyMaterial: 'software', createdAt: new Date().toISOString(),
  }));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: null, method: 'eudi' }));
  const m = (deviceId: string, name: string, role: string) => ({ deviceId, displayName: name, role, roles: [role], joinedAt: '2026-01-01T00:00:00.000Z' });
  localStorage.setItem('aregoland_spaces', JSON.stringify([{
    id: SPACE, name: 'TSV Lindenau', founderId: seed.founder ? me : 'founder-1', createdAt: '2026-01-01T00:00:00.000Z',
    members: [m('founder-1', 'Sandra', seed.founder ? 'member' : 'founder'), m('anna-1', 'Anna', 'member'), m('ben-1', 'Ben', 'member'), m(me, 'Ich', seed.founder ? 'founder' : 'member')],
    channels: [], rooms: [], posts: [], customRoles: [],
    features: { channels: false, rooms: false, tasks: false, events: false, news: false, timetable: false, absence: false, customRoles: false, fsk: true, publicVisibility: false, wishes: true },
  }]));
  const T = '2026-10-01T10:00:00.000Z';
  const rec = (o: Record<string, unknown>) => ({ spaceId: SPACE, updatedAt: T, ...o });
  localStorage.setItem('aregoland_space_wishes', JSON.stringify([
    rec({ id: 'w1', text: 'Zweites Training am Donnerstag für die U12', category: 'Idee', authorId: 'anna-1', createdAt: T }),
    rec({ id: 'w2', text: 'Vereinstrikots in Grün statt Blau', category: 'Allgemein', authorId: 'ben-1', createdAt: '2026-10-02T10:00:00.000Z' }),
    rec({ id: 'w3', text: 'Sommerfest wieder am See', category: 'Idee', authorId: 'anna-1', createdAt: '2026-10-03T10:00:00.000Z' }),
  ]));
  localStorage.setItem('aregoland_space_wish_points', JSON.stringify([
    rec({ id: 'p1', wishId: 'w1', text: 'Von 17 bis 18:30 Uhr', authorId: 'ben-1', createdAt: T }),
  ]));
  localStorage.setItem('aregoland_space_wish_comments', JSON.stringify([
    rec({ id: 'c1', wishId: 'w1', text: 'Halle ist donnerstags frei.', authorId: 'ben-1', createdAt: T }),
    rec({ id: 'c2', wishId: 'w1', text: 'Ihr Spinner', authorId: 'ben-1', createdAt: T }),
    rec({ id: 'c3', wishId: 'w1', text: 'Du Idiot', authorId: 'ben-1', createdAt: T }),
  ]));
  localStorage.setItem('aregoland_space_wish_reports', JSON.stringify(seed.founder ? [
    rec({ id: 'r1', targetId: 'c3', targetKind: 'comment', offence: 'insult', reporterId: 'anna-1', createdAt: T }),
  ] : []));
  localStorage.removeItem('aregoland_space_wish_decisions');
  localStorage.removeItem('aregoland_space_wish_lock_notes');
  localStorage.setItem('aregoland_space_wish_ballots', JSON.stringify([
    rec({ id: 'ballot:anna-1', voterId: 'anna-1', votes: { w1: 'ja', w2: 'ja', p1: 'ja' } }),
    rec({ id: 'ballot:ben-1', voterId: 'ben-1', votes: { w1: 'ja', w2: 'nein' } }),
  ]));
  localStorage.setItem('aregoland_space_wish_verdicts', JSON.stringify([
    rec({ id: 'verdict:w1', itemId: 'w1', itemKind: 'wish', status: 'geplant', reason: 'Ab November, die Halle ist frei.', byId: 'founder-1' }),
    rec({ id: 'verdict:w3', itemId: 'w3', itemKind: 'wish', status: 'abgelehnt', reason: 'Der See ist gesperrt.', byId: 'founder-1' }),
  ]));
  localStorage.setItem('aregoland_space_wish_hides', JSON.stringify([
    rec({ id: 'hide:c2', targetId: 'c2', targetKind: 'comment', hidden: true, reason: 'Beleidigung', byId: 'founder-1' }),
  ]));
  if (seed.locked) {
    const now = Date.now();
    // 2702ec: an Egal from before the lock — named under the bar.
    const ballots = JSON.parse(localStorage.getItem('aregoland_space_wish_ballots')!);
    ballots.push(rec({ id: `ballot:${me}`, voterId: me, votes: { w2: 'egal' } }));
    localStorage.setItem('aregoland_space_wish_ballots', JSON.stringify(ballots));
    localStorage.setItem('aregoland_space_wish_locks', JSON.stringify([
      rec({ id: `lock:${me}`, personId: me, setAt: new Date(now - 1000).toISOString(), until: new Date(now + 7 * 86_400_000).toISOString(), lifted: false, byId: 'founder-1' }),
    ]));
  } else {
    localStorage.removeItem('aregoland_space_wish_locks');
  }

  document.getElementById('wishes-host')?.remove();
  const host = document.createElement('div');
  host.id = 'wishes-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;padding:12px;';
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  document.body.appendChild(host);
  root?.unmount();
  root = createRoot(host);
  const space = loadSpaces().find((s) => s.id === SPACE)!;
  root.render(React.createElement(WishesTab, { space, identity: JSON.parse(localStorage.getItem('aregoland_identity')!) }));
  return me;
}

export function ownBallot(me: string): Record<string, string> | null {
  // A ballot keeps Ja/Nein in `votes` and „Egal" in its own `egal` list.
  const all = JSON.parse(localStorage.getItem('aregoland_space_wish_ballots') ?? '[]') as { voterId: string; votes: Record<string, string>; egal?: string[] }[];
  const b = all.find((x) => x.voterId === me);
  return b ? { ...b.votes, ...Object.fromEntries((b.egal ?? []).map((k) => [k, 'egal'])) } : null;
}

export function stored(key: string): unknown[] {
  return JSON.parse(localStorage.getItem(key) ?? '[]');
}
