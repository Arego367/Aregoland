/**
 * The archive around the data export's `daten.json` — the part of
 * `gdpr-export.ts` whose rules run in the core (4457t: card 0 part
 * `dataExport`, `core/src/cards/app/export_archive.rs`, cards module): which
 * media references the export follows, the analysis, which media go in under
 * which name, the lines of the archive's texts for people and a further identity's folder
 * name. `gdpr-export.ts` reads the keys and the media stores and builds the zip.
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import type { ArchiveLine } from "@/app/lib/gdpr-export-words";

const ask = <T,>(q: string, input: unknown): T => queryCard<T>(CoreCard.App, { dataExport: { q, input: JSON.stringify(input) } });
const text = <T,>(q: string, input: unknown): T => JSON.parse(ask<string>(q, input)) as T;

/** The media refs of the chats: per part its history keys (`[key, raw]`, in its order) and its house chats. */
export function chatRefsOf<R>(sources: Array<{ msgs: Array<[string, string]>; space: string | null }>): R[] {
  return text<R[]>("archiveChatRefs", { sources });
}

/** The refs of moments (warm feed and archive) and of the diary, past the ids already `seen`. */
export function otherRefsOf<R>(input: { seen: unknown[]; moments: string | null; archived: string | null; diary: string | null }): R[] {
  return text<R[]>("archiveOtherRefs", input);
}

/** What the web found per ref: `null` = no bytes; else the kind and the data URL's measures. */
export interface LoadedMedia { kind: string; comma: number; length: number; tail: string; head: string }

/** The analysis, from what was loaded — or the store could not be read at all. */
export function analysisOf<A>(refs: unknown[], results: Array<LoadedMedia | null> | "unavailable"): A {
  return text<A>("archiveAnalyze", results === "unavailable" ? { unavailable: true } : { refs, results });
}

/** The media that go in under the person's choice, and their names. */
export function archivePlanOf(present: unknown[], selection: { photos: boolean; voice: boolean }): Array<{ index: number; path: string }> {
  return ask("archivePlan", { present, selection });
}

// ── the readable files, planned by the core; `gdpr-export-words.ts` words them ──

/** `fehlende-medien.txt` — `kinds` per ref (photo/voice/file), `whens` its time as the device reads it. */
export function missingLinesOf(refs: unknown[], kinds: string[], whens: Array<{ ms: number | null; offset: number | null }>): ArchiveLine[] {
  return ask("archiveMissingLines", { refs, kinds, whens });
}

export const gapLinesOf = (gaps: unknown[]): ArchiveLine[] => ask("archiveGapLines", { gaps });
export const omissionLinesOf = (omissions: unknown[]): ArchiveLine[] => ask("archiveOmissionLines", { omissions });
export const unavailableLinesOf = (): ArchiveLine[] => ask("archiveUnavailableLines", {});
/** `auskunft.txt` from the server's Art. 15 block, or `null` without one. */
export const infoLinesOf = (exportData: { categories: unknown[] }): ArchiveLine[] | null => ask("archiveInfoLines", { categories: exportData.categories });
/** A further identity's folder: `profil-<n>-<name>/` (the name NFC-normalized here). */
export const folderNameOf = (index: number, name: string): string => text("archiveFolder", { index, name: name.normalize("NFC") });
