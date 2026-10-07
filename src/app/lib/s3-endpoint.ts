/**
 * Aregoland — Adresse des eigenen S3-Servers: Klartext-http und Pfad-Vorsatz
 *
 * ZWEI REGELN, beide mit Sichtbarkeit für die Person:
 *
 * 1) `http://` nur für den eigenen Rechner und das Heimnetz — dieselbe Regel
 *    wie bei WebDAV (`isLocalNetworkHost` in cloud-provider-url.ts, auch
 *    `*.ts.net`; 2996m — 100.64/10 seit 3005g nicht mehr). Sonst liefen
 *    Zugriffsschlüssel und Daten im Klartext durchs Internet.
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

import { isLocalNetworkHost } from './cloud-provider-url';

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

export function inspectS3Endpoint(endpoint: string, bucket: string): S3EndpointInfo {
  const none: S3EndpointInfo = {
    valid: false, scheme: '', plainHttpAllowed: false, plainHttpRefused: false,
    detectedPrefix: '', prefixIsBucket: false, effectivePrefix: '',
  };
  let url: URL;
  try { url = new URL(endpoint.trim()); } catch { return none; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return none;
  const plain = url.protocol === 'http:';
  const privateHost = isLocalNetworkHost(url.hostname);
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
