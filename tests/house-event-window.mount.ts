/**
 * Mount helper for `house-event-window.spec.ts` (4699y, card 0.1.121 „House"):
 * the REAL `SpaceEventManagerSection` with a house of three members (one a
 * guest of the anteroom) and the posts it hands up kept here.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import SpaceEventManagerSection, { type SpaceEventLite, type SpaceEventInput } from '@/app/components/SpaceEventManagerSection';
import { whenCards } from '@/app/lib/core/app-core';

await whenCards();

const HOST_ID = 'house-event-window-host';
let posts: SpaceEventLite[] = [];

function host(): HTMLElement {
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const h = document.createElement('div');
  h.id = HOST_ID;
  h.style.cssText = 'position:fixed;inset:0;z-index:30;background:#fff;overflow:auto;';
  document.body.appendChild(h);
  return h;
}

const ME = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const toPost = (id: string, input: SpaceEventInput): SpaceEventLite => ({
  id, authorId: ME, authorName: 'Ich', authorRole: 'founder', badge: 'event', pinned: false, upvotes: [], comments: [], createdAt: '',
  ...input, text: input.description,
});

function Section() {
  const [list, setList] = useState<SpaceEventLite[]>(posts);
  const keep = (next: SpaceEventLite[]) => { posts = next; setList(next); };
  return React.createElement(SpaceEventManagerSection, {
    events: list,
    canCreate: true,
    houseIsPublic: false,
    canManageEvent: () => true,
    spaceName: 'Prüfhaus',
    members: [{ deviceId: 'bbbbbbbbbbbbbbbbbbbbbbbb', displayName: 'Berta' }, { deviceId: 'cccccccccccccccccccccccc', displayName: 'Carl' }],
    myDeviceId: ME,
    myIds: new Set([ME]),
    onAddEvent: (input: SpaceEventInput) => keep([...posts, toPost(`p-${posts.length + 1}`, input)]),
    onUpdateEvent: (id: string, input: SpaceEventInput) => keep(posts.map((p) => (p.id === id ? { ...p, ...input, text: input.description } : p))),
    onDeleteEvent: (id: string) => keep(posts.filter((p) => p.id !== id)),
  });
}

export function mount(): void {
  posts = [];
  createRoot(host()).render(React.createElement(Section));
}

export function saved(): SpaceEventLite[] {
  return posts;
}
