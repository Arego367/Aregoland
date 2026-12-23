/**
 * DSGVO Art. 20 — Structured data export.
 * Collects all user data from localStorage and produces a downloadable JSON file.
 * Runs entirely client-side (Privacy-First).
 *
 * 535f: Zusätzlich holt der "Full"-Pfad die server-seitig zum eigenen Gerät
 * gespeicherten Konto-/Geräte-Metadaten (Art. 15 + 20) über /account/export,
 * die rein lokal nicht sichtbar sind (FSK/Verwalter, Geräte-Anker, Push-Token,
 * Reminder-Fälligkeiten). Inhalte liegen nie am Server (eiserne Regel).
 */
import { proofHeaders } from "@/app/lib/proof-headers";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { todayLocal } from "@/app/lib/calendar-grid";
import { signData } from "@/app/auth/crypto";
import {
  getChatMedia,
  chatMediaKindOf,
  type ChatMediaKind,
  type ChatMediaOrigin,
} from "@/app/lib/chat-media";
import { getMomentMedia } from "@/app/lib/moment-media";
import { momentSmallId, readArchivedMomentsOfActiveProfile } from "@/app/lib/moments";
import { getDiaryMedia } from "@/app/lib/diary-media";
import { ZipWriter } from "@/app/lib/zip-writer";
import { whenCards } from "@/app/lib/core/app-core";
import { appStateLabel } from "@/app/lib/app-state";
import { listBindings, listIdentities } from "@/app/lib/identities/registry";
import {
  analysisOf, archivePlanOf, chatRefsOf, folderNameOf, gapLinesOf, infoLinesOf, missingLinesOf, omissionLinesOf, otherRefsOf,
  unavailableLinesOf, type LoadedMedia,
} from "@/app/lib/gdpr-export-archive";
import { loadArchiveWords, type ArchiveLine, type ArchiveWords } from "@/app/lib/gdpr-export-words";
import i18n from "@/i18n/i18n";
import {
  EXPORT_KEYS, GDPR_EXPORT_OMISSIONS, collectGdprExport as collectPart, exportAsk, serverGapOf,
  type GdprExportOmission,
} from "@/app/lib/gdpr-export-collect";

export { GDPR_EXPORT_OMISSIONS, type GdprExportOmission };
import { readIdentityKeys } from "@/app/lib/identities/keys";
import { activeSignalIdentityId } from "@/app/lib/signal/identity-scope";

interface ExportCategory {
  category: string;
  data: unknown;
}

/**
 * 2941at — WHERE ONE PART OF THE ARCHIVE READS FROM. The active profile reads
 * its `aregoland_*` keys as they stand; a sleeping profile (profiles.ts) lies
 * as the same keys under its snapshot prefix `__p_<id>__`, and its source
 * hands them out without the prefix. So every collector below reads a sleeping
 * profile exactly as the active one, and its `daten.json` names the keys the
 * way an import knows them.
 */
export interface GdprPartSource {
  get(key: string): string | null;
  /** Every key of this part, under the name the active profile would carry. */
  keys(): string[];
}

function allLocalKeys(): string[] {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key) out.push(key);
  }
  return out;
}

export const ACTIVE_PART: GdprPartSource = {
  get: (key) => localStorage.getItem(key),
  keys: allLocalKeys,
};

/** The source of a sleeping profile, by its snapshot prefix (`profileSnapshotPrefix`). */
export function snapshotPart(prefix: string): GdprPartSource {
  return {
    get: (key) => localStorage.getItem(prefix + key),
    keys: () => allLocalKeys().filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
  };
}

/**
 * Warum eine Kategorie fehlt. Nur Gründe, bei denen wirklich etwas fehlt —
 * „der Server gibt dazu bewusst nichts heraus" ist keine Lücke, sondern die
 * richtige Antwort.
 */
export type GdprExportGapReason =
  /** Das Signieren scheiterte (Fingerabdruck abgebrochen, Schlüssel nicht nutzbar). */
  | "signature_failed"
  /** Der Server war nicht erreichbar oder antwortete unlesbar. */
  | "unreachable"
  /** Der Server antwortete mit einem Fehler. */
  | "server_error"
  /** 3403: a further identity whose key this device does not hold (not set up here yet). */
  | "not_on_this_device";

/** Eine Kategorie, die in den Export gehört hätte, aber nicht geholt werden konnte. */
export interface GdprExportGap {
  /** Wie die Kategorie in `categories` hieße, wenn sie da wäre. */
  category: string;
  reason: GdprExportGapReason;
  /** HTTP-Status, falls der Server überhaupt geantwortet hat. */
  status?: number;
}

export interface GdprExportResult {
  exportDate: string;
  appVersion: string;
  categories: ExportCategory[];
  /**
   * Kategorien, die fehlen, obwohl es sie geben müsste. Fehlt das Feld, ist der
   * Export vollständig. Landet zusätzlich als `fehlende-daten.txt` im Archiv —
   * ein Export, der etwas verschweigt, ist bei einer Auskunft schlimmer als
   * einer, der die Lücke benennt.
   */
  gaps?: GdprExportGap[];
  /**
   * 1726 — Was aus {@link GDPR_EXPORT_OMISSIONS} auf DIESES Archiv wirklich
   * zutrifft (der Schlüssel liegt auf diesem Gerät). Landet zusätzlich als
   * `nicht-im-export.txt`. Fehlt das Feld, wurde nichts weggelassen.
   *
   * Getrennt von {@link gaps} und das mit Absicht: eine Lücke ist ein Unfall,
   * den ein zweiter Versuch heilen kann („der Server war nicht erreichbar");
   * das hier ist eine Entscheidung, die bei jedem Versuch gleich ausfällt. Beides
   * in einer Liste hieße, dem Menschen ein „versuch es später nochmal"
   * hinzuschreiben, das nie eintritt (**P14**).
   */
  omissions?: GdprExportOmission[];
}

/**
 * Ergebnis eines der beiden Server-Teile. Die Unterscheidung ist der Kern:
 * `data: null, gap: null` heißt „dazu gibt es nichts" (richtig so, z.B. ein
 * Konto ohne Verwalter-Verlauf), `gap` gesetzt heißt „dazu gibt es etwas, wir
 * kamen aber nicht heran". Nur der zweite Fall gehört sichtbar ins Archiv.
 */
export interface GdprServerPart {
  data: unknown | null;
  gap: GdprExportGap | null;
}

/** Collect all user data into a structured export object (the rules: `gdpr-export-collect.ts`). */
export function collectGdprExport(src: GdprPartSource = ACTIVE_PART): GdprExportResult {
  return collectPart(src);
}

/**
 * 535f: Holt die server-seitig zum eigenen Gerät gespeicherten Konto-/Geräte-
 * Daten (DSGVO Art. 15 + 20). Authentifiziert über die eigene Signatur; der
 * Server gibt nur Zeilen heraus, deren device_id == requester ist. Inhalte hält
 * der Server nie — nur Metadaten.
 *
 * Ein Fehlschlag (offline, Signatur abgebrochen, Server-Fehler) lässt den
 * lokalen Export unberührt, wird aber als Lücke gemeldet: diese Kategorie gibt
 * es für JEDES Konto, ein leeres Ergebnis ist hier also nie die richtige
 * Antwort. Wer sie nicht bekommt, soll das schwarz auf weiß sehen.
 */
export async function fetchServerAccountData(identity: UserIdentity): Promise<GdprServerPart> {
  return fetchServerPart(identity.deviceId, identity.publicKeyJwk,
    (data) => signData(getSigningKey(identity), data));
}

/** The server part of one device id, signed by `sign` (the main identity or a further one, 3403). */
async function fetchServerPart(
  deviceId: string,
  publicKeyJwk: JsonWebKey,
  sign: (data: string) => Promise<string>,
): Promise<GdprServerPart> {
  const ts = new Date().toISOString();
  let sig: string;
  try {
    sig = await sign(deviceId + "account_export" + ts);
  } catch {
    return { data: null, gap: serverGapOf({ stage: "signFailed" }) };
  }
  try {
    // 2955cq: the proof in headers, not in the address.
    const params = new URLSearchParams({ requester_id: deviceId });
    const resp = await fetch(`/account/export/${encodeURIComponent(deviceId)}?${params}`, {
      headers: proofHeaders({ signature: sig, timestamp: ts, publicKeyJwk }),
    });
    // 2912w: this category exists for every account — an answer without it is a gap.
    const data = resp.ok ? await resp.json() : null;
    const gap = serverGapOf({ stage: "answered", ok: resp.ok, status: resp.status, hasExport: !!data?.export });
    return gap ? { data: null, gap } : { data: data.export, gap: null };
  } catch {
    return { data: null, gap: serverGapOf({ stage: "thrown" }) };
  }
}

/**
 * 1375j: `fetchOwnGuardianAuditData` ist ENTFERNT. Den Verwalter-Verlauf holte
 * es von `GET /child-settings/export/:child_id`; seit 1375h/i liegt er auf dem
 * Gerät und geht über {@link EXPORT_KEYS} (Kategorie `verwalter_verlauf`) mit
 * hinaus. Die Auskunft verliert nichts, sie holt es näher.
 */
/**
 * Wie collectGdprExport, aber inkl. der server-seitigen Konto-Daten (Art. 15).
 * Ohne Identität (nicht eingeloggt) entfällt der Server-Teil — der lokale
 * Export bleibt vollständig erhalten. Was trotz Identität nicht zu holen war,
 * steht danach in `gaps` und im Archiv in `fehlende-daten.txt`.
 */
/**
 * 2912w: the cold moment archive (IndexedDB, beyond the warm cap) belongs to the
 * export like the warm feed in `kreis`. Unreadable = said so in the category,
 * never silently left out.
 * 3005: only this profile's part — the store is one per device and also holds
 * the moments of the other profiles on it.
 */
/** The moment archive as the core assembles it: the list, or that it was unreadable. */
async function readArchivePart(): Promise<{ list: unknown[] } | { unreadable: true }> {
  try {
    return { list: await readArchivedMomentsOfActiveProfile() };
  } catch {
    return { unreadable: true };
  }
}

/** 4457ah: the assembly (archive category, server category, gaps) is the core's (`dataExport` `full`). */
const assembleFull = (base: GdprExportResult, archive: unknown, server: GdprServerPart | null): GdprExportResult =>
  JSON.parse(exportAsk<string>({ q: "full", input: JSON.stringify({ base, archive, server }) }));

export async function collectGdprExportFull(
  identity: UserIdentity | null,
  src: GdprPartSource = ACTIVE_PART,
): Promise<GdprExportResult> {
  await whenCards(); // the export's rules are in the cards module (card 0.134.5)
  const base = collectGdprExport(src);
  // The moment archive (IndexedDB) belongs to the profile active on this device.
  const withArchive = src === ACTIVE_PART;
  if (!identity) return assembleFull(base, withArchive ? await readArchivePart() : null, null);

  // 1375j: Es ist wieder nur EIN Server-Teil zu holen — der Verwalter-Verlauf
  // kommt aus dem lokalen Topf. Damit fällt auch der Grund für das
  // Nacheinander-Holen aus 1178 weg: Dort standen ZWEI Holer, die je vorher
  // signieren, und bei einem Passkey-Konto (`keyType: 'webauthn'`) ist jede
  // Signatur ein `navigator.credentials.get()`. Davon lässt der Browser nur EINE
  // gleichzeitig zu — parallel geholt fehlte darum bei jedem Fingerabdruck-Konto
  // genau eine Kategorie im Export, ohne Fehler und ohne Hinweis. Der Preis dafür
  // war ein zweiter Fingerabdruck-Dialog. Beides ist jetzt erledigt: ein Holer,
  // eine Signatur, ein Dialog, keine stille Lücke.
  const server = await fetchServerAccountData(identity);
  return assembleFull(base, withArchive ? await readArchivePart() : null, server);
}

// ── DSGVO-Archiv: Chat-Medien als echte Dateien beilegen (Aufgabe 832) ───────
//
// Der Export ist ein ZIP: `daten.json` (der localStorage-/Server-Teil oben) plus
// ein Ordner `medien/<mediaId>.<endung>` mit den Bytes. Kein Base64 in der JSON —
// das bläht sie um ein Drittel auf und niemand kann die Fotos darin ansehen; ein
// Ordner mit echten JPGs erfüllt Art. 20 (gängiges, maschinenlesbares Format)
// besser als eine Gigabyte-JSON, die kein Programm mehr aufkriegt.
//
// Die Bytes liegen in der Medien-Datenbank (`chat-media.ts`, IndexedDB), auf die
// `daten.json` nur über die `mediaId` verweist. Diese Verweise laufen wir hier ab
// und legen die zugehörigen Bytes bei — genau das, was dem Export bisher fehlte.

/** Eine Nachricht, die auf ein Medium zeigt — mit dem Kontext für die Fehl-Liste. */
interface ChatMediaRef {
  mediaId: string;
  /** 2912w: besides chat media also moment media and diary photos/voice notes. */
  origin: ChatMediaOrigin | "moment" | "diary";
  /** Raum- bzw. Kanal-Id (roher Bezeichner — nur als grober Hinweis). */
  container: string;
  timestamp?: string;
  type?: string;
  fileMime?: string;
  fileName?: string;
}

/**
 * Sammelt jede `mediaId`, auf die eine exportierte Nachricht zeigt — 1:1-/
 * Gruppen-Verläufe (`aregoland_msg_*`) und Haus-Chats (`aregoland_space_chats`),
 * dieselben Quellen, die auch in `daten.json` landen. Ein kaputter Verlauf wird
 * übersprungen: der Export soll nicht an einer korrupten Zeile scheitern.
 */
function collectChatMediaRefs(sources: readonly GdprPartSource[] = [ACTIVE_PART]): ChatMediaRef[] {
  // 4457t: the rules are the core's; this reads each part's histories and house chats.
  return chatRefsOf<ChatMediaRef>(sources.map((src) => ({
    msgs: src.keys().filter((k) => k.startsWith("aregoland_msg_")).map((k) => [k, src.get(k) ?? "[]"] as [string, string]),
    space: src.get("aregoland_space_chats"),
  })));
}

/**
 * 2912w: the media of moments (warm feed and cold archive) and of the diary lie
 * in their own IndexedDB stores; `daten.json` only carries their ids. Without
 * these refs the archive left them out silently.
 */
async function collectOtherMediaRefs(seen: Set<string>): Promise<ChatMediaRef[]> {
  let archived: string | null = null;
  // 3005: only the active profile's archived moments — their media, not the device's.
  try { archived = JSON.stringify(await readArchivedMomentsOfActiveProfile()); } catch { /* Archiv nicht lesbar — steht in kreis_archiv */ }
  return otherRefsOf<ChatMediaRef>({
    seen: [...seen], moments: localStorage.getItem("aregoland_moments"), archived, diary: localStorage.getItem("aregoland_diary_entries"),
  });
}

/**
 * 2912w: one lookup for every media origin. Chat media errors propagate (the
 * caller then reports the whole chat store as unreadable, as before); a failing
 * moment or diary store makes only that one item "missing".
 */
async function loadMediaForRef(ref: ChatMediaRef): Promise<{ kind: ChatMediaKind; dataUrl: string } | null> {
  if (ref.origin === "direct" || ref.origin === "space") {
    const media = await getChatMedia(ref.mediaId);
    return media ? { kind: media.kind, dataUrl: media.dataUrl } : null;
  }
  try {
    if (ref.origin === "moment") {
      const media = await getMomentMedia(ref.mediaId);
      // 1490bq: the cleanup rule moved the original to the own cloud — the small version lies here.
      const dataUrl = media?.inCloud ? (await getMomentMedia(momentSmallId(ref.mediaId)))?.dataUrl : media?.dataUrl;
      return dataUrl ? { kind: "photo", dataUrl } : null;
    }
    const media = await getDiaryMedia(ref.mediaId);
    // A preview-only device holds the reduced image; the original lies in the own cloud.
    const dataUrl = media?.dataUrl || media?.preview || "";
    return media && dataUrl ? { kind: media.kind === "voice" ? "voice" : "photo", dataUrl } : null;
  } catch {
    return null;
  }
}

/** Dekodiert einen Base64-DataURL in seine rohen Bytes. */
function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface GdprMediaKindStat { count: number; bytes: number; }

interface PresentMedia { ref: ChatMediaRef; kind: ChatMediaKind; ext: string; sizeBytes: number; }

export interface GdprMediaAnalysis {
  photo: GdprMediaKindStat;
  voice: GdprMediaKindStat;
  file: GdprMediaKindStat;
  /** Anzahl der Verweise, zu denen keine Bytes mehr da sind. */
  missing: number;
  /** true, wenn die Medien-Datenbank gar nicht lesbar war. */
  mediaUnavailable: boolean;
  /** Intern für den Bau — die tatsächlich vorhandenen Medien. */
  present: PresentMedia[];
  /** Intern für den Bau — die fehlenden Verweise (für `fehlende-medien.txt`). */
  missingRefs: ChatMediaRef[];
}

/**
 * Sieht nach, was tatsächlich exportiert würde: läuft die Medien-Verweise ab,
 * schlägt jeden in der Medien-Datenbank nach und misst ihn (ohne zu dekodieren)
 * — der Speicher bleibt bei EINEM Medium. 4457t: counting, sizes and endings
 * are the core's; this loads each medium once and hands its measures in.
 */
export async function analyzeGdprMedia(sources: readonly GdprPartSource[] = [ACTIVE_PART]): Promise<GdprMediaAnalysis> {
  // The words are fetched while the person still chooses: an export started offline then has them.
  void loadArchiveWords(i18n.language).catch(() => { /* the build asks again and says so */ });
  await whenCards();
  const chatRefs = collectChatMediaRefs(sources);
  // 2912w: photos/files outside chats live in the active profile's stores only.
  const refs = sources.includes(ACTIVE_PART)
    ? [...chatRefs, ...(await collectOtherMediaRefs(new Set(chatRefs.map((r) => r.mediaId))))]
    : chatRefs;
  const results: Array<LoadedMedia | null> = [];
  for (const ref of refs) {
    let media: { kind: ChatMediaKind; dataUrl: string } | null;
    try {
      media = await loadMediaForRef(ref);
    } catch {
      // Datenbank nicht lesbar — ehrlich gesagt, statt alles als „fehlend" zu führen.
      return analysisOf<GdprMediaAnalysis>(refs, "unavailable");
    }
    results.push(media
      ? { kind: media.kind, comma: media.dataUrl.indexOf(","), length: media.dataUrl.length, tail: media.dataUrl.slice(-2), head: media.dataUrl.slice(0, 512) }
      : null);
  }
  return analysisOf<GdprMediaAnalysis>(refs, results);
}

/** `fehlende-medien.txt` (4457t: the lines are the core's; the device's clock reads each time). */
function missingLines(missing: ChatMediaRef[]): ArchiveLine[] {
  return missingLinesOf(missing, missing.map((r) => chatMediaKindOf(r.type, r.fileMime)), missing.map((r) => {
    if (!r.timestamp) return { ms: null, offset: null };
    const d = new Date(r.timestamp);
    return Number.isNaN(d.getTime()) ? { ms: null, offset: null } : { ms: d.getTime(), offset: d.getTimezoneOffset() };
  }));
}

export interface GdprMediaSelection {
  /** Fotos & Videos beilegen. */
  photos: boolean;
  /** Sprachnachrichten beilegen. */
  voice: boolean;
}

/**
 * Baut das ZIP-Archiv: `daten.json`, den Ordner `medien/` mit den ausgewählten
 * Medien und — falls nötig — `fehlende-medien.txt`. Anhänge (`file`) sind wie
 * beim Sicherungs-Motor immer dabei; nur Fotos/Videos und Sprachnachrichten
 * hängen an der Auswahl. Jedes Medium wird hier frisch geladen und sofort in den
 * ZIP-Blob geschrieben — der Spitzen-Speicher bleibt bei EINEM Medium.
 */
/**
 * 1142o: the server's Art. 15 block as readable files. The sentences are the
 * server's; 6785: `auskunft.txt` says them in the app's language, and in every
 * language but German the server's own German text stands beside it, unchanged,
 * in `auskunft-deutsch.txt`. Without the server part there is no file.
 */
async function addInfoFiles(zip: ZipWriter, base: string, exportData: GdprExportResult, words: ArchiveWords): Promise<void> {
  const lines = infoLinesOf(exportData);
  if (!lines) return;
  if (words.language === "de") {
    zip.addText(`${base}auskunft.txt`, words.text(lines));
    return;
  }
  const [title, ...rest] = lines;
  zip.addText(`${base}auskunft.txt`, words.text([title, { p: [{ t: "info_translated" }] }, ...rest]));
  zip.addText(`${base}auskunft-deutsch.txt`, (await loadArchiveWords("de")).text(lines));
}

/**
 * 2941at — ANOTHER PROFILE IN THE SAME ARCHIVE (Aras 2941as, B: one backup
 * for all profiles before „Lokal löschen"). It stands in a folder of its own
 * with the same files the root carries for the active profile; its server
 * part was fetched with ITS identity, so it is signed with its own key. The
 * media of all parts lie together in the root's `medien/`.
 */
export interface GdprOtherPart {
  /** The folder in the archive, e.g. `profil-2-Arbeit/`. */
  folder: string;
  exportData: GdprExportResult;
}

/** `daten.json` and the readable notes of one part, under `base` (`""` = root). */
async function addPartFiles(zip: ZipWriter, base: string, exportData: GdprExportResult, words: ArchiveWords): Promise<void> {
  zip.addText(`${base}daten.json`, JSON.stringify(exportData, null, 2));
  // 1142o: Die Angaben nach Art. 15 Abs. 1 DSGVO zusätzlich als lesbare Datei.
  // Sie stehen ohnehin in `daten.json` (Kategorie `server_konto`), aber wer sein
  // Archiv öffnet, findet sie dort zwischen tausenden Zeilen JSON nicht — und
  // eine Auskunft, die niemand lesen kann, ist keine.
  await addInfoFiles(zip, base, exportData, words);

  // 1178: Was vom Server nicht zu holen war, wird benannt — VOR dem
  // Medien-Ausstieg unten, sonst verschwindet der Hinweis genau dann, wenn
  // ohnehin schon etwas schiefgeht.
  if (exportData.gaps?.length) zip.addText(`${base}fehlende-daten.txt`, words.text(gapLinesOf(exportData.gaps)));

  // 1726: Was bewusst weggelassen wurde — ebenfalls VOR dem Medien-Ausstieg
  // unten, aus demselben Grund: der Hinweis darf nicht genau dann verschwinden,
  // wenn ohnehin schon etwas schiefgeht.
  if (exportData.omissions?.length) {
    zip.addText(`${base}nicht-im-export.txt`, words.text(omissionLinesOf(exportData.omissions)));
  }
}

export async function buildGdprArchive(
  exportData: GdprExportResult | null,
  analysis: GdprMediaAnalysis,
  selection: GdprMediaSelection,
  others: readonly GdprOtherPart[] = [],
): Promise<Blob> {
  await whenCards();
  const words = await loadArchiveWords(i18n.language);
  const zip = new ZipWriter(new Date());
  // `null` = the active profile was deselected in the rescue (2941at); the
  // root then carries only the media of the parts that were chosen.
  if (exportData) await addPartFiles(zip, "", exportData, words);
  for (const part of others) await addPartFiles(zip, part.folder, part.exportData, words);

  // Medien-Speicher war beim Analysieren nicht lesbar: daten.json + eine ehrliche
  // Notiz, statt still ein medienloses Archiv.
  if (analysis.mediaUnavailable) {
    zip.addText("medien-nicht-lesbar.txt", words.text(unavailableLinesOf()));
    return zip.finish();
  }

  const missing: ChatMediaRef[] = [...analysis.missingRefs];
  // 4457t: which media go in under which name is the core's (the choice per kind).
  for (const { index, path } of archivePlanOf(analysis.present, selection)) {
    const m = analysis.present[index];
    try {
      const media = await loadMediaForRef(m.ref);
      if (!media) { missing.push(m.ref); continue; } // zwischen Analyse und Bau verschwunden
      zip.addFile(path, dataUrlToBytes(media.dataUrl));
    } catch {
      // Ein DB-Fehler ODER kaputtes Base64 (atob wirft) bei EINEM Medium darf den
      // ganzen Export nicht abreißen — es wandert sichtbar in die Fehl-Liste, der
      // Rest des Archivs entsteht trotzdem. Dieselbe Linie wie collectChatMediaRefs.
      missing.push(m.ref);
    }
  }

  if (missing.length) zip.addText("fehlende-medien.txt", words.text(missingLines(missing)));
  return zip.finish();
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Sammelt die vollständigen Daten (lokal + Server-Konto), baut das ZIP-Archiv
 * mit der gewählten Medien-Auswahl und stößt den Download an. `analysis` kommt
 * aus {@link analyzeGdprMedia} (für die Vorab-Ansicht).
 */
/** 2941at: a sleeping profile chosen for the archive — its folder and its source. */
export interface GdprOtherChoice {
  folder: string;
  source: GdprPartSource;
}

/** A part's folder in the archive: `profil-<n>-<name>/`. */
function partFolderName(index: number, name: string): string {
  return folderNameOf(index, name);
}

/**
 * 3403 — THE PERSON'S FURTHER IDENTITIES (profiles, 2.7.3). Since 3301 (H5f) a
 * profile is made in place and never becomes the active namespace, so the
 * active part above carries none of what the server holds under it: its device
 * rows, its AL-ID, its push token. Each gets a folder of its own, with its
 * record on this device and its server part, signed with ITS key — the server
 * answers a profile device with that profile's rows (`sammleKontoKontext`).
 *
 * A HIDDEN identity is left out without a word (2.7.4: nothing on this device
 * gives it away); shown again with the unlock secret, it is in the next export.
 * The one active on this page is the active part already.
 */
export async function collectIdentityParts(firstIndex: number): Promise<GdprOtherPart[]> {
  await whenCards(); // the part's assembly and the private-key strip are the core's (cards module)
  const records = listIdentities();
  const bindings = listBindings();
  const chosen = exportAsk<number[]>({ q: "identityChosen", input: JSON.stringify({ records, active: activeSignalIdentityId() }) });
  const parts: GdprOtherPart[] = [];
  let index = firstIndex;
  for (const n of chosen) {
    const record = records[n];
    const keys = readIdentityKeys(record.id);
    // One after the other, like the parts above (1178).
    const server = keys
      ? await fetchServerPart(keys.deviceId, keys.publicKeyJwk,
        (data) => signData({ keyType: "jwk", privateKeyJwk: keys.privateKeyJwk }, data))
      : null;
    const exportData = JSON.parse(exportAsk<string>({ q: "identityPart", input: JSON.stringify({
      record, bindings, exportDate: new Date().toISOString(), appVersion: appStateLabel(), server,
    }) })) as GdprExportResult;
    parts.push({ folder: partFolderName(index++, record.nickname), exportData });
  }
  return parts;
}

/** The identity a part signs its server request with — read from that part. */
function identityOfPart(src: GdprPartSource): UserIdentity | null {
  try {
    const raw = src.get("aregoland_identity");
    return raw ? (JSON.parse(raw) as UserIdentity) : null;
  } catch {
    return null;
  }
}

export async function downloadGdprArchive(
  identity: UserIdentity | null,
  selection: GdprMediaSelection,
  analysis: GdprMediaAnalysis,
  /** 2941at: the sleeping profiles that go along; `includeActive: false` leaves the active one out. */
  parts: { includeActive?: boolean; others?: readonly GdprOtherChoice[] } = {},
): Promise<void> {
  const exportData = parts.includeActive === false ? null : await collectGdprExportFull(identity);
  // One after the other, not in parallel: a passkey account signs with a
  // browser prompt, and the browser allows one at a time (1178).
  const others: GdprOtherPart[] = [];
  for (const o of parts.others ?? []) {
    others.push({ folder: o.folder, exportData: await collectGdprExportFull(identityOfPart(o.source), o.source) });
  }
  // 3403: the further identities live in the active part's stores — they go with it.
  if (exportData) others.push(...await collectIdentityParts(others.length + 1));
  const blob = await buildGdprArchive(exportData, analysis, selection, others);
  const date = todayLocal();
  downloadBlob(blob, `aregoland-datenexport-${date}.zip`);
}

// ── ARE-308 Phase 4: GDPR Re-Import — `gdpr-export-import.ts` (4457f: its rules on the core) ──
export {
  validateGdprImport, GDPR_IMPORT_EXCLUDED, gdprUnhandledExportKeys, importGdprExport, readGdprFile, importGdprData,
  type GdprImportExclusion, type GdprImportResult, type GdprArchiveImportResult,
} from "@/app/lib/gdpr-export-import";
