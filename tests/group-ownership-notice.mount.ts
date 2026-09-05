/**
 * Test-Helfer zu `group-ownership-notice.spec.ts` (1450, Card 11.41). Liegt wie
 * die anderen `*.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert
 * und transformiert — so loesen sich die nackten Import-Namen (react, @/…) auf
 * wie im echten App-Code. Nur der Dev-Server laedt das.
 *
 * Er baut die drei Lagen, in denen die Eigentuemer-Frage etwas ANDERES
 * antwortet als frueher, plus die Gegenprobe. Die Identitaet ist echt (frisches
 * P-256-Paar, deviceId aus dem Fingerabdruck) und der Konto-Schluessel auch —
 * mit einer Attrappe faende `isMyBoundGroup` seinen Anker nie und der
 * Anker-Weg waere still tot, waehrend der Lauf gruen bliebe.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import GroupProfileScreen from '@/app/components/GroupProfileScreen';
import { ensureAccountKey } from '@/app/lib/account-key';
import { generateBoundGroupId } from '@/app/lib/group-founder-binding';
import { currentGroupId } from '@/app/lib/group-move';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';

let root: Root | null = null;

/**
 * `lage` — A1 ist das alte Geraet, an dem die Gruppe entstand; gemountet wird
 * immer am ERSATZgeraet:
 *   'ersatz-liste' — alte Kennung, A1 steht noch in der Geraete-Liste  → Gruenderin
 *   'ersatz-anker' — gebundene Kennung, Geraete-Liste LEER             → Gruenderin
 *   'p14'          — alte Kennung, A1 abgemeldet (Liste leer)          → Hinweis
 *   'fremd'        — Ben ist Gruender, ich bin Mitglied                → nichts
 *
 * Der Fall „eigene Gruppe an dem Geraet, an dem sie entstand" fehlt hier mit
 * Absicht: den misst der UI-Standard-Audit (`menschen/gruppen-profil`) schon,
 * und er ist der einzige, bei dem der UMZUG (11.36) losliefe — sein Ergebnis
 * haenge dann an dessen Laufzeit statt an dieser Frage.
 */
export async function mount(lage: string): Promise<void> {
  localStorage.clear();
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const me = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...kp, deviceId: me, displayName: 'Ich' }));
  localStorage.setItem('aregoland_language', 'de');
  await ensureAccountKey();

  const A1 = 'A1-ALTES-HANDY';
  const BEN = 'BEN-HANDY';
  let groupId = 'group-' + 'a'.repeat(24);
  let owner = A1;
  let liste: string[] = [];
  if (lage === 'ersatz-liste') liste = [A1];
  if (lage === 'ersatz-anker') groupId = (await generateBoundGroupId())!;
  if (lage === 'fremd') owner = BEN;

  const members = lage === 'fremd'
    ? [{ deviceId: BEN, displayName: 'Ben', role: 'owner' }, { deviceId: me, displayName: 'Ich', role: 'member' }]
    : [{ deviceId: owner, displayName: 'Ich', role: 'owner' }, { deviceId: BEN, displayName: 'Ben', role: 'member' }];
  localStorage.setItem('aregoland_group_meta', JSON.stringify({ [groupId]: { id: groupId, name: 'Kegelclub', createdAt: '2026-01-02T03:04:05.000Z' } }));
  localStorage.setItem('aregoland_group_members', JSON.stringify({ [groupId]: members }));
  localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(liste));

  // RIEGEL, kein Warten: In keiner dieser Lagen darf der Umzug (11.36)
  // loslaufen — er greift nur bei geraete-exakter Gruenderschaft, und die gibt
  // es hier nirgends. Zoege er trotzdem, zeigte der Schirm auf eine Gruppe, die
  // es nicht mehr gibt (die 1472-Falle), und der Lauf waere aus dem falschen
  // Grund rot. Dann soll er HIER abbrechen und sagen, warum.
  if (currentGroupId(groupId) !== groupId) {
    throw new Error(`Aufbau '${lage}': der Umzug hat '${groupId}' weggezogen — `
      + 'die Eigentuemer-Frage ist geraete-weit geworden (11.41, Halt 7)');
  }

  const host = document.createElement('div');
  host.id = 'tmp-1450';
  document.body.appendChild(host);
  const NOOP = () => {};
  root = createRoot(host);
  root.render(React.createElement(GroupProfileScreen, {
    groupId, myDeviceId: me, onBack: NOOP, onStartChat: NOOP, onStartCall: () => null,
    onOpenMember: NOOP, onGroupLeft: NOOP, onOpenProfile: NOOP, onOpenQRCode: NOOP,
    onOpenSettings: NOOP, onOpenHelp: NOOP,
  } as never));
  await new Promise((r) => setTimeout(r, 300));
}

export function unmount(): void { root?.unmount(); root = null; document.getElementById('tmp-1450')?.remove(); }
