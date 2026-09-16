/**
 * Was ein laufendes Anruf-Fenster gerade anzusagen hat — als Zustand, nicht als
 * Text (Card 0.1.64, Deckblatt 1745at).
 *
 * **Warum es diesen Umweg gibt.** Das Anruf-Fenster (`CallOverlay`) wird erst
 * eingehängt, wenn ein Anruf beginnt — in `ChatScreen` beim Wählen und beim
 * eingehenden Anruf, in `App.tsx` beim Aufbau nach dem Annehmen. Ein
 * Ansage-Bereich IN dem Fenster kommt darum mit seinem ersten Zustand herein und
 * bleibt stumm. Und ein eingehender Anruf ist weg, wenn er vorbei ist: wer den
 * Bildschirm nicht liest, findet ihn nirgends nachträglich (**R5**). Darum
 * meldet das Fenster seinen Zustand hierher, und `CallAnnouncer` in `App.tsx`
 * — der steht, bevor irgendein Anruf beginnt — sagt ihn an.
 *
 * **Warum ein Zustand und kein fertiger Satz.** Der Name ist hinter einer
 * Vollbild-Sperre eine Auskunft über eine Beziehung (**S16**). Ob er gesagt
 * wird, entscheidet der Ansager an der App-Wurzel mit dem Sperr-Zustand der App
 * — nicht das Fenster: das in `ChatScreen` weiß von der Sperre nichts, und im
 * abgeschirmten Baum war das bisher egal, weil dort nichts vorgelesen wird. An
 * der Wurzel ist das nicht mehr so.
 */
import type { CallState, CallType } from "@/app/components/CallOverlay";
import type { SpaceCallState } from "@/app/lib/space-call-manager";

/**
 * Zwei Fenster melden hierher, und beide über DENSELBEN Weg (1745ay): zwei
 * Melder für dieselbe Sorte Ereignis liefen auseinander, sobald einer geändert
 * wird. Das Gruppen-Fenster (`SpaceCallOverlay`) wird genauso erst mit dem Anruf
 * eingehängt wie das Einzel-Fenster.
 */
export type CallAnnouncement =
  | {
      kind: "direct";
      callState: CallState;
      callType: CallType;
      /** Der Name, wie das Fenster ihn kennt — gesagt wird er erst nach dem Sperr-Riegel. */
      contactName: string;
      /** 666k: der Angerufene hat angenommen, seine Leitung baut noch auf. */
      remoteAcceptPending?: boolean;
    }
  | {
      kind: "group";
      groupState: SpaceCallState;
      /**
       * Haus- bzw. Gruppenname. Fällt unter DENSELBEN Sperr-Riegel wie ein
       * Personenname: er sagt, mit wem jemand zusammen ist — nicht weniger als
       * ein Name, eher mehr (**S16**, wie `SpaceCallOverlay` selbst).
       */
      groupName: string;
    };

type Eintrag = { owner: symbol; value: CallAnnouncement };

let eintraege: Eintrag[] = [];
let schnappschuss: CallAnnouncement | null = null;
const hoerer = new Set<() => void>();

function melden(): void {
  // Es gilt, wer zuletzt gemeldet hat: stehen zwei Fenster (ein zweiter Anrufer
  // während des Aufbaus), ist das neuere das, was gerade passiert.
  schnappschuss = eintraege.length ? eintraege[eintraege.length - 1].value : null;
  hoerer.forEach((h) => h());
}

/** Das Fenster `owner` meldet seinen Zustand — `null` heißt: es ist weg. */
export function setCallAnnouncement(owner: symbol, value: CallAnnouncement | null): void {
  eintraege = eintraege.filter((e) => e.owner !== owner);
  if (value) eintraege.push({ owner, value });
  melden();
}

export function getCallAnnouncement(): CallAnnouncement | null {
  return schnappschuss;
}

export function subscribeCallAnnouncement(h: () => void): () => void {
  hoerer.add(h);
  return () => { hoerer.delete(h); };
}
