/**
 * Anmeldung beim eigenen Nest — je Anfrage unterschrieben (2916f).
 *
 * Bis hierher ging bei jeder Anfrage dasselbe feste Bearer-Token mit (aus dem
 * Konto-Geheimnis abgeleitet). Über eine `http://`-Adresse im eigenen Netz
 * konnte es jeder mitlesen und danach alles damit tun, was ein Konto-Gerät
 * darf — etwa die Konto-Rettung löschen (Audit 2912, Runde 2). Jetzt verlässt
 * das Token das Gerät nicht mehr: jede Anfrage trägt
 *
 *   Authorization: Nest-Sig t=<ms>,s=<HMAC-SHA256(token, "METHODE\nPfad\nt")>
 *
 * Wer das mitliest, hat eine Unterschrift für GENAU diese Anfrage, zehn
 * Minuten lang. Gegenstück: `signatureMatches` in `daemon/nest/nest-byte-crypto.js`.
 *
 * Uhren gehen nicht gleich. Weicht die des Geräts zu weit ab, antwortet das
 * Nest `401 clock_skew` mit seiner Zeit (`X-Nest-Time`); hier wird der
 * Unterschied je Nest gemerkt und EINMAL neu unterschrieben.
 *
 * NUR WENN DAS NEST ES KANN (2916j). Ein Nest-Gerät aktualisiert sich nicht
 * selbst; ein Nest von vor 2916f kennt nur das Bearer-Token und antwortete auf
 * eine Unterschrift mit 401 — auf alles. Darum fragt die App einmal das offene
 * `GET /nest/health`: steht dort `sig: 1`, wird unterschrieben, sonst geht das
 * Bearer-Token mit wie bisher. Hat ein Nest einmal `sig: 1` gesagt, merkt sich
 * dieses Gerät das dauerhaft und schickt ihm NIE wieder das Token — auch nicht,
 * wenn eine spätere Antwort (oder jemand dazwischen) etwas anderes behauptet.
 *
 * 3005: The token goes out ONLY after a readable "no" — health answered 200 with
 * a body that has no `sig: 1` (every Nest since 577m has `/nest/health`, the old
 * ones answer exactly `{ ok: true }`). Health unreachable, timed out, non-2xx or
 * unreadable → sign. A signing Nest accepts that; an old Bearer-only Nest that
 * cannot even be asked fails this request either way — but whoever blocks the
 * health call can no longer make the app put the clear token on the wire.
 *
 * Der zweite Grund für einen zweiten Versuch: nach einem Neustart des Nests
 * trägt die erste Anfrage oft noch eine tote Keep-Alive-Leitung (Netz-Fehler).
 * Jede Nest-Anfrage ist wiederholbar — öffnen liefert denselben Upload, ein
 * gehaltenes Stück wird nicht neu geschrieben, der Rest sind Abfragen.
 *
 * 3361: An unreachable Nest is remembered per origin. Before, every call ran
 * the health fetch, the request and one more try — and the sync bridge, the
 * heal tick and every focus fired such calls, so a LAN Nest that was off came
 * back as bursts of „Failed to fetch". Now a call that reaches nothing puts
 * the Nest into an „unreachable" state with a growing wait (30 s doubling up
 * to 15 min); until that wait is over, a call fails at once with
 * {@link NestUnreachableError} and touches no network. Any answer from the
 * Nest (any status) ends the state, so does the device going online. A call
 * the person started (the Nest card opening) passes `{ force: true }` and asks
 * anyway. One diag line when the state goes down and one when it comes back.
 *
 * Since 3835k (card 10) the rules and the page's state run in the core
 * (`core/src/cards/cloud/nest_auth.rs`, cards module): what the health answer
 * means, the signed origins, the signature with the clock offset, the backoff
 * and its two lines. This file keeps `fetch`, the health call's timeout, what
 * counts as „nothing answered" and the handover after a 401; every call waits
 * for the cards module (they are async).
 */

import { noteNestAnswer } from "@/app/lib/nest/nest-seen";
import { localKey } from "@/app/lib/local-store";
import { logDiag } from "@/app/lib/diagnostics";
import { actCard, cardsReady, queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";

// Declared here so the core's door knows the key (reach: this device).
localKey("aregoland_nest_signed_origins", {
  stays: "device",
  why: "Welche Nest-Adressen dieses Gerät schon unterschreiben sah — damit es ihnen nie wieder das feste Token schickt.",
});
const HEALTH_TIMEOUT_MS = 10_000;

/** Thrown by {@link nestFetch} while a Nest waits out its backoff — no request went. */
export class NestUnreachableError extends Error {
  constructor(readonly origin: string, readonly retryAt: number) {
    super(`nest unreachable: ${origin}`);
    this.name = "NestUnreachableError";
  }
}

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestAuth: q });
const act = <T>(a: Record<string, unknown>): T => actCard<T>(CoreCard.Cloud, { nestAuth: a });

async function ready(): Promise<void> {
  if (!cardsReady()) await whenCards();
}

/** The core's diagnostics line, logged as before. */
function log(d: { event: string; detail: string } | null): void {
  if (d) logDiag("sync", d.event, d.detail);
}

/** Is this Nest (any URL on it) in its backoff right now? While loading: no. */
export function nestUnreachable(url: string): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.Cloud, { nestAuth: { q: "isUnreachable", origin: new URL(url).origin, now: Date.now() } }, false);
}

/** Back online: every Nest gets asked again at once. */
export function resetNestReachability(): void {
  // Before the cards module stands nothing is held yet.
  if (cardsReady()) act({ op: "reset" });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("online", resetNestReachability);
}

/** A failure that says „nothing answered" — not a caller who cancelled. */
function isUnreachableFailure(err: unknown, signal: AbortSignal | null | undefined): boolean {
  if (signal?.aborted) return (signal.reason as { name?: unknown } | undefined)?.name === "TimeoutError";
  return !(err instanceof DOMException && err.name === "AbortError");
}

/**
 * Unterschreibt dieses Nest? Gemerkt → ja. Sonst `/nest/health` fragen (ohne
 * Anmeldung). Only a readable 200 without `sig: 1` says "old Nest" → Bearer.
 * 3005: unreachable / not ok / unreadable → sign for this attempt (nothing
 * remembered), never the clear token.
 */
export async function nestSigns(url: string): Promise<boolean> {
  return (await probeSigns(url)).signs;
}

/** {@link nestSigns}, also saying whether the health call itself reached nothing. */
async function probeSigns(url: string): Promise<{ signs: boolean; healthDown: boolean }> {
  await ready();
  const origin = new URL(url).origin;
  const plan = ask<"signs" | "bearer" | "ask">({ q: "plan", origin, now: Date.now() });
  if (plan === "signs") return { signs: true, healthDown: false };
  if (plan === "bearer") return { signs: false, healthDown: false };
  let outcome: "ok" | "notOk" | "unreachable";
  let body: string | null = null;
  try {
    const res = await fetch(`${origin}/nest/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    outcome = res.ok ? "ok" : "notOk";
    if (res.ok) body = await res.text().catch(() => null);
  } catch {
    // 3005: nicht erreichbar — unterschreiben, nie das Token; die eigentliche
    // Anfrage sagt, ob das Nest da ist.
    outcome = "unreachable";
  }
  return act<{ signs: boolean; healthDown: boolean }>({ op: "health", origin, now: Date.now(), outcome, body });
}

/** Die `Authorization`-Zeile für EINE Anfrage. */
export async function nestSignature(authToken: string, method: string, url: string): Promise<string> {
  await ready();
  const u = new URL(url);
  return ask<string>({ q: "signature", origin: u.origin, token: authToken, method, target: `${u.pathname}${u.search}`, now: Date.now() });
}

/**
 * `fetch` an das eigene Nest — unterschrieben, wenn das Nest es kann
 * ({@link nestSigns}), sonst mit dem Bearer-Token wie vor 2916f.
 *
 * 3361: while the Nest waits out its backoff this throws
 * {@link NestUnreachableError} without a request; `force` asks anyway.
 */
export async function nestFetch(
  url: string, init: RequestInit, authToken: string, opts: { force?: boolean } = {},
): Promise<Response> {
  await ready();
  const origin = new URL(url).origin;
  const retryAt = act<number | null>({ op: "held", origin, now: Date.now(), force: !!opts.force });
  if (retryAt !== null) {
    // 4220ax: its address is out of reach — the direct line may still carry it.
    const viaLine = await overLine(url, init, authToken);
    if (viaLine) { noteNestAnswer(url); return viaLine; }
    throw new NestUnreachableError(origin, retryAt);
  }
  try {
    const res = await signedFetch(url, init, authToken);
    log(act({ op: "reachable", origin, now: Date.now() }));
    noteNestAnswer(url); // 4220bb: any answer = the Nest runs
    return res;
  } catch (err) {
    if (isUnreachableFailure(err, init.signal)) {
      log(act({ op: "unreachable", origin, now: Date.now() }));
      const viaLine = await overLine(url, init, authToken);
      if (viaLine) { noteNestAnswer(url); return viaLine; }
    }
    throw err;
  }
}

/**
 * 4220ax: the way to a Nest over its direct werift line (Stage 1, cover 4220)
 * — set by the byte transport, which holds the line. `null` = no open line to
 * the Nest behind this address; then `nestFetch` fails as before.
 */
export type NestLineRoute = (url: string, init: RequestInit, authorization: string) => Promise<Response | null>;
let lineRoute: NestLineRoute | null = null;

/** The byte transport registers (or clears) the way over the line. */
export function setNestLineRoute(route: NestLineRoute | null): void {
  lineRoute = route;
}

/**
 * 4220ba: is there a way over the line at all? An address in its backoff
 * (`nestUnreachable`) is then still worth a call: `nestFetch` goes over the
 * line, and answers at once when that is not open either.
 */
export function nestHasLineRoute(): boolean {
  return lineRoute !== null;
}

/**
 * The same request over the line, signed like the direct one (the Nest checks
 * it in the same handler). A Nest reached over the line is new enough to sign
 * (`Nest-Sig`), so no health probe is asked first — the probe would need the
 * very address that is out of reach.
 */
async function overLine(url: string, init: RequestInit, authToken: string): Promise<Response | null> {
  if (!lineRoute) return null;
  try {
    const method = (init.method ?? "GET").toUpperCase();
    return await lineRoute(url, init, await nestSignature(authToken, method, url));
  } catch {
    return null;
  }
}

async function signedFetch(url: string, init: RequestInit, authToken: string): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const { signs, healthDown } = await probeSigns(url);
  const once = async () => fetch(url, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      "Authorization": signs ? await nestSignature(authToken, method, url) : `Bearer ${authToken}`,
    },
  });
  let res: Response;
  try {
    res = await once();
  } catch (err) {
    // 3361: the health call already went first — when it reached nothing too,
    // the Nest is gone, not a dead keep-alive line.
    if (init.signal?.aborted || healthDown) throw err;
    return once(); // tote Keep-Alive-Leitung nach einem Nest-Neustart
  }
  if (signs && res.status === 401) {
    if (act<boolean>({ op: "clockSkew", origin: new URL(url).origin, nestTime: res.headers.get("x-nest-time"), now: Date.now() })) {
      return once();
    }
  }
  if (res.status === 401) {
    // 2949f: the Nest may still hold the secret from before a rotation that
    // reached this device over the mesh — hand it over, then once more.
    const body = await res.clone().json().catch(() => null) as { error?: unknown } | null;
    if (body?.error === "unauthorized") {
      const { handOverAfterUnauthorized } = await import("./nest-secret-handover");
      if (await handOverAfterUnauthorized(new URL(url).origin)) return once();
    }
  }
  return res;
}
