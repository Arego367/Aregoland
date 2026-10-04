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
 * Der zweite Grund für einen zweiten Versuch: nach einem Neustart des Nests
 * trägt die erste Anfrage oft noch eine tote Keep-Alive-Leitung (Netz-Fehler).
 * Jede Nest-Anfrage ist wiederholbar — öffnen liefert denselben Upload, ein
 * gehaltenes Stück wird nicht neu geschrieben, der Rest sind Abfragen.
 */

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
 * `fetch` an das eigene Nest, unterschrieben. `authToken` ist das Token aus
 * dem Konto-Material — es geht nicht mit, es unterschreibt nur.
 */
export async function nestFetch(url: string, init: RequestInit, authToken: string): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const once = async () => fetch(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), "Authorization": await nestSignature(authToken, method, url) },
  });
  let res: Response;
  try {
    res = await once();
  } catch (err) {
    if (init.signal?.aborted) throw err;
    return once(); // tote Keep-Alive-Leitung nach einem Nest-Neustart
  }
  if (res.status === 401) {
    const nestTime = Number(res.headers.get("x-nest-time"));
    if (Number.isFinite(nestTime) && nestTime > 0) {
      clockOffset.set(new URL(url).origin, nestTime - Date.now());
      return once();
    }
  }
  return res;
}
