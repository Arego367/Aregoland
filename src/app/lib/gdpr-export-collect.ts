/**
 * What goes into the data export's `daten.json` (DSGVO Art. 15/20) — the part
 * of `gdpr-export.ts` whose rules run in the core (4457e: card 0 part
 * `dataExport`, `core/src/cards/app/data_export.rs`, cards module): the key
 * table, collecting a part, the omissions, dropping every private key, the
 * server part's verdict. This file reads the keys of a part and hands them in;
 * `gdpr-export.ts` builds the archive around it.
 */
import { appStateLabel } from "@/app/lib/app-state";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";
import type { GdprExportGap, GdprExportResult, GdprPartSource } from "@/app/lib/gdpr-export";

/** Resolves once the export's rules are there (the cards module, card 0.134.5). */
export function exportReady(): Promise<void> {
  return whenCards();
}

/**
 * Which keys of the device belong to which category of the export (the chat
 * histories by prefix). 4457e: the table is the core's (`TABLE` in
 * `core/src/cards/app/data_export.rs`, with every key's reason there); it
 * fills from the core on first touch.
 */
export const EXPORT_KEYS: { category: string; keys: string[]; prefix?: string }[] = filledOnTouch<{ category: string; keys: string[]; prefix?: string }[]>([], (target) => {
  for (const c of exportAsk<{ categories: Array<{ category: string; keys: string[]; prefix?: string }> }>({ q: "table" }).categories) target.push(c);
});

export function exportAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { dataExport: question });
}

/**
 * Entfernt rekursiv jedes private Schlüsselmaterial (286) — the core's
 * `strip`, also for the server part and the moment archive.
 */
export function stripPrivateJwksDeep(value: unknown): unknown {
  return JSON.parse(exportAsk<string>({ q: "strip", input: JSON.stringify({ value: value ?? null }) }));
}

/**
 * 1726 — Was die Auskunft bewusst NICHT enthält, und warum. Two forms:
 * `scope: "key"` (the whole key stays out) and `scope: "field"` (only
 * `keepFields` come along). The ONE list cuts the export, stands in the
 * archive (`nicht-im-export.txt`) and is half of the guard — its entries and
 * their sentences are the core's (`OMISSIONS` in `data_export.rs`).
 */
export interface GdprExportOmission {
  /** Der localStorage-Schlüssel, um den es geht. */
  key: string;
  scope: "key" | "field";
  /** Nur bei `scope: "field"`: die Felder, die bleiben. Alles andere fällt. */
  keepFields?: readonly string[];
  /** Ein Satz für Menschen — er landet wortwörtlich im Archiv. */
  reason: string;
}

/** Die Liste selbst — filled from the core on first touch. */
export const GDPR_EXPORT_OMISSIONS: readonly GdprExportOmission[] = filledOnTouch<GdprExportOmission[]>([], (target) => {
  for (const o of JSON.parse(exportAsk<{ omissions: string }>({ q: "table" }).omissions) as GdprExportOmission[]) target.push(o);
});

/** The server part's verdict — `null` when it was taken, else the gap it leaves. */
export function serverGapOf(stage: Record<string, unknown>): GdprExportGap | null {
  return exportAsk<GdprExportGap | null>({ q: "serverGap", input: JSON.stringify(stage) });
}

/**
 * Collect all user data into a structured export object. 4457e: the core
 * names the keys it needs (`plan`), this reads them from the part — the
 * prefixed ones in the store's order — and the core builds the categories,
 * cuts the omissions and drops every private key (`collect`).
 */
export function collectGdprExport(src: GdprPartSource): GdprExportResult {
  const plan = exportAsk<{ keys: string[]; prefixes: string[] }>({ q: "plan" });
  const raws = plan.keys.map((k) => [k, src.get(k)]);
  const prefixed: Array<[string, string]> = [];
  for (const key of src.keys()) {
    if (!plan.prefixes.some((p) => key.startsWith(p))) continue;
    const raw = src.get(key);
    if (raw !== null) prefixed.push([key, raw]);
  }
  return JSON.parse(exportAsk<string>({
    q: "collect",
    input: JSON.stringify({ raws, prefixed, exportDate: new Date().toISOString(), appVersion: appStateLabel() }),
  })) as GdprExportResult;
}

