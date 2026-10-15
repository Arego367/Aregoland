/**
 * The manual's chapters for this device, their texts and the ONE search over
 * them (3295m). Three places search the Bedienung — the reader itself
 * (BedienungTab), the card „Wie können wir helfen?" on the Help menu and the
 * hints „Vielleicht hilft das schon" while a request is written — and they must
 * find the same thing, so the rule stands here once.
 *
 * Level first (1057k, card 2.3.2): the index is filtered by `mayReadBedienung`
 * at the source, and only its chapters are ever fetched — a chapter above the
 * device's level never comes onto the device, whichever of the three asks.
 */
import { useEffect, useMemo, useState } from "react";
import bedienungIndexAlle, { loadBedienungBody, type BedienungEntry } from "../data/bedienung-index.generated";
import { mayReadBedienung, FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";

/** The chapters this device's level may read; follows a level change. */
export function useBedienungIndex(): BedienungEntry[] {
  const [fskTick, setFskTick] = useState(0);
  useEffect(() => {
    const apply = () => setFskTick((n) => n + 1);
    window.addEventListener(FSK_UPDATED_EVENT, apply);
    window.addEventListener("storage", apply);
    return () => {
      window.removeEventListener(FSK_UPDATED_EVENT, apply);
      window.removeEventListener("storage", apply);
    };
  }, []);
  // fskTick is the re-read mark: mayReadBedienung reads the stored level itself.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => bedienungIndexAlle.filter((e) => mayReadBedienung(e.file)), [fskTick]);
}

/**
 * 2941ab: a chapter's text is fetched when it is needed — `files` names which.
 * A failed fetch is not tried again while it stays wanted; `retry` clears that.
 */
export function useBedienungBodies(index: BedienungEntry[], files: readonly string[]) {
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, true>>({});
  const key = files.join("\n");
  useEffect(() => {
    let alive = true;
    for (const file of files) {
      if (file in bodies || failed[file] || !index.some((e) => e.file === file)) continue;
      loadBedienungBody(file).then(
        (body) => { if (alive) setBodies((b) => ({ ...b, [file]: body })); },
        () => { if (alive) setFailed((f) => ({ ...f, [file]: true })); },
      );
    }
    return () => { alive = false; };
    // `key` stands for `files`; a new array with the same names asks nothing new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, index, bodies, failed]);
  return { bodies, failed, retry: () => setFailed({}) };
}

/**
 * The reader's search: the query in a chapter's title or text, case-blind.
 * `ranked` (the Help card, which shows only the first three): a title hit
 * first, then the chapters that name the query most often; otherwise the
 * manual's own order, as the reader lists it.
 */
export function bedienungTreffer(
  index: BedienungEntry[], bodies: Record<string, string>, query: string, ranked = false,
): BedienungEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return index;
  const hits = index.filter((e) => e.title.toLowerCase().includes(q) || (bodies[e.file] ?? "").toLowerCase().includes(q));
  if (!ranked) return hits;
  const rang = (e: BedienungEntry) =>
    (e.title.toLowerCase().includes(q) ? 1_000_000 : 0) + ((bodies[e.file] ?? "").toLowerCase().split(q).length - 1);
  return hits.map((e) => ({ e, r: rang(e) })).sort((a, b) => b.r - a.r).map((x) => x.e);
}

/** The manual's table of contents — it names every subject, so it is no hint for one. */
const UEBERSICHT = /^0 /;

/** Words that say nothing about a subject — left out of the hints. */
const FUELLWOERTER = new Set([
  "aber", "alle", "auch", "dann", "dass", "denn", "dein", "deine", "dich", "diese", "dieser", "doch", "eine", "einem",
  "einen", "einer", "etwas", "geht", "habe", "haben", "hier", "immer", "kann", "keine", "mein", "meine", "meinem",
  "meinen", "meiner", "mich", "mehr", "nicht", "noch", "nur", "oder", "schon", "sein", "seit", "sich", "sind", "soll",
  "und", "unter", "warum", "weil", "wenn", "werden", "wieder", "wird", "wurde", "über", "zwei",
]);

/**
 * „Vielleicht hilft das schon" (3295m): the chapters a request in the making
 * speaks of — each word of four letters or more that is not filler, found in a
 * chapter's title (counts three) or text (counts one). At least two points,
 * the best `max` first; the table of contents never. Nothing before the text
 * has seven characters.
 */
export function bedienungVorschlaege(
  index: BedienungEntry[], bodies: Record<string, string>, text: string, max = 2,
): BedienungEntry[] {
  if (text.trim().length < 7) return [];
  const woerter = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter((w) => !FUELLWOERTER.has(w));
  if (!woerter.length) return [];
  const bewertet = index.filter((e) => !UEBERSICHT.test(e.file)).map((e) => {
    const titel = e.title.toLowerCase();
    const body = (bodies[e.file] ?? "").toLowerCase();
    let punkte = 0;
    for (const w of woerter) punkte += titel.includes(w) ? 3 : body.includes(w) ? 1 : 0;
    return { e, punkte };
  });
  return bewertet.filter((x) => x.punkte >= 2).sort((a, b) => b.punkte - a.punkte).slice(0, max).map((x) => x.e);
}
