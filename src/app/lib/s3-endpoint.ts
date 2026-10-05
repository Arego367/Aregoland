/**
 * Aregoland — Adresse des eigenen S3-Servers: Klartext-http und Pfad-Vorsatz
 *
 * ZWEI REGELN, beide mit Sichtbarkeit für die Person:
 *
 * 1) `http://` nur für den eigenen Rechner und das Heimnetz (localhost, ::1,
 *    127/8, 10/8, 172.16/12, 192.168/16, fc00::/7, fe80::/10, `*.local`).
 *    Sonst liefen Zugriffsschlüssel und Daten im Klartext durchs Internet.
 *
 * 2) Ein Pfad in der Adresse (`https://host/minio`) darf nie still verschwinden.
 *    Früher nahmen beide Signierer nur den `origin` und warfen den Pfad weg —
 *    die Person sah nichts davon. Jetzt zeigt die Eingabe, welcher Vorsatz
 *    erkannt wurde, und er geht wirklich in den Anfrage-Pfad.
 *    Sonderfall: steht dort schon der Bucket-Name (typisch: Bucket in die
 *    Adresse eingefügt), wird er NICHT verdoppelt, sondern nur einmal benutzt.
 *
 * BESTANDS-SCHUTZ: Eine gespeicherte Config ohne Marke `endpointPrefixSeen`
 * verhält sich wie bisher (Vorsatz ignoriert) — sonst gingen ihre Anfragen
 * plötzlich an einen anderen Pfad. Die Marke setzt erst das Speichern/Testen im
 * Formular, in dem die Person den Vorsatz gesehen hat (`normalizeProviderConfig`).
 * Bestehendes http an einer öffentlichen Adresse wird nicht abgeschaltet,
 * sondern beim nächsten Speichern abgelehnt.
 */

export interface S3EndpointInfo {
  /** Adresse lässt sich lesen. */
  valid: boolean;
  /** `http:` oder `https:`. */
  scheme: string;
  /** Kein https, aber erlaubt (Heimnetz/localhost). */
  plainHttpAllowed: boolean;
  /** Klartext-http an einer Adresse, die nicht privat ist → ablehnen. */
  plainHttpRefused: boolean;
  /** Pfad aus der Adresse, ohne Schluss-Slash (`/minio`) oder ''. */
  detectedPrefix: string;
  /** Der erkannte Pfad ist genau der Bucket-Name. */
  prefixIsBucket: boolean;
  /** Was tatsächlich vor `/{bucket}` in den Anfrage-Pfad kommt ('' oder `/minio`). */
  effectivePrefix: string;
}

/** Heimnetz/localhost — die einzigen Orte, an denen Klartext-http erlaubt ist. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '::1') return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (h.includes(':')) {
    // fc00::/7 = fc.. und fd..; fe80::/10 = fe80..febf
    return /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
  }
  return false;
}

export function inspectS3Endpoint(endpoint: string, bucket: string): S3EndpointInfo {
  const none: S3EndpointInfo = {
    valid: false, scheme: '', plainHttpAllowed: false, plainHttpRefused: false,
    detectedPrefix: '', prefixIsBucket: false, effectivePrefix: '',
  };
  let url: URL;
  try { url = new URL(endpoint.trim()); } catch { return none; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return none;
  const plain = url.protocol === 'http:';
  const privateHost = isPrivateHost(url.hostname);
  const detectedPrefix = url.pathname.replace(/\/+$/, '');
  const prefixIsBucket = detectedPrefix !== '' && bucket !== '' && detectedPrefix === `/${bucket}`;
  return {
    valid: true,
    scheme: url.protocol,
    plainHttpAllowed: plain && privateHost,
    plainHttpRefused: plain && !privateHost,
    detectedPrefix,
    prefixIsBucket,
    effectivePrefix: prefixIsBucket ? '' : detectedPrefix,
  };
}

/** i18n key of the refusal text for the setup form, or null when the endpoint is fine. */
export function s3EndpointProblem(endpoint: string, bucket: string): string | null {
  const info = inspectS3Endpoint(endpoint, bucket);
  if (!info.valid) return null; // Unlesbares meldet die bestehende Prüfung.
  return info.plainHttpRefused ? 'cloud.providers.setup.s3.httpRefused' : null;
}

function encodeSeg(seg: string): string {
  return encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Pfad-Vorsatz, der in den Anfrage-Pfad kommt: nur bei Configs mit Marke
 * `endpointPrefixSeen`, sonst '' (Bestand, wie bisher). Bereits kodiert.
 */
export function s3PathPrefixFor(config: Record<string, unknown>): string {
  if (config.endpointPrefixSeen !== true) return '';
  const info = inspectS3Endpoint(String(config.endpoint ?? ''), String(config.bucket ?? ''));
  return info.effectivePrefix.split('/').filter(Boolean).map((s) => `/${encodeSeg(decodeURIComponent(s))}`).join('');
}
