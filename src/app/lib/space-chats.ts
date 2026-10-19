// Räume-Chat Speicher- und Typ-Definitionen (extrahiert aus SpacesScreen.tsx).
// Genutzt vom Räume-Bildschirm. Der Mini-Chat unter Container-Bubbles nutzt
// diese Datei NICHT: er schreibt seinen Verlauf in den 1:1-Chat (`chats.ts`),
// und bei ≥ 2 Mitgliedern ist er nur-lesend — die Raum-Konsolidierung, die ihn
// in den Raum-Chat geführt hätte, wurde zurückgerollt (siehe MiniChat.tsx).
// `relatedTaskId`/`relatedTaskTitle` auf `SpaceChatMessage` sind ihr Rest:
// Render-Stütze für die Pille, kein aktiver Sende-Pfad.
//
// KANAL-INVARIANTE: eine im Verlauf eines Kanals gespeicherte Nachricht trägt
// IMMER dessen `channelId`. BEIDE Richtungen erzwingen das selbst, keine
// verlässt sich auf den Transport: ausgehend lässt `buildBackfillWire` eine
// abweichende Nachricht fail-closed aus, eingehend nimmt `acceptIncomingWire`
// eine Nachricht nur für den Kanal an, aus dessen WS-Raum der Frame kam.
//
// Der WS-Raum allein trägt die Bindung NICHT. Er ist je Kanal getrennt
// (`space-chat:<spaceId>:<channelId>`), aber der Relay ist ein blinder Bote: wer
// einen Raum betreten darf, darf darin jeden Frame absetzen — auch eine echte,
// im NACHBARKANAL gültig signierte Nachricht. Nichts an ihr fällt dann auf: die
// Signatur deckt `channelId`, aber mit dem fremden Wert, und bleibt gültig; der
// Sender-Key-Lookup läuft ebenfalls über `msg.channelId` und findet den Key.
// Falsch ist allein der Verlauf, in den gespeichert wird. Ein solcher Eintrag
// ist danach still kaputt: der Backfill lässt ihn aus, er lässt sich also nie
// mehr nachliefern.
//
// Der Backfill verlässt sich auf die Invariante: er schlägt den Sender-Key über
// den Verlaufs-Kanal nach, während Wire und Empfänger `msg.channelId` nutzen —
// nur weil beide gleich sind, passt der Key.
//
// 1175a: Authentizitätsschicht. Sender hängt ECDSA-P-256-Signatur + Public-Key
// an die Nachricht; Empfänger verifiziert, dass (a) der Public-Key zur
// Aregoland-ID des Absenders hasht (Spoofing-Block) und (b) die Signatur über
// {senderDeviceId, channelId, timestamp, contentHash} gültig ist. Bestands-
// und WebAuthn-Nachrichten gehen unsigniert durch (Backward-Compat).
//
// Was die Signatur NICHT deckt, ist `msg.id` — und die ist der Dedup-Anker des
// ganzen Empfangspfads. Wer eine echte Nachricht mit frischer `id` zurückwirft,
// bekommt sie darum ein zweites Mal in den fremden Verlauf. Dagegen steht der
// Replay-Riegel: wiedererkannt wird über die Signatur-Bytes, nicht über die
// `id` (`spaceChatMessageKey` / `isSpaceChatMessageStored`).

import { NO_NAME, wireName, type ShareableName } from "@/app/lib/shareable-name";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import {
  signData,
  verifyData,
  encryptWithSenderKey,
  decryptWithSenderKey,
  type SigningKey,
} from "@/app/auth/crypto";
import {
  loadOwnSenderKey,
  loadReceivedSenderKey,
} from "./sender-keys";
import { externalizeMedia, inlineMediaForWire } from "./chat-media";
import { noteChatStorageTrimmed, noteChatStorageUnsaved, clearChatStorageState } from "@/app/lib/chat-storage-state";
import { writeLocal, readLocal, placeLocal, localKey } from "@/app/lib/local-store";
import { judgeChannelSender, channelSenderIsOutsider } from "@/app/lib/space-member-gate";

export interface SpaceChatMessage {
  id: string;
  channelId: string;
  authorId: string;
  authorName: ShareableName;
  text: string;
  /** ISO timestamp. */
  timestamp: string;
  type?: "text" | "image" | "audio" | "file";
  /**
   * Verweis auf die Bytes im Medien-Speicher (`chat-media.ts`, IndexedDB) —
   * so liegt die Nachricht LOKAL. Rein lokales Feld: es reist nie über den
   * Relay und gehört darum weder in `canonicalContent` noch in
   * `EncryptedPayload` — die Bytes sind auf dem anderen Gerät andere Bytes mit
   * einer anderen Id.
   *
   * Steht nicht in `WIRE_FIELDS` und fällt damit auf BEIDEN Seiten von selbst
   * weg — ausgehend baut `toWireForm` die Wire-Form nur aus der Liste, eingehend
   * nimmt `acceptIncomingWire` nur die Liste an. Das Feld ist weder von der
   * Signatur noch vom Ciphertext gedeckt, ein Wert von draußen ist also nie
   * vertrauenswürdig.
   */
  mediaId?: string;
  /**
   * Die Bytes selbst. Im WIRE-FORMAT unverändert der Träger (verschlüsselt in
   * `enc.ct`, gedeckt vom `contentHash` der Signatur); lokal ausgelagert nach
   * `mediaId`, sobald `saveSpaceChatMessage` die Nachricht ablegt.
   */
  fileData?: string;
  fileName?: string;
  fileMime?: string;
  /**
   * 870: Der Finger-Abdruck der Datei (`fileFingerprint`, file-chunk-store) —
   * gesetzt bei GROSSEN Medien, die nicht mehr in der Nachricht reisen, sondern
   * gestückelt hinterher (`space-chat-files.ts`).
   *
   * Er ist der Anker, an dem alles hängt: `canonicalContent` nimmt ihn mit auf,
   * die Signatur des Autors deckt ihn also. Damit darf JEDES Mitglied die Bytes
   * ausliefern — der Empfänger rechnet den Abdruck über das Zusammengesetzte neu
   * und vergleicht ihn mit dem, den der Autor unterschrieben hat. Wer andere
   * Bytes schickt, fällt auf. Genau das macht die Verteilung torrent-artig:
   * das Vertrauen hängt an der Datei, nicht am Ausliefernden.
   *
   * `fileData` ist bei diesen Nachrichten leer und bleibt es — auch im Verlauf.
   */
  fileHash?: string;
  /** 870: Roh-Größe der gestückelt reisenden Datei in Bytes. Signatur-gedeckt. */
  fileSize?: number;
  /**
   * 870: Die rohen Bytes einer großen Datei — rein LOKAL und nur für den Weg
   * vom Datei-Auswählen bis in den Medien-Speicher. Steht weder in `WIRE_FIELDS`
   * noch in `EncryptedPayload`, reist also nie; `saveSpaceChatMessage` legt die
   * Bytes über `externalizeMedia` ab und ersetzt das Feld durch `mediaId`.
   */
  fileBlob?: Blob;
  mentions?: string[];
  /**
   * 1160b: wenn gesetzt, gehört diese Nachricht zu einem Container-Mini-Chat.
   * Im Raum-Chat-Verlauf rendert die Nachricht als Pille (analog zur 1:1-Pille
   * aus 1155d) und im Mini-Chat unter dem Container als kompakter Kommentar.
   */
  relatedTaskId?: string;
  relatedTaskTitle?: string;
  /**
   * 1175a: ECDSA-P-256-Signatur (Base64, raw IEEE-P1363) über
   * `{senderDeviceId, channelId, timestamp, contentHash}` mit dem
   * Private-Key des Senders. Fehlt bei Bestands-Nachrichten und bei Sendern
   * mit reiner WebAuthn-Identität (UV-pro-Nachricht wäre UX-Killer).
   */
  sig?: string;
  /**
   * 1175a: Public-Key (JWK) des Senders, in jeder signierten Nachricht
   * mitgeschickt. Self-authenticating: `deriveDeviceIdFromJwk` muss
   * `authorId` ergeben — die Aregoland-ID ist SHA-256 des Public-Keys (3.2),
   * Spoofing damit auf Hash-Kollisions-Niveau beschränkt.
   */
  senderPublicKeyJwk?: JsonWebKey;
  /**
   * 2957 D1: Second signature, over the v2 canonical form
   * (`canonicalContentV2`), which also covers `authorName`. `sig` stays over
   * the v1 form so old clients (which drop this field) keep verifying new
   * messages. Present → it must verify, so a renamed message fails. Absent →
   * old client or stored history, checked over v1 as before; requiring it is
   * the second stage, once the old clients are out.
   */
  sig2?: string;
  /**
   * 1175c: E2E-Verschluesselung mit dem Sender-Key des Absenders. Wenn `enc`
   * gesetzt ist, sind `text`, `type`, `fileData`, `fileName`, `fileMime`,
   * `mentions` und related-task-Felder im Ciphertext gekapselt — alles, was
   * den Channel-Inhalt ausmacht. Empfaenger entschluesselt mit dem zuvor
   * empfangenen Sender-Key des Absenders, dann verifiziert er die Signatur
   * gegen den Klartext-`contentHash` (selbe Logik wie Sub a).
   */
  enc?: {
    /** Algo-Marker fuer Forward-Compat; aktuell ausschliesslich AES-GCM-256. */
    algo: "aes-gcm-v1";
    iv: string;
    ct: string;
  };
  /**
   * 1215 (Foundation): MLS-Verschluesselung (RFC 9420) fuer Raeume ueber der
   * konfigurierten Mitglieder-Schwelle. Genau eine der beiden Verschluesselungs-
   * Varianten ist gesetzt: `enc` (Sender Keys, < Schwelle) ODER `mls` (MLS,
   * >= Schwelle). Der Empfaenger wertet `mls` aus, holt sich den Group-State
   * des Raums und entschluesselt mit dem MLS-Epoch-Key.
   *
   * Geschrieben von `encryptSpaceChatMessageMls` (Sende-Pfad eines auf MLS
   * gelockten Raums und `buildBackfillWire`), gelesen von
   * `decryptSpaceChatMessageMls`. Wire-Format bewusst minimal: `msg` ist die per
   * `encodeMlsMessage({ wireformat: 'mls_private_message', ... })` serialisierte
   * Application Message (Base64), `epoch` der MLS-Group-Epoch zur Identifikation
   * des passenden Schluessel-Materials.
   */
  mls?: {
    /** Algo-Marker fuer Forward-Compat; aktuell RFC 9420 / MLS 1.0. */
    algo: "mls-rfc9420-v1";
    /** Base64 der `mls_private_message`-Wire-Form (ts-mls.encodeMlsMessage). */
    msg: string;
    /** MLS-Group-Epoch beim Versenden — Empfaenger erkennt damit, ob der
     *  passende Epoch-Key noch bereitsteht oder ob er erst Commits nachholen
     *  muss. */
    epoch: number;
  };
}

export const SPACE_CHATS_KEY = localKey("aregoland_space_chats", {
  travels: "sender",
  how: "Haus-Chat-Nachrichten kommen über den Kanal-Raum und das Nachliefern der Mitglieder auf jedes Gerät einzeln.",
});
const SPACE_CHATS_CHANGED_EVENT = "aregoland:space-chats-changed";

/**
 * Where an UNREADABLE history goes before the next save starts a fresh one.
 * Without it, the first save after a parse error wrote `{ <channel>: [msg] }`
 * over the whole stored blob — every channel's history gone for one message.
 */
const SPACE_CHATS_UNREADABLE_KEY = localKey("aregoland_space_chats_unreadable", {
  stays: "diagnostics",
  why: "Copy of a stored house-chat history this device could no longer parse, kept instead of being overwritten.",
});

type ChatHistoryRead = { all: Record<string, SpaceChatMessage[]>; unreadableRaw: string | null };

function readAllChecked(): ChatHistoryRead {
  const raw = readLocal(SPACE_CHATS_KEY);
  if (raw === null) return { all: {}, unreadableRaw: null };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("stored history is not an object");
    }
    return { all: parsed as Record<string, SpaceChatMessage[]>, unreadableRaw: null };
  } catch (err) {
    // Unlesbarer Bestand (korruptes JSON) — der Chat bleibt mit leerem Verlauf
    // benutzbar, aber nicht mehr still: ohne das Log sähe ein verschwundener
    // Verlauf aus wie „war halt nie was da".
    console.warn("[space-chat] reading stored history failed — treating as empty", err);
    return { all: {}, unreadableRaw: raw };
  }
}

function readAll(): Record<string, SpaceChatMessage[]> {
  return readAllChecked().all;
}

/**
 * The history for a WRITE. An unreadable stored blob is first copied aside
 * (`SPACE_CHATS_UNREADABLE_KEY`); only once that copy is really stored may the
 * write start a fresh history over it. `null` = the copy did not fit — then
 * nothing is written, the unreadable blob stays as it is.
 */
function readAllForWrite(): Record<string, SpaceChatMessage[]> | null {
  const { all, unreadableRaw } = readAllChecked();
  if (unreadableRaw === null) return all;
  if (placeLocal(SPACE_CHATS_UNREADABLE_KEY, unreadableRaw) === "stored") {
    console.warn("[space-chat] unreadable history moved aside — starting a fresh one");
    return all;
  }
  console.warn("[space-chat] unreadable history could not be moved aside — not overwriting it");
  return null;
}

/**
 * So viele Nachrichten behaelt ein Kanal lokal hoechstens — die juengsten.
 *
 * 1646be: Die Zahl stand nur als Literal in `saveSpaceChatMessage`. Sie wird
 * jetzt auch am Nachhol-Weg gebraucht: ein Geraet an diesem Deckel darf nichts
 * unterhalb seiner aeltesten Nachricht mehr anfordern, sonst holt es bei jeder
 * Runde 50 und verliert dabei 50 andere (`gapWantFrom`, gossip.ts). Zwei
 * Literale waeren zwei Zahlen, die auseinanderlaufen (**A22**).
 */
export const SPACE_CHAT_HISTORY_KEEP = 500;

export function loadSpaceChatMessages(channelId: string): SpaceChatMessage[] {
  const list = readAll()[channelId];
  return Array.isArray(list) ? list : [];
}

/**
 * Der ganze Verlauf aller Kanäle auf einmal — für Aufräum-Läufe, die über den
 * gesamten Bestand gehen müssen.
 *
 * Bewusst EIN Aufruf statt „Kanal-Liste holen und dann je Kanal laden": alle
 * Kanäle liegen unter EINEM Schlüssel, jedes `loadSpaceChatMessages` liest also
 * den ganzen Blob (bis ~5 MB) neu ein und zerlegt ihn. Bei zwanzig Kanälen wären
 * das einundzwanzig Zerlegungen desselben Textes beim App-Start.
 */
export function loadAllSpaceChatMessages(): Record<string, SpaceChatMessage[]> {
  return readAll();
}

/**
 * Schreibt den größten Rest des Kanal-Verlaufs, der noch ins Kontingent passt,
 * und meldet, wie viele Nachrichten das sind (0 = nicht einmal die jüngste
 * passt). Die jüngsten bleiben immer — sie sind der Grund für den Schreibvorgang.
 *
 * Gleiche halbierende Suche wie `writeLargestFittingHistory` (chats.ts), mit
 * einem Unterschied in der Form: die Haus-Chats liegen unter EINEM Schlüssel
 * für alle Kanäle. Gekürzt wird nur der Kanal, in den gerade geschrieben wird —
 * die anderen bleiben unangetastet, so wie im 1:1-Chat nur der schreibende
 * Raum gekürzt wird. Frisst ein ANDERER Kanal den Platz, endet die Suche bei 0
 * und der Aufrufer meldet den Verlust, statt fremde Verläufe zu opfern.
 */
function writeLargestFittingChannel(
  all: Record<string, SpaceChatMessage[]>,
  channelId: string,
  capped: SpaceChatMessage[],
): number {
  let lo = 1;
  let hi = capped.length - 1;
  let kept = 0;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    all[channelId] = capped.slice(-mid);
    // 1445: Der ehrliche Schreibweg wirft nicht, er MELDET — die Suche hängt
    // jetzt am Rückgabewert. Am Verfahren ändert das nichts.
    if (writeLocal(SPACE_CHATS_KEY, JSON.stringify(all))) {
      kept = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return kept;
}

/**
 * Der Wiedererkennungs-Schlüssel einer Nachricht — die Antwort auf „ist das
 * dieselbe Nachricht?". Bewusst NICHT `msg.id`: die ist frei setzbar und von
 * KEINER Signatur gedeckt (`signaturePayload` deckt senderDeviceId, channelId,
 * timestamp und contentHash — die `id` kennt es nicht). Ein Nur-Lese-Mitglied
 * darf den WS-Raum betreten und sieht darum jeden Frame; es kann eine fremde,
 * ECHT signierte Nachricht mit frischer `id` zurückwerfen, und beim Empfänger
 * lief sie durch den ganzen Pfad (SeenSet blind, Autor schreibberechtigt,
 * Signatur gültig) ein zweites Mal in den Verlauf.
 *
 * Die Signatur-BYTES sind die einzige Kennung, die eine Nachricht über jeden
 * Replay hinweg behält: kopieren kann ein Weiterleiter sie, neu erzeugen nicht
 * (dafür bräuchte er den Private-Key des Autors). Derselbe Gedanke wie
 * `gossipForwardKey` (gossip.ts) — dort für die Weiterleitung, hier für den
 * Verlauf.
 *
 * Als Kennung zählt nur eine Signatur, die auch WIRKLICH GEPRÜFT wurde, also
 * `sig` UND `senderPublicKeyJwk` (genau das, was `verifySpaceChatMessage` zu
 * `valid`/`invalid` führt statt zu `unsigned`). Ein `sig` ohne Public-Key gilt
 * hier als unsigniert — sonst entstünde aus dem Riegel eine Sperre: jemand
 * schöbe eine unsignierte Nachricht mit der `sig` einer noch nicht
 * eingetroffenen echten vor und sperrte diese damit dauerhaft aus dem Verlauf
 * (sie sähe von da an wie ihr eigener Replay aus).
 *
 * Unsignierte Bestands- und WebAuthn-Nachrichten fallen auf die `id` zurück.
 * Mehr ist bei ihnen nicht zu holen — sie sind ohnehin komplett frei formbar;
 * es ist dieselbe Dämpfung, die ihnen der SeenSet schon gibt.
 */
function spaceChatMessageKey(msg: SpaceChatMessage): string {
  // `typeof` zusätzlich zu `isUnsignedMessage`: `sig` kommt aus dem Wire und
  // muss kein String sein. Ein Objekt verschmölze sonst zu `s:[object Object]`
  // und machte zwei verschiedene Nachrichten zu einer. Bis hierher käme so
  // etwas zwar nicht (die Signatur-Prüfung verwirft es), aber der Schlüssel
  // soll für sich allein stimmen.
  return !isUnsignedMessage(msg) && typeof msg.sig === "string"
    ? `s:${msg.sig}`
    : `i:${msg.id}`;
}

// ── Abgewiesene Kopien (2912w) ──────────────────────────────────────────────
//
// Der SeenSet des Empfangs-Pfads ist nach `msg.id` geschlüsselt — und die ist
// nicht signatur-gedeckt. Merkte er sich auch eine ABGEWIESENE Kopie (Ent-
// schlüsseln gescheitert, Signatur ungültig, Schlüssel passt nicht zur
// Absender-Id, zu groß) unter ihrer Id, könnte jedes Mitglied mit dem
// Sender-Key eine verfälschte Kopie einer echten Nachricht vorausschicken: die
// echte, die danach per Gossip oder Nachlieferung kommt, gälte als „schon
// gesehen" und fiele weg. Darum merkt sich der Pfad eine abgewiesene Kopie
// unter Id UND Abdruck ihrer Wire-Bytes — dieselbe Kopie kostet beim
// Re-Flood keine zweite Prüfung, jede andere mit derselben Id kommt durch.

/** Was der Pfad sich merken muss — der SeenSet aus `gossip.ts`. */
interface SeenMarks {
  has(id: string): boolean;
  add(id: string): void;
}

const REJECTED_MARK = "rejected:";

/** SHA-256 (hex) über die Wire-Form der Nachricht. */
async function wireFingerprint(msg: SpaceChatMessage): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(toWireForm(msg)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Diese Kopie (genau diese Wire-Bytes) wurde abgewiesen. */
export async function markSpaceChatWireRejected(seen: SeenMarks, wire: SpaceChatMessage): Promise<void> {
  try {
    const fp = await wireFingerprint(wire);
    seen.add(`${REJECTED_MARK}${wire.id}`);
    seen.add(`${REJECTED_MARK}${wire.id}:${fp}`);
  } catch {
    // Kein Abdruck → kein Merker. Dann kostet ein Re-Flood eine zweite Prüfung.
  }
}

/**
 * Wurde GENAU diese Kopie schon einmal abgewiesen? Der Abdruck wird nur
 * berechnet, wenn zu dieser Id überhaupt schon eine Kopie abgewiesen wurde.
 */
export async function wasSpaceChatWireRejected(seen: SeenMarks, wire: SpaceChatMessage): Promise<boolean> {
  if (!seen.has(`${REJECTED_MARK}${wire.id}`)) return false;
  try {
    return seen.has(`${REJECTED_MARK}${wire.id}:${await wireFingerprint(wire)}`);
  } catch {
    return false;
  }
}

/** Steht `msg` schon in dieser Liste? Vergleich über `spaceChatMessageKey`. */
function containsMessage(list: readonly SpaceChatMessage[], msg: SpaceChatMessage): boolean {
  const key = spaceChatMessageKey(msg);
  return list.some(m => spaceChatMessageKey(m) === key);
}

/**
 * Steht diese Nachricht schon im Verlauf des Kanals? Der Replay-Riegel für den
 * Empfangspfad: er greift VOR dem Entschlüsseln und Verifizieren, weil `sig`
 * ein Wire-Feld ist und keine Entschlüsselung braucht.
 *
 * `true` heißt verwerfen — und zwar für JEDEN Weg gleich (direkt, Gossip,
 * Backfill, Warte-Puffer-Retry). Eine legitime Nachbestellung (Backfill liefert
 * dieselbe Nachricht noch einmal) ist damit ebenfalls abgedeckt: schon da →
 * nicht doppelt; noch nicht da → kommt normal an.
 */
export function isSpaceChatMessageStored(channelId: string, msg: SpaceChatMessage): boolean {
  return containsMessage(loadSpaceChatMessages(channelId), msg);
}

/**
 * Legt eine Nachricht im Verlauf ab — quota-sicher. Die EINZIGE Stelle, an der
 * eine Haus-Chat-Nachricht in den localStorage geht — darum wird hier
 * ausgelagert: die Bytes wandern in den Medien-Speicher, im Verlauf bleibt nur
 * die `mediaId`. Ein einziges Bild hätte den ~5-MB-Speicher sonst allein
 * füllen können.
 *
 * Und darum liegt hier auch der Replay-Riegel (`containsMessage`): was schon im
 * Verlauf steht, wird nicht ein zweites Mal abgelegt. Der Empfangspfad prüft
 * dasselbe früher und billiger; diese Stelle ist die Garantie — sie gilt für
 * jeden Aufrufer, auch für künftige. `true` heißt hier wie sonst „steht im
 * Verlauf", nicht „wurde gerade geschrieben".
 *
 * Läuft der Speicher trotzdem über, gilt dieselbe Linie wie bei `saveHistory`
 * (chats.ts): kürzen und warnen statt still schlucken. Früher verschwand der
 * Quota-Fehler in einem leeren `catch` — die Funktion kehrte zurück, als wäre
 * gespeichert worden, und der Verlauf wuchs unbemerkt nie mehr: neue
 * Nachrichten standen im Fenster, waren nach dem Neuladen aber weg. Jetzt
 * fallen notfalls die ältesten Nachrichten des Kanals (Warn-Toast, einmal pro
 * Kanal), und geht selbst das nicht, sagt ein Toast klar, dass diese Nachricht
 * nach dem Schließen der App weg ist. Bewusst kein `throw`: die Nachricht
 * selbst ist da (angezeigt bzw. gesendet), nur ihre Ablage scheiterte — ein
 * Abbruch machte den Chat unbenutzbar, es geht ums Bescheidwissen.
 *
 * `false` heißt: NICHT gespeichert (auch gekürzt passte nichts).
 *
 * Das WIRE-Format bleibt unberührt: `msg` kommt hier mit `fileData` an (so ist
 * es signiert und verschlüsselt), erst die lokale Fassung trägt `mediaId`.
 */
export async function saveSpaceChatMessage(channelId: string, msg: SpaceChatMessage): Promise<boolean> {
  // Erster Blick VOR dem Auslagern: ein Replay trägt dieselben Medien-Bytes,
  // und `externalizeMedia` schriebe sie erneut in den Medien-Speicher. Der
  // zweite Blick unten verwürfe die Nachricht gleich darauf — die Bytes blieben
  // als Waise liegen. Ein Replay-Lauf mit einem großen Bild füllte so den
  // Medien-Speicher, obwohl im Verlauf nichts ankommt.
  if (containsMessage(loadSpaceChatMessages(channelId), msg)) return true;
  let stored = await externalizeMedia(msg, "space");
  // `fileBlob` is a local carrier only. If the media store refused the bytes
  // (unavailable or full) `externalizeMedia` hands the Blob back — and
  // `JSON.stringify` would persist it as `{}`, a field that looks like bytes
  // and is none. The message is stored without it: a chunked file keeps its
  // signed fingerprint and can be fetched again from a member who holds it.
  if (stored.fileBlob !== undefined) {
    console.warn("[space-chat] media store refused the file bytes — storing the message without them", {
      channelId, msgId: msg.id,
    });
    const { fileBlob: _dropped, ...withoutBlob } = stored;
    stored = withoutBlob as SpaceChatMessage;
  }
  const all = readAllForWrite();
  if (!all) {
    noteChatStorageUnsaved(channelId);
    return false;
  }
  const existing = all[channelId];
  const msgs = Array.isArray(existing) ? existing : [];
  // Zweiter Blick, jetzt im selben Zug wie das Schreiben (zwischen `readAll`
  // und `setItem` liegt kein `await`, also kann nichts dazwischenkommen). Der
  // erste Blick liegt VOR dem `await` auf den Medien-Speicher — dort kann ein
  // parallel laufender Empfang die Nachricht inzwischen abgelegt haben.
  if (containsMessage(msgs, stored)) return true;
  msgs.push(stored);
  const capped = msgs.slice(-SPACE_CHAT_HISTORY_KEEP);
  all[channelId] = capped;
  if (writeLocal(SPACE_CHATS_KEY, JSON.stringify(all))) {
    dispatchSpaceChatsChanged(channelId);
    return true;
  }
  // Kontingent voll — stufenweise kürzen, siehe unten.

  // Lieber die ältesten Nachrichten des Kanals verlieren als den ganzen
  // Verlauf einfrieren: ohne das Kürzen käme ab jetzt KEINE Nachricht mehr in
  // den Speicher, auch keine kleine.
  if (writeLargestFittingChannel(all, channelId, capped) > 0) {
    // Gemerkt statt eingeblendet — angezeigt wird der Zustand über dem Kanal,
    // in dem er gilt, und er bleibt dort stehen (`chat-storage-state.ts`).
    noteChatStorageTrimmed(channelId);
    dispatchSpaceChatsChanged(channelId);
    return true;
  }

  // Nicht einmal die jüngste Nachricht allein passt — sie geht beim Schließen
  // der App verloren. Melden statt verstecken; die Wiederholung dämpft der
  // Flut-Schutz im Toast-Store, solange die Meldung noch steht.
  console.warn("[space-chat] saving message failed — history not persisted", {
    channelId, msgId: msg.id,
  });
  noteChatStorageUnsaved(channelId);
  return false;
}

/**
 * 870: Hängt einer schon gespeicherten Nachricht den Medien-Verweis an — der
 * Abschluss einer gestückelten Übertragung. Bis dahin steht die Nachricht mit
 * Name, Größe und Abdruck im Verlauf, aber ohne Bytes; jetzt zeigt sie auf das
 * Medium im Medien-Speicher und die Blase rendert wie jede andere.
 *
 * Gesucht wird über die `id` — hier zulässig, anders als beim Replay-Riegel:
 * das ist der EIGENE Verlauf, nichts von draußen. Der Aufrufer hat die Bytes
 * vorher gegen den signatur-gedeckten Abdruck geprüft.
 *
 * `false` heißt: die Nachricht steht nicht (mehr) im Verlauf — dann gibt es
 * nichts anzuhängen, und der Aufrufer räumt das Medium wieder weg.
 */
export function attachSpaceChatMedia(channelId: string, msgId: string, mediaId: string): boolean {
  const all = readAllForWrite();
  if (!all) return false;
  const msgs = all[channelId];
  if (!Array.isArray(msgs)) return false;
  const idx = msgs.findIndex(m => m.id === msgId);
  if (idx < 0) return false;
  msgs[idx] = { ...msgs[idx], mediaId };
  if (!writeLocal(SPACE_CHATS_KEY, JSON.stringify(all))) return false;
  dispatchSpaceChatsChanged(channelId);
  return true;
}

/** Eine Nachricht aus dem Verlauf des Kanals — für den Ausliefer-Weg (870). */
export function findSpaceChatMessage(channelId: string, msgId: string): SpaceChatMessage | null {
  return loadSpaceChatMessages(channelId).find(m => m.id === msgId) ?? null;
}

export function dispatchSpaceChatsChanged(channelId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(SPACE_CHATS_CHANGED_EVENT, { detail: { channelId } }),
  );
}

export function subscribeSpaceChatsChanged(
  handler: (channelId: string | null) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = (e: Event) => {
    const detail = (e as CustomEvent<{ channelId?: string }>).detail;
    handler(detail?.channelId ?? null);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === SPACE_CHATS_KEY || e.key === null) handler(null);
  };
  window.addEventListener(SPACE_CHATS_CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SPACE_CHATS_CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

// ── 1175a: Nachrichten-Signatur (ECDSA-P-256) ────────────────────────────────

/**
 * Kanonische Inhalts-Repräsentation, über die `contentHash` gebildet wird.
 * Bewusst flach + null-stabil — gleiche Reihenfolge auf Sender- und
 * Empfängerseite ist die einzige Anforderung an die Verifikations-Sicherheit.
 *
 * Deckt dieselben Klartext-Felder ab wie `extractPayload` (`EncryptedPayload`):
 * so sind `mentions` + related-task auch in unverschlüsselten Channels von der
 * ECDSA-Signatur gedeckt, nicht nur in verschlüsselten durch das AES-GCM-Tag.
 * Manipuliert das Relay/ein Peer eines dieser Felder (anhängen, ändern,
 * entfernen), weicht der Empfänger-`contentHash` ab → `verifySpaceChatMessage`
 * meldet `invalid`. Wer hier ein Feld ergänzt, ergänzt parallel `extractPayload`.
 *
 * Die Felder unterhalb der fünf festen werden nur angehängt, wenn gesetzt — so
 * bleibt der Hash einer Nachricht ohne mentions/related-task/Datei-Abdruck
 * bit-identisch zur Alt-Form (5 Felder). Bestands-Signaturen ohne diese Felder
 * verifizieren dadurch unverändert weiter.
 *
 * 870 — `fileHash`/`fileSize`: bei einer GROSSEN Datei sind die Bytes nicht
 * mehr hier drin (`fileData` bleibt ""), sie reisen gestückelt hinterher. Dann
 * MUSS die Signatur den Abdruck decken, sonst deckt sie von der Datei gar
 * nichts mehr: der Empfänger nähme Bytes an, die irgendwer geschickt hat, und
 * hätte nichts, woran er sie prüfen könnte. Der Abdruck macht aus der offenen
 * Verteilung („jeder darf ausliefern") eine sichere.
 */
function canonicalContentV1(msg: SpaceChatMessage): string {
  return JSON.stringify(canonicalContentFields(msg));
}

function canonicalContentFields(msg: SpaceChatMessage): Record<string, unknown> {
  const content: Record<string, unknown> = {
    text: msg.text ?? "",
    type: msg.type ?? "text",
    fileData: msg.fileData ?? "",
    fileName: msg.fileName ?? "",
    fileMime: msg.fileMime ?? "",
  };
  if (msg.mentions && msg.mentions.length > 0) content.mentions = msg.mentions;
  if (msg.relatedTaskId) content.relatedTaskId = msg.relatedTaskId;
  if (msg.relatedTaskTitle) content.relatedTaskTitle = msg.relatedTaskTitle;
  if (msg.fileHash) {
    content.fileHash = msg.fileHash;
    content.fileSize = msg.fileSize ?? 0;
  }
  return content;
}

/** 2957 D1: Version tag inside the v2 canonical form (`sig2`). */
export const SPACE_CHAT_SIG_VERSION = 2 as const;

/**
 * 2957g: messages written from this moment on must carry `sig2`. Every client
 * signs it since 2957d (06.10.2026); the live app has carried it since
 * 17.10.2026 (buildCommit 12b162f1).
 */
export const SPACE_CHAT_SIG2_REQUIRED_FROM = Date.parse("2026-10-20T00:00:00.000Z");

/**
 * 2957 D1: The v2 canonical form — the v1 fields plus `authorName` and the
 * version itself. Until v1 the displayed author name was not under the
 * signature: a relaying peer could rename a signed message at will. The `v`
 * field keeps the two forms apart, so no v2 hash can ever equal a v1 hash.
 */
function canonicalContentV2(msg: SpaceChatMessage): string {
  return JSON.stringify({
    v: SPACE_CHAT_SIG_VERSION,
    ...canonicalContentFields(msg),
    authorName: msg.authorName ?? "",
  });
}


async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  let hex = "";
  for (let i = 0; i < hash.length; i++) hex += hash[i].toString(16).padStart(2, "0");
  return hex;
}

function signaturePayload(args: {
  senderDeviceId: string;
  channelId: string;
  timestamp: string;
  contentHash: string;
}): string {
  return JSON.stringify({
    senderDeviceId: args.senderDeviceId,
    channelId: args.channelId,
    timestamp: args.timestamp,
    contentHash: args.contentHash,
  });
}

/**
 * Signiert eine Raum-Channel-Nachricht und gibt eine neue Message-Kopie mit
 * `sig` + `senderPublicKeyJwk` zurück. Bei WebAuthn-Identitäten (kein
 * Software-Private-Key, kein Android-Keystore) bleibt die Nachricht
 * unsigniert — UV-pro-Nachricht wäre UX-Killer.
 */
export async function signSpaceChatMessage(
  msg: SpaceChatMessage,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
): Promise<SpaceChatMessage> {
  if (signingKey.keyType === "webauthn") return msg;
  const payloadFor = async (canonical: string) => signaturePayload({
    senderDeviceId: msg.authorId,
    channelId: msg.channelId,
    timestamp: msg.timestamp,
    contentHash: await sha256Hex(canonical),
  });
  const sig = await signData(signingKey, await payloadFor(canonicalContentV1(msg)));
  // 2957 D1: the second signature also covers `authorName`.
  const sig2 = await signData(signingKey, await payloadFor(canonicalContentV2(msg)));
  return { ...msg, sig, sig2, senderPublicKeyJwk: publicKeyJwk };
}

/**
 * Verifiziert eine signierte Raum-Channel-Nachricht. Drei Stufen:
 *  1. Public-Key ist mitgeschickt und ergibt via SHA-256 die `authorId`
 *     (sonst lügt der Absender über seine Identität).
 *  2. ECDSA-Signatur passt zu `{senderDeviceId, channelId, timestamp,
 *     contentHash}` mit dem mitgelieferten Public-Key.
 *  3. Nachricht ohne `sig` → `unsigned` (Backward-Compat, Bestands- und
 *     WebAuthn-Nachrichten).
 */
export type SpaceChatVerifyResult = "valid" | "invalid" | "unsigned";

export async function verifySpaceChatMessage(msg: SpaceChatMessage): Promise<SpaceChatVerifyResult> {
  if (!msg.sig || !msg.senderPublicKeyJwk) return "unsigned";
  try {
    // 1949: the canonical answer — a raw comparison of the derived string would
    // read a mere format difference in the author id as a forged signature.
    if (!(await isKeySelfCertifying(msg.authorId, msg.senderPublicKeyJwk))) return "invalid";
    const payloadFor = async (canonical: string) => signaturePayload({
      senderDeviceId: msg.authorId,
      channelId: msg.channelId,
      timestamp: msg.timestamp,
      contentHash: await sha256Hex(canonical),
    });
    if (!(await verifyData(msg.senderPublicKeyJwk, msg.sig, await payloadFor(canonicalContentV1(msg))))) return "invalid";
    // 2957 D1: a present second signature must hold over the v2 form, so a
    // changed `authorName` fails. 2957g: without it only a message written
    // before {@link SPACE_CHAT_SIG2_REQUIRED_FROM} passes (stored history and
    // backfill from old clients). The time is under `sig`, so stripping `sig2`
    // from a newer message cannot pass it off as an old one.
    if (msg.sig2 === undefined) {
      const at = Date.parse(msg.timestamp);
      if (!Number.isFinite(at) || at >= SPACE_CHAT_SIG2_REQUIRED_FROM) return "invalid";
    } else {
      if (typeof msg.sig2 !== "string") return "invalid";
      if (!(await verifyData(msg.senderPublicKeyJwk, msg.sig2, await payloadFor(canonicalContentV2(msg))))) return "invalid";
    }
    return "valid";
  } catch {
    return "invalid";
  }
}

/** True wenn die Nachricht ohne `sig` ankam (Bestands- oder WebAuthn-Absender). */
export function isUnsignedMessage(msg: SpaceChatMessage): boolean {
  return !msg.sig || !msg.senderPublicKeyJwk;
}

// ── 1175c: Sender-Keys-Verschluesselung ─────────────────────────────────────

/**
 * Klartext-Felder, die unter dem Sender-Key in `enc.ct` gekapselt werden. Wenn
 * du hier ein Feld ergaenzt, ergaenze parallel `stripPlaintextContent` und
 * `applyDecryptedContent`, damit Wire- und Plaintext-Form synchron bleiben.
 */
interface EncryptedPayload {
  text: string;
  /** Absender-Klarname — mitversiegelt, damit der Relay keine Klarnamen sieht. */
  authorName?: string;
  type?: SpaceChatMessage["type"];
  fileData?: string;
  fileName?: string;
  fileMime?: string;
  /** 870: Abdruck + Größe der gestückelt reisenden Datei — nie im Klartext. */
  fileHash?: string;
  fileSize?: number;
  mentions?: string[];
  relatedTaskId?: string;
  relatedTaskTitle?: string;
}

function extractPayload(msg: SpaceChatMessage): EncryptedPayload {
  return {
    text: msg.text ?? "",
    authorName: msg.authorName,
    type: msg.type,
    fileData: msg.fileData,
    fileName: msg.fileName,
    fileMime: msg.fileMime,
    fileHash: msg.fileHash,
    fileSize: msg.fileSize,
    mentions: msg.mentions,
    relatedTaskId: msg.relatedTaskId,
    relatedTaskTitle: msg.relatedTaskTitle,
  };
}

/**
 * Die Wire-Huelle: die EINZIGEN Felder, die eine Haus-Chat-Nachricht ueber den
 * Relay tragen darf. Eine Liste fuer beide Richtungen — ausgehend baut
 * `toWireForm` die Wire-Form daraus, eingehend nimmt `acceptIncomingWire` nur
 * sie an. Zwei getrennte Listen waeren zwei Wahrheiten, die auseinanderlaufen.
 *
 * Klartext bleibt im Wire nur, was der Transport wirklich braucht:
 *   * `channelId` — WS-Raum-Routing
 *   * `authorId`  — Sender-Key-Lookup beim Entschluesseln (+ Signatur-Bindung)
 *   * `id`        — Gossip-/SeenSet-Dedup
 *   * `timestamp` — Backfill-Abgleich; der Relay sieht die Sende-Zeit ohnehin live
 *   * `sig`/`senderPublicKeyJwk` — Authentizitaet (Public-Key ist kein Geheimnis)
 *   * `enc`/`mls` — der Ciphertext selbst
 *   * `text`/`authorName` — reisen mit, aber GELEERT (`stripPlaintextContent`):
 *     unser eigener Sendepfad setzt sie, also muss die Liste sie zulassen.
 *     `authorName` zusaetzlich, weil Bestands-Ciphertexte den Klarnamen noch im
 *     Wire tragen (Fallback in `applyDecryptedContent`).
 *
 * Alles andere — Nachrichten-Typ, Datei-Felder, Mentions, related-task — reist
 * im Ciphertext. Rein lokale Felder (`mediaId`) reisen gar nicht.
 *
 * BEWUSSTE FOLGE fuer Bestands-KLARTEXT-Nachrichten: ein Alt-Client von vor dem
 * fail-closed-Umbau schickte Inhalte unverschluesselt im Wire. Deren `type`/
 * `fileData`/`fileName`/`fileMime`/`mentions`/related-task stehen nicht auf der
 * Liste und fallen weg. Reiner Text kommt weiter an (`canonicalContent` setzt
 * `type ?? "text"` und die Datei-Felder auf `""` — der contentHash trifft
 * denselben Wert); eine Klartext-DATEI-Nachricht faellt dagegen durch die
 * Signatur-Pruefung und wird verworfen.
 *
 * NICHT ZURUECKBAUEN — das Verwerfen ist gewollt, kein Kollateralschaden. Der
 * naheliegende "Fix" waere, die Felder eingehend doch zuzulassen (zwei Listen:
 * schmal ausgehend, weit eingehend). Er waere falsch: eine solche Nachricht ist
 * eine, deren Inhalt der RELAY IM KLARTEXT GESEHEN hat — ein Bruch der eisernen
 * Regel (der Server sieht nie lesbaren Inhalt). Code zu bauen, damit genau die
 * sicher ankommt, konservierte den Bruch. Wir wollen sie nicht. Sicherheitsnetz
 * ist die Regel selbst: der Server speichert nichts, es liegt also nirgends eine
 * Halde alter Klartext-Nachrichten, die spaeter hereinbricht — es braeuchte
 * einen seit Wochen durchgehend verbundenen Uralt-Client, und auch bei dem waere
 * Verwerfen die richtige Antwort.
 *
 * WARUM EINGEHEND EINE ALLOWLIST und keine Vorwaerts-Vertraeglichkeit: ein
 * UNBEKANNTES Feld ist nie signatur-gedeckt — `canonicalContent` kennt es nicht,
 * es aendert den contentHash also nicht, und genau darauf beruht der Angriff,
 * gegen den die Liste steht (unten). Ein Feld, das jeder Weiterleiter frei
 * erfinden oder aendern kann, taugt ohnehin nicht als Transportweg fuer neue
 * Inhalts-Features: die Gegenseite duerfte ihm nicht glauben. Neue Inhalts-
 * Felder gehoeren in den Ciphertext (`EncryptedPayload`) — dort deckt die
 * Signatur sie, und dort lesen `extractPayload`/`applyDecryptedContent` Feld
 * fuer Feld. Ein neues WIRE-Feld heisst: diese Liste um eine Zeile ergaenzen.
 * Das ist der richtige Preis dafuer, dass ein Feld transport-kritisch ist.
 */
const WIRE_FIELDS = [
  "id",
  "channelId",
  "authorId",
  "timestamp",
  "text",
  "authorName",
  "sig",
  "sig2",
  "senderPublicKeyJwk",
  "enc",
  "mls",
] as const satisfies readonly (keyof SpaceChatMessage)[];

/** Nimmt aus einer Nachricht genau die Wire-Felder — nichts sonst. */
function toWireForm(msg: SpaceChatMessage): SpaceChatMessage {
  const wire: Partial<SpaceChatMessage> = {};
  for (const field of WIRE_FIELDS) {
    if (msg[field] !== undefined) (wire as Record<string, unknown>)[field] = msg[field];
  }
  return wire as SpaceChatMessage;
}

/**
 * Was von einer Nachricht im VERLAUF landet (localStorage): alles ausser den
 * Medien-Bytes. Die reisen versiegelt (`enc.ct`/`mls.msg`), werden beim
 * Entschluesseln zu `fileData` — und `saveSpaceChatMessage` schiebt sie ueber
 * `externalizeMedia` in den Medien-Speicher (IndexedDB), bevor der Rest in den
 * localStorage geht. Sie zaehlen darum nicht gegen das Verlaufs-Budget.
 *
 * Genau diese Trennung macht die Grenze unten ueberhaupt erst moeglich: eine
 * einzige Grenze auf die GANZE Nachricht muesste ~89 MB zulassen (eine 50-MB-
 * Datei, die die Warnung passiert, blaeht sich ueber Data-URL + Base64 des
 * Ciphertexts um Faktor ~16/9 auf) — und 89 MB `authorName` sprengten den
 * ~5-MB-Verlaufsspeicher trotzdem um das 18-fache. Was hier gemessen wird,
 * haengt dagegen nicht an der Dateigroesse: jede legitime Datei-Nachricht geht
 * durch, egal wie gross, weil ihre Bytes gar nicht mitgezaehlt werden.
 */
function storedChars(msg: SpaceChatMessage): number {
  const { enc, mls, fileData: _fileData, ...rest } = msg;
  let chars = JSON.stringify(rest).length;
  // `enc`/`mls` zaehlen MIT — bis auf den versiegelten Block selbst. Sonst waere
  // ein 5-MB-`iv` neben einem harmlosen `ct` ein Loch: von draussen ist jedes
  // Feld dieser Objekte frei setzbar, und was hier nicht gezaehlt wird, landet
  // ungebremst im Verlauf. Ist der Block ausnahmsweise KEIN String, wird er nie
  // zu `fileData` — dann zaehlt auch er mit.
  if (enc) chars += JSON.stringify(withoutSealedBlock(enc, "ct")).length;
  if (mls) chars += JSON.stringify(withoutSealedBlock(mls, "msg")).length;
  return chars;
}

/** Ersetzt den versiegelten Block durch "" — Kopie bleibt flach, nichts Grosses wird dupliziert. */
function withoutSealedBlock<T extends object>(part: T, key: keyof T): object {
  return typeof part[key] === "string" ? { ...part, [key]: "" } : part;
}

/**
 * Der versiegelte Block — die einzige Stelle, an der eine Nachricht gross sein
 * darf. Gemessen wird ueber `.length`, ohne Kopie: `JSON.stringify` auf einen
 * 89-MB-Ciphertext legte ihn nur zum Zaehlen ein zweites Mal in den Speicher.
 */
function sealedChars(msg: SpaceChatMessage): number {
  const ct = msg.enc?.ct;
  const mlsMsg = msg.mls?.msg;
  return (
    (typeof ct === "string" ? ct.length : 0) +
    (typeof mlsMsg === "string" ? mlsMsg.length : 0)
  );
}

/**
 * Budget fuer alles ausser den Medien-Bytes. Eine echte Nachricht bleibt weit
 * darunter: Ids, Zeitstempel, Signatur (~88 Zeichen) und Public-Key machen
 * zusammen ~1 KB, Text und Dateiname sind Handy-Tastatur-Groessen. 64 KB ist
 * grosszuegiger Puffer nach oben.
 *
 * Eine Grenze PRO NACHRICHT, keine Summe: der Verlauf haelt 500 pro Kanal,
 * 500 x 64 KB laegen ueber dem ~5-MB-Speicher. Die Summe zu decken ist eine
 * andere Frage (Verhalten am vollen Speicher) — hier geht es darum, dass eine
 * EINZELNE Nachricht von draussen den Speicher nicht in einem Zug sprengt.
 */
const MAX_STORED_CHARS = 64 * 1024;

/**
 * Decke fuer den versiegelten Teil. Der Sendepfad erzeugt bis ~89 MB (50-MB-
 * Datei, Warnschwelle in `handleFileSelect`); der Relay reicht ohnehin nichts
 * ueber seine 100-MiB-Frame-Decke durch. 90 MB laesst also jede Datei durch,
 * die der Sendepfad ueberhaupt zustellen kann, und wir verlassen uns dabei
 * nicht auf den Relay — der ist ein blinder Bote, kein Waechter.
 */
const MAX_SEALED_CHARS = 90 * 1024 * 1024;

/** Passt die Nachricht ins Verlaufs-Budget? Nach dem Entschluesseln zu pruefen. */
export function fitsStoredBudget(msg: SpaceChatMessage): boolean {
  return storedChars(msg) <= MAX_STORED_CHARS;
}

/**
 * Nimmt eine Nachricht von DRAUSSEN an — oder verwirft sie (`null`). Die
 * Eingangstuer des Empfangs-Pfads; jeder der vier Wege (direkt, Gossip,
 * Backfill, Warte-Puffer-Retry) geht hier durch, und zwar VOR Entschluesseln,
 * Signatur-Pruefung, Puffern und Speichern.
 *
 * Drei Dinge, die verschiedene Loecher decken — eins allein waere ein Teil-Fix:
 *
 *  1. **Allowlist** (`toWireForm`): jedes unbekannte Feld faellt weg. Ohne sie
 *     ueberlebt es bis in `saveSpaceChatMessage` und damit in den localStorage.
 *     Ein Peer haengt an eine FREMDE, gueltig signierte Nachricht ein Feld
 *     `junk: "<5 MB>"` und flutet sie per Gossip weiter: die Signatur bleibt
 *     gueltig (`canonicalContent` deckt nur die bekannten Inhalts-Felder, ein
 *     unbekanntes Feld aendert den `contentHash` nicht), und die Schreibrecht-
 *     Pruefung greift auf `authorId` — also den ORIGINAL-Autor, nicht den
 *     Weiterleiter. Ein Nur-Lese-Gast kann damit fluten.
 *  2. **Groessen-Grenze**: die Allowlist faengt nur UNBEKANNTE Felder. Ein 5-MB-
 *     `authorName` ist ein bekanntes Feld und liefe glatt durch — und er ist
 *     nicht signatur-gedeckt (`canonicalContent` kennt ihn nicht), ein Peer kann
 *     ihn also frei setzen. Dasselbe fuer `sig` und, bei unsignierten Bestands-
 *     Nachrichten, `text`. Gleiche Quota-Bombe, nur mit erlaubtem Feldnamen.
 *     (2957 D1: `sig2` covers `authorName` — the size bound still matters for
 *     messages without it.)
 *  3. **Kanal-Bindung**: `channelId` der Nachricht MUSS der Kanal sein, in den
 *     sie aufgenommen wird — also der, aus dessen WS-Raum der Frame kam. Ohne
 *     diese Bindung entscheidet allein der Absender, in welchen Verlauf seine
 *     Nachricht geht: der Empfangspfad speicherte unter dem Kanal des WS-Raums,
 *     pruefte aber nirgends, ob `msg.channelId` derselbe ist. Ein Leser des
 *     Kanals Y konnte damit eine echte, in Y gueltig signierte Nachricht in den
 *     WS-Raum von X werfen; bei jedem, der in BEIDEN Kanaelen ist, lief sie glatt
 *     durch (Key-Lookup und Signatur nutzen `msg.channelId` = Y, beide passen)
 *     und stand danach im Verlauf von X. Fail-closed wie ausgehend in
 *     `buildBackfillWire` — dieselbe Regel, dieselbe Begruendung, nur die andere
 *     Richtung: die Invariante wird durchgesetzt, nicht vorausgesetzt.
 *
 * Eine ueberschrittene Nachricht wird VERWORFEN, nicht gekuerzt: kuerzen hiesse,
 * eine Nachricht anzuzeigen, die so nie jemand geschrieben hat.
 *
 * @param channelId Der Kanal, in den aufgenommen wird (Kanal des WS-Raums, aus
 *   dem der Frame kam). Pflicht-Parameter, damit die Bindung nicht vergessen
 *   werden kann: jeder Aufrufer muss sagen, wohin die Nachricht gehoert.
 */
export function acceptIncomingWire(raw: unknown, channelId: string): SpaceChatMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const wire = toWireForm(raw as SpaceChatMessage);
  // Ohne Id ist es keine Nachricht: der SeenSet-Dedup und der Warte-Puffer
  // haengen daran. Faellt sonst erst spaeter und umwegig durch (leere Rollen →
  // kein Schreibrecht) — die Tuer soll ehrlich sein und nur Brauchbares liefern.
  if (typeof wire.id !== "string") return null;
  // Kanal-Bindung (Punkt 3 oben): vor den Groessen-Pruefungen, weil sie nur ein
  // String-Vergleich ist — kein Krypto, kein Speicher, keine Kopie. Ein leerer
  // oder fehlender Wert auf EINER der beiden Seiten ist eine Abweichung wie jede
  // andere und wird verworfen (ohne bekannten Ziel-Kanal gibt es keine Bindung,
  // die halten koennte). Kein Zustell-Verlust: der Sende-Pfad setzt `channelId`
  // immer auf den offenen Kanal, der Backfill laesst Abweichendes schon
  // ausgehend aus — und eine verschluesselte Nachricht ohne `channelId` waere
  // ohnehin unzustellbar, weil der Sender-Key-Lookup ueber genau dieses Feld
  // laeuft (`decryptSpaceChatMessage`) und ins Leere griffe.
  if (!channelId || wire.channelId !== channelId) return null;
  // 2957 D1: the second signature is a string or absent.
  if (wire.sig2 !== undefined && typeof wire.sig2 !== "string") return null;
  if (sealedChars(wire) > MAX_SEALED_CHARS) return null;
  if (!fitsStoredBudget(wire)) return null;
  return wire;
}

/**
 * Die ausgehende Wire-Form: nur die Wire-Felder, und `text`/`authorName`
 * geleert — beide reisen im Ciphertext.
 */
function stripPlaintextContent(msg: SpaceChatMessage): SpaceChatMessage {
  return { ...toWireForm(msg), text: "", authorName: NO_NAME };
}

/**
 * A decrypted payload whose fields do not have the shape our own send path
 * writes. Thrown by `applyDecryptedContent`; the decrypt paths turn it into
 * `failed` — the message is dropped, never stored.
 */
export class SpaceChatPayloadInvalidError extends Error {
  constructor(reason: string) {
    super(`invalid decrypted space-chat payload: ${reason}`);
    this.name = "SpaceChatPayloadInvalidError";
  }
}

/**
 * Bounds of the decrypted fields. The ciphertext comes from the author, and a
 * modified client can seal anything under its own sender key and sign it — the
 * signature proves WHO wrote it, not that it is well-formed. Every field is
 * checked for type and size before it reaches the history and the render.
 * The numbers are far above anything the send path produces; the text (and the
 * whole stored message) is bounded by `fitsStoredBudget`.
 */
const PAYLOAD_SHORT_MAX = 1024;
const PAYLOAD_MENTIONS_MAX = 500;
const PAYLOAD_TYPES: readonly NonNullable<SpaceChatMessage["type"]>[] = ["text", "image", "audio", "file"];

function optString(value: unknown, max: number, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new SpaceChatPayloadInvalidError(`${field} is not a string`);
  if (value.length > max) throw new SpaceChatPayloadInvalidError(`${field} too long`);
  return value;
}

/**
 * Checks a decrypted payload field by field. Values are only REJECTED, never
 * coerced: a coerced field changes the content hash, and the signature check
 * after decryption would then judge a message nobody wrote.
 */
function validatePayload(raw: unknown): EncryptedPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new SpaceChatPayloadInvalidError("payload is not an object");
  }
  const p = raw as Record<string, unknown>;
  const type = p.type;
  if (type !== undefined && type !== null && !PAYLOAD_TYPES.includes(type as NonNullable<SpaceChatMessage["type"]>)) {
    throw new SpaceChatPayloadInvalidError("unknown type");
  }
  const fileSize = p.fileSize;
  if (fileSize !== undefined && fileSize !== null
    && !(typeof fileSize === "number" && Number.isSafeInteger(fileSize) && fileSize >= 0)) {
    throw new SpaceChatPayloadInvalidError("fileSize is not a byte count");
  }
  let mentions: string[] | undefined;
  if (p.mentions !== undefined && p.mentions !== null) {
    if (!Array.isArray(p.mentions) || p.mentions.length > PAYLOAD_MENTIONS_MAX) {
      throw new SpaceChatPayloadInvalidError("mentions is not a bounded list");
    }
    mentions = p.mentions.map(m => optString(m, PAYLOAD_SHORT_MAX, "mention") ?? "");
  }
  // 256 = the id bound of the file-want frame (`acceptFileWant`): a longer
  // fingerprint could never be asked for.
  const fileHash = optString(p.fileHash, 256, "fileHash");
  // A chunked file without a size cannot be fetched (the chunk count hangs on
  // it); our send path always writes both.
  if (fileHash && typeof fileSize !== "number") {
    throw new SpaceChatPayloadInvalidError("fileHash without fileSize");
  }
  return {
    // Its size is bounded by `fitsStoredBudget` right after decryption.
    text: optString(p.text, Number.MAX_SAFE_INTEGER, "text") ?? "",
    authorName: optString(p.authorName, PAYLOAD_SHORT_MAX, "authorName"),
    type: (type ?? undefined) as SpaceChatMessage["type"],
    // The sealed bytes are bounded by the sealed-block cap at the door.
    fileData: optString(p.fileData, Number.MAX_SAFE_INTEGER, "fileData"),
    fileName: optString(p.fileName, PAYLOAD_SHORT_MAX, "fileName"),
    fileMime: optString(p.fileMime, PAYLOAD_SHORT_MAX, "fileMime"),
    fileHash,
    fileSize: typeof fileSize === "number" ? fileSize : undefined,
    mentions,
    relatedTaskId: optString(p.relatedTaskId, PAYLOAD_SHORT_MAX, "relatedTaskId"),
    relatedTaskTitle: optString(p.relatedTaskTitle, PAYLOAD_SHORT_MAX, "relatedTaskTitle"),
  };
}

function applyDecryptedContent(msg: SpaceChatMessage, rawPayload: unknown): SpaceChatMessage {
  const payload = validatePayload(rawPayload);
  return {
    ...msg,
    text: payload.text ?? "",
    // Bestands-Ciphertexte tragen den Klarnamen noch im Wire — Fallback.
    authorName: wireName(payload.authorName ?? msg.authorName),
    type: payload.type ?? msg.type,
    fileData: payload.fileData,
    fileName: payload.fileName,
    fileMime: payload.fileMime,
    fileHash: payload.fileHash,
    fileSize: payload.fileSize,
    mentions: payload.mentions,
    relatedTaskId: payload.relatedTaskId,
    relatedTaskTitle: payload.relatedTaskTitle,
  };
}

/**
 * Fail-closed (664, analog `MlsNoGroupStateError`): Fehlt der eigene
 * Sender-Key fuer den Channel, wirft `encryptSpaceChatMessage` diesen Fehler
 * statt die Nachricht als Klartext zurueckzugeben. Der Aufrufer blockiert das
 * Senden und warnt sichtbar — es geht nie Klartext ueber den Relay.
 */
export class SenderKeyMissingError extends Error {
  constructor(channelId: string) {
    super(`no own sender key for channel ${channelId}`);
    this.name = "SenderKeyMissingError";
  }
}

/**
 * Verschluesselt eine Channel-Nachricht mit einem konkreten Sender-Key
 * (Base64). Liefert die Wire-Form: Plaintext-Inhalte sind in `enc.ct`
 * gekapselt, `text`/`authorName` werden geleert, `type` entfernt. Wird vom
 * Sende-Pfad (eigener Key) und vom Backfill (Key des Original-Autors)
 * gemeinsam genutzt.
 */
export async function encryptSpaceChatMessageWithKey(
  msg: SpaceChatMessage,
  keyBase64: string,
): Promise<SpaceChatMessage> {
  const payload = extractPayload(msg);
  const { iv, ct } = await encryptWithSenderKey(keyBase64, JSON.stringify(payload));
  const stripped = stripPlaintextContent(msg);
  return { ...stripped, enc: { algo: "aes-gcm-v1", iv, ct } };
}

/**
 * Verschluesselt eine Channel-Nachricht mit dem eigenen Sender-Key fuer den
 * Channel. Fail-closed (664): ohne eigenen Sender-Key wird
 * `SenderKeyMissingError` geworfen — kein Klartext-Rueckfall mehr.
 */
export async function encryptSpaceChatMessage(
  msg: SpaceChatMessage,
): Promise<SpaceChatMessage> {
  const own = loadOwnSenderKey(msg.channelId);
  if (!own) throw new SenderKeyMissingError(msg.channelId);
  return encryptSpaceChatMessageWithKey(msg, own.keyBase64);
}

/**
 * Die Wire-Form einer NACHGELIEFERTEN Nachricht (Backfill). `null` heisst:
 * auslassen — nie Klartext, nie etwas, das der Empfaenger sicher verwirft.
 *
 * Der Unterschied zum Live-Sendepfad ist die Quelle. Der baut die Wire-Form aus
 * der Nachricht, wie sie geschrieben wurde; der Backfill baut sie aus der
 * GESPEICHERTEN Form — und die traegt ihre Medien-Bytes nicht mehr, weil
 * `saveSpaceChatMessage` sie ueber `externalizeMedia` in den Medien-Speicher
 * ausgelagert hat. Geblieben ist `mediaId`.
 *
 * Darum holt `inlineMediaForWire` sie zuerst zurueck. Ohne diesen Schritt geht
 * die Nachricht kaputt raus, und zwar leise: ihre Signatur deckt `fileData`
 * (`canonicalContent` hasht die Bytes mit), der Empfaenger rechnet den
 * contentHash ohne sie ueber `""` und verwirft sie als `invalid`. Ein
 * nachgeliefertes Bild kaeme also nicht etwa ohne Bild an — es kaeme gar nicht
 * an, und ein stiller Verwurf sieht aus wie „war halt nichts da". Nur Medien
 * sind betroffen; reiner Text trifft auf beiden Seiten denselben Wert.
 *
 * Fail-closed wie der Sendepfad: ohne Key des ORIGINAL-Autors wird ausgelassen
 * (der Empfaenger schlaegt den Key ueber `authorId` nach, darum dessen Key und
 * nicht der eigene). MLS-Raeume kapseln als frische Application-Message, deren
 * Gruppen-Key haengt nicht am Autor.
 *
 * Kanal-Bindung: `channelId` (Verlaufs-Kanal, Quelle des Key-Lookups) MUSS
 * `msg.channelId` gleichen — der Empfaenger schlaegt den Sender-Key ueber
 * `msg.channelId` nach (`decryptSpaceChatMessage`), nicht ueber den Kanal, aus
 * dem wir gerade backfillen. Fuer jede regulaer gespeicherte Nachricht ist das
 * erfuellt (Kanal-Invariante, Kopf der Datei). Eine Nachricht, deren `channelId`
 * abweicht, wird ausgelassen: mit dem Key des einen Kanals fuer eine Nachricht
 * des anderen zu versiegeln hiesse, dem Empfaenger etwas zu schicken, das er
 * still verwirft (falscher Key → `missing_key`/`failed`) — fail-closed, kein
 * Leck, aber verlorene Zustellung. Im Normalbetrieb faellt hier nichts heraus.
 *
 * Hier — nicht im Bildschirm — damit der Smoke-Test den echten Pfad prueft und
 * nicht einen Nachbau davon. Genau diese Luecke ist der Grund fuer den Fehler:
 * die Verschluesselung war heil, gefuettert wurde sie falsch.
 */
export async function buildBackfillWire(args: {
  msg: SpaceChatMessage;
  /** Der Kanal, aus dessen Verlauf die Nachricht stammt — Quelle des Key-Lookups. */
  channelId: string;
  /** Eigene Geraete-Id: eigene Nachrichten sind mit dem EIGENEN Sender-Key versiegelt. */
  ownDeviceId?: string;
  /** Gesetzt, wenn der Raum auf MLS gelockt ist. */
  mlsSpaceId?: string;
}): Promise<SpaceChatMessage | null> {
  const { msg, channelId, ownDeviceId, mlsSpaceId } = args;
  try {
    // Kanal-Bindung (siehe Doc oben): der Key-Lookup nutzt `channelId`, Wire und
    // Empfaenger dagegen `msg.channelId`. Passen sie nicht zusammen, wuerde mit
    // dem falschen Key versiegelt und der Empfaenger verwuerfe die Nachricht
    // still — fail-closed auslassen. Greift im Normalbetrieb nie (die
    // Kanal-Invariante haelt sie gleich); faengt nur einen abweichenden
    // Fremd-Kanal-Eintrag ab, bevor er verschluesselt hinausgeht.
    if (msg.channelId !== channelId) return null;
    // 870: Eine GROSSE Datei war nie in der Nachricht — ihr Abdruck (`fileHash`)
    // ist das, was der Autor unterschrieben hat, und `fileData` war schon beim
    // Signieren leer. Hier zurueckzuholen waere also falsch (der Hash braeche);
    // die Bytes holt sich der Empfaenger gestueckelt nach, sobald er die
    // Nachricht hat (`space-chat-files.ts`). Der lokale `mediaId`-Verweis faellt
    // von selbst weg — er steht weder in `WIRE_FIELDS` noch in `EncryptedPayload`.
    //
    // Genau das ist der Punkt, an dem die alte ~50-MB-Grenze faellt: der Backfill
    // traegt nur noch Kopfdaten, egal wie gross die Datei ist.
    const full = msg.fileHash ? msg : await inlineMediaForWire(msg);
    // Sind die Bytes weg (Aufraeum-Lauf), wird ausgelassen: mit falschem Hash zu
    // senden hiesse, dem Empfaenger sicheren Muell zu schicken.
    if (!full) return null;
    if (mlsSpaceId) {
      const { getMlsRegistrationId } = await import("./mls");
      const registrationId = await getMlsRegistrationId(mlsSpaceId);
      return await encryptSpaceChatMessageMls({ msg: full, spaceId: mlsSpaceId, registrationId });
    }
    const keyBase64 = ownDeviceId && full.authorId === ownDeviceId
      ? loadOwnSenderKey(channelId)?.keyBase64
      : loadReceivedSenderKey(full.authorId, channelId)?.keyBase64;
    if (!keyBase64) return null;
    return await encryptSpaceChatMessageWithKey(full, keyBase64);
  } catch {
    return null;
  }
}

// ── 664 + 829: Warte-Puffer fuer noch nicht entschluesselbare Nachrichten ────
//
// Eine verschluesselte Nachricht, deren Sender-Key noch fehlt (`missing_key`),
// wurde frueher endgueltig verworfen. Jetzt wartet die Wire-Form lokal, bis der
// Key-Share des Absenders eintrifft (subscribeSenderKeysChanged) — dann wird
// sie normal verarbeitet.
//
// 829: Zwei Grenzen halten den Puffer klein, damit er den echten Verlauf nie
// gefaehrdet (der hat IMMER Vorrang):
//   * WER hinein darf, entscheidet `admitToPendingDecrypt` VOR dem Parken
//     (SpacesScreen): nur ein schreibberechtigtes Mitglied des Kanals, dessen
//     mitgeschickter Public-Key zur authorId hasht. Ein erfundener Absender oder
//     Nur-Lese-Gast kommt gar nicht erst herein — der billige Weg, den Puffer zu
//     fluten, ist damit zu.
//   * WIE VIEL er haelt, deckelt ein BYTE-Budget ueber ALLE Kanaele zusammen
//     (nicht mehr 200 Stueck PRO Kanal — das multiplizierte sich mit der
//     Kanal-Zahl und war das Loch). Ist es voll, fliegen die AELTESTEN zuerst;
//     nie wird der Verlauf angetastet, um den Puffer zu halten. Ein Eintrag,
//     dessen Key nach Tagen nicht kam, verfaellt (ohne Key nie darstellbar).

const PENDING_DECRYPT_KEY = localKey("aregoland_space_chat_pending_decrypt", {
  stays: "transport",
  why: "Puffer für Nachrichten, deren Sender-Schlüssel noch nicht da ist.",
});

/**
 * 829: Byte-Budget des Warte-Puffers ueber ALLE Kanaele zusammen. Grosszuegig
 * fuer Text-Bursts (der enc-Ciphertext einer Textnachricht ist ~1–2 KB, also
 * Hunderte pufferbar), aber nur ~10 % des ~5-MB-localStorage — der Verlauf
 * behaelt >=90 %. Grosse Medien-Ciphertexte (MB-Bereich) verdraengen sich
 * gegenseitig schnell oder passen gar nicht: der Puffer ueberbrueckt die
 * Sekunden bis Minuten bis zum Key, er ist kein Medien-Archiv (dafuer ist der
 * Backfill da). Anders als beim Verlauf zaehlt hier der Ciphertext MIT — genau
 * seine rohen Bytes waren das Leck (auf dem Puffer-Weg lagert nichts aus).
 */
const PENDING_DECRYPT_MAX_BYTES = 512 * 1024;

/**
 * 829: Verfallsfrist. Der Sender-Key kommt normal in Sekunden bis Minuten; drei
 * Tage decken selbst ein lange offline gebliebenes Absender-Geraet ab. Danach
 * kommt der Key erfahrungsgemaess nicht mehr — der Eintrag ist Muell und fliegt
 * beim naechsten Schreiben ODER im Aufraeum-Lauf (`purgeExpiredPendingDecrypt`)
 * raus. Gemessen am LOKAL gesetzten `_pendingAt`, NICHT an `msg.timestamp`:
 * letzterer ist bei unsignierten Nachrichten frei setzbar (ein Zukunfts-Datum
 * waere nie faellig und wuerde beim „aeltesten raus" auch nie verdraengt).
 */
const PENDING_DECRYPT_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Intern: die gepufferte Nachricht traegt zusaetzlich, WANN sie lokal gepuffert
 * wurde. Reist nie — steht nicht in `WIRE_FIELDS`, `acceptIncomingWire` strippt
 * es beim Retry ab. Optional, weil Bestands-Eintraege (vor 829) es noch nicht
 * tragen; die adoptiert `prunePendingExpired` beim naechsten Schreiben.
 */
type BufferedMessage = SpaceChatMessage & { _pendingAt?: number };

/**
 * Unlike the history, an unreadable buffer is deliberately dropped by the next
 * write: it is a transport buffer for messages whose key has not come yet, and
 * the backfill delivers them again. Entries that are not lists are skipped so a
 * foreign shape cannot break the prune and budget loops.
 */
function readPendingDecrypt(): Record<string, BufferedMessage[]> {
  try {
    const parsed = JSON.parse(readLocal(PENDING_DECRYPT_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, BufferedMessage[]> = {};
    for (const [cid, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) out[cid] = list.filter(m => m && typeof m === "object") as BufferedMessage[];
    }
    return out;
  } catch (err) {
    console.warn("[space-chat] reading pending-decrypt buffer failed — treating as empty", err);
    return {};
  }
}

/** `false` heißt: nicht geschrieben (voller Speicher / Quota) — nicht mehr still. */
function writePendingDecrypt(all: Record<string, BufferedMessage[]>): boolean {
  const ok = writeLocal(PENDING_DECRYPT_KEY, JSON.stringify(all));
  if (!ok) console.warn("[space-chat] writing pending-decrypt buffer failed");
  return ok;
}

export function loadPendingDecrypt(channelId: string): SpaceChatMessage[] {
  return readPendingDecrypt()[channelId] ?? [];
}

/**
 * 829: Zugangs-Pruefung VOR dem Parken — die eigentliche Sperre gegen das
 * Voll-Laufen. Sie braucht nur Wire-Klartext (authorId, Public-Key) plus die
 * lokale Mitglieder-Sicht; NICHTS aus dem Ciphertext, ist also vor dem
 * Entschluesseln zu haben.
 *
 *  1. **Mitgliedschaft** (1262) — der Absender muss im AKTUELL gespeicherten
 *     Stand noch zum Haus dieses Kanals gehoeren. Das ist die groebste und
 *     erste Frage: wer rausgeworfen wurde, kommt an den Rollen nie an.
 *
 *     Sie steht HIER und nicht beim Aufrufer, und sie liest LIVE. Vorher trug
 *     sie der Aufrufer bei: `SpacesScreen` schlug den Absender in seiner
 *     Mitglieder-Liste nach und reichte dessen Rollen herein — nur stammte
 *     diese Liste aus der Closure des Kanal-Oeffnens und frischt sich nicht
 *     auf. Wer rausgeworfen wurde, WAEHREND der Kanal offen war, stand dort
 *     weiter mit seinen alten Rollen drin und schrieb bis zum naechsten
 *     Oeffnen mit. Ein Riegel, den der Aufrufer mitbringen muss, ist beim
 *     naechsten Aufrufer keiner mehr.
 *  2. **Schreibrecht** — der Absender muss ein Mitglied sein, dessen Rolle im
 *     `writeRoles` des Kanals steht (Spiegel von `canWriteChannel`,
 *     spaces-domain; hier ohne dessen UI-lastiges Modul, wie `room-membership`
 *     `memberRoleList` spiegelt). Ein Nur-Lese-Gast oder erfundener Absender
 *     faellt hier.
 *  3. **Key-Bindung** — ist die Nachricht signiert, muss der mitgeschickte
 *     Public-Key via SHA-256 die authorId ergeben (Stufe 1 von
 *     `verifySpaceChatMessage`, self-authenticating). Unsignierte Bestands-/
 *     WebAuthn-Nachrichten tragen keinen Key und passieren diese Stufe.
 *
 * Die VOLLE Signatur (ECDSA ueber den contentHash) ist NICHT vorziehbar — ihr
 * Hash deckt den noch verschluesselten Klartext. Das ist in Ordnung: dagegen
 * steht das Byte-Budget, nicht dieses Gate.
 *
 * WARUM DIESES GATE UND NICHT NUR DER SCHLUESSEL-RIEGEL (1262): Der Riegel in
 * `loadReceivedSenderKey` macht die Nachricht eines Rausgeworfenen UNLESBAR —
 * aber nur, wenn sie verschluesselt ist. Eine Nachricht OHNE `enc` laeuft als
 * `not_encrypted` an ihm vorbei und traegt ihren Klartext offen im Draht; genau
 * die schickt ein umgebauter Client. Beide werden gebraucht: dieses Gate haelt
 * die unverschluesselte Nachricht auf, der Riegel die verschluesselte, und der
 * Riegel haelt auch dann noch, wenn eines Tages ein Empfangsweg an diesem Gate
 * vorbeifuehrt.
 */
export type PendingDecryptAdmission = "admit" | "not-member" | "not-writer" | "key-mismatch";

export async function admitToPendingDecrypt(
  msg: Pick<SpaceChatMessage, "authorId" | "channelId" | "sig" | "senderPublicKeyJwk">,
  authorRoles: readonly string[],
  channel: { writeRoles?: readonly string[] },
): Promise<PendingDecryptAdmission> {
  // `msg.channelId` ist an dieser Stelle keine Absender-Behauptung mehr:
  // `acceptIncomingWire` hat sie vorher gegen den Kanal des WS-Raums gebunden
  // und alles Abweichende verworfen. Ein Kanal, den kein bekanntes Haus fuehrt
  // (`no-space`: Gruppen-Anruf, oder ein Haus, das dieses Geraet gar nicht hat),
  // kennt keine Mitgliedschaft und wird darum von dieser Stufe nicht beurteilt —
  // Begruendung bei `judgeChannelSender`.
  // Abgewiesen wird JEDER, der nicht Mitglied ist — der belegt Entfernte
  // (`removed`) genauso wie der, den dieses Geraet schlicht nicht im Roster hat
  // (`unknown`). Nicht-Wissen ist ein Nein (S10), und es ist auch kein neues
  // Verhalten: ein Absender ohne Roster-Eintrag hatte hier noch nie Rollen und
  // fiel schon immer als `not-writer`. Der Unterschied zwischen den beiden
  // Urteilen zaehlt erst beim WEGWERFEN von Schluesselmaterial (`sender-keys.ts`).
  if (channelSenderIsOutsider(judgeChannelSender(msg.channelId, msg.authorId))) return "not-member";
  const writeRoles = channel.writeRoles ?? [];
  const mayWrite =
    authorRoles.length > 0 &&
    writeRoles.length > 0 &&
    authorRoles.some(r => writeRoles.includes(r));
  if (!mayWrite) return "not-writer";
  if (msg.sig && msg.senderPublicKeyJwk) {
    // 1949: the canonical answer, see `verifySpaceChatMessage`.
    if (!(await isKeySelfCertifying(msg.authorId, msg.senderPublicKeyJwk))) return "key-mismatch";
  }
  return "admit";
}

/** Serialisierte Groesse eines Eintrags — Proxy fuers Byte-Budget. */
function pendingEntryBytes(m: BufferedMessage): number {
  return JSON.stringify(m).length;
}

/**
 * 829: Abgelaufene Eintraege entfernen und Bestands-Eintraege ohne `_pendingAt`
 * adoptieren (ab jetzt laeuft ihre Frist — sonst verfielen Alt-Eintraege nie).
 * Mutiert `all` an Ort und Stelle.
 */
function prunePendingExpired(all: Record<string, BufferedMessage[]>, now: number): void {
  for (const cid of Object.keys(all)) {
    const kept = all[cid].filter(m => {
      if (m._pendingAt == null) { m._pendingAt = now; return true; }
      return m._pendingAt > now - PENDING_DECRYPT_MAX_AGE_MS;
    });
    if (kept.length === 0) delete all[cid];
    else all[cid] = kept;
  }
}

/**
 * 829: Byte-Budget ueber ALLE Kanaele durchsetzen — aelteste (`_pendingAt`)
 * zuerst raus, bis die Summe unter dem Budget liegt. Die gerade eingefuegte
 * Nachricht traegt das groesste `_pendingAt` und faellt damit zuletzt; sie ist
 * garantiert selbst <= Budget (`addPendingDecrypt` weist eine allein zu grosse
 * VOR dem Einfuegen ab), bleibt also erhalten. Mutiert `all`.
 */
function enforcePendingByteBudget(all: Record<string, BufferedMessage[]>): void {
  const refs: { cid: string; idx: number; at: number; bytes: number }[] = [];
  let total = 0;
  for (const cid of Object.keys(all)) {
    all[cid].forEach((m, idx) => {
      const bytes = pendingEntryBytes(m);
      total += bytes;
      refs.push({ cid, idx, at: m._pendingAt ?? 0, bytes });
    });
  }
  if (total <= PENDING_DECRYPT_MAX_BYTES) return;
  refs.sort((a, b) => a.at - b.at); // aelteste zuerst
  const drop = new Set<string>();
  for (const r of refs) {
    if (total <= PENDING_DECRYPT_MAX_BYTES) break;
    drop.add(`${r.cid}#${r.idx}`);
    total -= r.bytes;
  }
  for (const cid of Object.keys(all)) {
    const kept = all[cid].filter((_, idx) => !drop.has(`${cid}#${idx}`));
    if (kept.length === 0) delete all[cid];
    else all[cid] = kept;
  }
}

/**
 * `false` heißt: der Puffer hält die Nachricht NICHT — voller Speicher (Quota),
 * oder sie sprengt das Byte-Budget allein. Einen vollen SPEICHER meldet der
 * Toast (gleiche Ursache wie beim Verlaufs-Speichern); ein Budget-Rauswurf ist
 * kein Fehler und meldet nichts (die Nachricht ist ohne Key ohnehin nicht
 * darstellbar). Der Empfangspfad lässt die Nachricht bei `false` aus dem
 * SeenSet, damit ein Gossip-Re-Flood oder Backfill sie erneut anliefern darf;
 * nach App-Neustart holt der Backfill sie ohnehin (das SeenSet hydriert nur aus
 * dem gespeicherten Verlauf).
 */
export function addPendingDecrypt(channelId: string, msg: SpaceChatMessage): boolean {
  const now = Date.now();
  const all = readPendingDecrypt();
  prunePendingExpired(all, now);
  const candidate: BufferedMessage = { ...msg, _pendingAt: now };
  // Sprengt die NEUE Nachricht das Budget allein (grosser Ciphertext), gar nicht
  // erst einfuegen: sie ist ohne Key ohnehin nicht darstellbar, und sie darf die
  // bereits wartenden Eintraege NICHT verdraengen (sonst raeumte ein einziger
  // grosser Ciphertext den ganzen Puffer leer). Kein Quota-Fehler → kein Toast.
  if (pendingEntryBytes(candidate) > PENDING_DECRYPT_MAX_BYTES) return false;
  const list = (all[channelId] ?? []).filter(m => m.id !== msg.id);
  list.push(candidate);
  all[channelId] = list;
  enforcePendingByteBudget(all);
  // candidate ist <= Budget und die juengste — enforce laesst sie stehen; der
  // Guard faengt nur den seltenen Migrations-Gleichstand ab (Bestand ohne
  // `_pendingAt`, im selben ms adoptiert).
  const held = (all[channelId] ?? []).some(m => m.id === msg.id);
  if (!writePendingDecrypt(all)) {
    noteChatStorageUnsaved(channelId);
    return false;
  }
  return held;
}

/**
 * 829: Aufraeum-Lauf — abgelaufene Puffer-Eintraege entfernen, auch wenn
 * laengere Zeit keine neue Nachricht mehr kam (dann liefe `addPendingDecrypt`
 * nie). Laeuft im selben Zug wie das Medien-Aufraeumen (`cloud-backup-sources`).
 * Schreibt nur, wenn sich wirklich etwas geaendert hat.
 */
export function purgeExpiredPendingDecrypt(): void {
  const all = readPendingDecrypt();
  const before = JSON.stringify(all);
  prunePendingExpired(all, Date.now());
  if (JSON.stringify(all) !== before) writePendingDecrypt(all);
}

/**
 * Entfernt Eintraege und liefert die Anzahl tatsaechlich entfernter. Der
 * Rueckgabewert ist das Claim-Token gegen ueberlappende Retry-Laeufe: zwei
 * parallele Laeufe mit demselben Snapshot verarbeiten eine Nachricht nur,
 * wenn IHR remove sie wirklich entfernt hat (0 = ein anderer Lauf war
 * schneller — nicht erneut verarbeiten, sonst Doppel im Verlauf).
 */
export function removePendingDecrypt(channelId: string, ids: string[]): number {
  const idSet = new Set(ids);
  const all = readPendingDecrypt();
  const before = (all[channelId] ?? []).length;
  const remaining = (all[channelId] ?? []).filter(m => !idSet.has(m.id));
  if (remaining.length === 0) delete all[channelId];
  else all[channelId] = remaining;
  // Rueckgabe hier bewusst nicht ausgewertet: beim Entfernen SCHRUMPFT der
  // Blob, ein Quota-Fehler ist ein Wachs-Problem — geloggt wird er trotzdem.
  writePendingDecrypt(all);
  return before - remaining.length;
}

export type SpaceChatDecryptResult = "decrypted" | "not_encrypted" | "missing_key" | "failed";

/**
 * Entschluesselt eine empfangene Channel-Nachricht. Schlaegt nur dann fehl,
 * wenn der Sender-Key des Absenders unbekannt ist (`missing_key` — Empfaenger
 * hatte noch keinen Share von diesem Absender) oder das AES-GCM-Auth-Tag
 * nicht passt (`failed` — Tampering oder Key-Mismatch).
 *
 * 664: Fehlt der empfangene Key, wird zusaetzlich der EIGENE Sender-Key des
 * Channels probiert — Backfill liefert auch die eigenen Nachrichten zurueck
 * (Verlaufs-Wiederherstellung), und die sind mit dem eigenen Key versiegelt.
 * Schlaegt der Eigen-Key-Versuch fehl, bleibt es bei `missing_key` (nicht
 * `failed`), damit der Warte-Puffer die Nachricht weiter haelt.
 */
export async function decryptSpaceChatMessage(
  msg: SpaceChatMessage,
): Promise<{ msg: SpaceChatMessage; result: SpaceChatDecryptResult }> {
  if (!msg.enc) return { msg, result: "not_encrypted" };
  const received = loadReceivedSenderKey(msg.authorId, msg.channelId);
  if (!received) {
    const own = loadOwnSenderKey(msg.channelId);
    if (own) {
      try {
        return { msg: await decryptWithKey(msg, own.keyBase64), result: "decrypted" };
      } catch (err) {
        // The key opened it but the content is malformed: that is not a
        // missing key — parking it would only keep garbage for three days.
        if (err instanceof SpaceChatPayloadInvalidError) return { msg, result: "failed" };
        return { msg, result: "missing_key" };
      }
    }
    return { msg, result: "missing_key" };
  }
  try {
    return { msg: await decryptWithKey(msg, received.keyBase64), result: "decrypted" };
  } catch {
    return { msg, result: "failed" };
  }
}

async function decryptWithKey(msg: SpaceChatMessage, keyBase64: string): Promise<SpaceChatMessage> {
  const json = await decryptWithSenderKey(keyBase64, msg.enc!.iv, msg.enc!.ct);
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    throw new SpaceChatPayloadInvalidError("payload is not JSON");
  }
  const hydrated = applyDecryptedContent({ ...msg }, payload);
  delete hydrated.enc;
  return hydrated;
}

// ── 1216: MLS-Verschluesselung fuer Raeume ueber der Schwelle ───────────────

/**
 * Verschluesselt eine Channel-Nachricht als MLS-Application-Message
 * (RFC 9420 §6). Wird verwendet, wenn der Raum auf MLS gelockt ist
 * (`encryptionProtocol === 'mls'`) und das eigene Geraet einen lokalen
 * Group-State fuer den Raum hat.
 *
 * Fail-closed (204d): Hat dieses Geraet KEINEN Group-State fuer den Raum,
 * wirft die Funktion `MlsNoGroupStateError` statt die Klartext-Nachricht
 * zurueckzugeben. In einem als verschluesselt markierten Raum darf nie
 * Klartext ueber den Relay gehen — der Aufrufer blockiert das Senden und
 * warnt sichtbar.
 *
 * Liefert die Wire-Form mit gesetztem `mls`-Feld; `text` und sensible Felder
 * werden wie bei der Sender-Keys-Verschluesselung entfernt (664: auch
 * `authorName` und `type` reisen im Ciphertext).
 */
export class MlsNoGroupStateError extends Error {
  constructor(spaceId: string) {
    super(`no local MLS group state for space ${spaceId}`);
    this.name = "MlsNoGroupStateError";
  }
}

export async function encryptSpaceChatMessageMls(args: {
  msg: SpaceChatMessage;
  spaceId: string;
  registrationId: number;
}): Promise<SpaceChatMessage> {
  const mls = await import("./mls");
  if (!(await mls.hasGroupForSpace(args.spaceId, args.registrationId))) {
    throw new MlsNoGroupStateError(args.spaceId);
  }
  const payload = extractPayload(args.msg);
  const { messageBytes, epoch } = await mls.encryptApplicationMessage({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    plaintext: JSON.stringify(payload),
  });
  const stripped = stripPlaintextContent(args.msg);
  return {
    ...stripped,
    mls: {
      algo: "mls-rfc9420-v1",
      msg: mls.bytesToBase64(messageBytes),
      epoch,
    },
  };
}

export type SpaceChatMlsDecryptResult = "decrypted" | "not_mls" | "missing_state" | "failed";

/**
 * Entschluesselt eine empfangene MLS-Application-Message und stellt den
 * Klartext-Payload wieder in die Wire-Form ein. Verhalten analog zu
 * `decryptSpaceChatMessage`: `missing_state` heisst, dieses Geraet hat noch
 * keinen Group-State fuer den Raum (Welcome noch nicht verarbeitet).
 */
export async function decryptSpaceChatMessageMls(args: {
  msg: SpaceChatMessage;
  spaceId: string;
  registrationId: number;
}): Promise<{ msg: SpaceChatMessage; result: SpaceChatMlsDecryptResult }> {
  if (!args.msg.mls) return { msg: args.msg, result: "not_mls" };
  const mls = await import("./mls");
  if (!(await mls.hasGroupForSpace(args.spaceId, args.registrationId))) {
    return { msg: args.msg, result: "missing_state" };
  }
  const result = await mls.decryptApplicationMessage({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    encodedMessage: args.msg.mls.msg,
  });
  if (!result) return { msg: args.msg, result: "failed" };
  try {
    const payload: unknown = JSON.parse(result.plaintext);
    const hydrated = applyDecryptedContent({ ...args.msg }, payload);
    delete hydrated.mls;
    return { msg: hydrated, result: "decrypted" };
  } catch {
    return { msg: args.msg, result: "failed" };
  }
}
