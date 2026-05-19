// 1241: DEFAULT_MLS_CIPHERSUITE_NAME in eigene Datei extrahiert — bricht den
// zirkulären Import zwischen `mls/index.ts` und `mls/group-manager.ts`
// strukturell. Vor 1241 ergab der Cycle im Vite-Production-Bundle eine TDZ
// (weißer Screen, 1240-Hot-Fix). Diese Datei hat KEINE Re-Exports und KEINE
// Abhängigkeiten zurück nach `index.ts`, deshalb ist sie cycle-frei.

/** Default-Ciphersuite für Aregoland-MLS-Gruppen: X25519 + AES-128-GCM +
 *  SHA-256 + Ed25519 (Suite-ID 1). Wird durchgängig in Bootstrap, Join,
 *  Commit und Application-Messages benutzt. */
export const DEFAULT_MLS_CIPHERSUITE_NAME =
  'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519' as const;
