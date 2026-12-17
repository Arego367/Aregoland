/**
 * Behalten je Gerät — Spiegelbild-Reduktion für Chat & Tagebuch (Aufgabe 851,
 * Stufe 2, Cloud-Variante 851ag).
 *
 * Auf einem „nur Vorschau"-Gerät (Wolke-Modus `mirror`) sollen große Chat-/
 * Tagebuch-Fotos nicht als Vollbild liegen bleiben, sondern nur als kleines
 * Spiegelbild — das Volloriginal wird bei Bedarf aus der eigenen Cloud geholt
 * („Original laden"). Diese Reduktion passiert NICHT auf dem heißen Empfangs-Pfad,
 * sondern hier, NACH einem Sicherungs-Lauf: erst dann steht das eigene Cloud-
 * Exemplar nachweislich, und nur dann darf lokal reduziert werden.
 *
 * ERLAUBNIS GEHT VOR (940, Aras: „nicht eigenständig aufräumen"): Beide Wege hier
 * — die Vorschau-Geräte-Reduktion und die Druck-Reduktion — laufen NUR, wenn der
 * Nutzer diesem Gerät das ausdrücklich erlaubt hat ({@link mayReplaceOriginalWithPreview},
 * Default AUS). Die Wahl „nur Vorschau" allein reicht nicht: sie steht auf jedem
 * Gerät außer dem Hauptgerät standardmäßig so, ohne dass je jemand gefragt wurde.
 * Sie sagt jetzt nur noch, was ein Gerät von sich aus VORAB holt und hält. Einzige
 * Ausnahme ohne Erlaubnis bleibt der Wolke-Datei-Cache (Phase 1 unten) — reine
 * Kopien, dort geht nichts verloren.
 *
 * EISERNE REGEL „nie das einzige Exemplar wegwerfen" (851ag): reduziert wird ein
 * Medium ausschließlich, wenn eine Fassung DIESES Geräts in der eigenen Cloud
 * liegt ({@link listOwnBinaryItemIdsInCloud}). Die eigene Cloud-Fassung ist der
 * sicherste Behalten-Ort — kein anderes Gerät kann sie unter uns wegräumen
 * (jedes Gerät räumt nur seine eigenen Objekte). Fehlt sie (Sicherung aus, Cloud
 * nicht erreichbar), bleibt das Vollbild liegen.
 *
 * Kein Aregoland-Server im Pfad; alles P2P/eigene Cloud (`chatMediaBinarySource`/
 * `diaryBinarySource`). Angestoßen aus `cloud-backup-sources.ts` beim Ereignis
 * „Sicherungs-Lauf fertig".
 */

import { loadIdentity, listLinkedDevices, resolveCloudDeviceMode } from "@/app/auth/identity";
import { listOwnBinaryItemIdsInCloud } from "@/app/lib/cloud-backup-engine";
import { cloudCopyConfirmed } from "@/app/lib/cloud-offload-engine";
import {
  listChatMediaMeta,
  reduceChatMediaToPreview,
  type ChatMediaOrigin,
} from "@/app/lib/chat-media";
import { listDiaryMediaMeta, listDiaryPhotoIds, reduceDiaryMediaToPreview } from "@/app/lib/diary-media";
import {
  computeStoragePressure,
  loadStorageLimit,
  isDeviceStorageTight,
  noticeCleanupNotAllowed,
} from "@/app/lib/storage-limit";
import { getStoragePersistState, refreshStorageEstimate } from "@/app/lib/storage-persist";
import { listCachedFileEntries, dropCachedFile } from "@/app/lib/cloud-file-cache";
import { evictColdestIncomingParts } from "@/app/lib/file-chunk-store";
import { reportFileReplica } from "@/app/lib/cloud-api";
import { getNestByteTransport, reduceNestObjectToPreview } from "@/app/lib/nest/nest-byte-transport";
import { shouldMakePreview } from "@/app/lib/media-preview";
import { mayReplaceOriginalWithPreview } from "@/app/lib/media-reduce-consent";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import {
  type ChatCategory, cacheStep, mirrorDevice, mirrorOrigins, mirrorStart, noticeGate, pressureNext, reducePick, sourceWanted,
} from "@/app/lib/media-pressure-rules";

/** Reduziert die Chat-Medien EINER Herkunft. Gibt zurück, wie viele reduziert wurden. */
// 5988b: which medium may go, the device check, the pressure plan and the
// cache eviction are the core's (`media-pressure-rules.ts`, card 10 part
// `offload`, `core/src/cards/cloud/media_pressure.rs`).
async function reduceMirrorChat(origin: ChatMediaOrigin, category: ChatCategory): Promise<number> {
  const ownInCloud = await listOwnBinaryItemIdsInCloud(category);
  if (!sourceWanted(ownInCloud.size)) return 0;
  let reduced = 0;
  for (const meta of await listChatMediaMeta(origin)) {
    // Nur Foto/Video sind vorschaubar — die Art steht im Index, also ohne die
    // Bytes zu laden; und nur mit eigenem Cloud-Exemplar.
    if (!reducePick("mirror", "chat", { kind: meta.kind, own: ownInCloud.has(meta.id) })) continue;
    if (await reduceChatMediaToPreview(meta.id)) reduced++;
  }
  return reduced;
}

/** Reduziert die Tagebuch-Fotos. Gibt zurück, wie viele reduziert wurden. */
async function reduceMirrorDiary(): Promise<number> {
  const ownInCloud = await listOwnBinaryItemIdsInCloud("diary");
  if (!sourceWanted(ownInCloud.size)) return 0;
  let reduced = 0;
  // Die Tagebuch-Liste trägt keine Art im Index — `reduceDiaryMediaToPreview`
  // filtert selbst (Sprachnotiz/zu klein bleibt liegen). Nur die mit eigenem
  // Cloud-Exemplar kommen überhaupt in Frage.
  for (const meta of await listDiaryMediaMeta()) {
    if (!reducePick("mirror", "diary", { own: ownInCloud.has(meta.id) })) continue;
    if (await reduceDiaryMediaToPreview(meta.id)) reduced++;
  }
  return reduced;
}

/**
 * Ist dieses Gerät NACHWEISLICH ein „nur Vorschau"-Gerät? Bewusst konservativer
 * als `getOwnCloudDeviceMode` (das bei nicht erreichbarer Geräte-Registry auf
 * `mirror` zurückfällt): kann die Geräte-Liste nicht geladen werden oder steht das
 * eigene Gerät nicht darin, wird NICHT reduziert. Sonst könnte ein Speicher-/
 * Hauptgerät ausgerechnet dann, wenn der Aregoland-Server kurz weg ist (die eigene
 * Cloud aber erreichbar), seine lokalen Originale abwerfen. Im Zweifel behalten.
 */
async function isConfirmedMirrorDevice(): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity) return mirrorDevice({ identity: false, listed: false, found: false, mode: null });
  let devices;
  try {
    devices = await listLinkedDevices();
  } catch {
    return mirrorDevice({ identity: true, listed: false, found: false, mode: null });
  }
  const own = devices.find((d) => d.deviceId === identity.deviceId);
  return mirrorDevice({ identity: true, listed: true, found: !!own, mode: own ? resolveCloudDeviceMode(own) : null });
}

/**
 * Führt die Reduktion für alle Chat-/Tagebuch-Bereiche aus — aber nur auf einem
 * NACHWEISLICHEN „nur Vorschau"-Gerät. Best effort: scheitert etwas (Cloud kurz
 * weg, Datenbank-Zicke), bleibt das Vollbild liegen und der nächste Lauf versucht
 * es erneut. Nichts wird je gelöscht, dessen Original nicht sicher in der Cloud liegt.
 */
export async function reduceMirrorMedia(): Promise<void> {
  try {
    // 940: ERSTE Frage — hat der Nutzer diesem Gerät überhaupt erlaubt, vorhandene
    // Originale durch Vorschauen zu ersetzen? Ohne Erlaubnis passiert hier gar
    // nichts (kein Cloud-Abgleich, keine Medien-Liste). Die Wahl „nur Vorschau"
    // allein reicht nicht mehr: sie sagt nur noch, was ein Gerät von sich aus
    // vorab holt, nicht mehr, was es wieder abgibt.
    if (!mirrorStart(mayReplaceOriginalWithPreview())) return;
    if (!(await isConfirmedMirrorDevice())) return;
    for (const { origin, category } of mirrorOrigins()) await reduceMirrorChat(origin, category);
    await reduceMirrorDiary();
  } catch {
    /* Reduzieren ist eine Aufräum-Kür — nie auf Kosten eines Originals. */
  }
}

// ── Speicher-Limit koppeln (851s): bei Druck die kältesten reduzieren ────────

interface PressureCandidate {
  /** „Zuletzt gespeichert" — je älter, desto kälter, desto eher reduziert. */
  storedAt: string;
  /** Reduziert dieses eine Medium und gibt die freigemachten Bytes zurück. */
  reduce: () => Promise<number>;
}

// 3835ak: the target share (80 % of the limit) and the coldest-first order are
// the core's (`core/src/cards/cloud/offload.rs`, card 10 10.45).
const pressureRules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { offload: q });

/** How much has to go to come under the target share of the limit (≤ 0: nothing). */
export function pressureToFree(usageBytes: number, limitBytes: number): number {
  return pressureRules<number>({ q: 'pressureToFree', usage: usageBytes, limit: limitBytes });
}

/** The candidates coldest first (oldest „stored at"; an unreadable time counts as oldest). */
export function coldestFirst<T extends { storedAt: string }>(candidates: T[]): T[] {
  const stamps = candidates.map((c) => (typeof c.storedAt === 'string' ? c.storedAt : ''));
  return pressureRules<number[]>({ q: 'coldestOrder', stamps }).map((i) => candidates[i]);
}

/**
 * Sammelt die reduzierbaren behaltenen Medien, deren Original an einem
 * erreichbaren Behalten-Ort bestätigt liegt (nur die dürfen reduziert werden — nie
 * das einzige Exemplar): Chat-/Tagebuch-Medien mit eigener Cloud-Fassung
 * (`listOwnBinaryItemIdsInCloud`) und Nest-Objekte auf einem immer-an Speicher-Gerät
 * (`listNestObjects`, 851am). Nur Metadaten (Zeitstempel), noch keine Bytes.
 */
async function collectPressureCandidates(): Promise<PressureCandidate[]> {
  const out: PressureCandidate[] = [];
  for (const { origin, category } of mirrorOrigins()) {
    const ownInCloud = await listOwnBinaryItemIdsInCloud(category);
    if (!sourceWanted(ownInCloud.size)) continue;
    for (const meta of await listChatMediaMeta(origin)) {
      if (!reducePick("pressure", "chat", { kind: meta.kind, own: ownInCloud.has(meta.id) })) continue;
      out.push({ storedAt: meta.storedAt, reduce: () => reduceChatMediaToPreview(meta.id) });
    }
  }
  const diaryOwn = await listOwnBinaryItemIdsInCloud("diary");
  if (sourceWanted(diaryOwn.size)) {
    // Nur Fotos (die Tagebuch-Liste trägt kein `kind`) — sonst zöge der Druck-Lauf
    // jede kalte Sprachnotiz voll in den Speicher, nur um 0 zurückzugeben.
    const photoIds = await listDiaryPhotoIds();
    for (const meta of await listDiaryMediaMeta()) {
      if (!reducePick("pressure", "diary", { photo: photoIds.has(meta.id), own: diaryOwn.has(meta.id) })) continue;
      out.push({ storedAt: meta.storedAt, reduce: () => reduceDiaryMediaToPreview(meta.id) });
    }
  }
  // Nest (851am): nur Objekte, die ein immer-an Speicher-Gerät bestätigt hält
  // (`listNestObjects` listet dessen INDEX-Bestand per HTTP; `local` = liegt auch
  // hier). Genau die dürfen weg — das Speicher-Gerät ist der erreichbare Behalten-
  // Ort. Ohne Speicher-Gerät: leere Liste → nichts.
  //
  // ACHTUNG, tragende Annahme (anders als der Cloud-Weg!): Die Nest-Liste ist NICHT
  // nach „dieses Gerät hat es selbst hochgeladen" gefiltert — der Cloud-Weg zählt in
  // `listOwnBinaryItemIdsInCloud` nur die EIGENE Geräte-Fassung. Sicher ist das hier
  // NUR, weil der Nest-Speicher-Daemon einen einmal indizierten Inhalt NIE
  // verdrängt/löscht (kein Evict, keine remove-Route) und die Bestätigung sein INDEX
  // ist, kein fingerabdruck-geprüfter Abruf. Wer im Daemon je eine Verdrängung
  // einbaut, MUSS hier eine echte Existenz-Prüfung nachrüsten — sonst reißt die
  // eiserne Regel für schon reduzierte Objekte.
  try {
    for (const o of await getNestByteTransport().listNestObjects()) {
      // Nur lokal gehaltene Foto/Video ≥ 512 KB.
      if (!reducePick("pressure", "nest", { local: !!o.local, preview: shouldMakePreview(o.mime, o.sizeBytes) })) continue;
      out.push({ storedAt: o.storedAt, reduce: () => reduceNestObjectToPreview(o.hash) });
    }
  } catch {
    /* Nest nicht bereit / kein Speicher-Gerät erreichbar → überspringen */
  }
  return out;
}

/**
 * Speicher-Limit koppeln (851s): Nähert sich die Belegung dem gesetzten Limit
 * (`computeStoragePressure`), reduziert die App die KÄLTESTEN großen Chat-/
 * Tagebuch-Medien aufs Spiegelbild, bis die Belegung unter die Ziel-Schwelle
 * fällt — „behalten = bis Limit, darüber Vorschau". Anders als die Mirror-
 * Reduktion läuft das auf JEDEM Gerät (auch Behalten-Geräten): wer voll läuft,
 * gibt seine kältesten Originale ab. Nur was in der eigenen Cloud bestätigt ist
 * (nie das einzige Exemplar).
 *
 * Wolke-Dateien fallen NICHT hierunter: ihr lokaler Speicher ist ein Cache, schon
 * über Stufe 1 (keine neue Doppelung am Limit) + die Browser-LRU begrenzt, und die
 * eine echte Kopie liegt ohnehin in der Cloud. Nest-Bytes laufen über die
 * Verteilungs-Logik (Halter-Bestätigung, 851n), nicht hierüber.
 */
/**
 * Räumt zuerst das WEGWERFBARE: den lokalen Wolke-Datei-Cache, kältester zuerst,
 * bis `toFree` Bytes frei sind (oder der Cache leer ist). Verlustfrei — die eine
 * echte Datei liegt in der eigenen Cloud (der Cache ist nur eine Kopie nach
 * geglücktem Down-/Upload). Meldet jede Räumung als `dropped`-Replica (lokale
 * Buchführung, kein Server; 524a). Gibt die freigemachten Bytes zurück.
 *
 * DIE REIHENFOLGE IST DER KERN (851al): erst hier, DANN behaltene Originale. Sonst
 * opferte die App behaltene Fotos, während der wegwerfbare Cache das eigentliche
 * Platzproblem ist (die Browser-LRU greift erst am Geräte-Quota, nicht am selbst
 * gesetzten Limit; Stufe 1 stoppt nur NEUE Cache-Kopien).
 */
async function evictColdestCache(toFree: number): Promise<number> {
  if (cacheStep({ toFree, freed: 0, owner: false }) === "stop") return 0;
  const owner = loadIdentity()?.deviceId;
  let freed = 0;
  for (const entry of await listCachedFileEntries()) {
    // 2949s (J F7): coldest first, but only what the cloud really holds —
    // the same check as `cleanupOffload` (cloudCopyConfirmed).
    let step = cacheStep({ toFree, freed, owner: !!owner });
    if (step === "stop") break;
    if (step === "check") step = cacheStep({ toFree, freed, owner: true, confirmed: await cloudCopyConfirmed(owner!, entry.fileId) });
    if (step !== "drop") continue;
    await dropCachedFile(entry.fileId);
    freed += entry.sizeBytes;
    if (owner) {
      try { await reportFileReplica(owner, entry.fileId, "dropped"); } catch { /* nur Buchführung */ }
    }
  }
  return freed;
}

/**
 * Zweiter Hinweis-Auslöser (940): der GERÄTE-Speicher selbst ist voll — die
 * Belegung nähert sich der vom Browser zugeteilten Menge.
 *
 * Warum als eigener Weg: `reduceColdestUnderPressure` steigt ohne selbst gesetztes
 * Limit sofort aus, und KEIN Limit ist der Standard. Der häufigste Engpass („das
 * alte Tablet ist voll") bliebe also stumm, wenn der Hinweis nur dort hinge.
 *
 * Mit Erlaubnis passiert hier nichts — dann räumt die App ja und braucht den
 * Nutzer nicht zu behelligen.
 *
 * 2941h: Auch OHNE Sicherungs-Lauf (`cloudOff`: Cloud-Abgleich aus). Bis hierher
 * hing der Hinweis allein am Ende eines Laufs — wer keine Cloud nutzt, erfuhr nie,
 * dass sein Gerät voll wird. Die Erlaubnis zählt dann nicht: ohne eigene Cloud
 * hat die App nichts, was sie sicher reduzieren dürfte.
 */
export async function noticeIfDeviceStorageTight(opts: { cloudOff?: boolean } = {}): Promise<void> {
  try {
    if (!noticeGate(!!opts.cloudOff, mayReplaceOriginalWithPreview())) return;
    await refreshStorageEstimate(); // erst fragen, dann behaupten
    const { usageBytes, quotaBytes } = getStoragePersistState();
    if (!isDeviceStorageTight(usageBytes, quotaBytes)) return;
    noticeCleanupNotAllowed(opts);
  } catch {
    /* Ein Hinweis ist Kür — nie ein Grund, den Sicherungs-Lauf zu stören. */
  }
}

export async function reduceColdestUnderPressure(): Promise<void> {
  try {
    // ohne gesetztes Limit gar nicht erst schätzen
    if (pressureNext("start", { limitSet: loadStorageLimit() !== null }).then === "stop") return;
    await refreshStorageEstimate(); // frischer Schätz-Stand, bevor entschieden wird
    const p = computeStoragePressure();
    // So viel muss runter, um unter die Ziel-Schwelle zu kommen.
    let next = pressureNext("estimated", { near: p.near, limit: p.limitBytes, usage: p.usageBytes });
    if (next.then === "stop") return;
    // Phase 1 (851al): erst das Wegwerfbare — den Wolke-Cache — kältester zuerst.
    // Das braucht KEINE Erlaubnis (940): der Cache hält nur Kopien von Dateien,
    // die ohnehin in der eigenen Cloud liegen — hier geht nichts verloren.
    next = pressureNext("cache", { toFree: next.toFree, freed: await evictColdestCache(next.toFree as number) });
    if (next.then === "stop") return;
    // Phase 1b (870p): die Teile angefangener Datei-Übertragungen. Sie zählen
    // gegen das Limit (die Belegung kommt aus `estimate()`, das den ganzen
    // Speicher der App misst), und seit der Aufräum-Lauf gewollte Übertragungen
    // stehen lässt, laufen sie nicht mehr von selbst nach einer Woche weg.
    //
    // Sie gehören VOR die behaltenen Medien und brauchen wie der Cache keine
    // Erlaubnis: ein halb geladener Teil ist nie das einzige Exemplar von
    // irgendetwas — die Datei liegt vollständig bei den anderen, ihr Abdruck
    // steht in der Nachricht. Verloren geht Fortschritt, nicht Inhalt. Ein
    // reduziertes Foto dagegen ist in Voll-Auflösung weg.
    next = pressureNext("parts", {
      toFree: next.toFree, freed: await evictColdestIncomingParts(next.toFree as number), allowed: mayReplaceOriginalWithPreview(),
    });
    if (next.then === "stop") return;
    // Phase 2: erst DANN behaltene Medien (Chat/Tagebuch/Nest) kältester-zuerst
    // reduzieren — und DAS nur mit ausdrücklicher Erlaubnis dieses Geräts (940).
    // Ohne sie bleibt es beim geräumten Cache — steht das Gerät danach immer noch
    // am Limit, wird trotzdem kein Original angetastet. Statt still nichts zu tun
    // sagt die App Bescheid (940): HIER ist der Punkt, an dem sie früher aufgeräumt
    // hätte, und noch etwas frei zu machen heißt, der geräumte Cache hat nicht gereicht.
    if (next.then === "notice") {
      noticeCleanupNotAllowed();
      return;
    }
    const candidates = coldestFirst(await collectPressureCandidates()); // kälteste zuerst
    for (const c of candidates) {
      // lädt die Bytes nur für die, die wirklich reduziert werden
      next = pressureNext("reduce", { toFree: next.toFree, freed: await c.reduce() });
      if (next.then === "stop") break;
    }
  } catch {
    /* Reduzieren ist best effort — nie auf Kosten eines Originals. */
  }
}
