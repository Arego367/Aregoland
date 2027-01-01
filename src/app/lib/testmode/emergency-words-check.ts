/**
 * 6785 — the emergency hotlines in Greek (scenario `connection.emergency-words`,
 * card 1 2.3.4 and 0.27): the words around the numbers follow the app, names
 * of organisations and every number stay as they are in the list.
 */

import { createElement } from 'react';
import { getEmergencyCategories } from '@/app/data/emergencyContacts';
import { telHref } from '@/app/lib/tel-href';
import { drawnInGreek, noFixedWord } from '@/app/lib/testmode/greek-words';

const contacts = () => getEmergencyCategories().flatMap((c) => c.contacts);

/** An organisation named inside a description. */
const NAMED = ['Bundeszentrale für gesundheitliche Aufklärung'];

/** What no language changes: a name without a key, and the organisation in front of a translated word. */
function properNames(): string[] {
  return [...contacts().flatMap((c) => (!c.nameKey ? [c.name] : c.name.includes(' — ') ? [c.name.split(' — ')[0]] : [])), ...NAMED]
    .sort((a, b) => b.length - a.length);
}

function listStands(state: string, host: HTMLElement): void {
  noFixedWord(state, host, properNames());
  const text = host.textContent ?? '';
  const missing = [
    ...properNames().filter((n) => !text.includes(n)),
    ...contacts().flatMap((c) => [c.phone, ...(c.altPhones ?? [])]).filter((p): p is string => !!p && !host.querySelector(`a[href="${telHref(p)}"]`)),
    ...contacts().flatMap((c) => [c.websiteUrl, c.chatUrl]).filter((u): u is string => !!u && !host.querySelector(`a[href="${u}"]`)),
  ];
  if (missing.length) throw new Error(`${state}: es fehlt ${missing.join(', ')}`);
  const sections = getEmergencyCategories().length;
  const headed = [...host.querySelectorAll('section')].filter((s) => s.querySelector('h2, h3')?.textContent?.trim() && [...s.querySelectorAll('h3 + p')].every((p) => p.textContent?.trim()));
  if (headed.length !== sections) throw new Error(`${state}: ${headed.length} von ${sections} Gruppen haben Überschrift und Beschreibungen`);
}

/** The list in the help area. */
export async function checkTabWords(signal: AbortSignal): Promise<void> {
  const { default: Tab } = await import('@/app/components/EmergencyContactsTab');
  const nothing = () => {};
  await drawnInGreek(signal, ({ draw }) => listStands('Hilfe-Bereich', draw(createElement(Tab, { onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing }))), properNames());
}

/** The same list on a lock that covers the app. */
export async function checkLockWords(signal: AbortSignal): Promise<void> {
  const { default: Panel } = await import('@/app/components/LockEmergencyPanel');
  await drawnInGreek(signal, ({ draw }) => listStands('Sperre', draw(createElement(Panel, { onBack: () => {} }))), properNames());
}
