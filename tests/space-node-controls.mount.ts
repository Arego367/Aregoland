/**
 * Test helper for `space-node-controls.spec.ts` (2702x). Served and transformed
 * by the Vite dev server. Mounts the REAL node row controls — „Umbenennen“ and
 * the founder's switch „Wünsche moderieren“ — for one node of a seeded house,
 * with a software identity and account key so the founder's grant is signed.
 */
import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NodeRenameButton, NodeWishesSwitch } from '@/app/components/spaces/NodeRowControls';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import type { SpaceNode } from '@/app/lib/space-nodes';
import i18n from '@/i18n/i18n';

const SPACE = 'space-node-ui';
const NODE_ID = 'node-KZaregolandUiTest';
let root: Root | null = null;

export interface Seed {
  founder?: boolean;
  scoped?: boolean;
  wishesOff?: boolean;
}

async function pair() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pub: await crypto.subtle.exportKey('jwk', kp.publicKey), priv: await crypto.subtle.exportKey('jwk', kp.privateKey) };
}

export async function mountNodeControls(seed: Seed = {}): Promise<{ me: string; nodeId: string }> {
  await i18n.changeLanguage('de');
  for (const k of Object.keys(localStorage)) if (k.startsWith('aregoland_space_wish')) localStorage.removeItem(k);
  const id = await pair();
  const acct = await pair();
  const nodeKey = await pair();
  const me = await deriveDeviceIdFromJwk(id.pub);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: me, displayName: 'Ich', publicKeyJwk: id.pub, privateKeyJwk: id.priv, keyType: 'jwk', keyMaterial: 'software', createdAt: new Date().toISOString(),
  }));
  localStorage.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: acct.pub, privateKeyJwk: acct.priv, createdAt: new Date().toISOString() }));
  localStorage.removeItem('aregoland_account_key_cert');
  const m = (deviceId: string, name: string, role: string) => ({ deviceId, displayName: name, role, roles: [role], joinedAt: '2026-01-01T00:00:00.000Z' });
  localStorage.setItem('aregoland_spaces', JSON.stringify([{
    id: SPACE, name: 'Aregoland', founderId: seed.founder ? me : 'founder-1', createdAt: '2026-01-01T00:00:00.000Z',
    members: [m(me, 'Ich', seed.founder ? 'founder' : 'admin'), m('founder-1', 'Sandra', seed.founder ? 'member' : 'founder')],
    channels: [], rooms: [], posts: [], customRoles: [],
    features: { channels: false, rooms: false, tasks: false, events: false, news: false, timetable: false, absence: false, customRoles: false, fsk: true, publicVisibility: false, wishes: !seed.wishesOff },
  }]));
  const node: SpaceNode = {
    id: NODE_ID, space_id: SPACE, public_key: JSON.stringify({ kty: 'EC', crv: 'P-256', x: nodeKey.pub.x, y: nodeKey.pub.y }),
    label: 'Aregoland KZ', scoped_rooms: seed.scoped ? ['raum-1'] : [], status: 'active',
    registered_at: '2026-10-07T10:00:00.000Z', last_seen_at: null, revoked_at: null, revoked_by: null, is_online: true,
  };

  document.getElementById('node-host')?.remove();
  const host = document.createElement('div');
  host.id = 'node-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;padding:12px;';
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  document.body.appendChild(host);
  root?.unmount();
  root = createRoot(host);
  const space = loadSpaces().find((s) => s.id === SPACE)!;
  const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
  function Row() {
    const [n, setN] = useState(node);
    return React.createElement('div', { className: 'flex items-start gap-3' },
      React.createElement('div', { className: 'flex-1' },
        React.createElement('p', { 'data-testid': 'node-label' }, n.label),
        React.createElement(NodeWishesSwitch, { space, node: n, isFounder: !!seed.founder })),
      React.createElement(NodeRenameButton, { space, node: n, identity, onRenamed: (_id: string, label: string) => setN({ ...n, label }) }));
  }
  root.render(React.createElement(Row));
  return { me, nodeId: NODE_ID };
}

export function grants(): { nodeId: string; label: string; moderates: boolean; writeProof?: unknown }[] {
  return JSON.parse(localStorage.getItem('aregoland_space_wish_nodes') ?? '[]');
}
