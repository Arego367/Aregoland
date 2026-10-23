/**
 * Spalte 2 in Hardware: aus einer WECK-ANWEISUNG der Zustell-Tür wird ein
 * konkreter Push (Deckblatt 1661, Schritt B).
 *
 * WARUM DAS EINE EIGENE STELLE IST. {@link DELIVERY_RULES} sagt, WOMIT eine
 * Sorte weckt — inhaltsfreier Weckruf, nativer Anruf-Push, beides, gar nichts.
 * Wer das an der Aufrufstelle von Hand ausbuchstabiert, schreibt die Antwort ein
 * zweites Mal hin, und ab da können die beiden auseinanderlaufen: genau die
 * Bauform, die aus 7 Weck-Sorten 12 gemacht hat (**S12**). Hier steht die
 * Übersetzung einmal, und die `switch` über die Anweisungs-Union ist
 * erschöpfend — kommt ein Kanal dazu, bricht der Übersetzer hier auf, statt dass
 * eine Sendung still ohne Weckruf hinausgeht.
 *
 * WAS HIER NICHT ENTSCHIEDEN WIRD: WEN es weckt. Das ist die Zeile
 * (`audience`, `capPerSend`) und für Sorten durch {@link deliver} auch deren
 * Schleife. Diese Datei bekommt ein Ziel und eine Anweisung und schickt sie los.
 *
 * BEST-EFFORT wie die Aufrufer bisher: ein Push ist ein Wecksignal, kein
 * Transport. Er wird angestoßen und nicht ausgewartet — die Sendung selbst
 * nimmt weiter ausschließlich den P2P-Weg (**S2**).
 */

import type { SigningKey } from "@/app/auth/crypto";
import type { DeliveryTarget, WakeInstruction } from "@/app/lib/delivery-pipeline";
import { offerWakeResult } from "@/app/lib/delivery-diag";
import { sendCallPush, sendWakeup } from "@/app/lib/signal/push-wakeup";

/** Wer weckt — das eigene Gerät samt dem Schlüssel, mit dem der Server prüft. */
export interface DeliveryWaker {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  signingKey: SigningKey;
}

/**
 * Die Anweisung ausführen.
 *
 * `callType` ist Pflicht, sobald die Anweisung einen Anruf-Push verlangt: der
 * native Push trägt die Anruf-Art in die Benachrichtigung des gesperrten Geräts.
 * Fehlt sie dort, wird geworfen statt still nur den halben Weckruf zu schicken —
 * ein Klingeln, das nicht klingelt, sähe von außen aus wie ein Empfänger, der
 * nicht abnimmt (**P16**).
 */
export function sendDeliveryWake(
  me: DeliveryWaker,
  target: Pick<DeliveryTarget, "deviceId" | "roomId">,
  how: WakeInstruction,
  opts?: {
    callType?: "audio" | "video";
    /**
     * 3495cd: the chat this sending belongs to — the pair room of a 1:1 chat,
     * the group id of a group. Its blinded tag lets the receiver's shell stay
     * silent for a muted chat (`wake-chat-tag.ts`); without it the wake-up is
     * untagged and its notice shows as before.
     */
    chat?: string;
  },
): void {
  const wakeup = (kind: Parameters<typeof sendWakeup>[4]) => {
    // Ausgewartet wird weiter nicht. Das Ergebnis geht nur an die Zustell-Sonde,
    // die es dem Ziel zuordnet, dem dieser Weckruf galt (Card 0.68).
    offerWakeResult(sendWakeup(me.deviceId, me.signingKey, target.deviceId, me.publicKeyJwk, kind,
      { chats: opts?.chat ? [opts.chat] : null }));
  };
  const callPush = () => {
    if (!opts?.callType) {
      throw new Error(
        "delivery-push: diese Weck-Anweisung verlangt einen Anruf-Push, aber keine Anruf-Art wurde mitgegeben",
      );
    }
    void sendCallPush(
      me.deviceId,
      me.signingKey,
      target.deviceId,
      target.roomId,
      me.publicKeyJwk,
      opts.callType,
    );
  };

  switch (how.via) {
    case "wakeup":
      wakeup(how.kind);
      return;
    case "call-push":
      callPush();
      return;
    case "call-push+wakeup":
      callPush();
      wakeup(how.kind);
      return;
  }
}
