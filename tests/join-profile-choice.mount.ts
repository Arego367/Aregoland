/**
 * Test helper for `join-profile-choice.spec.ts` (3301 U3): mounts the REAL
 * profile part of the join dialog over a laid registry (one ready profile, one
 * in a Haus, one hidden), with its state held here like the dialog holds it.
 */
import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JoinProfileChoice from '@/app/components/profile/JoinProfileChoice';
import { INITIAL_JOIN_CHOICE, type JoinChoice } from '@/app/lib/identities/join-profile';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'join-choice-host';
let root: Root | null = null;
export let lastChoice: JoinChoice = INITIAL_JOIN_CHOICE;

function Harness({ alwaysMain, canCreate }: { alwaysMain: boolean; canCreate: boolean }) {
  const [choice, setChoice] = useState<JoinChoice>(INITIAL_JOIN_CHOICE);
  lastChoice = choice;
  return React.createElement(JoinProfileChoice, {
    choice, onChange: setChoice, alwaysMain, canCreate, mainLabel: 'Lena Brandt · AL-LENA-0001', mainNick: 'Lena',
  });
}

export async function mountJoinChoice(alwaysMain: boolean, canCreate: boolean): Promise<void> {
  localStorage.clear();
  await i18n.changeLanguage('de');
  const T0 = '2026-10-01T00:00:00.000Z';
  const rec = (id: string, nickname: string, hidden = false) => ({ id, deviceIds: [`AC-${id}`], alId: null, nickname, avatar: null, createdAt: T0, hidden, updatedAt: T0 });
  localStorage.setItem('aregoland_identities', JSON.stringify([rec('leni', 'Leni'), rec('pia', 'Lena B.'), rec('geheim', 'Nachtfalter', true)]));
  localStorage.setItem('aregoland_identity_bindings', JSON.stringify([{ identityId: 'pia', kind: 'haus', ref: 'space-x' }]));
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.innerHTML = '';
    document.body.appendChild(host);
  }
  root?.unmount();
  root = createRoot(host);
  root.render(React.createElement(Harness, { alwaysMain, canCreate }));
}

export function choiceNow(): JoinChoice { return lastChoice; }
