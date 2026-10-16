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
import { loadSpaces, memberHasDevice, isSpaceMemberDevice } from "@/app/lib/spaces-domain";
import { purgeSpaceData } from "@/app/lib/space-purge";
import {
  removalIsCurrent,
  removerHoldsRightLocally,
  verifySpaceRemoval,
  type SpaceRemoval,
} from "@/app/lib/space-removal";
import { writeLocal, localKey } from "@/app/lib/local-store";

/** localStorage-Schlüssel des Nachweis-Buchs (Haus-ID → Geräte-ID → Nachweis). */
export const SPACE_REMOVAL_PROOFS_KEY = localKey("aregoland_space_removal_proofs", {
  travels: "space",
  how: "Unterschriebene Rauswurf-Nachweise reisen im Haus-Abgleich.",
});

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
  const p = payload as SpaceRemovalMessage | null;
  return !!p
    && typeof p === "object"
    && p.kind === "space-removal"
    && typeof p.space_id === "string" && !!p.space_id
    && !!p.removal
    && typeof p.removal === "object";
}

// ── Das Nachweis-Buch (lokal) ────────────────────────────────────────────────

type ProofBook = Record<string, Record<string, SpaceRemoval>>;

function loadProofs(): ProofBook {
  try {
    const parsed = JSON.parse(localStorage.getItem(SPACE_REMOVAL_PROOFS_KEY) ?? "{}") as ProofBook;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function saveProofs(book: ProofBook): void {
  writeLocal(SPACE_REMOVAL_PROOFS_KEY, JSON.stringify(book));
}

/**
 * Legt einen GEPRÜFTEN Nachweis ins Buch. Nur der jüngste je Gerät zählt (ein
 * Re-Join und ein zweiter Rauswurf sollen den alten ablösen, nicht daneben
 * stehen), und pro Haus gilt der Deckel.
 */
export function rememberSpaceRemoval(removal: SpaceRemoval): void {
  if (!removal?.space_id || !removal.removed_device_id) return;
  const book = loadProofs();
  const perSpace = { ...(book[removal.space_id] ?? {}) };
  const prev = perSpace[removal.removed_device_id];
  if (prev && prev.removed_at >= removal.removed_at) return;
  perSpace[removal.removed_device_id] = removal;
  const entries = Object.entries(perSpace)
    .sort((a, b) => b[1].removed_at - a[1].removed_at)
    .slice(0, MAX_REMOVAL_PROOFS_PER_SPACE);
  saveProofs({ ...book, [removal.space_id]: Object.fromEntries(entries) });
}

/** Der Nachweis über ein Gerät in einem Haus, oder null. Roher Blick ins Buch. */
export function getSpaceRemoval(spaceId: string, deviceId: string): SpaceRemoval | null {
  if (!spaceId || !deviceId) return null;
  return loadProofs()[spaceId]?.[deviceId] ?? null;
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
  const removal = getSpaceRemoval(spaceId, deviceId);
  if (!removal) return null;
  const space = loadSpaces().find((s) => s.id === spaceId);
  const member = space?.members?.find((m) => m?.deviceId === deviceId);
  if (removalIsCurrent(removal, member)) return removal;
  // Wieder drin — der alte Nachweis hat sich erledigt.
  const book = loadProofs();
  const perSpace = book[spaceId];
  if (perSpace && perSpace[deviceId]) {
    const next = { ...perSpace };
    delete next[deviceId];
    saveProofs({ ...book, [spaceId]: next });
  }
  return null;
}

/** Vergisst alle Nachweise eines Hauses (beim Räumen des Hauses). */
export function forgetSpaceRemovals(spaceId: string): void {
  if (!spaceId) return;
  const book = loadProofs();
  if (!book[spaceId]) return;
  const next = { ...book };
  delete next[spaceId];
  saveProofs(next);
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
  const targets = new Set<string>([args.removal.removed_device_id]);
  for (const id of args.removedDevices ?? []) {
    if (id && id !== args.myDeviceId && id !== "aregoland") targets.add(id);
  }
  for (const m of args.members ?? []) {
    const id = m?.deviceId;
    if (!id || id === args.myDeviceId || id === "aregoland") continue;
    targets.add(id);
  }
  await sendSpaceRemovalTo([...targets], args.removal);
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
  const prev = lastAnswer.get(key);
  if (prev !== undefined && at - prev < ANSWER_THROTTLE_MS) return;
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
  // Die Haus-ID kommt aus dem UMSCHLAG, nicht aus dem Datensatz — dieselbe Regel
  // wie beim Wolke-Index und bei der Todesnachricht: was im Rumpf steht, ist
  // Absender-Wort.
  if (!expectedSpaceId || message.space_id !== expectedSpaceId) return "ignored";
  const removal = message.removal;
  if (!removal || removal.space_id !== expectedSpaceId) return "ignored";
  const space = loadSpaces().find((s) => s.id === expectedSpaceId);
  if (!space) return "ignored";

  // 1221: „Um mich" heißt: um mein MITGLIED. Wurde das Mitglied entfernt, mit dem
  // dieses Gerät als Geschwister im Haus hängt, ist auch dieses Gerät draußen und
  // muss räumen — sonst bliebe der Haus-Bestand ausgerechnet auf dem Zweitgerät
  // liegen. Maßstab ist der geprüfte Geräte-Beweis im lokalen Roster.
  const myMember = (space.members ?? []).find(m => m && memberHasDevice(m, myDeviceId));
  const aboutMe = removal.removed_device_id === myDeviceId
    || (!!myMember && removal.removed_device_id === myMember.deviceId);
  if (senderDeviceId !== undefined) {
    const fromRemover = !!senderDeviceId && senderDeviceId === removal.remover_id;
    if (!fromRemover && !isSpaceMemberDevice(space.members, senderDeviceId)) return "ignored";
  }
  // 2945: the signer must hold the right NOW, by this device's own roster —
  // the grant inside the notice only proves he held it once (see
  // `removerHoldsRightLocally`). Checked for both outcomes: a forged notice in
  // the book would also make this device refuse the victim's packets.
  if (!removerHoldsRightLocally(removal, {
    founderId: space.founderId,
    members: space.members,
    customRoles: space.customRoles,
  })) {
    return "ignored";
  }
  if (!(await verifySpaceRemoval(removal, {
    spaceId: expectedSpaceId,
    founderId: space.founderId,
    removedDeviceId: removal.removed_device_id,
    customRoles: space.customRoles,
  }))) {
    return "ignored";
  }

  if (!aboutMe) {
    rememberSpaceRemoval(removal);
    return "remembered";
  }

  // Ein Re-Join überstimmt den Rauswurf — bin ich wieder drin, wird nicht geräumt.
  const me = myMember ?? (space.members ?? []).find(m => m?.deviceId === myDeviceId);
  if (!removalIsCurrent(removal, me)) return "ignored";

  // Ab hier: das Haus gehört nicht mehr zu mir. Das Nachweis-Buch dieses Hauses
  // räumt `purgeSpaceData` mit (1197t) — es steht in seiner Topf-Liste, damit es
  // auch bei den anderen beiden Verwendern fällt und nicht nur hier.
  await purgeSpaceData(expectedSpaceId, { space });
  return "purged";
}
