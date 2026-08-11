/**
 * Sprachen nachladen statt vorab bündeln (Card 0.30).
 *
 * Die Sprachdateien werden NICHT mehr statisch importiert. `locales.generated.ts`
 * hält je Sprache einen dynamischen Import; daraus macht Vite ein eigenes Stück
 * pro Sprache, und geladen wird genau das eine, das der Nutzer eingestellt hat.
 *
 * Reihenfolge beim Laden:
 *   1. Was auf dem Gerät liegt und zum laufenden Bau-Stand passt (kein Netz nötig).
 *   2. Sonst das Stück aus dem Bündel (im Browser über das Netz, in der eigenen
 *      App aus der ausgelieferten Datei) — und ablegen für das nächste Mal.
 *   3. Klappt das nicht (ohne Netz), der abgelegte Stand eines ÄLTEREN Baus:
 *      alte Texte sind besser als rohe Schlüssel.
 *   4. Sonst ein Fehler — dann muss die Oberfläche sagen, dass diese Sprache
 *      einmal Internet braucht.
 */

import { LOCALE_LOADERS, LOCALE_INFOS, type LocaleInfo } from "./locales.generated";
import { keepOnlyCachedLocale, readCachedLocale, writeCachedLocale, currentBuild } from "./locale-store";

export type LocaleTree = Record<string, unknown>;

export interface LoadedLocale {
  data: LocaleTree;
  /** Woher die Texte kommen. */
  source: "bundle" | "device";
  /** Vom Gerät, aber aus einem älteren Bau — die Oberfläche darf nachladen. */
  stale: boolean;
}

/** Sprachcodes, für die es eine Datei gibt (automatisch aus dem Ordner). */
export const LOCALE_CODES: string[] = LOCALE_INFOS.map((info) => info.code);

export function knowsLanguage(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(LOCALE_LOADERS, code);
}

/** Wie groß der Download für diese Sprache ist (echte Dateigröße, siehe locales.generated.ts). */
export function localeSize(code: string): LocaleInfo | null {
  return LOCALE_INFOS.find((info) => info.code === code) ?? null;
}

/**
 * Ablegen geht überall, wo es IndexedDB gibt (im Node-Lauf der Prüfungen also
 * nicht). In der eigenen App (Android/PC-Hülle) liegt das Sprach-Stück schon in
 * der ausgelieferten App — die abgelegte Fassung ist dort eine Verdopplung von
 * ~300 KB, aber EIN Weg für alle Umgebungen ist es wert: keine Fallunter-
 * scheidung, die beim nächsten Hüllen-Umbau still falsch wird.
 */
function usesDeviceStore(): boolean {
  return typeof indexedDB !== "undefined";
}

/** Das Sprach-Stück aus dem Bündel holen (Netz bzw. ausgelieferte Datei). */
export async function loadLocaleFromBundle(code: string): Promise<LocaleTree> {
  const loader = LOCALE_LOADERS[code];
  if (!loader) throw new Error(`Unbekannte Sprache: ${code}`);
  const module = await loader();
  return module.default as LocaleTree;
}

/**
 * Sprache besorgen — vom Gerät oder aus dem Bündel.
 *
 * Wirft nur, wenn beides nichts hergibt (neue Sprache + kein Netz).
 */
export async function loadLocale(code: string): Promise<LoadedLocale> {
  if (!knowsLanguage(code)) throw new Error(`Unbekannte Sprache: ${code}`);

  const cached = usesDeviceStore() ? await readCachedLocale(code) : null;
  if (cached && cached.build === currentBuild()) {
    return { data: cached.data, source: "device", stale: false };
  }

  try {
    return { data: await loadLocaleFromBundle(code), source: "bundle", stale: false };
  } catch (err) {
    if (cached) return { data: cached.data, source: "device", stale: true };
    throw err;
  }
}

/**
 * Fertig aufbereitete Sprache aufs Gerät legen (nach dem Auffüllen der
 * Zahlformen, damit dort steht, was die App wirklich benutzt) und die vorher
 * eingestellte Sprache wegräumen.
 */
export async function keepLocaleOnDevice(code: string, data: LocaleTree): Promise<void> {
  if (!usesDeviceStore()) return;
  await writeCachedLocale(code, data);
  await keepOnlyCachedLocale(code);
}

/**
 * Alle anderen Sprachen vom Gerät räumen — für den Fall, dass die aktuelle
 * schon dalag und darum nichts geschrieben wurde.
 */
export async function pruneOtherLocales(code: string): Promise<void> {
  if (!usesDeviceStore()) return;
  await keepOnlyCachedLocale(code);
}

/**
 * Ist diese Sprache ohne Netz da? (Für die Sprachwahl: nur dann darf sie ohne
 * Verbindung gewählt werden.)
 *
 * In der eigenen App liegt das ganze Bündel lokal — dort ist JEDE Sprache ohne
 * Netz da. Die Prüfung dafür kommt per nachgeladenem Import, damit dieses Modul
 * ohne Fenster ladbar bleibt (Prüfungen laufen in Node).
 */
export async function isLanguageOnDevice(code: string): Promise<boolean> {
  if (!knowsLanguage(code)) return false;
  try {
    const { isEmbeddedShell } = await import("@/app/lib/server-base");
    if (isEmbeddedShell()) return true;
  } catch {
    // kein Fenster / kein Bündel — dann entscheidet allein das Abgelegte
  }
  if (!usesDeviceStore()) return false;
  return (await readCachedLocale(code)) !== null;
}
