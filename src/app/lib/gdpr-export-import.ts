/**
 * Playing a data export back (DSGVO Art. 20) — the part of `gdpr-export.ts`
 * whose rules run in the core (4457f: card 0 part `dataExport`,
 * `core/src/cards/app/data_import.rs`, cards module): which file reads as an
 * export, which keys come back and which are excluded and why, which media of
 * an archive go back under which id, kind, origin and type, what is still
 * missing. Here: parsing the file, reading the zip, the bytes and their data
 * URL, the writes to the store and the media store, the kind a message names
 * (`chatMediaKindOf`, card 4).
 *
 * Order is the whole safety of an archive: first the media bytes, then the
 * messages that point at them — else they point at media that are not there
 * yet (the empty bubbles of 832c).
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";
import { putChatMedia, hasChatMedia, chatMediaKindOf, type ChatMediaKind, type ChatMediaOrigin } from "@/app/lib/chat-media";
import { looksLikeZip, listZipEntries, readStoredEntry } from "@/app/lib/zip-reader";
import { writeLocal, movedLocalKey } from "@/app/lib/local-store";
import type { GdprExportResult } from "@/app/lib/gdpr-export";

const ask = <T,>(q: string, input: unknown): T => queryCard<T>(CoreCard.App, { dataExport: { q, input: JSON.stringify(input) } });
const text = <T,>(q: string, input: unknown): T => JSON.parse(ask<string>(q, input)) as T;

/** Validiert, ob eine JSON-Datei ein gültiger GDPR-Export ist. */
export function validateGdprImport(data: unknown): data is GdprExportResult {
  return ask<boolean>("importValid", { data });
}

/**
 * What stands in the export but never comes back, and why — for people
 * (the core's `EXCLUDED`). A key here is named in the answer, never silently
 * dropped (1272).
 */
export const GDPR_IMPORT_EXCLUDED: Record<string, string> = filledOnTouch<Record<string, string>>({}, (target) => {
  Object.assign(target, text<Record<string, string>>("importExcluded", {}));
});

/** Exported keys with no answer (neither restored nor excluded) — must stay empty. */
export function gdprUnhandledExportKeys(): string[] {
  return ask<string[]>("importUnhandled", {});
}

/** Ein Schlüssel aus der Datei, der absichtlich nicht zurückgeschrieben wurde. */
export interface GdprImportExclusion {
  key: string;
  /** Der Grund aus {@link GDPR_IMPORT_EXCLUDED} — für Menschen lesbar. */
  reason: string;
}

export interface GdprImportResult {
  restoredCategories: string[];
  restoredKeys: number;
  skippedCategories: string[];
  /** Keys that stood in the file and were not written back on purpose (only those present). */
  excludedKeys: GdprImportExclusion[];
}

/**
 * Importiert Daten aus einem GDPR-Export zurück in localStorage — the keys
 * the core names, each through the store door (1685: only keys of the
 * category's list).
 */
export function importGdprExport(data: GdprExportResult): GdprImportResult {
  const plan = text<{ writes: Array<[string, string]>; result: GdprImportResult }>("importPlan", { data });
  for (const [key, value] of plan.writes) writeLocal(movedLocalKey(key), value);
  return plan.result;
}

/** Liest und parst eine GDPR-Export JSON-Datei. */
export function readGdprFile(jsonString: string): GdprExportResult | null {
  let data: unknown;
  try {
    data = JSON.parse(jsonString);
  } catch {
    return null;
  }
  return validateGdprImport(data) ? data : null;
}

/** Bytes → Base64 (blockweise, damit auch große Medien den Stack nicht sprengen). */
function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

interface ImportedRef { mediaId: string; origin: ChatMediaOrigin; type?: string; fileMime?: string; kind: ChatMediaKind }

/** The media the exported messages carry, each with the kind its message names. */
function refsOf(data: GdprExportResult): ImportedRef[] {
  return text<Omit<ImportedRef, "kind">[]>("importRefs", { data }).map((r) => ({ ...r, kind: chatMediaKindOf(r.type, r.fileMime) }));
}

export interface GdprArchiveImportResult extends GdprImportResult {
  /** true = ZIP-Archiv (neu, mit Medien), false = reine JSON-Datei (alt). */
  fromArchive: boolean;
  /** Wie viele Medien-Bytes zurückgeschrieben wurden. */
  restoredMedia: number;
  /** Verweise ohne Inhalt nach dem Rückspielen, je Art. */
  missingPhotos: number;
  missingVoice: number;
  missingFiles: number;
}

/** Writes the media of `medien/` back, as the core plans them; returns how many. */
async function restoreArchiveMedia(bytes: Uint8Array, entries: ReturnType<typeof listZipEntries>, refs: ImportedRef[]): Promise<number> {
  const plan = text<Array<{ index: number; mediaId: string; kind: ChatMediaKind; origin: ChatMediaOrigin; mime: string }>>(
    "importMediaPlan", { names: entries.map((e) => e.name), refs },
  );
  let restored = 0;
  for (const p of plan) {
    let data: Uint8Array;
    try {
      data = readStoredEntry(bytes, entries[p.index]);
    } catch {
      continue; // fremd komprimiert o.Ä. — nicht lesbar, zählt später als „fehlt"
    }
    try {
      await putChatMedia({ id: p.mediaId, kind: p.kind, origin: p.origin, dataUrl: `data:${p.mime};base64,${bytesToBase64(data)}`, storedAt: new Date().toISOString() });
      restored++;
    } catch {
      // Ein Medium, das sich nicht ablegen lässt, darf den Import nicht abreißen.
    }
  }
  return restored;
}

/** After the import: per kind how many refs have no bytes here (`hasChatMedia` asks without loading). */
async function countMissingMedia(refs: ImportedRef[]): Promise<{ photos: number; voice: number; files: number }> {
  const present: boolean[] = [];
  for (const r of refs) {
    let has = false;
    try { has = await hasChatMedia(r.mediaId); } catch { has = false; }
    present.push(has);
  }
  return ask("importMissing", { kinds: refs.map((r) => r.kind), present });
}

async function finish(data: GdprExportResult, fromArchive: boolean, restoreMedia: (refs: ImportedRef[]) => Promise<number>): Promise<GdprArchiveImportResult> {
  const refs = refsOf(data);
  const restoredMedia = await restoreMedia(refs);
  const base = importGdprExport(data);
  const missing = await countMissingMedia(refs);
  return { ...base, fromArchive, restoredMedia, missingPhotos: missing.photos, missingVoice: missing.voice, missingFiles: missing.files };
}

/**
 * Spielt einen DSGVO-Export zurück: ein ZIP-Archiv (neu, mit Medien — erst
 * die Bytes, dann die Nachrichten; `daten.json` muss darin stehen) oder eine
 * reine JSON-Datei (alt, ohne Medien). In beiden Fällen wird gezählt, zu wie
 * vielen Verweisen keine Bytes da sind.
 */
export async function importGdprData(input: ArrayBuffer | Uint8Array): Promise<GdprArchiveImportResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (looksLikeZip(bytes)) {
    const entries = listZipEntries(bytes);
    const datenEntry = entries.find((e) => e.name === "daten.json");
    if (!datenEntry) throw new Error("gdpr_import_no_daten");
    const data = readGdprFile(new TextDecoder().decode(readStoredEntry(bytes, datenEntry)));
    if (!data) throw new Error("gdpr_import_invalid");
    return finish(data, true, (refs) => restoreArchiveMedia(bytes, entries, refs));
  }
  const data = readGdprFile(new TextDecoder().decode(bytes));
  if (!data) throw new Error("gdpr_import_invalid");
  return finish(data, false, async () => 0);
}
