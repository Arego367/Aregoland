/**
 * Wolke — Auslagern: Ordner-Filter + Bereinigen-Plan (Aufgabe 577d, Schicht 2).
 *
 * Reine, seiteneffekt-freie Schicht (kein localStorage, kein Netz, keine Krypto)
 * — damit das Modell eigenständig testbar bleibt (der Smoke dazu fiel im Schnitt 2870a69d).
 * Die Anbindung an Index/Anbieter/Cache liegt in `cloud-offload-engine.ts`.
 *
 * Das AUSLAGERN ist der Zweck der Wolke (Schicht 2): ein Ordner wird einem
 * Cloud-Anbieter zugewiesen (Provider-Kette, siehe `cloud-api.ts`) und bekommt
 * einen Filter nach Datei-Art — drei Vorlagen (Fotos/Videos/Dokumente) plus
 * eigene Datei-Endungen. Nur Dateien, die der Filter trifft, sind fürs Auslagern
 * + Bereinigen vorgemerkt.
 *
 * EISERNE REGEL dieses Systems (aus dem Gespräch, Deckblatt 577):
 *  - NIE automatisch von Geräten löschen beim Auslagern. Der Bereinigen-Loop
 *    läuft NUR auf Knopfdruck und ist reversibel (die Cloud ist das Sicherungs-
 *    netz). Endgültig (hart) löschen bleibt Handarbeit.
 *  - Lokal erst freigeben, wenn die Datei sicher in der Wolke liegt (in Schritt D
 *    per Existenz-Prüfung beim Anbieter, in Schritt E zusätzlich per Fingerabdruck).
 */

import { queryCard, CoreCard } from '@/app/lib/core/app-core';

// 3835ak: the filter, its matching and the clean-up plan are the core's
// (`core/src/cards/cloud/offload.rs`, card 10 10.45).
const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { offload: q });
/** A filter (or anything stored as one) as the core reads it. */
const filterText = (f: unknown): string | null => (f === undefined || f === null ? null : JSON.stringify(f) ?? null);

/** Die drei Datei-Art-Vorlagen — identisch zur Wolke-Statistik / Nest-Bereichen. */
export type OffloadKind = 'photos' | 'videos' | 'documents';

export const OFFLOAD_KINDS: readonly OffloadKind[] = ['photos', 'videos', 'documents'] as const;

/**
 * Der Auslagern-Filter eines Ordners: welche Datei-Arten sollen ausgelagert +
 * bereinigt werden. `kinds` sind die drei Vorlagen, `extensions` sind eigene
 * Datei-Endungen (klein, ohne Punkt — z.B. `["raw", "psd"]`). Ein leerer Filter
 * (keine Vorlage, keine Endung) bedeutet: nichts ausgelagert.
 */
export interface OffloadFilter {
  kinds: OffloadKind[];
  extensions: string[];
}

export const EMPTY_OFFLOAD_FILTER: OffloadFilter = { kinds: [], extensions: [] };

/** Ein Filter ist leer, wenn weder Vorlage noch eigene Endung gewählt ist. */
export function isOffloadFilterEmpty(filter: OffloadFilter | null | undefined): boolean {
  return rules<boolean>({ q: 'isEmpty', filter: filterText(filter) });
}

/** Endung kleinschreiben, führende Punkte weg, getrimmt. Leere bleiben leer. */
export function normalizeExtension(raw: string): string {
  return rules<string>({ q: 'normalizeExtension', raw });
}

/** Die Datei-Endung eines Namens (klein, ohne Punkt) — leer wenn keine. */
export function extensionOf(name: string): string {
  return rules<string>({ q: 'extensionOf', name });
}

/** Filter aus unbekannten Daten robust einlesen (vorwärtskompatibel). */
export function normalizeOffloadFilter(raw: unknown): OffloadFilter {
  return JSON.parse(rules<string>({ q: 'filter', filter: filterText(raw) })) as OffloadFilter;
}

/** Minimal-Form einer Datei fürs Filtern (vermeidet Import-Zyklus zu cloud-api). */
export interface OffloadFileLike {
  name: string;
  mime_type: string;
}

/**
 * Trifft der Filter diese Datei? Treffer, wenn ihre Datei-Art (`areaForMime`)
 * eine gewählte Vorlage ist ODER ihre Endung in `extensions` steht.
 */
export function fileMatchesOffloadFilter(file: OffloadFileLike, filter: OffloadFilter): boolean {
  return rules<boolean[]>({ q: 'matches', filter: filterText(filter), files: [{ name: file.name, mime_type: file.mime_type }] })[0];
}

// ── Bereinigen-Plan ───────────────────────────────────────────────────────────

/** Stand einer auslagerungs-fähigen Datei auf DIESEM Gerät. */
export interface OffloadFileEntry {
  fileId: string;
  sizeBytes: number;
  /** Hält dieses Gerät noch eine lokale Kopie (IndexedDB-Cache)? */
  cachedLocally: boolean;
  /** Liegt die Datei sicher beim Anbieter? (Existenz-Prüfung D / Fingerabdruck E) */
  inCloud: boolean;
}

/**
 * Der Bereinigen-Plan eines Geräts: was kann freigegeben werden, was muss erst
 * hochgeladen werden. Rein abgeleitet — kein Seiteneffekt.
 */
export interface OffloadCleanupPlan {
  /** Sicher in der Wolke UND lokal noch vorhanden → freigebbar. */
  cleanable: OffloadFileEntry[];
  /** Noch nicht in der Wolke (lokal vorhanden) → muss zuerst hochgeladen werden. */
  needsUpload: OffloadFileEntry[];
  /** Schon in der Wolke, lokal nicht (mehr) vorhanden → nichts zu tun. */
  alreadyClean: OffloadFileEntry[];
  cleanableBytes: number;
  needsUploadBytes: number;
}

export function planOffloadCleanup(entries: OffloadFileEntry[]): OffloadCleanupPlan {
  const p = rules<{ cleanable: number[]; needsUpload: number[]; alreadyClean: number[]; cleanableBytes: number; needsUploadBytes: number }>({
    q: 'plan', entries: entries.map((e) => ({ cachedLocally: e.cachedLocally, inCloud: e.inCloud, sizeBytes: e.sizeBytes })),
  });
  return {
    cleanable: p.cleanable.map((i) => entries[i]),
    needsUpload: p.needsUpload.map((i) => entries[i]),
    alreadyClean: p.alreadyClean.map((i) => entries[i]),
    cleanableBytes: p.cleanableBytes,
    needsUploadBytes: p.needsUploadBytes,
  };
}
