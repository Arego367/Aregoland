/**
 * Geräte-Steckbrief — Art, App-Version, Name (Aufgabe 941).
 *
 * Ein Gerät gibt sich mit vier Angaben zu erkennen: **Name**, **Art**
 * (Android-Handy, Windows-PC, …), **App-Version** und — nur beim Empfänger,
 * nicht hier — „zuletzt gesehen" ({@link device-last-seen}).
 *
 * DIESES Modul ist der reine Kern: Art/Version dieses Geräts feststellen,
 * Anzeige-Texte bilden, fremde Angaben säubern. Es kennt KEINE Geräte-Liste
 * (kein Import auf {@link account-devices}) — die Ablage des eigenen Steckbriefs
 * und der Abgleich hängen in {@link account-devices}, das Nachschlagen fremder
 * Steckbriefe in {@link device-directory}.
 *
 * EISERNE REGEL: Der Steckbrief liegt lokal und reist ausschließlich über den
 * bestehenden Geräte-Abgleich (P2P — Konto-Geräte-Kanal + `device_roster` an
 * Kontakte/Verwalter). Der Server speichert davon nichts: keinen Namen, keine
 * Art, keine Version, keinen Online-Verlauf, auch nicht verschlüsselt.
 */

import { getShellInfo, isNativeShell } from "@/app/lib/native/bridge";
import i18n from "@/i18n/i18n";
import { isTauri } from "@/app/lib/tauri-bridge";
import { getShellVersion } from "@/app/lib/desktop-updater";
import { appStateLabel } from "@/app/lib/app-state";

/** Art des Geräts — grob nach Betriebssystem, das reicht zum Unterscheiden. */
export type DeviceKind = "android" | "ios" | "windows" | "macos" | "linux" | "unknown";

/** Läuft die App als eigene Hülle (installiert) oder im Browser/als PWA? */
export type DeviceShell = "app" | "browser";

/** Die geteilten Steckbrief-Felder eines Geräts. Alle optional — Alt-Geräte haben sie noch nicht. */
export interface DeviceProfile {
  /** Anzeige-Name, änderbar (Vorschlag kommt aus der Art). */
  name?: string;
  kind?: DeviceKind;
  shell?: DeviceShell;
  /** Version, die AUF DIESEM Gerät läuft — bei der nativen Hülle deren Version. */
  appVersion?: string;
  /**
   * Eigener Änderungs-Stempel NUR für die Steckbrief-Felder (ISO). Bewusst
   * getrennt vom `updatedAt` des Geräte-Eintrags: ein Verwalter, der das Gerät
   * seines Kindes umbenennt, hebt damit nur den Steckbrief an — sein womöglich
   * veralteter Blick auf Schlüssel/Hauptgerät-Marke gewinnt dadurch NICHT.
   */
  profileAt?: string;
}

/** Obergrenzen gegen aufgeblähte/feindliche Fremd-Angaben. */
const MAX_NAME_LEN = 60;
const MAX_VERSION_LEN = 40;

const KIND_VALUES: readonly DeviceKind[] = ["android", "ios", "windows", "macos", "linux", "unknown"];

/** 2708: Die Wörter stehen in `deviceProfile.kind.*`; ausgeschrieben, damit
 *  die Sprach-Prüfläufe jeden Schlüssel finden. */
const KIND_LABEL: Record<DeviceKind, () => string> = {
  android: () => i18n.t("deviceProfile.kind.android"),
  ios: () => i18n.t("deviceProfile.kind.ios"),
  windows: () => i18n.t("deviceProfile.kind.windows"),
  macos: () => i18n.t("deviceProfile.kind.macos"),
  linux: () => i18n.t("deviceProfile.kind.linux"),
  unknown: () => i18n.t("deviceProfile.kind.unknown"),
};

// ── Art dieses Geräts feststellen ────────────────────────────────────────────

/**
 * Art dieses Geräts aus der nativen Hülle bzw. dem User-Agent. Die Hülle hat
 * Vorrang: sie meldet ihre Plattform selbst und liegt damit immer richtig.
 */
export function detectDeviceKind(): DeviceKind { // test seam (2943l)
  const platform = getShellInfo()?.platform;
  if (platform === "android") return "android";
  if (platform === "ios") return "ios";

  const nav = typeof navigator !== "undefined" ? navigator : null;
  const ua = nav?.userAgent ?? "";
  if (!ua) return "unknown";

  // Android VOR Linux prüfen — der Android-User-Agent enthält „Linux" mit.
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  // iPadOS 13+ gibt sich als „Macintosh" aus; die Touch-Punkte verraten das iPad.
  if (/Macintosh/i.test(ua) && (nav?.maxTouchPoints ?? 0) > 1) return "ios";
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "macos";
  if (/Linux|X11|CrOS/i.test(ua)) return "linux";
  return "unknown";
}

/** Eigene Hülle (Android/Desktop) oder Browser/PWA? */
function detectDeviceShell(): DeviceShell {
  return isNativeShell() || isTauri() ? "app" : "browser";
}

/**
 * Version, die AUF DIESEM Gerät läuft. Bei der nativen Hülle deren eigene
 * Version (nicht die des Web-Teils — beide können auseinanderlaufen, weil die
 * Hülle über den Store kommt und der Web-Teil sich selbst aktualisiert).
 * Die Desktop-Hülle kennt ihre Version nur asynchron, darum async.
 */
async function detectAppVersion(): Promise<string> {
  const info = getShellInfo();
  if (info) return `${info.versionName} (${info.versionCode})`;
  if (isTauri()) {
    try {
      const v = await getShellVersion();
      if (v) return v;
    } catch { /* Hülle antwortet nicht → Web-Version unten */ }
  }
  return webAppVersion();
}

/** Version des Web-Teils (Build-Konstante). Leer, wenn ohne Vite gebaut/getestet. */
function webAppVersion(): string {
  try {
    return appStateLabel();
  } catch {
    return "";
  }
}

// ── Anzeige-Texte ────────────────────────────────────────────────────────────

/** Art als Wort — „Android-Handy", „Windows-PC", … */
export function deviceKindLabel(kind: DeviceKind | undefined): string {
  // A stored profile can carry a kind outside KIND_VALUES (an older build wrote
  // "desktop"). Before 2708 that read as `undefined`; now the labels are
  // functions, and calling a missing one threw and blanked the device list.
  return (KIND_LABEL[kind as DeviceKind] ?? KIND_LABEL.unknown)();
}

/**
 * Art als vollständige Zeile für die Geräte-Listen: Wort plus Hinweis, ob es die
 * installierte App oder der Browser ist. „Windows-PC (App)" und „Windows-PC
 * (Browser)" sind zwei verschiedene Geräte-Zugänge — ohne den Zusatz wären sie
 * in der Liste nicht auseinanderzuhalten.
 */
export function deviceArtLabel(profile: DeviceProfile | null | undefined): string | null {
  if (!profile?.kind) return null;
  const base = deviceKindLabel(profile.kind);
  if (profile.shell === "app") return i18n.t("deviceProfile.viaApp", { kind: base });
  if (profile.shell === "browser") return i18n.t("deviceProfile.viaBrowser", { kind: base });
  return base;
}

/**
 * Vorschlags-Name für ein neues Gerät: die Art als Wort, bei mehreren gleichen
 * durchnummeriert („Android-Handy", „Android-Handy 2", …). `taken` sind die
 * bereits vergebenen Namen der bekannten Konto-Geräte.
 */
export function suggestDeviceName(kind: DeviceKind, taken: Iterable<string>): string {
  const base = deviceKindLabel(kind);
  const used = new Set<string>();
  for (const t of taken) {
    const clean = (t ?? "").trim().toLowerCase();
    if (clean) used.add(clean);
  }
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; n < 100; n++) {
    const candidate = `${base} ${n}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}

/**
 * Art, Hüllen-Form und App-Version DIESES Geräts feststellen. Den Namen legt der
 * Aufrufer dazu ({@link account-devices}) — er kennt die schon vergebenen Namen
 * der anderen Konto-Geräte und kann darum sauber durchnummerieren. `profileAt`
 * setzt ebenfalls der Aufrufer, und nur wenn sich wirklich etwas geändert hat.
 */
export async function detectOwnDeviceFacts(): Promise<Omit<DeviceProfile, "name" | "profileAt">> {
  return {
    kind: detectDeviceKind(),
    shell: detectDeviceShell(),
    appVersion: await detectAppVersion(),
  };
}

// ── Fremde Angaben säubern ───────────────────────────────────────────────────

/**
 * Steckbrief-Felder aus einem empfangenen Geräte-Eintrag übernehmen — gekürzt,
 * auf bekannte Werte begrenzt, ohne Steuerzeichen. Liefert ein leeres Objekt,
 * wenn nichts Brauchbares dabei ist (dann bleibt das Gerät ohne Steckbrief und
 * die Liste zeigt die neutrale Bezeichnung).
 */
export const FUTURE_STAMP_SLACK_MS = 10 * 60 * 1000;

export function sanitizeDeviceProfile(raw: unknown): DeviceProfile {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: DeviceProfile = {};

  const name = cleanText(src.name, MAX_NAME_LEN);
  if (name) out.name = name;

  if (typeof src.kind === "string" && (KIND_VALUES as readonly string[]).includes(src.kind)) {
    out.kind = src.kind as DeviceKind;
  }
  if (src.shell === "app" || src.shell === "browser") out.shell = src.shell;

  const version = cleanText(src.appVersion, MAX_VERSION_LEN);
  if (version) out.appVersion = version;

  // 2943: Ein Stempel weit in der Zukunft gewänne jede spätere LWW-Runde und
  // fröre den Steckbrief ein — er zählt nicht (10 Minuten Luft für Uhr-Drift).
  if (typeof src.profileAt === "string" && !Number.isNaN(Date.parse(src.profileAt))
    && Date.parse(src.profileAt) <= Date.now() + FUTURE_STAMP_SLACK_MS) {
    out.profileAt = src.profileAt;
  }

  // Ohne Stempel gibt es keine Konfliktauflösung — dann zählt der Steckbrief nicht.
  if (!out.profileAt) return {};
  return out;
}

/** Zeilenumbrüche/Steuerzeichen raus, mehrfache Leerzeichen zusammenziehen, kürzen. */
function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** True, wenn der Steckbrief überhaupt etwas Anzeigbares enthält. */
export function hasDeviceProfile(profile: DeviceProfile | null | undefined): boolean {
  return !!profile && !!(profile.name || profile.kind || profile.appVersion);
}

/** Nur die fachlichen Steckbrief-Felder vergleichen (ohne Stempel). */
export function sameDeviceProfile(a: DeviceProfile | undefined, b: DeviceProfile): boolean {
  if (!a) return false;
  return (a.name ?? "") === (b.name ?? "")
    && (a.kind ?? "") === (b.kind ?? "")
    && (a.shell ?? "") === (b.shell ?? "")
    && (a.appVersion ?? "") === (b.appVersion ?? "");
}

// ── Anzeige-Namen für eine ganze Liste ───────────────────────────────────────

/**
 * Anzeige-Namen für eine Geräte-Liste — garantiert eindeutig und ohne je die
 * rohe Geräte-ID zu zeigen (die bleibt technisch, siehe „zeigt AL-ID, nie die
 * Geräte-ID" in `4 People Module.md`).
 *
 *  1. Gerät mit Steckbrief → dessen Name.
 *  2. Gerät ohne Steckbrief → neutrale Bezeichnung „Gerät N". N ist die feste
 *     Position in der nach Geräte-ID sortierten Liste, also auf jedem Gerät
 *     dieselbe und über die Zeit stabil.
 *  3. Kommt ein Name doppelt vor (zwei Geräte haben sich gleichzeitig denselben
 *     Vorschlag gegeben), bekommen die weiteren „ (2)", „ (3)" — zweimal
 *     derselbe Text darf in keiner Liste stehen.
 */
export function resolveDeviceLabels(
  devices: Array<{ deviceId: string; profile?: DeviceProfile | null }>,
): Map<string, string> {
  const ordered = [...devices].sort((a, b) =>
    a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0);

  const labels = new Map<string, string>();
  const used = new Map<string, number>();

  ordered.forEach((entry, index) => {
    const own = (entry.profile?.name ?? "").trim();
    const base = own || i18n.t("deviceProfile.numbered", { n: index + 1 });
    const key = base.toLowerCase();
    const seen = used.get(key) ?? 0;
    used.set(key, seen + 1);
    labels.set(entry.deviceId, seen === 0 ? base : `${base} (${seen + 1})`);
  });

  return labels;
}
