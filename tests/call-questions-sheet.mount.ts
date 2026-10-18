/**
 * Test helper for `call-questions-sheet.spec.ts` (556). Mounts the REAL
 * `SpaceCallOverlay` in a running house call with a fixed set of questions —
 * as the moderator, as a member, or as a child whose guardian turned the
 * votes off. What the sheet hands on (ask, vote, moderate, approval) is
 * recorded. Model: `space-call-sfu-stranded.mount.ts`.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SpaceCallOverlay from '@/app/components/SpaceCallOverlay';
import i18n from '@/i18n/i18n';
import type { CallQuestion, CallQuestionsView } from '@/app/lib/call-questions';

export const HOST_ID = 'call-questions-sheet-host';

let root: Root | null = null;
/** What the sheet handed on, in order. */
export const fired: string[] = [];

const NAMES: Record<string, string> = { 'AC-B': 'Karin', 'AC-C': 'Emma', 'AC-D': 'Thomas' };

function q(id: string, over: Partial<CallQuestion>): CallQuestion {
  return { id, text: `Frage ${id}`, by: 'AC-B', anon: false, mine: false, status: 'open', now: false, votes: 0, voted: false, at: Number(id.slice(1)), ...over };
}

export interface MountOptions {
  moderator: boolean;
  votesBlocked?: boolean;
  approval?: boolean;
}

export async function mountQuestions(opts: MountOptions): Promise<void> {
  fired.length = 0;
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  root?.unmount();
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  root = createRoot(host);
  const questions: CallQuestion[] = [
    q('q1', { text: 'Wann ist das Sommerfest?', votes: 2 }),
    q('q2', { text: 'Gibt es Parkplätze?', votes: 5, by: null, anon: true }),
    q('q3', { text: 'Meine eigene Frage', by: null, anon: true, mine: true, votes: 1, voted: true }),
    q('q4', { text: 'Schon beantwortet', status: 'answered' }),
    // Only the moderator's view carries held and hidden ones (the server's rule).
    ...(opts.moderator ? [
      q('q5', { text: 'Wartet noch', status: 'pending', by: 'AC-D' }),
      q('q6', { text: 'Ausgeblendete Frage', status: 'hidden' }),
    ] : []),
  ];
  const view: CallQuestionsView = { approval: !!opts.approval, questions, refused: null };
  root.render(React.createElement(SpaceCallOverlay, {
    callState: 'active',
    mediaType: 'audio',
    spaceName: 'Sportverein',
    participants: Object.keys(NAMES).map((deviceId) => ({ deviceId, stream: null, screenStream: null })),
    localStream: null,
    localScreenStream: null,
    moderatorIds: opts.moderator ? ['AC-A'] : ['AC-D'],
    myDeviceId: 'AC-A',
    isScreenSharing: false,
    getDisplayName: (id: string) => NAMES[id] ?? id,
    onLeave: () => {},
    onToggleMic: () => true,
    onToggleCamera: () => true,
    onSwitchCamera: () => {},
    onToggleScreenShare: () => {},
    onMuteRemote: () => {},
    onKick: () => {},
    questions: {
      view,
      votesBlocked: !!opts.votesBlocked,
      onAsk: async (text: string, anon: boolean) => { fired.push(`ask:${anon ? 'anon' : 'named'}:${text}`); return true; },
      onVote: (id: string, on: boolean) => { fired.push(`vote:${id}:${on}`); },
      onModerate: (id: string, action: string) => { fired.push(`mod:${id}:${action}`); },
      onSetApproval: (on: boolean) => { fired.push(`approval:${on}`); },
    },
  }));
  await new Promise((resolve) => setTimeout(resolve, 150));
}
