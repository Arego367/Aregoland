/**
 * Test helper for `kreis-echte-handler-wire.spec.ts` (2013b). Lies under tests/
 * (not src/) like the other `.mount.ts` helpers: the Vite dev server serves and
 * transforms it, so the bare import names (react, @/…) resolve as in the app;
 * it never reaches the production build.
 *
 * It renders the REAL `useP2PHandlers` against a given `P2PManager` — the path
 * the app itself registers its receive handlers on. The refs are
 * `{ current: … }` stand-ins and the setters do nothing: they carry screen
 * state, never a verdict.
 */
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useP2PHandlers, type UseP2PHandlersArgs } from '@/app/hooks/use-p2p-handlers';
import type { P2PManager } from '@/app/lib/p2p-manager';

let root: Root | null = null;

/** Mounts the real handlers on `manager` and resolves once the circle callbacks stand. */
export async function mountRealHandlers(
  manager: P2PManager,
  // 3509ao: a spy for the ring — what the handler would put on screen.
  setIncomingCall: (v: unknown) => void = () => {},
): Promise<boolean> {
  const noop = () => {};
  const ref = <T,>(current: T) => ({ current });
  const args = {
    manager,
    activeChatHandlerRef: ref(null),
    activeChatStatusRef: ref(null),
    activeChatCallRef: ref(null),
    activeCallRoomsRef: ref(new Set<string>()),
    activeChatEditRef: ref(null),
    activeChatDeleteRef: ref(null),
    activeChatClearRef: ref(null),
    activeChatDataRef: ref(null),
    currentScreenRef: ref('dashboard'),
    pendingCallOfferRef: ref(null),
    pendingCallIceRef: ref([]),
    setP2PStatuses: noop,
    setToast: noop,
    setChatListVersion: noop,
    setContactsVersion: noop,
    setIncomingCall,
    setTotalUnread: noop,
    updateContactStatus: noop,
    openChatRef: ref(null),
  } as unknown as UseP2PHandlersArgs;

  function Probe() {
    useP2PHandlers(args);
    return null;
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(createElement(Probe));

  // `render` is not synchronous: wait until the effect has registered.
  const m = manager as unknown as Record<string, unknown>;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (m.groupMessageCb && m.pinboardCb && m.groupEventCb) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}
