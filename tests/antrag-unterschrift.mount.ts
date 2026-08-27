/**
 * Test-Helfer zu `antrag-unterschrift.spec.ts` (Deckblatt 1420, Card 6.66).
 *
 * Gemessen wird der VERTRAG zwischen App und Server bei den beiden
 * gründer-signierten Anträgen: schickt die App überhaupt eine Unterschrift mit,
 * und steht darunter genau der String, den der Server nachrechnet?
 *
 * `fetch` wird ersetzt statt einen Server zu starten — geprüft wird, was die App
 * ABSCHICKT. Ob der Server richtig prüft, hängt an
 * `signaling-server/antrag-kennung.smoke.mjs`; genau diese Hälfte konnte bisher
 * niemand sehen. Vorbild: `public-space-report.mount.ts`.
 */
import { submitSpaceUrlRequest, submitSpaceProtectionRequest } from '@/app/lib/spaces-api';

export interface Abgeschickt {
  url: string;
  body: Record<string, unknown>;
}

/** Ein echtes ECDSA-P-256-Paar — dieselbe Kurve, die die App benutzt. */
async function schluesselpaar(): Promise<{ privateKeyJwk: JsonWebKey; publicKeyJwk: JsonWebKey; publicKey: CryptoKey }> {
  const paar = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  ) as CryptoKeyPair;
  return {
    privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
    publicKey: paar.publicKey,
  };
}

function base64ZuBytes(b64: string): Uint8Array {
  const roh = atob(b64);
  const bytes = new Uint8Array(roh.length);
  for (let i = 0; i < roh.length; i++) bytes[i] = roh.charCodeAt(i);
  return bytes;
}

/** Trägt die Unterschrift wirklich über diesem String? */
async function unterschriftTraegt(
  publicKey: CryptoKey, signatur: unknown, kanonisch: string,
): Promise<boolean> {
  if (typeof signatur !== 'string' || !signatur) return false;
  try {
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, publicKey,
      base64ZuBytes(signatur), new TextEncoder().encode(kanonisch),
    );
  } catch { return false; }
}

async function abfangen(lauf: (auth: {
  signingKey: { keyType: 'jwk'; privateKeyJwk: JsonWebKey }; publicKeyJwk: JsonWebKey;
}) => Promise<unknown>): Promise<{ gesendet: Abgeschickt | null; publicKey: CryptoKey }> {
  const { privateKeyJwk, publicKeyJwk, publicKey } = await schluesselpaar();
  let gesendet: Abgeschickt | null = null;
  const echterFetch = window.fetch;
  window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof eingabe === 'string' ? eingabe
      : eingabe instanceof URL ? eingabe.toString() : eingabe.url;
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* Rohform reicht nicht */ }
    gesendet = { url, body };
    return new Response(JSON.stringify({ ok: true, request_id: 1 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof window.fetch;
  try {
    await lauf({ signingKey: { keyType: 'jwk', privateKeyJwk }, publicKeyJwk });
  } finally {
    window.fetch = echterFetch;
  }
  return { gesendet, publicKey };
}

export interface Befund {
  adresse: string;
  hatUnterschrift: boolean;
  zeitstempelIstZahl: boolean;
  zeitstempelFrisch: boolean;
  traegtUeberKanonisch: boolean;
  /** Gegenprobe: über einem ANDEREN String darf sie NICHT tragen. */
  traegtUeberFremdem: boolean;
  publicKeyMitgeschickt: boolean;
}

async function pruefe(
  gesendet: Abgeschickt | null, publicKey: CryptoKey, praefix: string,
): Promise<Befund> {
  const b = gesendet?.body ?? {};
  const ts = b.timestamp;
  const kanonisch = `${praefix}|${b.space_id}|${b.gruender_id}|${ts}`;
  return {
    adresse: gesendet?.url ?? '',
    hatUnterschrift: typeof b.signature === 'string' && b.signature.length > 0,
    zeitstempelIstZahl: typeof ts === 'number' && Number.isFinite(ts),
    zeitstempelFrisch: typeof ts === 'number' && Math.abs(Date.now() - ts) < 5 * 60 * 1000,
    traegtUeberKanonisch: await unterschriftTraegt(publicKey, b.signature, kanonisch),
    traegtUeberFremdem: await unterschriftTraegt(publicKey, b.signature, `${kanonisch}|extra`),
    publicKeyMitgeschickt: !!b.gruender_public_key_jwk,
  };
}

/** Der Adress-Antrag (`POST /space-url-request`, 1422). */
export async function adressAntrag(): Promise<Befund> {
  const { gesendet, publicKey } = await abfangen((auth) => submitSpaceUrlRequest({
    space_id: 'haus-1', gruender_id: 'aabbccddeeff', slug_wish: 'tischlerei-vogt',
    impressum_name: 'Tischlerei Vogt', impressum_address: 'Am Mühlgraben 14\n53773 Hennef\nDeutschland',
    impressum_contact: 'info@example.de',
  }, auth));
  return pruefe(gesendet, publicKey, 'space-url-request');
}

/** Der Schutz-Antrag (`POST /space-protection-request`, 1206) — derselbe Nachweis. */
export async function schutzAntrag(): Promise<Befund> {
  const { gesendet, publicKey } = await abfangen((auth) => submitSpaceProtectionRequest({
    space_id: 'haus-1', gruender_id: 'aabbccddeeff', field: 'fsk', target_value: '6',
    institution: 'Tischlerei Vogt', email: 'info@example.de', justification: 'Werkstatt-Haus',
  }, auth));
  return pruefe(gesendet, publicKey, 'space-protection-request');
}
