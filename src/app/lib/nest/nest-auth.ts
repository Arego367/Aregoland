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
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

/** Nester (Origin), die schon einmal `sig: 1` gesagt haben — nie zurück auf Bearer. */
const SIGNED_KEY = localKey("aregoland_nest_signed_origins", {
  stays: "device",
  why: "Welche Nest-Adressen dieses Gerät schon unterschreiben sah — damit es ihnen nie wieder das feste Token schickt.",
});
/** Ein Nest ohne `sig` wird nach dieser Zeit erneut gefragt (es kann aktualisiert sein). */
const UNSIGNED_RECHECK_MS = 10 * 60_000;
const HEALTH_TIMEOUT_MS = 10_000;
/** Origin → Zeitpunkt der letzten Antwort „kann nicht unterschreiben". */
const unsignedSeen = new Map<string, number>();

function signedOrigins(): Set<string> {
  try {
    const arr = JSON.parse(readLocal(SIGNED_KEY) ?? "[]");
    return new Set(Array.isArray(arr) ? arr.filter((o) => typeof o === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * Unterschreibt dieses Nest? Gemerkt → ja. Sonst `/nest/health` fragen (ohne
 * Anmeldung). Only a readable 200 without `sig: 1` says "old Nest" → Bearer.
 * 3005: unreachable / not ok / unreadable → sign for this attempt (nothing
 * remembered), never the clear token.
 */
export async function nestSigns(url: string): Promise<boolean> {
  const origin = new URL(url).origin;
  const known = signedOrigins();
  if (known.has(origin)) return true;
  const seen = unsignedSeen.get(origin);
  if (seen !== undefined && Date.now() - seen < UNSIGNED_RECHECK_MS) return false;
  try {
    const res = await fetch(`${origin}/nest/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    if (!res.ok) return true; // 3005: no readable "no" → sign
    const body = await res.json().catch(() => null) as { sig?: unknown } | null;
    if (!body || typeof body !== "object") return true; // 3005: unreadable → sign
    if (body.sig === 1) {
      known.add(origin);
      writeLocal(SIGNED_KEY, JSON.stringify([...known]));
      unsignedSeen.delete(origin);
      return true;
    }
    unsignedSeen.set(origin, Date.now());
    return false;
  } catch {
    // 3005: nicht erreichbar — unterschreiben, nie das Token; die eigentliche
    // Anfrage sagt, ob das Nest da ist.
    return true;
  }
}

/** Uhr-Unterschied je Nest (Origin) in ms: Nest-Zeit minus Geräte-Zeit. */
const clockOffset = new Map<string, number>();
const keyCache = new Map<string, Promise<CryptoKey>>();

function hmacKey(authToken: string): Promise<CryptoKey> {
  let k = keyCache.get(authToken);
  if (!k) {
    k = crypto.subtle.importKey(
      "raw", new TextEncoder().encode(authToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    keyCache.set(authToken, k);
  }
  return k;
}

/** Die `Authorization`-Zeile für EINE Anfrage. */
export async function nestSignature(authToken: string, method: string, url: string): Promise<string> {
  const u = new URL(url);
  const t = String(Date.now() + (clockOffset.get(u.origin) ?? 0));
  const sig = await crypto.subtle.sign(
    "HMAC", await hmacKey(authToken), new TextEncoder().encode(`${method}\n${u.pathname}${u.search}\n${t}`),
  );
  const hex = Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
  return `Nest-Sig t=${t},s=${hex}`;
}

/**
 * `fetch` an das eigene Nest — unterschrieben, wenn das Nest es kann
 * ({@link nestSigns}), sonst mit dem Bearer-Token wie vor 2916f.
 */
export async function nestFetch(url: string, init: RequestInit, authToken: string): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const signs = await nestSigns(url);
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
    if (init.signal?.aborted) throw err;
    return once(); // tote Keep-Alive-Leitung nach einem Nest-Neustart
  }
  if (signs && res.status === 401) {
    const nestTime = Number(res.headers.get("x-nest-time"));
    if (Number.isFinite(nestTime) && nestTime > 0) {
      clockOffset.set(new URL(url).origin, nestTime - Date.now());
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
