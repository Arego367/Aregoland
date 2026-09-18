/**
 * Test-Helfer zu `antrag-unterschrift.spec.ts` (Deckblatt 1420, Card 6.66).
 *
 * Gemessen wird der VERTRAG zwischen App und Server bei den gründer-signierten
 * Aufrufen: schickt die App überhaupt eine Unterschrift mit, und steht darunter
 * genau der String, den der Server nachrechnet?
 *
 * `fetch` wird ersetzt statt einen Server zu starten — geprüft wird, was die App
 * ABSCHICKT. Ob der Server richtig prüft, hängt an
 * `signaling-server/antrag-kennung.smoke.mjs` bzw. `fsk-space-floor.smoke.mjs`;
 * genau diese Hälfte konnte bisher niemand sehen. Vorbild:
 * `public-space-report.mount.ts`.
 *
 * 1266: Dazugekommen ist der FSK-Status-Abruf. Er ist der erste hier, der als
 * GET läuft — die vier Teile reisen darum als Query-Parameter statt im Body.
 * Die Fragen bleiben dieselben, und genau deshalb steht er hier und nicht in
 * einem eigenen Lauf: fällt seine Unterschrift heraus, sieht jeder Gründer sein
 * eigenes Haus nicht mehr (kein Erlöschen-Hinweis, kein zweiter Weg zur
 * Stufen-Menge) — und ohne diese Hälfte würde kein Lauf rot.
 */
import { submitSpaceUrlRequest, submitSpaceProtectionRequest, fetchFskStatus } from '@/app/lib/spaces-api';
import { activateSite } from '@/app/lib/space-site-publish';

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

/**
 * Record what the measured call sends — and ONLY what it sends.
 *
 * The `pfad` argument is not convenience, it is the point: the page is a running
 * app and fires requests of its own alongside the call under test. On boot
 * `p2p-manager` prefetches the TURN credentials (`/turn-credentials`), which is
 * a race against the very call we want to look at. Keeping the LAST request
 * instead measures one or the other by chance: that is how Fehler #142
 * (Deckblatt 2035) turned the gate red, with „Expected
 * /space-protection-request, Received /turn-credentials" — while in runs where
 * the prefetch landed first, the same test went green.
 *
 * What is filtered is what gets HANDED BACK, not what gets asserted: if no
 * matching request comes out at all — because the app does not call the path, or
 * calls a different one — `gesendet` stays null, `adresse` stays empty, and the
 * run goes red exactly as before. Foreign requests are passed through to the
 * real `fetch` rather than handed an answer that does not fit them. Which makes
 * `public-space-report.mount.ts` a real model again — it has always done it this
 * way.
 */
async function abfangen(pfad: string, lauf: (auth: {
  signingKey: { keyType: 'jwk'; privateKeyJwk: JsonWebKey }; publicKeyJwk: JsonWebKey;
}) => Promise<unknown>): Promise<{ gesendet: Abgeschickt | null; publicKey: CryptoKey }> {
  const { privateKeyJwk, publicKeyJwk, publicKey } = await schluesselpaar();
  const passend: Abgeschickt[] = [];
  const echterFetch = window.fetch;
  window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof eingabe === 'string' ? eingabe
      : eingabe instanceof URL ? eingabe.toString() : eingabe.url;
    if (!url.includes(pfad)) return echterFetch(eingabe as RequestInfo, init);
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* Rohform reicht nicht */ }
    passend.push({ url, body });
    return new Response(JSON.stringify({ ok: true, request_id: 1 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof window.fetch;
  try {
    await lauf({ signingKey: { keyType: 'jwk', privateKeyJwk }, publicKeyJwk });
  } finally {
    window.fetch = echterFetch;
  }
  return { gesendet: passend[0] ?? null, publicKey };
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
  { alsText = false }: { alsText?: boolean } = {},
): Promise<Befund> {
  const b = gesendet?.body ?? {};
  const ts = b.timestamp;
  // Im Body ist der Zeitstempel eine JSON-ZAHL — der Server weist `typeof !==
  // 'number'` mit 401 ab. In einer Query ist alles Text, dort muss er sich mit
  // `Number()` in eine endliche Zahl auflösen. Zwei Formen, dieselbe Frage:
  // versteht der Server ihn als Zeitpunkt? Der kanonische String nimmt in
  // beiden Fällen die ROHFORM — genau die setzt der Server auch ein.
  const zahl = Number(ts);
  const kanonisch = `${praefix}|${b.space_id}|${b.gruender_id}|${ts}`;
  return {
    adresse: gesendet?.url ?? '',
    hatUnterschrift: typeof b.signature === 'string' && b.signature.length > 0,
    zeitstempelIstZahl: alsText
      ? typeof ts === 'string' && ts !== '' && Number.isFinite(zahl)
      : typeof ts === 'number' && Number.isFinite(ts),
    zeitstempelFrisch: Number.isFinite(zahl) && Math.abs(Date.now() - zahl) < 5 * 60 * 1000,
    traegtUeberKanonisch: await unterschriftTraegt(publicKey, b.signature, kanonisch),
    traegtUeberFremdem: await unterschriftTraegt(publicKey, b.signature, `${kanonisch}|extra`),
    publicKeyMitgeschickt: !!b.gruender_public_key_jwk,
  };
}

/** Der Adress-Antrag (`POST /space-url-request`, 1422). */
export async function adressAntrag(): Promise<Befund> {
  const { gesendet, publicKey } = await abfangen('/space-url-request', (auth) => submitSpaceUrlRequest({
    space_id: 'haus-1', gruender_id: 'aabbccddeeff', slug_wish: 'tischlerei-vogt',
    impressum_name: 'Tischlerei Vogt', impressum_address: 'Am Mühlgraben 14\n53773 Hennef\nDeutschland',
    impressum_contact: 'info@example.de',
  }, auth));
  return pruefe(gesendet, publicKey, 'space-url-request');
}

/** Der Schutz-Antrag (`POST /space-protection-request`, 1206) — derselbe Nachweis. */
export async function schutzAntrag(): Promise<Befund> {
  const { gesendet, publicKey } = await abfangen('/space-protection-request', (auth) => submitSpaceProtectionRequest({
    space_id: 'haus-1', gruender_id: 'aabbccddeeff', field: 'fsk', target_value: '6',
    institution: 'Tischlerei Vogt', email: 'info@example.de', justification: 'Werkstatt-Haus',
  }, auth));
  return pruefe(gesendet, publicKey, 'space-protection-request');
}

/**
 * Der FSK-Status-Abruf (`GET /fsk/status/:id`, 1266) — derselbe Nachweis, nur
 * ohne Body. Die Haus-Kennung steht im Pfad, Kennung/Unterschrift/Zeitstempel/
 * Public-Key in der Query. Hier zurück in die Body-Form gehoben, damit an ihn
 * wortwörtlich dieselben Fragen gestellt werden wie an die beiden Anträge —
 * eine eigene, mildere Prüfung wäre genau die Schieflage, aus der 1420 kam.
 */
export async function fskStatusAbruf(): Promise<Befund> {
  const { gesendet, publicKey } = await abfangen('/fsk/status/', (auth) =>
    fetchFskStatus('haus-1', 'aabbccddeeff', auth));
  const url = new URL(gesendet?.url ?? '', 'https://localhost');
  let pubkey: unknown = null;
  try { pubkey = JSON.parse(url.searchParams.get('pubkey') ?? 'null'); } catch { pubkey = null; }
  return pruefe({
    url: gesendet?.url ?? '',
    body: {
      // Aus dem PFAD gelesen, nicht aus der Query — sonst prüfte der Vergleich
      // unten nicht, dass die Unterschrift wirklich an dieses Haus gebunden ist.
      space_id: decodeURIComponent(url.pathname.split('/').pop() ?? ''),
      gruender_id: url.searchParams.get('gruender_id'),
      timestamp: url.searchParams.get('ts'),
      signature: url.searchParams.get('sig'),
      gruender_public_key_jwk: pubkey,
    },
  }, publicKey, 'fsk-status', { alsText: true });
}

/**
 * Den Webauftritt einschalten (`POST /spaces/:id/site-activate`, 1545q).
 *
 * **Warum er hier steht und nicht bei den drei darüber:** Diese Zusicherung ist
 * eine andere. Bei den drei geht es darum, dass die Unterschrift stimmt; hier
 * geht es zuerst darum, dass der Aufruf ÜBERHAUPT stattfindet. Genau das fehlte:
 * der Server konnte das Einschalten seit 1545d, und die App rief es nirgends auf
 * — der Weg war gebaut und für keinen Menschen erreichbar (**P5**). Ein Lauf,
 * der nur die Unterschrift misst, hätte das nie bemerkt; darum misst dieser
 * zuerst die Adresse.
 *
 * Der Aufruf ist auch anders GEBAUT als die drei: er nimmt keine Auth von außen,
 * sondern lädt die Kennung des Geräts selbst. Darum wird sie hier abgelegt statt
 * hereingereicht, und die Felder heißen `sender_id`/`public_key_jwk` statt
 * `gruender_id`/`gruender_public_key_jwk`.
 */
export async function auftrittEinschalten(): Promise<Befund & { adresseTraegtHaus: boolean }> {
  const paar = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  ) as CryptoKeyPair;
  const deviceId = 'AL-TEST-1545Q';
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId,
    keyType: 'jwk',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
    createdAt: new Date().toISOString(),
  }));

  // Only the measured path is recorded, for the same reason as in `abfangen`
  // above: the running app fires requests of its own alongside it, and keeping
  // the LAST one measures whichever happened to land second (Fehler #142).
  // Filtered on `/site-activate` rather than on the full address: that the space
  // id sits in the PATH is still checked by `adresseTraegtHaus` itself — if the
  // call switched on a different space, the run would stay red.
  const passend: Abgeschickt[] = [];
  const echterFetch = window.fetch;
  window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof eingabe === 'string' ? eingabe
      : eingabe instanceof URL ? eingabe.toString() : eingabe.url;
    if (!url.includes('/site-activate')) return echterFetch(eingabe as RequestInfo, init);
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* Rohform reicht nicht */ }
    passend.push({ url, body });
    return new Response(JSON.stringify({ ok: true, slug: 'al-h-1001d' }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof window.fetch;
  try {
    await activateSite('haus-1');
  } finally {
    window.fetch = echterFetch;
  }

  const gesendet: Abgeschickt | null = passend[0] ?? null;
  const b = gesendet?.body ?? {};
  const ts = b.timestamp;
  const zahl = Number(ts);
  const kanonisch = `site-activate|haus-1|${b.sender_id}|${ts}`;
  const adresse = gesendet?.url ?? '';
  return {
    adresse,
    // Die Kennung muss im PFAD stehen — steht sie nur im Rumpf, schaltet der
    // Aufruf am Ende ein anderes Haus ein als gemeint.
    adresseTraegtHaus: adresse.includes('/spaces/haus-1/site-activate'),
    hatUnterschrift: typeof b.signature === 'string' && b.signature.length > 0,
    zeitstempelIstZahl: typeof ts === 'number' && Number.isFinite(ts),
    zeitstempelFrisch: Number.isFinite(zahl) && Math.abs(Date.now() - zahl) < 5 * 60 * 1000,
    traegtUeberKanonisch: await unterschriftTraegt(paar.publicKey, b.signature, kanonisch),
    traegtUeberFremdem: await unterschriftTraegt(paar.publicKey, b.signature, `${kanonisch}|extra`),
    publicKeyMitgeschickt: !!b.public_key_jwk,
  };
}
