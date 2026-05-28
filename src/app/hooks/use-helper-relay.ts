import { useEffect } from 'react';
import type { UserIdentity } from '@/app/auth/identity';
import {
  startHelperRelay,
  stopHelperRelay,
  reconcileHelperRelay,
  subscribeHelperChanged,
} from '@/app/lib/space-helper';

/**
 * Netzwerk-Helfer-Relay (Aufgabe 50, Card 2.4.22). Hält — solange ein Gerät
 * für mindestens ein Haus als Helfer aktiv ist — eine eigene Signaling-
 * Verbindung offen und reicht Raum-Verkehr für andere Mitglieder weiter.
 *
 * Reagiert auf Toggle-Änderungen (`aregoland-helper-changed`) und auf
 * Netzwerk-Wechsel (Mobilfunk ↔ WLAN), damit der Mobilfunk-Schutz im Betrieb
 * greift.
 */
export function useHelperRelay(identity: UserIdentity | null): void {
  useEffect(() => {
    if (!identity?.aregolandId) {
      stopHelperRelay();
      return;
    }
    startHelperRelay(identity);

    const unsubscribe = subscribeHelperChanged(() => reconcileHelperRelay());

    const nav = navigator as unknown as {
      connection?: { addEventListener?: (t: string, cb: () => void) => void; removeEventListener?: (t: string, cb: () => void) => void };
    };
    const onNetworkChange = () => reconcileHelperRelay();
    nav.connection?.addEventListener?.('change', onNetworkChange);

    return () => {
      unsubscribe();
      nav.connection?.removeEventListener?.('change', onNetworkChange);
      stopHelperRelay();
    };
  }, [identity?.aregolandId]);
}
