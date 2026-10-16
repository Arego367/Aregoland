import { listenEarly } from "@/app/lib/early-events";
import { useEffect, useRef } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { hausDeviceId } from "@/app/lib/identities/haus-identity";
import { IDENTITIES_CHANGED_EVENT } from "@/app/lib/identities/registry";
import {
  subscribeMlsBroadcastPersistent,
  publishMlsBroadcast,
  encodeBroadcastMessage,
  applyIncomingCommit,
  getLocalEpoch,
  createResyncGroupInfo,
  resyncFromGroupInfo,
  listMlsGroupRecords,
  deleteMlsGroupRecord,
  MLS_GROUPS_CHANGED_EVENT,
  getMlsRegistrationId,
  type MlsBroadcastMessage,
  type MlsBroadcastPersistentSubscription,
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
// 596b — Epoch-Reconciliation: Live-Anwenden allein reicht nicht. Fällt ein
// Gerät aus dem Epoch-Takt (WS-Down über den 3-s-Reconnect hinaus, Join-Fenster
// vor dem ersten Subscriber, paralleler Multi-Writer-Commit), verpasst es einen
// Commit — und holt ihn NIE nach, weil der Server nichts speichert (eiserne
// Regel). applyIncomingCommit bräche danach dauerhaft auf der Epoch-Grenze. Der
// Empfänger erkennt die Lücke an `msg.epoch` (> lokale Epoch + 1) und fragt per
// `resync-request` die Raum-Mitglieder; ein weiter-fortgeschrittenes Mitglied
// antwortet mit `resync-tree` (aktuelles GroupInfo + öffentlicher RatchetTree).
// Damit schließt das Gerät über einen External-Commit (joinGroupExternal resync,
// RFC 9420 §12.4.3.2) wieder auf und broadcastet diesen Commit, sodass die
// gesamte Gruppe auf die neue Epoch nachzieht. Reiner P2P-Live-Austausch über
// denselben WS-Raum — kein Server-Speicher.
//
// 596c — Self-Removal-Teardown: Wird DIESES Gerät per Remove-Commit aus einer
// Gruppe geworfen, meldet applyIncomingCommit `{ selfRemoved: true }`. Der Hook
// löscht dann den lokalen Group-Record (deleteMlsGroupRecord) und baut den
// space-mls-Subscriber ab — sonst hinge ein toter Subscriber endlos am Raum.
//
// Konvergenz, nicht Sofort-Garantie: Broadcast-MLS hat genau EINEN Epoch-Strang;
// committen mehrere Geräte gleichzeitig (auch resyncende), gewinnt einer, die
// übrigen sehen ihren Commit als Lücke und holen in der nächsten Runde nach. Die
// Drosseln (Request/Antwort) dämpfen den Verkehr, der Zustand konvergiert über
// wenige Runden — eine sofortige Ein-Schritt-Garantie gibt es bei konkurrierenden
// Schreibern prinzipiell nicht.
//
// Warum hier (App.tsx-Init-Kette) und nicht in SpacesScreen: SpacesScreen ist nur
// gemountet, solange das Haus-Modul offen ist (Bildschirm `spaces`). Ein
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

// Der Wiederaufbau nach einem Abbruch liegt seit 1535k/l nicht mehr hier,
// sondern in `subscribeMlsBroadcastPersistent` (`mls/commit-broadcast.ts`) mit
// wachsendem Abstand aus `reconnect-plan.ts`. Hier stand ein FESTER Takt von
// 3 s ohne Ende — und seit 1535 weist das Beitritts-Gate ab, wer nicht (mehr)
// zum Haus gehört. Ein dauerhaft Ausgeschlossener mit offener App klopfte damit
// zwanzigmal je Minute an, unbegrenzt, und traf genau den Menschen, für den der
// Riegel gebaut ist. Warum weder „bei 4001 aufgeben" noch ein reiner Zähler
// taugt, steht im Kopf von `reconnect-plan.ts`.

/** 596b — Drosselung: nicht für jeden Lücken-Commit erneut einen Resync anfragen.
 *  Ein offener Request gilt so lange als „in Bearbeitung". */
const RESYNC_REQUEST_DEBOUNCE_MS = 10_000;

/** 596b — Drosselung der Antwort-Seite: mehrere Anfragen kurz hintereinander
 *  (z.B. eine Welle wieder-verbindender Geräte) lösen nur eine Tree-Antwort aus. */
const RESYNC_RESPOND_DEBOUNCE_MS = 5_000;

interface SpaceMlsEntry {
  spaceId: string;
  registrationId: number;
  /** 3301 (H2): who this device is in that Haus (its own identity there). */
  myDeviceId: string;
  sub: MlsBroadcastPersistentSubscription | null;
  /** Bewusst abgebaut — kein Reconnect mehr. */
  closed: boolean;
  /** Serialisierungs-Kette: Commits eines Raums streng nacheinander anwenden.
   *  Paralleles processPrivateMessage auf demselben State würde out-of-order
   *  laufen und der zweite Commit bräche auf der Epoch-Grenze. */
  queue: Promise<void>;
  /** 596b — reine Drossel: Zeitpunkt der zuletzt GESENDETEN Resync-Anfrage
   *  (0 = nie). Verhindert Request-Spam, sagt NICHTS über offene Antworten. */
  resyncRequestedAt: number;
  /** 596b — wir hängen zurück und warten auf eine `resync-tree`-Antwort. Bleibt
   *  `true`, bis wir aufgeschlossen sind ODER feststellen, dass wir gar nicht
   *  (mehr) zurückhängen — bewusst getrennt von der Debounce-Zeit, damit eine
   *  fehlgeschlagene Antwort die nächste nicht aussperrt. */
  resyncPending: boolean;
  /** 596b — verhindert parallele External-Commit-Aufschaltung bei mehreren
   *  eintreffenden `resync-tree`-Antworten. */
  resyncInFlight: boolean;
  /** 596b — Antwort-Drossel PRO Anfrager-deviceId: Zeitpunkt der letzten an
   *  dieses Gerät gesendeten `resync-tree`. So bekommt bei einer Reconnect-Welle
   *  jeder Anfrager seine Antwort, statt dass eine Entry-weite Drossel alle bis
   *  auf einen aussperrt. Alte Einträge werden beim Zugriff gepruned. */
  respondedAt: Map<string, number>;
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
      // Der Zeitgeber des Wiederaufbaus liegt seit 1535k/l im Abonnement
      // selbst — sein `close` löscht ihn mit. Ein zweiter Merker hier wäre die
      // Sorte Doppelbuchführung, die beim nächsten Umbau auseinanderläuft.
      entry.sub?.close();
      entry.sub = null;
    };

    // 596c — Dieses Gerät wurde per Remove-Commit aus der Gruppe geworfen
    // (586be Forward-Secrecy-Pfad). Der lokale Group-State ist damit tot: die
    // neue Epoch ist ohne das eigene Leaf nicht ableitbar, jeder Folge-Commit
    // schlüge fehl. Lokalen Record löschen und den space-mls-Subscriber sofort
    // abbauen — sonst hinge ein toter Subscriber endlos am Raum und
    // protokollierte für jeden weiteren Commit einen Fehler. Klar abgegrenzt
    // vom freiwilligen Verlassen (das räumt den Record über einen eigenen Pfad
    // ab und durchläuft applyIncomingCommit nie): hier feuert es ausschließlich,
    // wenn ein eingehender Commit GENAU das eigene Leaf entfernt.
    const handleSelfRemoval = async (entry: SpaceMlsEntry) => {
      try {
        await deleteMlsGroupRecord(entry.spaceId, entry.registrationId);
      } catch (err) {
        console.warn("[mls/596c] deleteMlsGroupRecord fehlgeschlagen", entry.spaceId, err);
      }
      teardown(entry);
      subs.delete(entry.spaceId);
    };

    // 596b — fordert einen Tree-Resync an, wenn ein Commit verpasst wurde.
    // Gedrosselt: ein offener Request (resyncRequestedAt gesetzt, innerhalb der
    // Debounce-Fenster) feuert nicht erneut.
    const requestResync = async (entry: SpaceMlsEntry, localEpoch: number) => {
      const now = Date.now();
      // Pending markieren wir IMMER (wir hängen zurück) — die Debounce-Zeit
      // drosselt nur das erneute SENDEN, nicht den Pending-Zustand.
      entry.resyncPending = true;
      if (entry.resyncRequestedAt !== 0 && now - entry.resyncRequestedAt < RESYNC_REQUEST_DEBOUNCE_MS) {
        return;
      }
      entry.resyncRequestedAt = now;
      const message: MlsBroadcastMessage = {
        algo: "mls-rfc9420-v1",
        kind: "resync-request",
        msg: "",
        // Eigene (zurückliegende) Epoch — nur weiter-fortgeschrittene Mitglieder
        // antworten.
        epoch: localEpoch,
        senderRegistrationId: entry.registrationId,
        senderDeviceId: entry.myDeviceId,
      };
      try {
        await publishMlsBroadcast({ spaceId: entry.spaceId, message });
      } catch (err) {
        // WS gerade weg — der nächste Lücken-Commit löst den Request erneut aus.
        console.warn("[mls/596b] resync-request fehlgeschlagen", entry.spaceId, err);
      }
    };

    // 596b — Commit anwenden ODER bei erkannter Epoch-Lücke einen Resync anstoßen.
    const applyOrResync = async (entry: SpaceMlsEntry, msg: MlsBroadcastMessage) => {
      const localEpoch = await getLocalEpoch(entry.spaceId, entry.registrationId);
      if (localEpoch === null) return; // kein lokaler State (mehr)
      // msg.epoch ist die Epoch NACH dem Commit; ein in-Reihe-Commit hebt uns
      // genau um eins. Schon Gesehenes/Stale (≤ lokal) ignorieren.
      if (msg.epoch <= localEpoch) return;
      if (msg.epoch === localEpoch + 1) {
        try {
          const res = await applyIncomingCommit({
            spaceId: entry.spaceId,
            registrationId: entry.registrationId,
            encodedMessage: msg.msg,
          });
          // 596c — der Commit hat das eigene Leaf entfernt: lokalen State +
          // Subscriber abbauen statt die (tote) Epoch fortzuschreiben.
          if (res && "selfRemoved" in res) {
            await handleSelfRemoval(entry);
          }
        } catch (err) {
          // In-Reihe und doch nicht anwendbar = tieferer Desync — Tree-Resync
          // ist auch hier die Rettung.
          console.warn("[mls/596b] applyIncomingCommit fehlgeschlagen — fordere Resync", entry.spaceId, err);
          await requestResync(entry, localEpoch);
        }
        return;
      }
      // msg.epoch > localEpoch + 1 → mindestens ein Commit verpasst.
      await requestResync(entry, localEpoch);
    };

    // 596b — Antwort-Seite: ein hinterherhängendes Mitglied fragt nach dem Tree.
    const respondToResyncRequest = async (entry: SpaceMlsEntry, msg: MlsBroadcastMessage) => {
      const localEpoch = await getLocalEpoch(entry.spaceId, entry.registrationId);
      if (localEpoch === null) return;
      // Nur antworten, wenn wir TATSÄCHLICH weiter sind als der Anfrager — sonst
      // können wir nichts beitragen (und wären selbst im Rückstand).
      if (localEpoch <= msg.epoch) return;
      // Drossel PRO Anfrager: dasselbe Gerät nicht öfter als alle paar Sekunden
      // bedienen (doppelte/wiederholte Requests), aber verschiedene Anfrager
      // einer Reconnect-Welle jeweils sofort. Alte Einträge dabei aufräumen.
      const now = Date.now();
      const requester = msg.senderDeviceId;
      for (const [dev, ts] of entry.respondedAt) {
        if (now - ts >= RESYNC_RESPOND_DEBOUNCE_MS) entry.respondedAt.delete(dev);
      }
      const last = entry.respondedAt.get(requester);
      if (last !== undefined && now - last < RESYNC_RESPOND_DEBOUNCE_MS) return;
      entry.respondedAt.set(requester, now);
      const gi = await createResyncGroupInfo({
        spaceId: entry.spaceId,
        registrationId: entry.registrationId,
      });
      if (!gi) return;
      const message: MlsBroadcastMessage = {
        algo: "mls-rfc9420-v1",
        kind: "resync-tree",
        msg: gi.groupInfo, // GroupInfo bereits Base64 (mls_group_info-Envelope)
        epoch: gi.epoch,
        senderRegistrationId: entry.registrationId,
        senderDeviceId: entry.myDeviceId,
        targetDeviceId: msg.senderDeviceId,
      };
      try {
        await publishMlsBroadcast({ spaceId: entry.spaceId, message });
      } catch (err) {
        console.warn("[mls/596b] resync-tree fehlgeschlagen", entry.spaceId, err);
      }
    };

    // 596b — Anfrager-Seite: GroupInfo eingetroffen → External-Commit aufschalten.
    const applyResyncTree = async (entry: SpaceMlsEntry, msg: MlsBroadcastMessage) => {
      // Nur verarbeiten, wenn wir selbst zurückhängen (kein Resync auf gut Glück)
      // und nicht schon eine Antwort verarbeiten.
      if (!entry.resyncPending || entry.resyncInFlight) return;
      entry.resyncInFlight = true;
      try {
        const res = await resyncFromGroupInfo({
          spaceId: entry.spaceId,
          registrationId: entry.registrationId,
          groupInfo: msg.msg,
        });
        // 596d — Wurde dieses Gerät während der Epoch-Lücke entfernt, fehlt sein
        // Leaf im angebotenen Tree. resyncFromGroupInfo meldet das (statt per
        // External-Commit unbemerkt wieder beizutreten und so die Forward Secrecy
        // aus 586be zu brechen). Gleicher Teardown wie im Live-Pfad 596c: lokalen
        // Record löschen + Subscriber abbauen.
        if (res && "selfRemoved" in res) {
          entry.resyncPending = false;
          await handleSelfRemoval(entry);
          return;
        }
        if (res) {
          // External-Commit an die Mitglieder broadcasten, damit alle die neue
          // Epoch übernehmen.
          await publishMlsBroadcast({
            spaceId: entry.spaceId,
            message: encodeBroadcastMessage({
              kind: "commit",
              mlsMessageBytes: res.commitBytes,
              epoch: res.newEpoch,
              senderRegistrationId: entry.registrationId,
              senderDeviceId: entry.myDeviceId,
            }),
          });
          entry.resyncPending = false; // aufgeschlossen
          return;
        }
        // resyncFromGroupInfo lieferte null. Häufigster Grund: das GroupInfo ist
        // NICHT weiter als unser Stand — wir haben zwischenzeitlich aufgeholt
        // (anderer External-Commit, nachgelieferter In-Reihe-Commit). Sind wir
        // mindestens so weit wie das angebotene GroupInfo, hängen wir nicht (mehr)
        // zurück → Pending löschen. Andernfalls (kaputte Wire-Form, echte Lücke
        // besteht weiter) bleibt Pending; eine andere Antwort darf es neu versuchen.
        const epochNow = await getLocalEpoch(entry.spaceId, entry.registrationId);
        if (epochNow === null || epochNow >= msg.epoch) entry.resyncPending = false;
      } catch (err) {
        // Transienter/echter Fehler — Pending bleibt, der nächste Antwortende
        // (oder der nächste Lücken-Commit nach Debounce) versucht es erneut.
        console.warn("[mls/596b] resyncFromGroupInfo fehlgeschlagen", entry.spaceId, err);
      } finally {
        entry.resyncInFlight = false;
      }
    };

    const handleMessage = (entry: SpaceMlsEntry, msg: MlsBroadcastMessage) => {
      // Application-Messages laufen über den space-chat-Pfad (msg.mls), nicht
      // hier — der space-mls-Raum trägt Commits und 596b-Resync-Verkehr.
      // Echo-Filter: eigene veröffentlichte Nachrichten nicht auf sich selbst
      // anwenden. publishMlsBroadcast öffnet eine eigene WS-Verbindung; der Relay
      // spiegelt sie an alle Raum-Sockets inkl. dieses Dauer-Subscribers zurück,
      // darum ist der Filter zwingend. Alle Pfade laufen durch entry.queue, damit
      // Group-State-Mutationen eines Raums streng nacheinander passieren.
      if (msg.senderDeviceId === entry.myDeviceId) return;
      if (msg.kind === "commit") {
        entry.queue = entry.queue.then(async () => {
          if (entry.closed) return;
          await applyOrResync(entry, msg);
        });
      } else if (msg.kind === "resync-request") {
        entry.queue = entry.queue.then(async () => {
          if (entry.closed) return;
          await respondToResyncRequest(entry, msg);
        });
      } else if (msg.kind === "resync-tree") {
        // Nur der adressierte Anfrager verarbeitet die Tree-Antwort.
        if (msg.targetDeviceId !== entry.myDeviceId) return;
        entry.queue = entry.queue.then(async () => {
          if (entry.closed) return;
          await applyResyncTree(entry, msg);
        });
      }
    };

    const connect = (entry: SpaceMlsEntry) => {
      if (entry.closed || !active) return;
      // Ein Aufruf, kein Zeitgeber: das Abonnement hält sich selbst am Leben und
      // lässt dabei nach, ohne aufzugeben (1535k/l).
      entry.sub = subscribeMlsBroadcastPersistent({
        spaceId: entry.spaceId,
        onMessage: (msg) => handleMessage(entry, msg),
        onError: () => {
          // Der Wiederaufbau hängt am `close`, nicht am Fehler — sonst zählte
          // ein Fehler, der die Leitung mitnimmt, doppelt.
        },
      });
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

        // 3301 (H2): a Haus runs its group on the Signal store of the identity
        // this device is in that Haus — only that identity's record counts
        // (a record under another registration is not this Haus's member).
        const desired = new Map<string, number>();
        for (const r of records) {
          try {
            if (r.registrationId === await getMlsRegistrationId(r.spaceId)) desired.set(r.spaceId, r.registrationId);
          } catch { /* Signal store not ready — the next tick asks again */ }
        }
        if (!active) return;

        // Weggefallene Räume (lokaler State gelöscht) abbauen.
        // 3301 (U1b): ebenso ein Haus, das dieses Gerät jetzt unter einer
        // ANDEREN Identität kennt (Gründer-Fortsetzung): die alte Aufschaltung
        // hielte sonst die alte Registrierung fest und die neue bekäme nie
        // einen Commit.
        for (const [spaceId, entry] of subs) {
          if (!desired.has(spaceId) || desired.get(spaceId) !== entry.registrationId
            || entry.myDeviceId !== (hausDeviceId(spaceId) ?? myDeviceId)) {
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
            myDeviceId: hausDeviceId(spaceId) ?? myDeviceId,
            sub: null,
            closed: false,
            queue: Promise.resolve(),
            resyncRequestedAt: 0,
            resyncPending: false,
            resyncInFlight: false,
            respondedAt: new Map(),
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
    listenEarly(window, MLS_GROUPS_CHANGED_EVENT, onGroupsChanged, 'use-mls-commit-receiver');
    // 3301 (U1b): a Haus rebound to another own identity — look again at once.
    window.addEventListener(IDENTITIES_CHANGED_EVENT, onGroupsChanged);

    void reevaluate();
    const handle = window.setInterval(() => void reevaluate(), REEVAL_INTERVAL_MS);

    return () => {
      active = false;
      window.removeEventListener(MLS_GROUPS_CHANGED_EVENT, onGroupsChanged);
      window.removeEventListener(IDENTITIES_CHANGED_EVENT, onGroupsChanged);
      clearInterval(handle);
      for (const [, entry] of subs) teardown(entry);
      subs.clear();
    };
  }, [identity?.deviceId]);
}
