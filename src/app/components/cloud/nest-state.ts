/**
 * nest-state — the pure rules behind the Nest page's „Zustand" card (5121,
 * card 10 10.60): which reasons make „Braucht deine Aufmerksamkeit", whether
 * the box shows against the hidden ones, what stays hidden, and whether a Nest
 * address is one at home („Im Heimnetz"). The page and the test-device
 * scenario `connection.nest-view` use the same functions.
 */
import type { NestSettings } from "@/app/lib/nest/nest-byte-transport";

type TFn = (k: string, o?: Record<string, unknown>) => string;

/** One reason the Nest needs the person: `key` names it (a newer case = a new key), `text` says it. */
export interface NestAttentionReason { key: string; text: string }

/**
 * The reasons the page knows today, in the box's order: the last update failed
 * (a new failure = a new error text), a version waits under „Nie" (a newer
 * version = a new key), the Nest keeps nothing sealed at rest (rest !== 1), it
 * has no updater, it is full.
 */
export function attentionReasons(settings: NestSettings, full: boolean, t: TFn): NestAttentionReason[] {
  const up = settings.update ?? null;
  const updating = up?.state === "updating" || up?.state === "requested";
  const out: NestAttentionReason[] = [];
  if (up?.state === "failed") out.push({ key: `failed:${up.lastError ?? ""}`, text: t("cloud.nestPage.updateFailed", { v: settings.version ?? "" }) });
  if (up?.installed && up.mode === "nie" && up.available && !updating) {
    out.push({ key: `never:${up.available}`, text: t("cloud.nestPage.waitsUnderNever", { v: up.available }) });
  }
  if (settings.rest !== 1) out.push({ key: "rest", text: t("cloud.nestPage.restOutdated") });
  if (!up || !up.installed) out.push({ key: "noUpdater", text: t("cloud.nestPage.noUpdater") });
  if (full) out.push({ key: "full", text: `${t("settings.nestFullTitle")}. ${t("settings.nestFullKept")}` });
  return out;
}

/** The box shows while one current reason is not among the hidden ones. */
export function attentionShown(reasons: readonly NestAttentionReason[], hidden: readonly string[]): boolean {
  return reasons.length > 0 && reasons.some((r) => !hidden.includes(r.key));
}

/** The hidden keys that still name a current reason — a gone reason drops out, so it counts as new when it comes back. */
export function keptHidden(hidden: readonly string[], currentKeys: readonly string[]): string[] {
  const current = new Set(currentKeys);
  return hidden.filter((k) => current.has(k));
}

/** A host at home: a private, link-local or loopback address, or a local name. */
export function isHomeHost(url: string): boolean {
  let host: string;
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase(); } catch { return false; }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".lan")
    || host.endsWith(".home.arpa") || host.endsWith(".internal") || (!host.includes(".") && !host.includes(":"))) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) {
    const a = Number(v4[1]); const b = Number(v4[2]);
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return host === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe[89ab][0-9a-f]?:/.test(host);
}
