/**
 * Aregoland — Transport der Rauswurf-Mitteilung (Card 6.99). Der Nachweis selbst
 * liegt in `space-removal.ts`; hier steht nur, wie er ankommt.
 *
 * ER REIST P2P, NICHT ÜBER DEN SERVER (S11). Die Mitteilung fährt im selben
 * versiegelten Umschlag wie Haus-Sync, Rollen-Nachweise und Todesnachricht
 * (`sendSpaceSync` → `POST /space-sync` → `space_sync_enc`). Der Server sieht
 * einen Ciphertext und die Haus-ID zum Zustellen — keinen Endpoint, mit dem sich
 * jemand aus einem Haus werfen ließe.
 *
 * ZWEI WEGE, damit auch ein OFFLINE-Betroffener sie bekommt:
 *
 *  1. **Der Entfernende schickt sie sofort** ({@link broadcastSpaceRemoval}) — an
 *     den Betroffenen (der Hauptweg) UND an die übrigen Mitglieder. Die legen sie
 *     ins Nachweis-Buch, ohne dass sich für sie etwas ändert; sie wissen ja
 *     ohnehin schon vom Grabstein, dass die Person raus ist.
 *  2. **Wer noch sendet, bekommt die Antwort** ({@link answerWithSpaceRemoval}).
 *     Ein Betroffener, der beim Rauswurf offline war, schickt beim Zurückkommen
 *     ganz normale Haus-Pakete — jedes Mitglied mit Nachweis im Buch antwortet
 *     ihm damit. Das ist der Weg, der auch Wochen später noch greift, und der
 *     Grund, warum Weg 1 auch an die anderen geht: sonst hinge alles daran, dass
 *     ausgerechnet der Entfernende online ist.
 *
 * KEINE SCHLEIFE: geantwortet wird nur auf Pakete, die nicht selbst die
 * Mitteilung sind, und ein Gerät, das den Rauswurf angenommen hat, hat das Haus
 * geräumt — es sendet für dieses Haus nichts mehr. Gegen ein Gerät, das die
 * Mitteilung absichtlich ignoriert und uns weiter mit Paketen bewirft, steht die
 * Antwort-Bremse ({@link ANSWER_THROTTLE_MS}).
 *
 * DAS RÄUMEN IST DIE LOKALE FOLGERUNG, nicht der Inhalt der Nachricht (Aras
 * 1131q): erst prüft {@link verifySpaceRemoval} die Unterschrift gegen den lokal
 * bekannten Gründer, und nur dann räumt das Gerät SEIN Haus (`space-purge.ts`).
 */

import { sendSpaceSync } from "@/app/lib/spaces-api";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { purgeSpaceData } from "@/app/lib/space-purge";
import { type SpaceRemoval } from "@/app/lib/space-removal";
import { localKey } from "@/app/lib/local-store";
import { roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAct, houseRolesAsync, houseText } from "@/app/lib/core/house-core";

// 4011c: the message's shape, the proof book and the receive decision run in
// the core (`core/src/cards/house/removal.rs`); sending, the answer brake and
// the purge stay here.
const T = houseText;

/** localStorage-Schlüssel des Nachweis-Buchs (Haus-ID → Geräte-ID → Nachweis). */
export const SPACE_REMOVAL_PROOFS_KEY = localKey("aregoland_space_removal_proofs", {
  travels: "space",
  how: "Unterschriebene Rauswurf-Nachweise reisen im Haus-Abgleich.",
});
// The store door's declaration of the record the core reads and writes.
void SPACE_REMOVAL_PROOFS_KEY;

/**
 * Mindestabstand zwischen zwei Antworten an DENSELBEN Peer für DASSELBE Haus.
 * Ein ehrliches Gerät braucht genau eine.
 */
export const ANSWER_THROTTLE_MS = 60 * 1000;

/**
 * So viele Nachweise hält ein Haus im Buch (neueste zuerst). Deckel gegen ein
 * Gerät, das uns mit echten Nachweisen über wechselnde Geräte-IDs flutet — es
 * kostet uns dann höchstens diesen Platz. Ein herausgefallener Nachweis heißt
 * nur, dass WIR einem zurückkehrenden Betroffenen nicht mehr antworten können;
 * seine eigene Kopie und die der anderen Mitglieder bleiben.
 */
export const MAX_REMOVAL_PROOFS_PER_SPACE = 50;

/** Nachricht „du bist kein Mitglied mehr" — reist im Haus-Sync-Umschlag. */
export interface SpaceRemovalMessage {
  kind: "space-removal";
  /** Klartext-Routing-Hilfe für den Server (wie bei allen Haus-Sync-Nachrichten). */
  space_id: string;
  /** Der unterschriebene Nachweis. Alles, was zählt, steht hier drin. */
  removal: SpaceRemoval;
}

/** True, wenn ein entschlüsselter Haus-Umschlag eine Rauswurf-Mitteilung ist. */
export function isSpaceRemovalMessage(payload: unknown): payload is SpaceRemovalMessage {
  return houseRoles<boolean>("isSpaceRemovalMessage", { payload: T(payload) });
}

// ── Das Nachweis-Buch (lokal) ────────────────────────────────────────────────

/**
 * Legt einen GEPRÜFTEN Nachweis ins Buch. Nur der jüngste je Gerät zählt (ein
 * Re-Join und ein zweiter Rauswurf sollen den alten ablösen, nicht daneben
 * stehen), und pro Haus gilt der Deckel.
 */
export function rememberSpaceRemoval(removal: SpaceRemoval): void {
  houseRolesAct("rememberSpaceRemoval", { removal: T(removal) });
}

/** Der Nachweis über ein Gerät in einem Haus, oder null. Roher Blick ins Buch. */
export function getSpaceRemoval(spaceId: string, deviceId: string): SpaceRemoval | null {
  return houseRoles<SpaceRemoval | null>("getSpaceRemoval", { spaceId: T(spaceId), deviceId: T(deviceId) });
}

/**
 * Der Nachweis — aber NUR, wenn er noch gilt. DIE Frage, an der die beiden
 * Sperren hängen („diesem Peer antworten statt sein Paket zu verarbeiten").
 *
 * Ein Rauswurf ist kein Tod: dieselbe Person kann später wieder aufgenommen
 * werden. Steht sie im lokalen Roster wieder als Mitglied und ist ihr Beitritt
 * JÜNGER als die Entfernung, ist der Nachweis überholt — er wird hier vergessen
 * und liefert null. Ohne das würden wir ein wieder aufgenommenes Mitglied für
 * immer abweisen und ihm bei jedem Paket seinen alten Rauswurf zurückschicken.
 */
export function currentSpaceRemoval(spaceId: string, deviceId: string): SpaceRemoval | null {
  return houseRolesAct<SpaceRemoval | null>("currentSpaceRemoval", { spaceId: T(spaceId), deviceId: T(deviceId) });
}

/** Vergisst alle Nachweise eines Hauses (beim Räumen des Hauses). */
export function forgetSpaceRemovals(spaceId: string): void {
  houseRolesAct("forgetSpaceRemovals", { spaceId: T(spaceId) });
}

// ── Senden ───────────────────────────────────────────────────────────────────

/** Schickt die Mitteilung an eine Liste von Geräten. Best-effort. */
export async function sendSpaceRemovalTo(
  recipients: readonly string[],
  removal: SpaceRemoval,
): Promise<void> {
  if (recipients.length === 0) return;
  const message: SpaceRemovalMessage = {
    kind: "space-removal",
    space_id: removal.space_id,
    removal,
  };
  await Promise.all(
    // 2961an: as a notice — it passes a house ban, and the person removed is
    // often the person banned (6.71 then 6.98).
    recipients.map((target) => sendSpaceSync(target, message, { notice: true }).catch(() => undefined)),
  );
}

/**
 * Der Entfernende verteilt: an den Betroffenen (Hauptweg) und an die übrigen
 * Mitglieder (damit sie später antworten können, siehe Modul-Kopf). `members`
 * ist der Stand NACH dem Entfernen — der Betroffene steht darin nicht mehr und
 * wird darum eigens angeschrieben.
 */
export async function broadcastSpaceRemoval(args: {
  removal: SpaceRemoval;
  members: readonly { deviceId?: string }[] | undefined;
  myDeviceId: string;
  /**
   * 1221: Die weiteren Geräte des Betroffenen — aus seinem Roster-Eintrag VOR dem
   * Entfernen. Der Aufrufer muss sie mitgeben: nach dem Entfernen steht die Zeile
   * nicht mehr im Haus, und die Auffächerung in `sendSpaceSync` findet sie dann
   * auch nicht mehr. Ohne sie erführe das Zweitgerät des Rausgeworfenen erst über
   * den Antwort-Weg davon (Weg 2, Modul-Kopf) — das greift, dauert aber, bis es
   * das nächste Mal selbst sendet.
   */
  removedDevices?: readonly string[];
}): Promise<void> {
  rememberSpaceRemoval(args.removal);
  const targets = houseRoles<string[]>("removalTargets", {
    removal: T(args.removal), members: T(args.members), myDeviceId: T(args.myDeviceId), removedDevices: T(args.removedDevices),
  });
  await sendSpaceRemovalTo(targets, args.removal);
}

// ── Antwort an Betroffene, die es noch nicht wissen ──────────────────────────

/** Letzte Antwort je `peer|haus` (nur im Speicher, Bremse siehe Modul-Kopf). */
const lastAnswer = new Map<string, number>();

/**
 * Antwortet einem Peer, der uns ein Paket für ein Haus geschickt hat, aus dem er
 * geworfen wurde. Tut nichts, wenn wir keinen Nachweis über ihn haben — dann
 * wissen wir es selbst nur vom (unbeglaubigten) Grabstein und hätten nichts
 * Prüfbares zu schicken.
 */
export function answerWithSpaceRemoval(peerDeviceId: string, spaceId: string, now?: number): void {
  if (!peerDeviceId || !spaceId) return;
  const removal = currentSpaceRemoval(spaceId, peerDeviceId);
  if (!removal) return;
  const key = `${peerDeviceId}|${spaceId}`;
  const at = typeof now === "number" ? now : Date.now();
  // 5202f: one answer a minute — the core's.
  if (!houseRoles<boolean>("removalAnswerDue", { prev: T(lastAnswer.get(key)), now: T(at) })) return;
  lastAnswer.set(key, at);
  void sendSpaceRemovalTo([peerDeviceId], removal);
}

// ── Empfang ──────────────────────────────────────────────────────────────────

/** Was der Empfang ergeben hat. */
export type SpaceRemovalOutcome =
  /** Nicht echt, nicht für dieses Haus, oder überholt — nichts passiert. */
  | "ignored"
  /** Über jemand anderen: gemerkt, damit wir ihm später antworten können. */
  | "remembered"
  /** Über MICH: geprüft, und das Haus ist von diesem Gerät geräumt. */
  | "purged";

/**
 * Empfangs-Pfad. Prüft die Mitteilung gegen den LOKAL bekannten Gründer und die
 * LOKALE Rechte-Tabelle genau dieses Hauses — nie gegen etwas, das mitgereist
 * ist. Kennen wir das Haus nicht, gibt es nichts zu prüfen (fail-closed).
 *
 * Geht es um MICH und ist die Mitteilung echt und nicht durch einen Re-Join
 * überholt, räumt dieses Gerät das Haus — als eigene Folgerung, nicht auf
 * Befehl. Geht es um jemand anderen, wandert sie ins Buch.
 */
export async function applyIncomingSpaceRemoval(
  message: SpaceRemovalMessage,
  expectedSpaceId: string,
  myDeviceId: string,
  /**
   * 2945: the authenticated sender of the envelope (`encSender`). When given,
   * the notice only counts if it comes from the remover himself or from a
   * device of the LOCAL roster (way 2: a member answering with the proof from
   * its book). A stranger relaying a notice is ignored.
   */
  senderDeviceId?: string,
): Promise<SpaceRemovalOutcome> {
  // Checked and decided in the core: the house id from the envelope, the sender,
  // the right here (2945), the notice's signature; a notice about someone else
  // goes into the book. About me and not overruled by a re-join: purged here.
  const outcome = await houseRolesAsync<SpaceRemovalOutcome>("applyIncomingSpaceRemoval", {
    message: T(message), expectedSpaceId: T(expectedSpaceId), myDeviceId: T(myDeviceId), senderDeviceId: T(senderDeviceId),
  }, roleRules, true);
  if (outcome !== "purged") return outcome;
  // Das Nachweis-Buch dieses Hauses räumt `purgeSpaceData` mit (1197t).
  const space = loadSpaces().find((s) => s.id === expectedSpaceId);
  await purgeSpaceData(expectedSpaceId, { space });
  return "purged";
}
