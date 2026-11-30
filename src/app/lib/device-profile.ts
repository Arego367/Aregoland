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
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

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
  // 5461: the rule (the shell first, Android before Linux, the iPad that calls
  // itself „Macintosh") runs in the core (`roster.rs`, `kind`); here the
  // shell's platform, the user agent and the touch points are read.
  const platform = getShellInfo()?.platform;
  const nav = typeof navigator !== "undefined" ? navigator : null;
  const ua = nav?.userAgent ?? "";
  return queryCard<DeviceKind>(CoreCard.Account, {
    roster: {
      q: "kind",
      platform: typeof platform === "string" ? platform : "",
      ua: ua ? String(ua) : "",
      touch: Number(nav?.maxTouchPoints ?? 0),
    },
  });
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
  // A stored profile can carry a kind outside the known ones (an older build wrote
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
 * bereits vergebenen Namen der bekannten Konto-Geräte. 3906c: the numbering
 * rule runs in the core (`roster.rs`); the word for the kind is the locale's.
 */
export function suggestDeviceName(kind: DeviceKind, taken: Iterable<string>): string {
  return queryCard<string>(CoreCard.Account, {
    roster: { q: "suggest", base: deviceKindLabel(kind), taken: Array.from(taken, (t) => t ?? "") },
  });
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
  // 3906c: the rule runs in the core's account card (part `roster`,
  // `core/src/cards/account/roster.rs`): known members in their known shapes,
  // names and versions cut (60/40) without control characters, and nothing at
  // all without a readable `profileAt` that is not far ahead (2943: it would
  // win every later round and freeze the profile). Values cross as JSON text.
  const text = JSON.stringify(raw);
  if (text === undefined) return {};
  return JSON.parse(queryCard<string>(CoreCard.Account, { roster: { q: "sanitize", raw: text } })) as DeviceProfile;
}

/** True, wenn der Steckbrief überhaupt etwas Anzeigbares enthält (5461: the rule is the core's). */
export function hasDeviceProfile(profile: DeviceProfile | null | undefined): boolean {
  return queryCard<boolean>(CoreCard.Account, { roster: { q: "hasProfile", profile: JSON.stringify(profile ?? null) } });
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
  // 5461: the order, the numbering and the „ (2)" run in the core (`roster.rs`,
  // `labels`); the locale gives the word „Gerät N" for every place.
  const list = [...devices];
  const rows = JSON.parse(queryCard<string>(CoreCard.Account, {
    roster: {
      q: "labels",
      devices: JSON.stringify(list.map((d) => ({ deviceId: d.deviceId, profile: d.profile ?? null }))),
      numbered: list.map((_, index) => i18n.t("deviceProfile.numbered", { n: index + 1 })),
    },
  })) as Array<[string, string]>;
  return new Map(rows);
}
