/**
 * Test helper for `meal-share.spec.ts` (0.1.106, „Mahlzeiten teilen"): the
 * REAL share sheet over one group and one contact, and the REAL card in
 * Alltag over a received suggestion.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MealShareSheet } from '@/app/components/CookingMealShare';
import MealSuggestionCards from '@/app/components/MealSuggestionCard';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { savePersistedChat } from '@/app/lib/chats';
import { saveGroupMembers } from '@/app/lib/menschen-group-members';
import { MEAL_SUGGESTION_SEND_EVENT, applyReceivedMealSuggestion, buildMealSuggestion, initMealSuggestionSync } from '@/app/lib/meal-suggestions';
import { loadTimeBlocks } from '@/app/lib/time-blocks-store';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens its screens only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'meal-share-host';

async function host(node: React.ReactNode): Promise<void> {
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
  document.getElementById(HOST_ID)?.remove();
  const el = document.createElement('div');
  el.id = HOST_ID;
  document.body.appendChild(el);
  createRoot(el).render(React.createElement(React.Fragment, null, node, React.createElement(AppToastHost)));
  await new Promise((r) => setTimeout(r, 80));
}

export async function mountSheet(): Promise<void> {
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me-device', displayName: 'Aras' }));
  savePersistedChat({ id: 'g-fam', name: 'Familie', avatarUrl: '', isGroup: true, lastMessage: '', time: '', sortKey: 1, unreadCount: 0, roomId: 'g-fam' });
  saveGroupMembers('g-fam', [{ deviceId: 'lena-device', role: 'member', name: 'Lena' } as never]);
  const sent: unknown[] = [];
  (window as unknown as { __sent: unknown[] }).__sent = sent;
  window.addEventListener(MEAL_SUGGESTION_SEND_EVENT, (e) => sent.push((e as CustomEvent).detail));
  await host(React.createElement(MealShareSheet, {
    meals: [
      { id: 'm1', name: 'Frühstück', from: '07:00', to: '07:30' },
      { id: 'm2', name: 'Abendessen', from: '18:30', to: '19:15' },
      { id: 'm3', name: 'Snack' },
    ],
    onClose: () => {},
  }));
}
export function sentNow() { return (window as unknown as { __sent: unknown[] }).__sent; }

export async function mountCard(): Promise<void> {
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me-device', displayName: 'Aras' }));
  for (const k of ['aregoland_meal_suggestions', 'aregoland_calendar_time_blocks']) localStorage.removeItem(k);
  localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: 'karin-device', displayName: 'Karin', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
  initMealSuggestionSync();
  const s = buildMealSuggestion([{ name: 'Mittagessen', from: '12:00', to: '13:00' }, { name: 'Abendessen', from: '18:00', to: '19:00' }], { deviceId: 'karin-device', name: 'Karin' as never });
  if (!s || !applyReceivedMealSuggestion(s, 'karin-device')) throw new Error('not placed');
  await host(React.createElement(MealSuggestionCards));
}
export function blocksNow() {
  return loadTimeBlocks().map((b) => `${b.name} ${b.startTime}-${b.endTime} ${b.blockType} ${b.daysOfWeek.length}`).sort();
}
