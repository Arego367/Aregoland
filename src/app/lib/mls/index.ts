// 1215: Lazy-Loader für ts-mls (RFC 9420 / MLS). Analog zu `app/lib/signal`:
// der MLS-Code wird erst beim ersten Bedarf gebündelt, damit der Default-
// Pfad (Sender Keys < Schwelle) keinen Bundle-Hit nimmt.
//
// Voll-Implementierung der MLS-Group-Operations (Bootstrap, Welcome-Verteilung
// über libsignal, Commit-Broadcast, Application-Messages, Group-State-
// Persistenz, Multi-Device-Sync, UI-Lock-Indikator, automatischer Switch ab
// Schwelle) ist Folgeaufgabe — wird ausgelöst, sobald ein realer Aregoland-
// Raum sich der Schwelle nähert. Foundation 1215 reserviert nur den Einstieg.

export type Mls = typeof import('ts-mls');

/** Lädt die ts-mls-Library lazily und liefert das vollständige Modul zurück.
 *  Bei jedem späteren Aufruf bedient Vite den schon gebündelten Chunk. */
export async function loadMls(): Promise<Mls> {
  return import('ts-mls');
}

/** Default-Ciphersuite für Aregoland-MLS-Gruppen: X25519 + AES-128-GCM +
 *  SHA-256 + Ed25519 (Suite-ID 1). Vorteil: ts-mls liefert die nativ aus
 *  Web-Crypto und `@hpke/core` — keine zusätzlichen Krypto-Deps. Wenn wir
 *  später auf P-256 (passt zur heutigen ECDSA-Nachrichtensignatur 1175a) oder
 *  Post-Quantum (X-Wing / ML-KEM) schalten, sind diese Suiten in ts-mls auch
 *  da, kosten aber zusätzliche Deps. Voll-Impl-Entscheidung.
 */
export const DEFAULT_MLS_CIPHERSUITE_NAME =
  'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519' as const;
