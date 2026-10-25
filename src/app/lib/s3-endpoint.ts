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
 *
 * Since 3835j (card 10) both rules run in the core (`core/src/cards/cloud/
 * storage.rs`, cards module); the address is parsed here by the browser.
 */

import { queryCard, CoreCard } from '@/app/lib/core/app-core';
import { providerUrlParts } from '@/app/lib/cloud-provider-url';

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

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { storage: q });

/** The browser's parse of a provider config's S3 endpoint (as the rules read it). */
export function s3EndpointParts(config: Record<string, unknown>): ReturnType<typeof providerUrlParts> {
  return providerUrlParts(String(config.endpoint ?? '').trim());
}

export function inspectS3Endpoint(endpoint: string, bucket: string): S3EndpointInfo {
  const i = ask<S3EndpointInfo>({ q: 'inspect', bucket, parts: providerUrlParts(endpoint.trim()) });
  return {
    valid: i.valid, scheme: i.scheme, plainHttpAllowed: i.plainHttpAllowed, plainHttpRefused: i.plainHttpRefused,
    detectedPrefix: i.detectedPrefix, prefixIsBucket: i.prefixIsBucket, effectivePrefix: i.effectivePrefix,
  };
}

/** i18n key of the refusal text for the setup form, or null when the endpoint is fine. */
export function s3EndpointProblem(endpoint: string, bucket: string): string | null {
  return ask<string | null>({ q: 'endpointProblem', bucket, parts: providerUrlParts(endpoint.trim()) });
}

/**
 * Pfad-Vorsatz, der in den Anfrage-Pfad kommt: nur bei Configs mit Marke
 * `endpointPrefixSeen`, sonst '' (Bestand, wie bisher). Bereits kodiert.
 */
export function s3PathPrefixFor(config: Record<string, unknown>): string {
  try {
    return ask<string>({ q: 'pathPrefix', config: JSON.stringify(config), parts: s3EndpointParts(config) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const uri = msg.indexOf('URIError: ');
    if (uri >= 0) throw new URIError(msg.slice(uri + 'URIError: '.length));
    throw err;
  }
}
