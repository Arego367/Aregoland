import { useEffect, useRef } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import {
  subscribeMlsBroadcast,
  applyIncomingCommit,
  listMlsGroupRecords,
  MLS_GROUPS_CHANGED_EVENT,
  type MlsBroadcastMessage,
  type MlsBroadcastSubscription,
} from "@/app/lib/mls";

// 596: MLS-Commit-Empfang. Der Sende-Pfad (publishMlsBroadcast in
// auto-switch.commitAddsAndFanout / commitRemovesAndBroadcast) war schon
// verdrahtet, der Empfang nicht: Niemand jointe den WS-Raum `space-mls:<spaceId>`
// und niemand wandte eingehende Commits via applyIncomingCommit an. Folge: nach
// jedem Add/Remove sprang nur der Gründer (+ via Welcome neue Beitretende) auf die
// neue Epoch; bestehende Mitglieder blieben auf der alten und konnten Folge-
// Nachrichten nicht mehr entschlüsseln (Block B aus 586bj). Dieser Hook schließt
// den Kreis: pro lokal gehaltenem MLS-Group-State ein Dauer-Subscriber, der
// fremde Commits anwendet.
//
// Warum hier (App.tsx-Init-Kette) und nicht in SpacesScreen: SpacesScreen ist nur
// gemountet, solange das Haus-Modul offen ist (`currentScreen === "spaces"`). Ein
// dort lebender Subscriber stürbe bei jedem Modulwechsel — das Mitglied verpasste
// dann alle Commits, die kommen, während es woanders ist, und fiele still zurück.
// App.tsx bleibt über alle Module gemountet, also läuft der Empfang durchgehend.
//
// Quelle der Wahrheit ist `listMlsGroupRecords()` (alle lokal gehaltenen
// MLS-States), NICHT die Spaces-Liste: Wer einen Group-State hält, braucht dessen
// Commits — unabhängig davon, ob das lokale Space-Objekt das `encryptionProtocol`-
// Flag schon auf 'mls' stehen hat.

/** Neubewertung des Subscriber-Satzes (welche MLS-Räume halten wir lokal?).
 *  Deckt Bootstrap (Gründer), Join (Welcome) und Austritt ab, ohne dass jeder
 *  Pfad ein Event feuern muss. MLS ist heute ein ruhender Pfad (>1000 Mitglieder,
 *  in der Testphase nicht erreicht), also genügt ein gemächlicher Takt. */
const REEVAL_INTERVAL_MS = 30_000;

/** Wartezeit vor dem Reconnect nach einem WS-Abbruch. */
const RECONNECT_DELAY_MS = 3_000;

interface SpaceMlsEntry {
  spaceId: string;
  registrationId: number;
  sub: MlsBroadcastSubscription | null;
  /** Bewusst abgebaut — kein Reconnect mehr. */
  closed: boolean;
  /** Serialisierungs-Kette: Commits eines Raums streng nacheinander anwenden.
   *  Paralleles processPrivateMessage auf demselben State würde out-of-order
   *  laufen und der zweite Commit bräche auf der Epoch-Grenze. */
  queue: Promise<void>;
  reconnectTimer: number | null;
}

export function useMlsCommitReceiver(identity: UserIdentity | null) {
  // Map überlebt Re-Renders; pro Effekt-Lauf (Identitätswechsel) komplett geleert.
  const subsRef = useRef<Map<string, SpaceMlsEntry>>(new Map());

  useEffect(() => {
    const myDeviceId = identity?.deviceId;
    if (!myDeviceId) return;

    const subs = subsRef.current;
    let active = true;
    // Verhindert, dass zwei überlappende Reeval-Läufe (Tick + Event) denselben
    // Raum gleichzeitig durch das `await` schicken und doppelt aufschalten.
    let reevalInFlight = false;

    const teardown = (entry: SpaceMlsEntry) => {
      entry.closed = true;
      if (entry.reconnectTimer !== null) {
        clearTimeout(entry.reconnectTimer);
        entry.reconnectTimer = null;
      }
      entry.sub?.close();
      entry.sub = null;
    };

    const handleMessage = (entry: SpaceMlsEntry, msg: MlsBroadcastMessage) => {
      // Application-Messages laufen über den space-chat-Pfad (msg.mls), nicht
      // hier — der space-mls-Raum trägt in der Praxis nur Commits.
      if (msg.kind !== "commit") return;
      // Echo-Filter: eigene veröffentlichte Commits nicht auf sich selbst
      // anwenden. publishMlsBroadcast öffnet eine eigene WS-Verbindung; der Relay
      // spiegelt die Nachricht an alle Raum-Sockets inkl. dieses Dauer-Subscribers
      // zurück, darum ist der Filter zwingend.
      if (msg.senderDeviceId === myDeviceId) return;
      entry.queue = entry.queue.then(async () => {
        if (entry.closed) return;
        try {
          await applyIncomingCommit({
            spaceId: entry.spaceId,
            registrationId: entry.registrationId,
            encodedMessage: msg.msg,
          });
        } catch (err) {
          // Out-of-Order (verpasster Vor-Commit) oder defekter Commit: hier nur
          // protokollieren. Der Epoch-Reconciliation-beim-Reconnect-Pfad (596b,
          // Tree-Resync) holt einen verpassten Commit nach.
          console.warn("[mls/596] applyIncomingCommit fehlgeschlagen", entry.spaceId, err);
        }
      });
    };

    const connect = (entry: SpaceMlsEntry) => {
      if (entry.closed || !active) return;
      const sub = subscribeMlsBroadcast({
        spaceId: entry.spaceId,
        onMessage: (msg) => handleMessage(entry, msg),
        onError: () => {
          // close-Handler übernimmt den Reconnect — hier nichts weiter tun.
        },
      });
      // subscribeMlsBroadcast handhabt keinen Reconnect (bewusst), wir hängen ihn
      // hier an: bei jedem unbeabsichtigten close nach kurzer Pause neu verbinden.
      sub.ws.addEventListener("close", () => {
        if (entry.closed || !active) return;
        entry.reconnectTimer = window.setTimeout(() => connect(entry), RECONNECT_DELAY_MS);
      });
      entry.sub = sub;
    };

    const reevaluate = async () => {
      if (!active || reevalInFlight) return;
      reevalInFlight = true;
      try {
        let records;
        try {
          records = await listMlsGroupRecords();
        } catch {
          return; // IDB nicht verfügbar — nächster Tick versucht es erneut.
        }
        if (!active) return;

        const desired = new Map<string, number>();
        for (const r of records) desired.set(r.spaceId, r.registrationId);

        // Weggefallene Räume (lokaler State gelöscht) abbauen.
        for (const [spaceId, entry] of subs) {
          if (!desired.has(spaceId)) {
            teardown(entry);
            subs.delete(spaceId);
          }
        }

        // Neue Räume aufschalten.
        for (const [spaceId, registrationId] of desired) {
          if (subs.has(spaceId)) continue;
          const entry: SpaceMlsEntry = {
            spaceId,
            registrationId,
            sub: null,
            closed: false,
            queue: Promise.resolve(),
            reconnectTimer: null,
          };
          subs.set(spaceId, entry);
          connect(entry);
        }
      } finally {
        reevalInFlight = false;
      }
    };

    // 596: Sofort neu bewerten, wenn ein frischer Group-State entsteht
    // (Bootstrap/Join) — schließt das Fenster zwischen Join und nächstem Tick.
    const onGroupsChanged = () => void reevaluate();
    window.addEventListener(MLS_GROUPS_CHANGED_EVENT, onGroupsChanged);

    void reevaluate();
    const handle = window.setInterval(() => void reevaluate(), REEVAL_INTERVAL_MS);

    return () => {
      active = false;
      window.removeEventListener(MLS_GROUPS_CHANGED_EVENT, onGroupsChanged);
      clearInterval(handle);
      for (const [, entry] of subs) teardown(entry);
      subs.clear();
    };
  }, [identity?.deviceId]);
}
