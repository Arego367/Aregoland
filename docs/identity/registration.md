# Registrierung

## Zweck
Passwordless Registrierung neuer Nutzer mit automatischer Schluesselgenerierung im Hintergrund — kein Multi-Step, keine Namens-Eingabe, kein Hardware-Opt-in im Onboarding-Pfad.

## Status
`aktiv`

## Code-Anker
- **UI:** `src/app/components/WelcomeScreen.tsx` — „Loslegen" / „Wiederherstellen" / „Kind-Konto" Auswahl
- **Trigger:** `src/app/App.tsx` — `handleGetStarted()` ruft `createIdentity("")` und wechselt aufs Dashboard
- **Logik:** `src/app/auth/identity.ts` — `createIdentity()`, `loadIdentity()`, `deleteIdentity()`
- **Crypto:** `src/app/auth/crypto.ts` — `generateIdentityKeyPair()`, `deriveAregoId()`

## Datenfluss
1. Nutzer tippt „Loslegen" im WelcomeScreen
2. `handleGetStarted()` ruft `createIdentity("")` mit leerem Anzeigename
3. `generateIdentityKeyPair()` erzeugt ECDSA P-256 Software-Schluessel (Android-Huelle nutzt automatisch den Android-Keystore)
4. `deriveAregoId()` leitet eindeutige Arego-ID aus Public Key ab
5. Identity in localStorage, FSK + Subscription initialisiert
6. Direkt aufs Dashboard

## Schluessel-Exports
- `UserIdentity` — Typ mit aregolandId, displayName, keyPair, children, verwalter
- `createIdentity()` — Erstellt und speichert neue Identitaet
- `loadIdentity()` — Laedt gespeicherte Identitaet
- `deleteIdentity()` — Loescht Account komplett

## Abhaengigkeiten
- Nutzt: [Kryptoschluessel](crypto-keys.md)
- Genutzt von: Alle Domains (Identity ist Grundvoraussetzung)

## Einschraenkungen
- Kein Passwort, kein Server-Account — Schluessel = Identitaet
- Verlust des Schluessels = Verlust des Accounts (Backup-Datei separat unter Einstellungen → Backup erzeugbar)
- Kein Benutzername-System, nur kryptografische IDs — Anzeigename optional unter Einstellungen → Profil
