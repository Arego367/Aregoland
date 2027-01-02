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
 *     → `needsDeathForward` im Kern) und hält seinerseits, bis quittiert ist. Aus dem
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
 * Verwalter→Kind-Zustellungen). Quittiert wird gegen den vom Olm-Umschlag
 * BEGLAUBIGTEN Absender, nie gegen eine ID aus dem Rumpf (S17), und nicht gegen
 * das „angenommen" des Servers: dass ein Umschlag an einem offenen Socket
 * ankam, sagt nicht, dass der Empfänger ihn aufbekommen hat.
 *
 * DIE GRENZE, ehrlich benannt: der Tod kommt an, sobald sich zwei Geräte einmal
 * gleichzeitig sehen. Früher geht es nicht, denn der Server speichert nichts (S2).
 *
 * 7387 — THE OUTBOX ENDS LIKE EVERY OTHER (card 0.80, Vision rule 146): a
 * device whose account is gone, or that stayed silent for 30 days, is no longer
 * waited for (`outbox-stall-check.ts`), here and at a member that passes the
 * closing on. Only the repeating ends, not the closing: the death stays in the
 * book, whoever sends anything for the house later gets it as the answer
 * (way 3), and the house's server lets nobody in.
 *
 * KEINE SCHLEIFE: die Antwort aus Weg 3 geht nur auf Pakete, die NICHT selbst
 * die Todesnachricht sind, und ein totes Haus sendet keine gewöhnlichen Pakete
 * mehr (Sperre in `sendSpaceSync`). Zwei Geräte, die beide Bescheid wissen,
 * schweigen einander also an. Gegen ein Gerät, das die Sperre absichtlich
 * ignoriert und uns mit Paketen bewirft, steht die Antwort-Bremse
 * (im Kern).
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import {
  purgeSpaceOnServer,
  sendSpaceSync,
  type SpacePurgeOutcome,
  type SpaceSyncResult,
} from "@/app/lib/spaces-api";
import { getSigningKey, loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import {
  clearPurgePending,
  getSpaceDeath,
  isClosedHere,
  pendingSpacePurges,
  SPACE_DEATHS_CHANGED_EVENT,
  SPACE_DIED_EVENT,
  type SpaceDeath,
} from "@/app/lib/space-death";
import { roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAct, houseRolesAsync, houseText } from "@/app/lib/core/house-core";

// 4011f: the message shapes, the founder's broadcast, the receive path, the
// acknowledgement taken in, the flush's selection and the answer with its
// brake run in the core (`core/src/cards/house/death_sync.rs`). It answers
// what the book's writers did as ordered events, carried out here in that
// order (`carryOut`); sending, the purge flush and the network stay here.
const T = houseText;

/** One step the core leaves to the web, in the order the web did it. */
type DeathEvent = "changed" | "died" | "ack" | "flush";

/**
 * Carries out the core's events: the book's change and death events, the
 * acknowledgement to the sender, the flush of the house's outbox. Returns the
 * flush, for a caller that waits for it.
 */
function carryOut(events: readonly DeathEvent[], spaceId: string, senderDeviceId?: string): Promise<void> | null {
  let flush: Promise<void> | null = null;
  for (const e of events) {
    if (e === "changed" || e === "died") {
      try {
        window.dispatchEvent(e === "changed"
          ? new CustomEvent(SPACE_DEATHS_CHANGED_EVENT)
          : new CustomEvent(SPACE_DIED_EVENT, { detail: { spaceId } }));
      } catch { /* no window (test/worker) */ }
    } else if (e === "ack") {
      void ackSpaceDeath(senderDeviceId, spaceId);
    } else if (e === "flush") {
      flush = flushSpaceDeaths(spaceId);
    }
  }
  return flush;
}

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
  return houseRoles<boolean>("isSpaceDeathMessage", { payload: T(payload) });
}

/**
 * Empfangs-Quittung (1213): „der Tod dieses Hauses steht bei mir im Buch."
 * Erst sie streicht den Absender aus der Outbox.
 *
 * Sie trägt bewusst NICHTS außer der Haus-ID — wer quittiert, sagt der
 * beglaubigte Absender des Umschlags (Olm 1:1), nicht ein Feld im Rumpf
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
  return houseRoles<boolean>("isSpaceDeathAckMessage", { payload: T(payload) });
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
  // The other members (not me, not `aregoland`) into the outbox, the forward marked done.
  const spaceId = args.death.space_id;
  const out = houseRolesAct<{ events: DeathEvent[] }>("broadcastSpaceDeath", { args: T(args) });
  await carryOut(out.events, spaceId);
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
  // „Schon tot" zuerst (der billigste Ausgang), und 1213: quittiert wird dann
  // trotzdem, JEDES Mal — ging die erste Quittung verloren, muss die zweite
  // Runde sie erneut auslösen können. Neu und echt: eintragen, quittieren und
  // die übrigen Mitglieder (ohne den Absender) in UNSERE Outbox (the core's
  // decision, `death_sync.rs`).
  // The events are carried out in the same turn as the core's write, as the web did.
  const out = await houseRolesAsync<{ ret: boolean; events: DeathEvent[] }>("applyIncomingSpaceDeath", {
    message: T(message), expectedSpaceId: T(expectedSpaceId), myDeviceId: T(myDeviceId), senderDeviceId: T(senderDeviceId),
  }, roleRules, true, (o) => { void carryOut(o.events, expectedSpaceId, senderDeviceId); });
  return out.ret;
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
 * `senderDeviceId` MUSS die vom Olm-Umschlag beglaubigte Absender-ID sein
 * (`enc.sender_device_id`) — mit einer ID aus dem Rumpf könnte jeder, der
 * überhaupt eine Sitzung zu uns hat, fremde Empfänger aus unserer Wiederhol-
 * Liste streichen und den Tod so bei ihnen aufhalten (S17).
 */
export function applyIncomingSpaceDeathAck(
  message: SpaceDeathAckMessage,
  expectedSpaceId: string,
  senderDeviceId: string,
): void {
  const out = houseRolesAct<{ events: DeathEvent[] }>("applyIncomingSpaceDeathAck", {
    message: T(message), expectedSpaceId: T(expectedSpaceId), senderDeviceId: T(senderDeviceId),
  });
  void carryOut(out.events, expectedSpaceId, senderDeviceId);
  // Loaded when needed: the check reaches the send ways, which import this file.
  void import("@/app/lib/outbox-stall-check").then((m) => m.noteDeviceAnswered(senderDeviceId)).catch(() => undefined);
}

/** 7387: whom nobody waits for any more leaves the outboxes, before the beat sends again. */
async function endHopelessDeliveries(): Promise<void> {
  const [{ checkStalledOutboxAccounts }, { getRoomsWithPending }] = await Promise.all([
    import("@/app/lib/outbox-stall-check"), import("@/app/lib/chats"),
  ]);
  const rooms = await getRoomsWithPending();
  // Giving up runs before its first wait; the question to the server holds no sending up.
  void checkStalledOutboxAccounts(rooms, loadIdentity()?.deviceId).catch(() => undefined);
}

/**
 * Der Wiederhol-Takt: schickt jede offene Todesnachricht erneut an alle, die
 * noch nicht quittiert haben. Getrieben vom Backoff-Ticker in `App.tsx`
 * (30 s → ~17 min) — demselben, der die Verwalter→Kind-Zustellungen hält.
 *
 * Ein Versuch, der ins Leere lief, bleibt ein offener Versuch: die Outbox leert
 * die eingehende Quittung — oder (7387) die gemeinsame Stau-Prüfung, die jeder
 * Takt über alle Häuser vorher fragt ({@link endHopelessDeliveries}).
 */
export async function flushSpaceDeaths(onlySpaceId?: string): Promise<void> {
  if (!onlySpaceId) await endHopelessDeliveries().catch(() => undefined);
  const open = houseRoles<{ spaceId: string; death: SpaceDeath; pending: string[] }[]>("deathDeliveries", { onlySpaceId: T(onlySpaceId) });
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
    // 3301 (H1): the founder closes under the identity this Haus knows.
    const identity = hausIdentity(spaceId);
    // 5202f: which pending purge runs now and which goes is the core's.
    const step = houseRoles<"skip" | "clear" | "run">("deathPurgeStep", { step: T({
      spaceId, onlySpaceId: opts.onlySpaceId ?? null, hasIdentity: !!identity, interactive: !!opts.interactive,
      touch: !!identity && requiresTouchToSign(identity), death: identity ? getSpaceDeath(spaceId) : null,
      me: identity?.deviceId ?? null, closedHere: !!identity && isClosedHere(spaceId),
    }) });
    if (step === "skip" || !identity) continue;
    if (step === "clear") {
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
    if (houseRoles<boolean>("deathPurgeClears", { outcome: T(outcome) })) clearPurgePending(spaceId);
    out.set(spaceId, outcome);
  }
  return out;
}

// ── Antwort an Sender, die es noch nicht wissen ──────────────────────────────

/**
 * Antwortet einem Peer, der uns ein Paket für ein TOTES Haus geschickt hat, mit
 * der Todesnachricht. Der Peer weiß es dann und hört auf — das ist der Weg, über
 * den ein lange offline gewesenes Mitglied den Tod erfährt.
 *
 * Tut nichts, wenn wir gar keinen Nachweis haben, und höchstens einmal je
 * Frist je `peer|haus` (the core's brake, in memory).
 */
export function answerWithSpaceDeath(peerDeviceId: string, spaceId: string, now?: number): void {
  const death = houseRoles<SpaceDeath | null>("answerWithSpaceDeath", { peerDeviceId: T(peerDeviceId), spaceId: T(spaceId), now: T(now) });
  if (death) void sendSpaceDeathTo([peerDeviceId], death);
}
