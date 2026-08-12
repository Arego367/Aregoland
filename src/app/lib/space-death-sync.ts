/**
 * Aregoland — Transport der Todesnachricht (Card 6.87). Der Nachweis selbst und
 * das Toten-Buch liegen in `space-death.ts`; hier steht nur, wie er zu den
 * Mitgliedern kommt.
 *
 * ER REIST P2P, NICHT ÜBER DEN SERVER (S11). Die Todesnachricht fährt in genau
 * demselben versiegelten Umschlag wie der Haus-Sync, die Rollen-Nachweise und
 * die Wolke-Schlüssel (`sendSpaceSync` → `POST /space-sync` → `space_sync_enc`).
 * Der Server sieht davon einen Ciphertext und die Haus-ID zum Zustellen — kein
 * Endpoint, kein Feld, kein Verzeichnis-Zustand, mit dem sich ein Haus töten
 * ließe.
 *
 * DREI WEGE, damit auch OFFLINE-Mitglieder ihn bekommen — der Tod darf nicht
 * daran hängen, dass jemand im selben Moment verbunden war:
 *
 *  1. **Der Gründer sendet an alle** ({@link broadcastSpaceDeath}), sobald er
 *     schließt. Erreicht, wer gerade da ist.
 *  2. **Jedes Mitglied trägt EINMAL weiter** ({@link applyIncomingSpaceDeath}
 *     → `needsDeathForward`). Aus dem einen Sender werden so viele — wer beim
 *     Schließen offline war, hört es später von einem anderen Mitglied. Genau
 *     einmal pro Gerät, dauerhaft gemerkt: sonst startete jeder App-Start eine
 *     neue Runde.
 *  3. **Wer noch sendet, bekommt die Antwort** ({@link answerWithSpaceDeath}).
 *     Ein Mitglied, das lange weg war, schickt beim Zurückkommen ganz normale
 *     Haus-Pakete — jedes davon läuft bei uns in die Sperre und wird mit der
 *     Todesnachricht beantwortet. Das ist der Weg, der auch dann noch greift,
 *     wenn die Runden 1 und 2 längst vorbei sind.
 *
 * KEINE SCHLEIFE: die Antwort aus Weg 3 geht nur auf Pakete, die NICHT selbst
 * die Todesnachricht sind, und ein totes Haus sendet keine gewöhnlichen Pakete
 * mehr (Sperre in `sendSpaceSync`). Zwei Geräte, die beide Bescheid wissen,
 * schweigen einander also an. Gegen ein Gerät, das die Sperre absichtlich
 * ignoriert und uns mit Paketen bewirft, steht die Antwort-Bremse
 * ({@link ANSWER_THROTTLE_MS}).
 */

import { sendSpaceSync } from "@/app/lib/spaces-api";
import { loadSpaces } from "@/app/lib/spaces-domain";
import {
  getSpaceDeath,
  isSpaceDead,
  markDeathForwarded,
  needsDeathForward,
  recordSpaceDeath,
  verifySpaceDeath,
  type SpaceDeath,
} from "@/app/lib/space-death";

/**
 * Mindestabstand zwischen zwei Todes-Antworten an DENSELBEN Peer für DASSELBE
 * Haus. Ein ehrliches Gerät braucht genau eine; die Bremse ist gegen eines, das
 * uns weiter mit Paketen für ein totes Haus bewirft.
 */
export const ANSWER_THROTTLE_MS = 60 * 1000;

/** Nachricht „dieses Haus ist geschlossen" — reist im Haus-Sync-Umschlag. */
export interface SpaceDeathMessage {
  kind: "space-death";
  /** Klartext-Routing-Hilfe für den Server (wie bei allen Haus-Sync-Nachrichten). */
  space_id: string;
  /** Der unterschriebene Nachweis. Alles, was zählt, steht hier drin. */
  death: SpaceDeath;
}

/** True, wenn ein entschlüsselter Haus-Umschlag eine Todesnachricht ist. */
export function isSpaceDeathMessage(payload: unknown): payload is SpaceDeathMessage {
  const p = payload as SpaceDeathMessage | null;
  return !!p
    && typeof p === "object"
    && p.kind === "space-death"
    && typeof p.space_id === "string" && !!p.space_id
    && !!p.death
    && typeof p.death === "object";
}

/** Die übrigen Mitglieder eines Haus-Stands (ohne mich, ohne den Systemeintrag). */
function otherMembers(
  members: readonly { deviceId?: string }[] | undefined,
  myDeviceId: string,
): string[] {
  const out = new Set<string>();
  for (const m of members ?? []) {
    const id = m?.deviceId;
    if (!id || id === myDeviceId || id === "aregoland") continue;
    out.add(id);
  }
  return [...out];
}

/**
 * Schickt die Todesnachricht an eine Liste von Geräten. `allowDead`, weil die
 * Sende-Sperre für tote Häuser sonst genau die Nachricht abfinge, die den Tod
 * überhaupt erst bekannt macht — sie ist die EINZIGE Ausnahme.
 *
 * Best-effort: wer offline ist, hört es über einen der beiden anderen Wege.
 */
export async function sendSpaceDeathTo(
  recipients: readonly string[],
  death: SpaceDeath,
): Promise<void> {
  const message: SpaceDeathMessage = { kind: "space-death", space_id: death.space_id, death };
  await Promise.all(
    recipients.map((target) =>
      sendSpaceSync(target, message, { allowDead: true }).catch(() => undefined),
    ),
  );
}

/**
 * Gründer-Pfad: den Tod an alle Mitglieder verteilen und das Weitertragen als
 * erledigt vermerken (der Gründer HAT ja gerade verteilt — eine zweite Runde
 * beim nächsten Start wäre nur Verkehr).
 */
export async function broadcastSpaceDeath(args: {
  death: SpaceDeath;
  members: readonly { deviceId?: string }[] | undefined;
  myDeviceId: string;
}): Promise<void> {
  markDeathForwarded(args.death.space_id);
  await sendSpaceDeathTo(otherMembers(args.members, args.myDeviceId), args.death);
}

/**
 * Empfangs-Pfad. Prüft die Todesnachricht gegen den LOKAL bekannten Gründer
 * genau dieses Hauses — nie gegen etwas, das mitgereist ist. Kennen wir das Haus
 * nicht, gibt es nichts zu töten und nichts zu prüfen (fail-closed).
 *
 * Ist sie echt und neu: eintragen (ab da greifen alle Sperren) und EINMAL an die
 * übrigen Mitglieder weitertragen. Das Haus selbst bleibt stehen — was auf dem
 * Gerät liegt, bleibt liegen, bis das Mitglied es selbst löscht (P11).
 *
 * Liefert true, wenn dieses Gerät den Tod jetzt neu gelernt hat.
 */
export async function applyIncomingSpaceDeath(
  message: SpaceDeathMessage,
  expectedSpaceId: string,
  myDeviceId: string,
): Promise<boolean> {
  // Die Haus-ID kommt aus dem UMSCHLAG, nicht aus dem Datensatz — dieselbe Regel
  // wie beim Wolke-Index (1051a): was im Rumpf steht, ist Absender-Wort.
  if (!expectedSpaceId || message.space_id !== expectedSpaceId) return false;
  // „Schon tot" zuerst: das ist der billigste Ausgang (ein Blick ins Buch), und
  // ein Gerät, das uns dieselbe Todesnachricht wieder und wieder schickt, kostet
  // uns dann weder das Lesen des Haus-Stands noch eine Krypto-Prüfung.
  if (isSpaceDead(expectedSpaceId)) return false;
  const space = loadSpaces().find((s) => s.id === expectedSpaceId);
  if (!space) return false;
  if (!(await verifySpaceDeath(message.death, {
    spaceId: expectedSpaceId,
    founderId: space.founderId,
  }))) {
    return false;
  }
  if (!recordSpaceDeath(message.death)) return false;
  if (needsDeathForward(expectedSpaceId)) {
    markDeathForwarded(expectedSpaceId);
    void sendSpaceDeathTo(otherMembers(space.members, myDeviceId), message.death);
  }
  return true;
}

// ── Antwort an Sender, die es noch nicht wissen ──────────────────────────────

/** Letzte Antwort je `peer|haus` (nur im Speicher, Bremse siehe oben). */
const lastAnswer = new Map<string, number>();

/**
 * Antwortet einem Peer, der uns ein Paket für ein TOTES Haus geschickt hat, mit
 * der Todesnachricht. Der Peer weiß es dann und hört auf — das ist der Weg, über
 * den ein lange offline gewesenes Mitglied den Tod erfährt.
 *
 * Tut nichts, wenn wir gar keinen Nachweis haben (kann nicht vorkommen, solange
 * „tot" und „Nachweis vorhanden" dasselbe sind — aber die Sperre soll nie von
 * dieser Annahme abhängen).
 */
export function answerWithSpaceDeath(peerDeviceId: string, spaceId: string, now?: number): void {
  if (!peerDeviceId || !spaceId) return;
  const death = getSpaceDeath(spaceId);
  if (!death) return;
  const key = `${peerDeviceId}|${spaceId}`;
  const at = typeof now === "number" ? now : Date.now();
  const prev = lastAnswer.get(key);
  if (prev !== undefined && at - prev < ANSWER_THROTTLE_MS) return;
  lastAnswer.set(key, at);
  void sendSpaceDeathTo([peerDeviceId], death);
}
