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
 *     schließt — und HÄLT, was nicht quittiert wurde ({@link flushSpaceDeaths}).
 *  2. **Jedes Mitglied trägt EINMAL weiter** ({@link applyIncomingSpaceDeath}
 *     → `needsDeathForward`) und hält seinerseits, bis quittiert ist. Aus dem
 *     einen Sender werden so viele — wer beim Schließen offline war, hört es
 *     später von einem anderen Mitglied. Angestoßen genau einmal pro Gerät,
 *     dauerhaft gemerkt: sonst startete jeder App-Start eine neue Runde.
 *  3. **Wer noch sendet, bekommt die Antwort** ({@link answerWithSpaceDeath}).
 *     Ein Mitglied, das lange weg war, schickt beim Zurückkommen ganz normale
 *     Haus-Pakete — jedes davon läuft bei uns in die Sperre und wird mit der
 *     Todesnachricht beantwortet. Das ist der Weg, der auch dann noch greift,
 *     wenn die Runden 1 und 2 längst vorbei sind.
 *
 * 1213 — HALTEN STATT ZURUFEN. Die Wege 1 und 2 waren ein einziger Zuruf in die
 * Sekunde des Löschens: Ergebnis weggeworfen, Weitertrage-Merker VOR dem Senden
 * gesetzt, kein zweiter Versuch. Der Server puffert für Offline-Empfänger aber
 * nichts (379a: „Empfänger offline heißt: Sender hält lokal und versucht später
 * erneut") — wer beim Schließen nicht verbunden war, bekam nur einen
 * inhaltsleeren Weck-Ruf, und die Nachricht war weg. Beim Mitglied stand das
 * Haus danach unverändert in der Liste, als wäre nichts.
 *
 * Jetzt trägt jeder Sender eine OUTBOX (`pending` im Toten-Buch): jeder
 * Empfänger bleibt darin stehen, bis er SELBST quittiert
 * ({@link SpaceDeathAckMessage}), und {@link flushSpaceDeaths} schickt in
 * wachsenden Abständen erneut (Takt in `App.tsx`, derselbe wie für die
 * Verwalter→Kind-Zustellungen). Quittiert wird gegen den vom libsignal-Umschlag
 * BEGLAUBIGTEN Absender, nie gegen eine ID aus dem Rumpf (S17), und nicht gegen
 * das „angenommen" des Servers: dass ein Umschlag an einem offenen Socket
 * ankam, sagt nicht, dass der Empfänger ihn aufbekommen hat.
 *
 * DIE GRENZE, ehrlich benannt: der Tod kommt an, sobald sich zwei Geräte einmal
 * gleichzeitig sehen — sei es Monate später. Früher geht es nicht, denn der
 * Server speichert nichts (S2), und ein Ablauf käme nicht in Frage: er wäre nur
 * die Frist, nach der ein geschlossenes Haus bei jemandem weiterlebt.
 *
 * KEINE SCHLEIFE: die Antwort aus Weg 3 geht nur auf Pakete, die NICHT selbst
 * die Todesnachricht sind, und ein totes Haus sendet keine gewöhnlichen Pakete
 * mehr (Sperre in `sendSpaceSync`). Zwei Geräte, die beide Bescheid wissen,
 * schweigen einander also an. Gegen ein Gerät, das die Sperre absichtlich
 * ignoriert und uns mit Paketen bewirft, steht die Antwort-Bremse
 * ({@link ANSWER_THROTTLE_MS}).
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import {
  purgeSpaceOnServer,
  sendSpaceSync,
  type SpacePurgeOutcome,
  type SpaceSyncResult,
} from "@/app/lib/spaces-api";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { getSigningKey, loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import {
  clearDeathPending,
  clearPurgePending,
  getSpaceDeath,
  isClosedHere,
  pendingSpacePurges,
  isSpaceDead,
  markDeathForwarded,
  needsDeathForward,
  pendingDeathDeliveries,
  recordSpaceDeath,
  setDeathPending,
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

/**
 * Empfangs-Quittung (1213): „der Tod dieses Hauses steht bei mir im Buch."
 * Erst sie streicht den Absender aus der Outbox.
 *
 * Sie trägt bewusst NICHTS außer der Haus-ID — wer quittiert, sagt der
 * beglaubigte Absender des Umschlags (libsignal 1:1), nicht ein Feld im Rumpf
 * (S17). Eine eigene Unterschrift braucht sie darum nicht: der Umschlag ist der
 * Nachweis, und mehr als „streich mich aus deiner Wiederhol-Liste" kann sie
 * ohnehin nicht bewirken — für jeden anderen als das gemeinte Mitglied ist das
 * wirkungslos.
 */
export interface SpaceDeathAckMessage {
  kind: "space-death-ack";
  space_id: string;
}

/** True, wenn ein entschlüsselter Haus-Umschlag eine Empfangs-Quittung ist. */
export function isSpaceDeathAckMessage(payload: unknown): payload is SpaceDeathAckMessage {
  const p = payload as SpaceDeathAckMessage | null;
  return !!p
    && typeof p === "object"
    && p.kind === "space-death-ack"
    && typeof p.space_id === "string" && !!p.space_id;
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
      // 2961an: as a notice, so it also reaches a member the house had banned.
      sendSpaceSync(target, message, { allowDead: true, notice: true }).catch(() => undefined),
    ),
  );
}

/**
 * Gründer-Pfad: den Tod an alle Mitglieder verteilen und das Weitertragen als
 * erledigt vermerken (der Gründer HAT ja gerade verteilt — eine zweite Runde
 * beim nächsten Start wäre nur Verkehr).
 *
 * 1213: Die Mitglieder wandern dabei ZUERST in die Outbox und bleiben dort, bis
 * jeder quittiert hat. Der Aufrufer (`handleDeleteSpace`) räumt das Haus
 * unmittelbar danach lokal weg — ab dann gibt es keine Mitgliederliste mehr, aus
 * der sich ein zweiter Versuch speisen könnte. Wer hier nicht in die Outbox
 * kommt, ist für immer unerreichbar.
 */
export async function broadcastSpaceDeath(args: {
  death: SpaceDeath;
  members: readonly { deviceId?: string }[] | undefined;
  myDeviceId: string;
}): Promise<void> {
  const spaceId = args.death.space_id;
  setDeathPending(spaceId, otherMembers(args.members, args.myDeviceId));
  markDeathForwarded(spaceId);
  await flushSpaceDeaths(spaceId);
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
  senderDeviceId?: string,
): Promise<boolean> {
  // Die Haus-ID kommt aus dem UMSCHLAG, nicht aus dem Datensatz — dieselbe Regel
  // wie beim Wolke-Index (1051a): was im Rumpf steht, ist Absender-Wort.
  if (!expectedSpaceId || message.space_id !== expectedSpaceId) return false;
  // „Schon tot" zuerst: das ist der billigste Ausgang (ein Blick ins Buch), und
  // ein Gerät, das uns dieselbe Todesnachricht wieder und wieder schickt, kostet
  // uns dann weder das Lesen des Haus-Stands noch eine Krypto-Prüfung.
  //
  // 1213: Quittiert wird hier trotzdem — und zwar JEDES Mal. Der Absender
  // wiederholt, bis er eine Quittung hat; ging seine erste verloren (er war beim
  // Senden online, wir beim Quittieren schon wieder weg), muss die zweite Runde
  // sie erneut auslösen können. Ein „das weiß ich schon" ohne Quittung ließe ihn
  // für immer weitersenden.
  if (isSpaceDead(expectedSpaceId)) {
    void ackSpaceDeath(senderDeviceId, expectedSpaceId);
    return false;
  }
  const space = loadSpaces().find((s) => s.id === expectedSpaceId);
  if (!space) return false;
  if (!(await verifySpaceDeath(message.death, {
    spaceId: expectedSpaceId,
    founderId: space.founderId,
  }))) {
    return false;
  }
  if (!recordSpaceDeath(message.death)) return false;
  void ackSpaceDeath(senderDeviceId, expectedSpaceId);
  if (needsDeathForward(expectedSpaceId)) {
    markDeathForwarded(expectedSpaceId);
    // Die übrigen Mitglieder wandern in UNSERE Outbox — wir tragen den Tod nicht
    // nur einmal in die Gegend, sondern so lange, bis jeder quittiert hat. Den
    // Absender lassen wir aus: er weiß es offensichtlich.
    setDeathPending(
      expectedSpaceId,
      otherMembers(space.members, myDeviceId).filter((id) => id !== senderDeviceId),
    );
    void flushSpaceDeaths(expectedSpaceId);
  }
  return true;
}

/**
 * Quittiert dem Absender den Empfang — er streicht uns daraufhin aus seiner
 * Outbox. Best-effort: bleibt sie aus, wiederholt er einfach, und die nächste
 * eingehende Todesnachricht löst die Quittung erneut aus.
 *
 * Liefert das Sende-Ergebnis (null, wenn es niemanden zu quittieren gibt) —
 * daran hängt die Prüfung, dass die Quittung NICHT in der Sende-Sperre des toten
 * Hauses landet.
 */
export async function ackSpaceDeath(
  senderDeviceId: string | undefined,
  spaceId: string,
): Promise<SpaceSyncResult | null> {
  if (!senderDeviceId || !spaceId) return null;
  const ack: SpaceDeathAckMessage = { kind: "space-death-ack", space_id: spaceId };
  // `allowDead` ist hier PFLICHT: bei uns ist das Haus ja gerade tot geworden,
  // und ohne die Ausnahme finge die Sende-Sperre genau die Quittung ab, die den
  // Absender aufhören lässt — seine Outbox liefe dann für immer weiter.
  return sendSpaceSync(senderDeviceId, ack, { allowDead: true }).catch(() => null);
}

/**
 * Nimmt eine eingegangene Empfangs-Quittung an: dieser Empfänger hat den Tod im
 * Buch, er fällt aus der Outbox.
 *
 * `senderDeviceId` MUSS die vom libsignal-Umschlag beglaubigte Absender-ID sein
 * (`enc.sender_device_id`) — mit einer ID aus dem Rumpf könnte jeder, der
 * überhaupt eine Sitzung zu uns hat, fremde Empfänger aus unserer Wiederhol-
 * Liste streichen und den Tod so bei ihnen aufhalten (S17).
 */
export function applyIncomingSpaceDeathAck(
  message: SpaceDeathAckMessage,
  expectedSpaceId: string,
  senderDeviceId: string,
): void {
  if (!expectedSpaceId || !senderDeviceId) return;
  if (message.space_id !== expectedSpaceId) return;
  clearDeathPending(expectedSpaceId, [senderDeviceId]);
}

/**
 * Der Wiederhol-Takt: schickt jede offene Todesnachricht erneut an alle, die
 * noch nicht quittiert haben. Getrieben vom Backoff-Ticker in `App.tsx`
 * (30 s → ~17 min) — demselben, der die Verwalter→Kind-Zustellungen hält.
 *
 * Nichts wird hier gestrichen: die Outbox leert allein die eingehende Quittung.
 * Ein Versuch, der ins Leere lief, bleibt darum ein offener Versuch — genau das
 * Verhalten, das dem Tod bisher fehlte.
 */
export async function flushSpaceDeaths(onlySpaceId?: string): Promise<void> {
  const open = pendingDeathDeliveries()
    .filter((entry) => !onlySpaceId || entry.spaceId === onlySpaceId);
  for (const entry of open) {
    await sendSpaceDeathTo(entry.pending, entry.death);
  }
}

// ── The server teardown, held until it arrived (2096) ────────────────────────

/**
 * Asks the server to tear down every space this device closed and whose
 * teardown has not been confirmed yet. Called once at the close itself
 * (`interactive`, the person has just confirmed and a touch fits there) and
 * after that by the backoff tick in `App.tsx`.
 *
 * THE TICK SIGNS ONLY WHERE SIGNING IS SILENT. On an account where every
 * signature is a fingerprint dialog (`requiresTouchToSign`), a dialog out of
 * nowhere in a background tick is exactly what people are rightly warned
 * about. The same rule holds for the audit rebind (1375r) and the contact
 * outbox (371b). The marker stays standing there (**P16**), and nothing
 * retries it until an interactive place exists for it.
 *
 * Only the founder's own closes are held. A member who learned the death has
 * nothing to tear down, and the server would refuse it anyway. 3305: the
 * founder's other device closes in the founder's name, so a close made on
 * this device (`isClosedHere`) is ours too; the server accepts the founder's
 * account (`idIsSpaceFounderAccount`).
 *
 * Returns the outcome per space, so the close can fall back to the directory
 * exit when the teardown did not arrive.
 */
export async function flushSpacePurges(
  opts: { onlySpaceId?: string; interactive?: boolean } = {},
): Promise<Map<string, SpacePurgeOutcome>> {
  const out = new Map<string, SpacePurgeOutcome>();
  if (!loadIdentity()) return out;
  for (const spaceId of pendingSpacePurges()) {
    if (opts.onlySpaceId && spaceId !== opts.onlySpaceId) continue;
    // 3301 (H1): the founder closes under the identity this Haus knows.
    const identity = hausIdentity(spaceId);
    if (!identity) continue;
    if (!opts.interactive && requiresTouchToSign(identity)) continue;
    const death = getSpaceDeath(spaceId);
    if (!death || (death.founder_id !== identity.deviceId && !isClosedHere(spaceId))) {
      clearPurgePending(spaceId);
      continue;
    }
    let outcome: SpacePurgeOutcome;
    try {
      outcome = await purgeSpaceOnServer(spaceId, identity.deviceId, {
        signingKey: getSigningKey(identity),
        publicKeyJwk: identity.publicKeyJwk,
      });
    } catch {
      outcome = "retry";
    }
    if (outcome !== "retry") clearPurgePending(spaceId);
    out.set(spaceId, outcome);
  }
  return out;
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
