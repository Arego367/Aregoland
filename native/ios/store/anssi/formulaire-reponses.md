# ANSSI — Déclaration relative à un moyen de cryptologie: Antworten Feld für Feld

Für Aras zum Einfügen auf https://demarche.numerique.gouv.fr/commencer/declaration-relative-a-un-moyen-de-cryptologie
(Grundlage: Formular und Notice der ANSSI, Stand März 2026, gelesen am 17.10.2026). Erste Seite: **„Pour vous“**.

## Identité du demandeur
- Email: info@aregoland.de · Civilité: M. · Nom: Wilkat · Prénom: Aras

## Bénéficiaire
- Nature du bénéficiaire: **Le bénéficiaire est une personne morale** (Gewerbe; das Formular kennt kein Einzelunternehmen — wenn es ohne SIRET nicht weitergeht: „particulier“ wählen und die Felder unter „Personne physique“ mit denselben Angaben füllen)
- Dénomination sociale: Aregoland
- Numéro de SIRET: leer lassen (kein französisches Unternehmen)
- Dénomination: Aregoland
- Forme juridique: Entreprise individuelle de droit allemand (Einzelunternehmen)
- Nationalité: Allemande
- Adresse: Lärchenweg 2, 51570 Windeck, Allemagne
- Numéro de téléphone: (deine Nummer, mit +49)

## Personne chargée du dossier administratif
- M. · Wilkat · Aras · Lärchenweg 2, 51570 Windeck, Allemagne · Telefon · info@aregoland.de
- La personne chargée du dossier administratif est-elle également en charge des éléments techniques ? **Oui**

## Informations générales sur le moyen
- Marque de distribution: Aregoland
- Dénomination du moyen: **Aregoland**
- Version: 0.0 (versions 0.0.x ; iOS/macOS 0.0.1, Android 0.0.57, web)
- Référence commerciale: eu.aregoland.app
- Date de mise sur le marché: 2026 (version bêta)
- Le bénéficiaire est-il le fabricant du moyen de cryptologie ? **Oui**

## Description fonctionnelle du moyen
- Catégorie: **Logiciel**
- Description générale du moyen:
  > Application de messagerie, d'appels audio/vidéo et d'organisation de la vie quotidienne (agenda, tâches, listes, espaces partagés pour familles, associations et écoles), pour smartphones, tablettes, ordinateurs et navigateur (iOS, iPadOS, macOS, Android, Windows, Linux, web). Gratuite, sans publicité. Destinée au grand public.
- Fonction principale: **Envoi, stockage, réception d'informations (terminal de communication, logiciel de gestion, etc.)**

## Description technique des services de cryptologie fournis
- Description des fonctionnalités cryptographiques du moyen:
  > Chiffrement de bout en bout automatique des messages, fichiers, appels et sauvegardes (protocole Signal, MLS RFC 9420, AES-GCM-256) ; authentification et signature des appareils (ECDSA P-256) ; chiffrement des données stockées sur le terminal ; transport TLS. Les clés sont générées et conservées sur les terminaux ; l'éditeur ne détient aucune clé de déchiffrement. Aucun algorithme propriétaire. L'utilisateur ne peut pas chiffrer des données arbitraires en dehors des fonctions de communication.
- Catégories: **Authentification, Intégrité, Confidentialité, Signature** (alle vier)
- Protocoles: **SSL/TLS**, **Protocoles liés à la VoIP (SIP/RTP)**, **Autre(s)**
- Autres protocoles: Protocole Signal (X3DH, Double Ratchet) ; MLS (RFC 9420) ; WebRTC DTLS-SRTP ; Web Push (RFC 8291)

## Les algorithmes cryptographiques utilisés
Je Zeile ein Eintrag („Ajouter un élément pour Algorithme cryptographique“):

| Algorithme | Mode | Taille de clé | Fonction |
|---|---|---|---|
| AES | GCM | 256 | Chiffrement des fichiers, médias, appels, sauvegardes, coffre de mots de passe |
| AES | CBC + HMAC-SHA-256 | 256 | Chiffrement des messages (protocole Signal) |
| AES | GCM | 128 | Groupes MLS ; chiffrement des notifications Web Push |
| ECDSA P-256 | SHA-256 | 256 | Identité des appareils, authentification, signature |
| ECDH P-256 | NA | 256 | Accord de clés entre appareils |
| X25519 | NA | 256 | Accord de clés (protocole Signal, MLS) |
| Ed25519 | NA | 256 | Signatures MLS, vérification des mises à jour |
| HKDF | SHA-256 | NA | Dérivation de clés |
| PBKDF2 | HMAC-SHA-256, 200 000 itérations | NA | Dérivation de clé (code PIN, codes d'appairage) |
| HMAC | SHA-1 / SHA-256 / SHA-512 | NA | Codes à usage unique TOTP (RFC 6238) |
| SHA-256 | NA | NA | Empreintes, intégrité |

## Pièces à joindre
- Document général présentant la société → `presentation-entreprise.pdf`
- Extrait K bis ou équivalent étranger → **deine Gewerbeanmeldung** (Scan/PDF, nicht älter als 3 Monate oder aktueller Auszug)
- Brochure commerciale → `brochure-commerciale.pdf` (Pflicht)
- Brochure technique → `brochure-technique.pdf` (Pflicht)
- Manuel utilisateur → `manuel-utilisateur.pdf`
- Guide administrateur → keins (weglassen)
- Attestation → **die Vorlage im Formular herunterladen, ausfüllen, unterschreiben, als PDF hochladen** (Pflicht)

Danach kommen zwei E-Mails: Eingangsbestätigung, später die „attestation de déclaration“ der ANSSI. Die zweite brauchen wir für Apple.
