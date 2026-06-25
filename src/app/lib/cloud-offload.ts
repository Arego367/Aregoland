/**
 * Wolke — Auslagern: Ordner-Filter + Bereinigen-Plan (Aufgabe 577d, Schicht 2).
 *
 * Reine, seiteneffekt-freie Schicht (kein localStorage, kein Netz, keine Krypto)
 * — damit das Modell eigenständig testbar bleibt (`tests/cloud-offload.smoke.mjs`).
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

import { areaForMime } from '@/app/lib/nest/nest-types';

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

/** Vorlage „alles" — alle drei Datei-Arten. */
export function allKindsFilter(): OffloadFilter {
  return { kinds: [...OFFLOAD_KINDS], extensions: [] };
}

/** Ein Filter ist leer, wenn weder Vorlage noch eigene Endung gewählt ist. */
export function isOffloadFilterEmpty(filter: OffloadFilter | null | undefined): boolean {
  return !filter || (filter.kinds.length === 0 && filter.extensions.length === 0);
}

/** Endung kleinschreiben, führende Punkte weg, getrimmt. Leere bleiben leer. */
export function normalizeExtension(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\.+/, '');
}

/** Die Datei-Endung eines Namens (klein, ohne Punkt) — leer wenn keine. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

/** Filter aus unbekannten Daten robust einlesen (vorwärtskompatibel). */
export function normalizeOffloadFilter(raw: unknown): OffloadFilter {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_OFFLOAD_FILTER };
  const obj = raw as Partial<Record<keyof OffloadFilter, unknown>>;
  const kinds = Array.isArray(obj.kinds)
    ? (obj.kinds.filter((k): k is OffloadKind => OFFLOAD_KINDS.includes(k as OffloadKind)))
    : [];
  const extensions = Array.isArray(obj.extensions)
    ? Array.from(new Set(obj.extensions
        .map((e) => (typeof e === 'string' ? normalizeExtension(e) : ''))
        .filter((e) => e.length > 0)))
    : [];
  return { kinds: Array.from(new Set(kinds)), extensions };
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
  if (filter.kinds.includes(areaForMime(file.mime_type))) return true;
  const ext = extensionOf(file.name);
  return ext.length > 0 && filter.extensions.includes(ext);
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
  const cleanable: OffloadFileEntry[] = [];
  const needsUpload: OffloadFileEntry[] = [];
  const alreadyClean: OffloadFileEntry[] = [];
  for (const e of entries) {
    if (!e.cachedLocally) {
      // Keine lokale Kopie auf diesem Gerät — egal ob in der Wolke oder nicht,
      // hier gibt es nichts zu bereinigen.
      if (e.inCloud) alreadyClean.push(e);
      continue;
    }
    if (e.inCloud) cleanable.push(e);
    else needsUpload.push(e);
  }
  return {
    cleanable,
    needsUpload,
    alreadyClean,
    cleanableBytes: cleanable.reduce((s, e) => s + (e.sizeBytes || 0), 0),
    needsUploadBytes: needsUpload.reduce((s, e) => s + (e.sizeBytes || 0), 0),
  };
}
